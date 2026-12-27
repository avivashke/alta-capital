// Copy-trading mirror engine.
//
// For every subscribed lead trader it reads the trader's LIVE positions and keeps
// the paper portfolio in sync: opens a position when the trader opens one, closes
// it when the trader closes or flips. Sizing is ours (a fixed USD budget per
// position), never the trader's leverage. Everything runs on the paper portfolio —
// no real orders are sent anywhere.

import { store } from './store.js';
import { getInvoState, updateInvoState } from './invo.js';
import { fetchLeaders, fetchPositions } from './traders.js';
import { getPaperPortfolio, savePaperPortfolio } from './firm.js';
import { syncMirrorBooks } from './portfolio_hub.js';

const DESK_ID = 'invo_mirror';
const LOOP_MS = 120_000;

let timer = null;
let running = false;

function stamp() {
  return new Date().toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function rowFromOpen(mirror, price) {
  return {
    id: `mir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    action: 'OPEN',
    traderCode: mirror.traderCode,
    instId: mirror.instId,
    symbol: mirror.symbol,
    side: mirror.side,
    qty: mirror.qty,
    entry: price,
    exit: null,
    pnlUsd: 0,
    pnlPct: 0,
    at: Date.now(),
    time: stamp(),
  };
}

function rowFromClose(mirror, exitPrice, result) {
  const pnlUsd = Number(result?.realizedPnL) || 0;
  const notional = (Number(mirror.entry) || 0) * (Number(mirror.qty) || 0);
  return {
    id: `mir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    action: 'CLOSE',
    traderCode: mirror.traderCode,
    instId: mirror.instId,
    symbol: mirror.symbol,
    side: mirror.side,
    qty: mirror.qty,
    entry: mirror.entry,
    exit: exitPrice,
    pnlUsd,
    pnlPct: notional > 0 ? (pnlUsd / notional) * 100 : 0,
    at: Date.now(),
    time: stamp(),
  };
}

function closeMirror(pf, mirror, price, reason) {
  const qty = Number(mirror?.qty) || 0;
  if (!(price > 0) || qty <= 0) return null;
  const res = pf.sell({ symbol: mirror.symbol, price, quantity: qty, deskId: DESK_ID, reason });
  return res?.success ? res : null;
}

/**
 * Synchronises the paper portfolio with the live positions of every copied trader.
 * @returns {Promise<{ok:boolean, opened?:number, closed?:number, scanned?:number, errors?:string[], error?:string}>}
 */
export async function syncMirrors({ reason = 'manual' } = {}) {
  if (running) return { ok: false, error: 'סנכרון כבר רץ' };

  const s = getInvoState();
  const subs = (s.activeSubscriptions || []).filter(Boolean);
  if (!s.mirrorEnabled) return { ok: false, error: 'החיקוי כבוי' };
  const allowHubOnly = reason === 'manual' || reason === 'hub';
  if (!subs.length && !Object.keys(s.mirrors || {}).length && !allowHubOnly) {
    return { ok: true, opened: 0, closed: 0, scanned: 0, errors: [] };
  }

  running = true;
  const pf = getPaperPortfolio();
  if (!pf.isActive) pf.activate({ reason: 'חיקוי סוחרים — תיק נייר' });

  const mirrors = { ...(s.mirrors || {}) };
  const log = [];
  const errors = [];
  let opened = 0;
  let closed = 0;
  let scanned = 0;

  try {
    const equity = pf.getEquity();
    const budget = Math.max(25, Math.min(Number(s.maxRiskPerTradeUsd) || 250, equity * 0.05));
    const maxOpen = Math.max(1, Math.min(60, Number(s.maxOpenMirrors) || 20));

    for (const code of subs) {
      let positions = [];
      try {
        const res = await fetchPositions(code, { force: true });
        positions = res.positions || [];
        scanned += positions.length;
      } catch (err) {
        errors.push(`${code}: ${err.message}`);
        continue;
      }

      const liveKeys = new Set();
      for (const pos of positions) {
        const key = `${code}|${pos.instId}`;
        liveKeys.add(key);
        const existing = mirrors[key];

        if (existing && existing.side === pos.side) {
          existing.mark = pos.mark || existing.mark;
          existing.pnlPct = pos.pnlPct;
          continue;
        }
        if (existing) {
          const price = pos.mark || existing.mark || existing.entry;
          const res = closeMirror(pf, existing, price, `היפוך כיוון של הסוחר · ${pos.instId}`);
          if (res) {
            log.push(rowFromClose(existing, price, res));
            closed += 1;
          }
          delete mirrors[key];
        }

        if (Object.keys(mirrors).length >= maxOpen) {
          errors.push(`מגבלת ${maxOpen} פוזיציות ממועות הושגה`);
          continue;
        }

        const price = pos.mark || pos.entry;
        if (!(price > 0)) continue;
        const qty = budget / price;
        const dir = pos.side === 'short' ? -1 : 1;
        const res = pf.buy({
          symbol: pos.symbol,
          price,
          quantity: qty,
          deskId: DESK_ID,
          dir,
          reason: `חיקוי חי · ${pos.instId} · ${code}`,
          // Mirror protection policy (same as the hub's): leaders publish no stops,
          // so the system imposes its own — 10% adverse stop, target at 2R.
          stopLoss: dir > 0 ? price * 0.9 : price * 1.1,
          takeProfit: dir > 0 ? price * 1.2 : price * 0.8,
        });
        if (res?.success) {
          mirrors[key] = {
            key,
            traderCode: code,
            instId: pos.instId,
            symbol: pos.symbol,
            side: pos.side,
            qty,
            entry: price,
            mark: price,
            openedAt: Date.now(),
          };
          log.push(rowFromOpen(mirrors[key], price));
          opened += 1;
        } else if (res?.error) {
          errors.push(res.error);
        }
      }

      for (const [key, mirror] of Object.entries(mirrors)) {
        if (mirror.traderCode !== code || liveKeys.has(key)) continue;
        const price = mirror.mark || mirror.entry;
        const res = closeMirror(pf, mirror, price, `הסוחר סגר את הפוזיציה · ${mirror.instId}`);
        if (res) {
          log.push(rowFromClose(mirror, price, res));
          closed += 1;
        }
        delete mirrors[key];
      }
    }

    // A trader that is no longer subscribed must not leave his positions open forever.
    const subSet = new Set(subs);
    for (const [key, mirror] of Object.entries(mirrors)) {
      if (subSet.has(mirror.traderCode)) continue;
      const price = mirror.mark || mirror.entry;
      const res = closeMirror(pf, mirror, price, `החיקוי הופסק · ${mirror.instId}`);
      if (res) {
        log.push(rowFromClose(mirror, price, res));
        closed += 1;
      }
      delete mirrors[key];
    }

    savePaperPortfolio();
    updateInvoState({
      mirrors,
      replicatedTrades: [...log, ...(s.replicatedTrades || [])].slice(0, 120),
      lastMirrorAt: Date.now(),
      lastMirrorError: errors[0] || null,
      lastMirrorReason: reason,
    });
    const hubMirror = await syncMirrorBooks(store.state, {
      leaders: () => fetchLeaders({ force: false }),
      positions: (code) => fetchPositions(code, { force: true }),
    }, { force: reason === 'manual' }).catch((err) => ({ ok: false, reason: err.message }));
    store.save(true);
    store.emit();
    return { ok: true, opened, closed, scanned, errors, hubMirror };
  } finally {
    running = false;
  }
}

/** Keeps mirroring in the background while the app is open (visible tab only). */
export function startMirrorLoop() {
  if (timer) return timer;
  timer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const s = getInvoState();
    if (!s.mirrorEnabled || !(s.activeSubscriptions || []).length) return;
    syncMirrors({ reason: 'interval' }).catch((err) => console.warn('[copy-mirror]', err));
  }, LOOP_MS);
  return timer;
}

export function isMirroring() {
  return running;
}

// Manual close of one copied position in the shared paper portfolio. The next sync can
// copy it again while the lead trader still holds it, so the UI says that in the dialog.
export function closeMirrorPosition(key, { reason = 'manual' } = {}) {
  const s = getInvoState();
  const mirrors = { ...(s.mirrors || {}) };
  const mirror = mirrors[key];
  if (!mirror) return { ok: false, error: 'הפוזיציה לא נמצאה' };
  const pf = getPaperPortfolio();
  if (!pf?.isActive) return { ok: false, error: 'תיק הנייר לא פעיל' };
  const price = Number(mirror.mark) || Number(mirror.entry) || 0;
  const res = closeMirror(pf, mirror, price, `סגירה ידנית · ${mirror.instId || mirror.symbol}`);
  if (!res) return { ok: false, error: 'הסגירה נכשלה' };
  delete mirrors[key];
  const row = rowFromClose(mirror, price, res);
  savePaperPortfolio();
  updateInvoState({
    mirrors,
    replicatedTrades: [row, ...(s.replicatedTrades || [])].slice(0, 120),
  });
  store.save(true);
  store.emit();
  return { ok: true, pnlUsd: row.pnlUsd, price };
}
