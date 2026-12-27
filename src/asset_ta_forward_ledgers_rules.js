// Pure specs, Yahoo feed, friction and simulation rules for the forward paper ledgers.
// Paper only. No live orders, no promotion, no queueing. No side effects on import.

import fs from 'node:fs';
import path from 'node:path';
import { rsi, sma, ema, atr, bollinger, adx } from './indicators.js';
import { LEDGER_TARGETS } from './gann_ledger_runner.js';

export const FORWARD_RUNNER_VERSION = 'forward-ledgers-run-1.0.0';
export const ALLOWED_MODES = Object.freeze(['paper-dry']);
export const DEFAULT_STATE_DIR = 'data/forward-ledgers';
export const TAX_RATE = 0.25;
export const NOTIONAL_USD = 10000;
const DAY = 86400000;
const MAX_STALE_DAYS = 5;
const MIN_BARS = 205;

export const ASSET_OPENED_FILE = 'reports/asset-ta-forward-ledgers-2026-12-24.json';
export const ASSET_OPENED_ON = '2026-12-25';

export const ASSET_LEDGER_SPECS = Object.freeze([
  Object.freeze({
    ledgerId: 'asset-ta-forward-E1_SPY_RSI2_1d', kind: 'asset-ta', specId: 'E1_SPY_RSI2_1d',
    label: 'E1 SPY RSI(2) 1d (forward paper)', asset: 'SPY', yahooSymbol: 'SPY', tf: '1d',
    technique: 'E1', venue: 'equity', sides: 'long',
    params: Object.freeze({ rsiPeriod: 2, rsiLongLt: 10, smaRegime: 200, smaExit: 5, atrPeriod: 14, slAtr: 1.5, tpAtr: 2 }),
    openedOn: ASSET_OPENED_ON, promotionAllowed: false, queueAllowed: false,
  }),
  Object.freeze({
    ledgerId: 'asset-ta-forward-E1_QQQ_RSI2_1d', kind: 'asset-ta', specId: 'E1_QQQ_RSI2_1d',
    label: 'E1 QQQ RSI(2) 1d (forward paper)', asset: 'QQQ', yahooSymbol: 'QQQ', tf: '1d',
    technique: 'E1', venue: 'equity', sides: 'long',
    params: Object.freeze({ rsiPeriod: 2, rsiLongLt: 10, smaRegime: 200, smaExit: 5, atrPeriod: 14, slAtr: 1.5, tpAtr: 2 }),
    openedOn: ASSET_OPENED_ON, promotionAllowed: false, queueAllowed: false,
  }),
  Object.freeze({
    ledgerId: 'asset-ta-forward-A2_AUDUSD_BOLL_1d', kind: 'asset-ta', specId: 'A2_AUDUSD_BOLL_1d',
    label: 'A2 AUDUSD Bollinger 1d (forward paper)', asset: 'AUDUSD', yahooSymbol: 'AUDUSD=X', tf: '1d',
    technique: 'A2', venue: 'fx', sides: 'long',
    params: Object.freeze({ bollPeriod: 20, bollMult: 2, adxPeriod: 14, adxMax: 20, atrPeriod: 14, slAtr: 1.5, tpAtr: 2 }),
    openedOn: ASSET_OPENED_ON, promotionAllowed: false, queueAllowed: false,
  }),
  Object.freeze({
    ledgerId: 'asset-ta-forward-R3_MR_SPY_1d', kind: 'asset-ta', specId: 'R3_MR_SPY_1d',
    label: 'R3 MR SPY 1d (forward paper)', asset: 'SPY', yahooSymbol: 'SPY', tf: '1d',
    technique: 'R3', venue: 'equity-round3', sides: 'both',
    params: Object.freeze({ rsiPeriod: 2, rsiLongLt: 10, rsiShortGt: 90, emaFilter: 200, smaExit: 5, atrPeriod: 14, slAtr: 2.5, tpAtr: 1, maxHoldBars: 5 }),
    openedOn: ASSET_OPENED_ON, promotionAllowed: false, queueAllowed: false,
  }),
  Object.freeze({
    ledgerId: 'asset-ta-forward-R3_MR_QQQ_1d', kind: 'asset-ta', specId: 'R3_MR_QQQ_1d',
    label: 'R3 MR QQQ 1d (forward paper)', asset: 'QQQ', yahooSymbol: 'QQQ', tf: '1d',
    technique: 'R3', venue: 'equity-round3', sides: 'both',
    params: Object.freeze({ rsiPeriod: 2, rsiLongLt: 10, rsiShortGt: 90, emaFilter: 200, smaExit: 5, atrPeriod: 14, slAtr: 2.5, tpAtr: 1, maxHoldBars: 5 }),
    openedOn: ASSET_OPENED_ON, promotionAllowed: false, queueAllowed: false,
  }),
]);

export const GANN_LEDGERS = Object.freeze(LEDGER_TARGETS.map((t) => Object.freeze({
  ledgerId: t.id, kind: 'gann', specId: t.id, label: t.label,
  reportJson: t.outJson, preregFile: t.preregFile,
  promotionAllowed: false, queueAllowed: false,
})));

export const ALL_LEDGERS = Object.freeze([...ASSET_LEDGER_SPECS, ...GANN_LEDGERS]);

function round2(v) { return +Number(v).toFixed(2); }
function round6(v) { return +Number(v).toFixed(6); }

export function tradeKey(t) {
  return [t?.symbol || '', t?.side ?? t?.dir ?? '', t?.entryAt || '', t?.exitAt || ''].join('|');
}

export function ledgerFilePath(stateDir, ledgerId) {
  return path.join(stateDir, `${ledgerId}.json`);
}

export function buildInitialAssetState(spec, now = Date.now()) {
  return {
    ledgerId: spec.ledgerId, kind: 'asset-ta', specId: spec.specId, label: spec.label,
    asset: spec.asset, yahooSymbol: spec.yahooSymbol, tf: spec.tf, technique: spec.technique,
    venue: spec.venue, sides: spec.sides, params: { ...spec.params },
    criteria: 'Forward gate: 30+ closed trades, net after friction > 0, positive expectancy, one-sided t >= 1.70, placebo p <= 0.05, BH q <= 0.05. Paper only. No promotion until a ledger completes with passing evidence.',
    initialNotionalUsd: NOTIONAL_USD, notionalUsd: NOTIONAL_USD, taxRate: TAX_RATE,
    paperOnly: true, promotionAllowed: false, queueAllowed: false,
    openedOn: spec.openedOn || ASSET_OPENED_ON,
    startTs: Date.parse(`${spec.openedOn || ASSET_OPENED_ON}T00:00:00Z`),
    maxStaleDays: MAX_STALE_DAYS,
    status: 'forward-paper-open', reason: null, fresh: null,
    createdAt: new Date(now).toISOString(), lastRunAt: null, lastBarOpenAt: null,
    trades: [], openPosition: null,
  };
}

export function initialGannState(spec, now = Date.now()) {
  return {
    ledgerId: spec.ledgerId, kind: 'gann', specId: spec.specId, label: spec.label,
    reportJson: spec.reportJson, preregFile: spec.preregFile,
    paperOnly: true, promotionAllowed: false, queueAllowed: false,
    status: 'forward-paper-open', createdAt: new Date(now).toISOString(), lastRunAt: null,
    trades: [],
  };
}

export function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

export function seedAssetLedger(spec, cwd, now) {
  const state = buildInitialAssetState(spec, now);
  const openedDoc = readJsonSafe(path.resolve(cwd, ASSET_OPENED_FILE));
  const row = openedDoc?.opened?.find((o) => o.ledgerId === spec.ledgerId);
  if (row) {
    if (row.openedOn) { state.openedOn = row.openedOn; state.startTs = Date.parse(`${row.openedOn}T00:00:00Z`); }
    if (row.forwardGate) state.forwardGate = row.forwardGate;
    if (row.techniqueName) state.techniqueName = row.techniqueName;
  }
  return state;
}

/** Fail-closed check: refuse the whole run if ANY ledger allows promotion or queueing. */
export function detectPromotionGate(ledgers = []) {
  const offenders = [];
  for (const l of ledgers) {
    if (!l || typeof l !== 'object') continue;
    const id = l.ledgerId || l.id || '(unknown)';
    const checks = [
      ['promotionAllowed', l.promotionAllowed],
      ['queueAllowed', l.queueAllowed],
      ['spec.promotionAllowed', l.spec?.promotionAllowed],
      ['spec.queueAllowed', l.spec?.queueAllowed],
      ['verdict.promotionAllowed', l.verdict?.promotionAllowed],
      ['verdict.queueAllowed', l.verdict?.queueAllowed],
    ];
    for (const [field, value] of checks) {
      if (value === true) offenders.push({ ledgerId: id, field });
    }
  }
  if (offenders.length) return { ok: false, code: 'promotion_or_queue_enabled', offenders };
  return { ok: true, code: 'ok', offenders: [] };
}

// ---------- Yahoo Finance daily bars ----------

export function parseYahooChart(json) {
  const r = json?.chart?.result?.[0];
  if (!r) return [];
  const ts = r.timestamp || [];
  const q = r.indicators?.quote?.[0] || {};
  const adj = r.indicators?.adjclose?.[0]?.adjclose || null;
  const map = new Map();
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    if (![o, h, l, c].every((x) => Number.isFinite(Number(x))) || Number(c) <= 0) continue;
    let factor = 1;
    if (adj && adj[i] != null && Number(q.close?.[i]) > 0) factor = Number(adj[i]) / Number(q.close?.[i]);
    map.set(Number(ts[i]) * 1000, {
      t: Number(ts[i]) * 1000, o: Number(o) * factor, h: Number(h) * factor,
      l: Number(l) * factor, c: Number(c) * factor, v: Number(q.volume?.[i] || 0),
    });
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

export async function fetchYahooDaily(symbol, { fetchFn = globalThis.fetch, now = Date.now(), timeoutMs = 20000 } = {}) {
  if (typeof fetchFn !== 'function') throw new Error('yahoo fetch unavailable');
  const nowSec = Math.floor(now / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&period1=0&period2=${nowSec}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: controller?.signal,
    });
    if (!res?.ok) throw new Error(`yahoo HTTP ${res?.status ?? 'error'}`);
    const bars = parseYahooChart(await res.json());
    if (bars.length < 30) throw new Error('yahoo: thin history');
    return bars;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------- Friction and trade construction ----------

export function computeAssetTrade(ledger, {
  side, entryAt, exitAt, entryPx, exitPx, barsHeld, exitReason,
} = {}) {
  const venue = ledger.venue;
  const notional = Number(ledger.notionalUsd) || NOTIONAL_USD;
  let units, gross, fees, spread, slippage, carry = 0;
  if (venue === 'fx') {
    units = notional / entryPx;
    gross = side * units * (exitPx - entryPx);
    fees = round2(units * entryPx * 0.000035 + units * exitPx * 0.000035);
    spread = round2(units * entryPx * 0.00004 + units * exitPx * 0.00004);
    slippage = round2(units * entryPx * 0.00005 + units * exitPx * 0.00005);
    const daysHeld = Math.max(1, Math.ceil((Date.parse(exitAt) - Date.parse(entryAt)) / DAY));
    carry = round2(notional * 0.00002 * daysHeld);
  } else {
    units = Math.max(1, Math.floor(notional / entryPx));
    gross = side * units * (exitPx - entryPx);
    const commFor = (px) => (venue === 'equity-round3'
      ? Math.max(1, Math.min(units * 0.005, units * px * 0.0025))
      : Math.max(1, units * 0.005));
    fees = round2(commFor(entryPx) + commFor(exitPx));
    spread = round2(units * entryPx * 0.0002 + units * exitPx * 0.0002);
    slippage = round2(units * entryPx * 0.0004 + units * exitPx * 0.0004);
  }
  const grossPnlUsd = round2(gross);
  const totalCost = fees + spread + slippage + carry;
  const netPnlUsd = round2(grossPnlUsd - totalCost);
  const taxUsd = round2(Math.max(0, netPnlUsd) * TAX_RATE);
  return {
    ledgerId: ledger.ledgerId, specId: ledger.specId, symbol: ledger.asset, tf: ledger.tf,
    side, dir: side, entryAt, exitAt, entryPx: round6(entryPx), exitPx: round6(exitPx),
    units: round6(units), notionalUsd: notional, barsHeld, exitReason,
    grossPnlUsd, feesUsd: fees, spreadUsd: spread, slippageUsd: slippage, carryUsd: carry,
    frictionUsd: round2(totalCost), netPnlUsd, taxUsd, netAfterTaxUsd: round2(netPnlUsd - taxUsd),
    paperOnly: true, promotionAllowed: false, queueAllowed: false,
  };
}

// ---------- Asset-TA simulation on closed daily bars ----------

function buildRuleSignals(ledger, bars) {
  const close = bars.map((b) => b.c);
  const cfg = ledger.params || {};
  const atrArr = atr(bars, cfg.atrPeriod || 14);
  if (ledger.technique === 'E1') {
    const r = rsi(close, cfg.rsiPeriod || 2);
    const regime = sma(close, cfg.smaRegime || 200);
    const exitMa = sma(close, cfg.smaExit || 5);
    return {
      atrArr,
      entrySide: (i) => (r[i] != null && regime[i] != null && r[i] < (cfg.rsiLongLt ?? 10) && close[i] > regime[i] ? 1 : 0),
      exitSignal: (i, pos) => pos.side === 1 && exitMa[i] != null && close[i] > exitMa[i],
      maxHoldBars: null,
    };
  }
  if (ledger.technique === 'A2') {
    const bb = bollinger(close, cfg.bollPeriod || 20, cfg.bollMult || 2);
    const adxArr = adx(bars, cfg.adxPeriod || 14);
    return {
      atrArr,
      entrySide: (i) => (bb.lower[i] != null && close[i] <= bb.lower[i] && adxArr[i] != null && adxArr[i] < (cfg.adxMax ?? 20) ? 1 : 0),
      exitSignal: (i, pos) => pos.side === 1 && bb.mid[i] != null && close[i] >= bb.mid[i],
      maxHoldBars: null,
    };
  }
  // R3: RSI(2) mean reversion with EMA200 regime filter, long and short.
  const r = rsi(close, cfg.rsiPeriod || 2);
  const regime = ema(close, cfg.emaFilter || 200);
  const exitMa = sma(close, cfg.smaExit || 5);
  return {
    atrArr,
    entrySide: (i) => {
      if (r[i] == null || regime[i] == null) return 0;
      if (r[i] < (cfg.rsiLongLt ?? 10) && close[i] > regime[i]) return 1;
      if (r[i] > (cfg.rsiShortGt ?? 90) && close[i] < regime[i]) return -1;
      return 0;
    },
    exitSignal: (i, pos) => exitMa[i] != null && (pos.side === 1 ? close[i] > exitMa[i] : close[i] < exitMa[i]),
    maxHoldBars: cfg.maxHoldBars || 5,
  };
}

export function simulateAssetLedger(ledger, rawBars = [], now = Date.now()) {
  const bars = (Array.isArray(rawBars) ? rawBars : [])
    .filter((b) => b && [b.t, b.o, b.h, b.l, b.c].every((x) => Number.isFinite(Number(x))) && Number(b.c) > 0)
    .map((b) => ({ t: Number(b.t), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v || 0) }))
    .sort((a, b) => a.t - b.t);
  const closed = bars.filter((b) => b.t + DAY <= now);
  const last = closed[closed.length - 1] || null;
  const lastBarOpenAt = last ? new Date(last.t).toISOString() : null;
  if (closed.length < MIN_BARS) {
    return { status: 'refuse_insufficient_data', fresh: false, reason: `only ${closed.length} closed daily bars (need ${MIN_BARS})`, lastBarOpenAt, trades: [], openPosition: null };
  }
  const maxStaleDays = Number(ledger.maxStaleDays) || MAX_STALE_DAYS;
  const staleMs = now - (last.t + DAY);
  if (staleMs > maxStaleDays * DAY) {
    return { status: 'refuse_stale', fresh: false, reason: `latest closed daily bar ${lastBarOpenAt} is ${(staleMs / DAY).toFixed(2)} days old (limit ${maxStaleDays})`, lastBarOpenAt, trades: [], openPosition: null };
  }

  const rule = buildRuleSignals(ledger, closed);
  const cfg = ledger.params || {};
  const startTs = Number.isFinite(Number(ledger.startTs)) ? Number(ledger.startTs) : Date.parse(`${ledger.openedOn || ASSET_OPENED_ON}T00:00:00Z`);
  const n = closed.length;
  const trades = [];
  let pos = null;
  let openPosition = null;

  const closeTrade = (side, entryIdx, exitIdx, entryPx, exitPx, reason) => {
    const tr = computeAssetTrade(ledger, {
      side, entryAt: new Date(closed[entryIdx].t).toISOString(), exitAt: new Date(closed[exitIdx].t).toISOString(),
      entryPx, exitPx, barsHeld: Math.max(1, exitIdx - entryIdx), exitReason: reason,
    });
    trades.push(tr);
  };

  for (let i = 0; i < n; i++) {
    if (pos) {
      const bar = closed[i];
      if (rule.maxHoldBars && i === pos.entryIdx + rule.maxHoldBars) {
        closeTrade(pos.side, pos.entryIdx, i, pos.entryPx, bar.o, 'time');
        pos = null;
      } else if (i >= pos.entryIdx) {
        if (pos.side === 1) {
          if (bar.l <= pos.stop) { closeTrade(1, pos.entryIdx, i, pos.entryPx, Math.min(bar.o, pos.stop), 'stop'); pos = null; }
          else if (bar.h >= pos.tp) { closeTrade(1, pos.entryIdx, i, pos.entryPx, Math.max(bar.o, pos.tp), 'tp'); pos = null; }
        } else {
          if (bar.h >= pos.stop) { closeTrade(-1, pos.entryIdx, i, pos.entryPx, Math.max(bar.o, pos.stop), 'stop'); pos = null; }
          else if (bar.l <= pos.tp) { closeTrade(-1, pos.entryIdx, i, pos.entryPx, Math.min(bar.o, pos.tp), 'tp'); pos = null; }
        }
      }
      if (pos && rule.exitSignal(i, pos)) {
        if (i + 1 < n) { closeTrade(pos.side, pos.entryIdx, i + 1, pos.entryPx, closed[i + 1].o, 'signal'); pos = null; }
      }
    }
    if (!pos && i + 1 < n) {
      const side = rule.entrySide(i);
      if (side) {
        const entryIdx = i + 1;
        const entryPx = closed[entryIdx].o;
        if (closed[entryIdx].t >= startTs) {
          const a = rule.atrArr[i];
          if (a != null && a > 0) {
            const sl = side === 1
              ? entryPx - (cfg.slAtr ?? 1.5) * a
              : entryPx + (cfg.slAtr ?? 1.5) * a;
            const tp = side === 1
              ? entryPx + (cfg.tpAtr ?? 2) * a
              : entryPx - (cfg.tpAtr ?? 2) * a;
            pos = { side, entryIdx, entryPx, stop: sl, tp, atr: a };
          }
        }
      }
    }
  }
  if (pos) {
    const lastBar = closed[n - 1];
    openPosition = {
      ledgerId: ledger.ledgerId, specId: ledger.specId, symbol: ledger.asset, side: pos.side, dir: pos.side,
      entryAt: new Date(closed[pos.entryIdx].t).toISOString(), entryPx: round6(pos.entryPx), units: round6((Number(ledger.notionalUsd) || NOTIONAL_USD) / pos.entryPx),
      stopLoss: round6(pos.stop), takeProfit: round6(pos.tp),
      markPrice: round6(lastBar.c), markAt: new Date(lastBar.t).toISOString(), barsHeld: n - 1 - pos.entryIdx,
      paperOnly: true, promotionAllowed: false, queueAllowed: false,
    };
  }
  const status = trades.length === 0 && !openPosition ? 'forward-paper-open' : 'forward-paper-active';
  return { status, fresh: true, reason: 'ok', lastBarOpenAt, trades, openPosition };
}

// ---------- Append-only state merge ----------

export function mergeLedgerTrades(existing = [], incoming = []) {
  const map = new Map();
  for (const t of Array.isArray(existing) ? existing : []) map.set(tradeKey(t), t);
  const seenIncoming = new Set();
  let added = 0; let matched = 0; let duplicates = 0;
  for (const t of Array.isArray(incoming) ? incoming : []) {
    const k = tradeKey(t);
    if (seenIncoming.has(k)) { duplicates += 1; continue; }
    seenIncoming.add(k);
    if (map.has(k)) { matched += 1; continue; }
    map.set(k, t);
    added += 1;
  }
  const preserved = [...map.keys()].filter((k) => !seenIncoming.has(k)).length;
  const trades = [...map.values()].sort((a, b) => String(a.entryAt).localeCompare(String(b.entryAt)) || String(a.exitAt).localeCompare(String(b.exitAt)) || tradeKey(a).localeCompare(tradeKey(b)));
  return { trades, added, matched, duplicates, preserved };
}

export function updateAssetLedgerState(state, sim, now = Date.now()) {
  const merged = mergeLedgerTrades(state.trades || [], sim.trades || []);
  const tradesLost = (state.trades || []).filter((t) => !merged.trades.some((x) => tradeKey(x) === tradeKey(t))).length;
  const prevOpenKey = state.openPosition ? tradeKey({ ...state.openPosition, exitAt: '' }) : null;
  let openPosition = state.openPosition ?? null;
  if (sim.status === 'ok' && sim.fresh) {
    openPosition = sim.openPosition ?? null;
  }
  const closedKeys = new Set(merged.trades.map((t) => tradeKey({ ...t, exitAt: '' })));
  if (openPosition && closedKeys.has(tradeKey({ ...openPosition, exitAt: '' }))) openPosition = null;
  if (prevOpenKey && !openPosition && sim.status === 'ok') openPosition = null;
  const status = sim.status === 'ok' ? (merged.trades.length > 0 || openPosition ? 'forward-paper-active' : 'forward-paper-open') : sim.status;
  const next = {
    ...state,
    trades: merged.trades,
    openPosition,
    status,
    reason: sim.reason || null,
    fresh: sim.fresh,
    lastBarOpenAt: sim.lastBarOpenAt ?? state.lastBarOpenAt ?? null,
    lastRunAt: new Date(now).toISOString(),
  };
  const stateChanged = merged.added > 0 || merged.preserved > 0 || status !== state.status
    || JSON.stringify(openPosition) !== JSON.stringify(state.openPosition ?? null);
  return {
    state: next, added: merged.added, matched: merged.matched, duplicates: merged.duplicates,
    preserved: merged.preserved, tradesLost, stateChanged,
  };
}

