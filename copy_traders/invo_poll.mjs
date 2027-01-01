#!/usr/bin/env node
// Invo / Hyperliquid shadow poller. PAPER ONLY — reads the Hyperliquid
// public API (no key, no account), writes only to copy_traders/books/<bookId>.json
// for registry traders with source "invo_hyperliquid".
//
// Why Hyperliquid: Invo (Involio) executes every trade on Hyperliquid
// (invoapp.com: "170+ futures pairs on a Hyperliquid-powered platform";
// the app bundle at app.invo.com calls api.hyperliquid.xyz directly and
// carries Hyperliquid builder/referral wiring). Invo's own leaderboard is
// served by the authenticated api.invo.com inside the app — there is no
// public Invo wallet list — so the candidate pool is Hyperliquid's own
// public leaderboard, verified wallet-by-wallet against raw venue data
// (portfolio history, fills, clearinghouse state). See
// reports/copy-trading-invo-2027-01-01.md.
//
// Shadowing model (honest, per pipeline conventions):
// - Each poll snapshots the trader's live positions and mirrors them into
//   the book's `shadowPositions` WITH a stop attached (Alta stop policy,
//   lib.computeAltaStop / design doc §8, Aviv's 2027-01-01 instruction):
//   the trader's own resting trigger stop when one is observable for that
//   coin+side (stopSource=TRADER_STOP), otherwise the Alta rule stop
//   computed from entry, leverage and liquidationPx in the same
//   clearinghouseState snapshot (stopSource=ALTA_RULE, mirrorStatus
//   MIRRORED_WITH_ALTA_STOP). A position for which even the rule stop
//   cannot be computed stays visible with mirrorStatus REJECTED_NO_STOP
//   and its rejectReason — never silently dropped, never opened stopless.
// - Stop exits: if the current mid price (allMids) has crossed a mirrored
//   position's stop, the Alta book closes that position at the stop price,
//   friction-adjusted: the closed trade is appended to `trades` (so the
//   graduation gate sees it) and the exit is journaled in `altaStopExits`
//   (exitReason ALTA_STOP_EXIT, or TRADER_STOP_EXIT for the trader's own
//   stop). The position's key is persisted in `altaExitedKeys` so later
//   polls never re-open a position Alta has already stopped out of, even
//   while the trader still holds it.
// - Trader-close exits (METHOD_EXIT): a position that was mirrored in the
//   previous poll and has left the trader's snapshot has been closed by
//   the trader; the Alta book closes its mirror at the current mid,
//   friction-adjusted, into `trades` + `traderCloseExits`. With no
//   observable trader take-profit, this — plus the stop — is the exit.
// - Opening fills since the last poll are run through
//   lib.normalizeMirroredTrade. Hyperliquid fills carry neither the
//   trader's stop nor leverage/liquidation, so the fill's stop comes from
//   (in order) the trader's resting trigger orders, then the Alta rule
//   using leverage/liquidationPx of the trader's CURRENT position in that
//   coin from this poll's clearinghouseState (labelled in code; for a
//   just-opened position that is the position's own liquidation data).
//   Fills for coins with no current position and no trader stop journal
//   as REJECTED_NO_STOP with the compute detail — visible, counted.
//
// Usage: node copy_traders/invo_poll.mjs [traderId]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeMirroredTrade, computeAltaStop, stopCrossed, buildStopExit, applyFriction, tradePnlPct } from './lib.mjs';

export const HL_API = 'https://api.hyperliquid.xyz/info';

// Pure: find the trader's own resting stop for a coin+side from
// frontendOpenOrders. A stop protecting a long is a sell trigger below the
// market (isTrigger + reduceOnly, side 'A' = ask/sell on Hyperliquid);
// for a short it is a buy trigger (side 'B').
export function stopForCoin(openOrders, coin, side) {
  if (!Array.isArray(openOrders)) return null;
  const wantSide = side === 'long' ? 'A' : 'B';
  const stops = openOrders.filter(
    (o) => o && o.coin === coin && o.isTrigger === true && o.side === wantSide && Number(o.triggerPx) > 0,
  );
  if (!stops.length) return null;
  // Closest stop to the position's side: highest sell-stop for a long,
  // lowest buy-stop for a short.
  const pxs = stops.map((o) => Number(o.triggerPx));
  return side === 'long' ? Math.max(...pxs) : Math.min(...pxs);
}

// Pure: snapshot a clearinghouseState into plain position rows.
export function positionSnapshot(state) {
  const rows = [];
  for (const ap of state?.assetPositions ?? []) {
    const p = ap.position;
    const sz = Number(p.szi);
    if (!sz) continue;
    rows.push({
      coin: p.coin,
      side: sz > 0 ? 'long' : 'short',
      size: Math.abs(sz),
      entryPrice: Number(p.entryPx),
      leverage: Number(p.leverage?.value ?? 0),
      liquidationPx: p.liquidationPx == null ? null : Number(p.liquidationPx),
      unrealizedPnl: Number(p.unrealizedPnl),
      marginUsed: Number(p.marginUsed),
    });
  }
  return rows;
}

// Pure: identity of a shadow position across polls.
export function positionKey(row) {
  return `${row.coin}|${row.side}|${row.entryPrice}`;
}

// Pure: attach a stop to a snapshot position per the Alta stop policy.
// Trader stop wins when present and on the correct side of entry;
// otherwise the Alta rule stop; otherwise REJECTED_NO_STOP with reason.
// Also flags whether the current market price has crossed the stop.
export function enrichShadowPosition(row, traderStop, marketPrice) {
  const base = { ...row, marketPrice: marketPrice ?? null };
  const traderStopOk =
    traderStop != null && traderStop > 0 &&
    (row.side === 'long' ? traderStop < row.entryPrice : traderStop > row.entryPrice);
  if (traderStopOk) {
    const out = { ...base, stopLoss: traderStop, stopSource: 'TRADER_STOP', mirrorStatus: 'MIRRORED_WITH_TRADER_STOP', altaStop: null };
    out.stopCrossed = stopCrossed({ side: row.side, stopLoss: out.stopLoss, marketPrice });
    return out;
  }
  const alta = computeAltaStop({
    side: row.side,
    entryPrice: row.entryPrice,
    leverage: row.leverage ?? null,
    liquidationPx: row.liquidationPx ?? null,
  });
  if (!alta.ok) {
    return { ...base, stopLoss: null, stopSource: null, mirrorStatus: 'REJECTED_NO_STOP', rejectReason: alta.reason, altaStop: null, stopCrossed: false };
  }
  const out = { ...base, stopLoss: alta.stopLoss, stopSource: 'ALTA_RULE', mirrorStatus: 'MIRRORED_WITH_ALTA_STOP', altaStop: alta };
  out.stopCrossed = stopCrossed({ side: row.side, stopLoss: out.stopLoss, marketPrice });
  return out;
}

// Pure: map a Hyperliquid fill to the intake raw-trade shape. Returns null
// for non-opening fills (closes/reduces are not new mirrored positions).
// `ctx` may carry {leverage, liquidationPx} for the trader's current
// position in that coin, used by lib to compute the Alta rule stop when
// the trader has no observable resting stop.
export function fillToRawTrade(fill, stopPx, ctx = {}) {
  if (!fill || typeof fill.dir !== 'string') return null;
  let side = null;
  if (fill.dir === 'Open Long') side = 'long';
  else if (fill.dir === 'Open Short') side = 'short';
  else return null;
  return {
    sourceTradeId: `hl-${fill.hash ?? ''}-${fill.tid ?? ''}`,
    symbol: fill.coin,
    side,
    entryPrice: Number(fill.px),
    exitPrice: null,
    stopLoss: stopPx ?? null,
    takeProfit: null,
    leverage: ctx.leverage ?? null,
    liquidationPx: ctx.liquidationPx ?? null,
    openedAt: fill.time ? new Date(fill.time).toISOString() : null,
    closedAt: null,
  };
}

async function hl(payload) {
  const res = await fetch(HL_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`hyperliquid ${res.status}`);
  return res.json();
}

async function pollTrader(trader, here) {
  const bookFile = path.join(here, 'books', `${trader.bookId}.json`);
  const book = JSON.parse(fs.readFileSync(bookFile, 'utf8'));
  const addr = trader.wallet;
  const [state, orders, fills, mids] = await Promise.all([
    hl({ type: 'clearinghouseState', user: addr }),
    hl({ type: 'frontendOpenOrders', user: addr }),
    hl({ type: 'userFills', user: addr }),
    hl({ type: 'allMids' }),
  ]);
  const midOf = (coin) => (mids && mids[coin] != null && Number(mids[coin]) > 0 ? Number(mids[coin]) : null);
  const frictionBps = book.frictionBps ?? 10;
  const nowIso = new Date().toISOString();
  const prevPositions = Array.isArray(book.shadowPositions) ? book.shadowPositions : [];
  const prevByKey = new Map(prevPositions.map((p) => [positionKey(p), p]));
  const exitedKeys = new Set(book.altaExitedKeys ?? (book.altaStopExits ?? []).map((e) => e.positionKey));
  book.altaStopExits = book.altaStopExits ?? [];
  book.traderCloseExits = book.traderCloseExits ?? [];
  book.trades = book.trades ?? [];

  // --- Mirror current positions with stops; process stop exits. ---
  const snapshot = positionSnapshot(state);
  const currentKeys = new Set(snapshot.map((p) => positionKey(p)));
  const active = [];
  let newStopExits = 0;
  let stillExcludedAfterExit = 0;
  for (const row of snapshot) {
    const key = positionKey(row);
    if (exitedKeys.has(key)) { stillExcludedAfterExit++; continue; }
    const enriched = enrichShadowPosition(row, stopForCoin(orders, row.coin, row.side), midOf(row.coin));
    if (enriched.mirrorStatus !== 'REJECTED_NO_STOP' && enriched.stopCrossed) {
      const closed = buildStopExit(
        {
          sourceTradeId: `shadow-${key}`,
          traderId: trader.id, bookId: trader.bookId,
          symbol: row.coin, side: row.side, entryPrice: row.entryPrice,
          stopLoss: enriched.stopLoss, stopSource: enriched.stopSource,
          takeProfit: null, exitMode: 'METHOD_EXIT', demoOnly: true,
        },
        { frictionBps, at: nowIso },
      );
      book.trades.push(closed);
      book.altaStopExits.push({
        at: nowIso, positionKey: key, coin: row.coin, side: row.side,
        entryPrice: row.entryPrice, stopLoss: enriched.stopLoss, stopSource: enriched.stopSource,
        marketPrice: enriched.marketPrice, exitPriceEff: closed.exitPriceEff, pnlPct: closed.pnlPct,
        exitReason: closed.exitReason,
      });
      exitedKeys.add(key);
      newStopExits++;
      continue;
    }
    active.push(enriched);
  }

  // --- Trader-close (METHOD_EXIT) exits: previously mirrored positions
  // that have left the trader's snapshot were closed by the trader. ---
  let newTraderCloses = 0;
  for (const prev of prevPositions) {
    const key = positionKey(prev);
    if (currentKeys.has(key) || exitedKeys.has(key)) continue;
    if (!prev.mirrorStatus || !prev.mirrorStatus.startsWith('MIRRORED')) continue;
    const mid = midOf(prev.coin);
    if (mid == null) continue;
    const closed = applyFriction(
      { side: prev.side, entryPrice: prev.entryPrice, exitPrice: mid },
      frictionBps,
    );
    const trade = {
      sourceTradeId: `shadow-${key}`, traderId: trader.id, bookId: trader.bookId,
      symbol: prev.coin, side: prev.side, entryPrice: prev.entryPrice,
      exitPrice: mid, entryPriceEff: closed.entryPriceEff, exitPriceEff: closed.exitPriceEff,
      stopLoss: prev.stopLoss ?? null, stopSource: prev.stopSource ?? null,
      takeProfit: null, exitMode: 'METHOD_EXIT', exitReason: 'TRADER_CLOSE_EXIT',
      closedAt: nowIso, demoOnly: true,
    };
    trade.pnlPct = Number(tradePnlPct(trade).toFixed(4));
    book.trades.push(trade);
    book.traderCloseExits.push({ at: nowIso, positionKey: key, coin: prev.coin, side: prev.side, entryPrice: prev.entryPrice, exitPrice: mid, pnlPct: trade.pnlPct, exitReason: 'TRADER_CLOSE_EXIT' });
    newTraderCloses++;
  }

  book.shadowPositions = active;
  book.altaExitedKeys = [...exitedKeys];

  // --- Journal new opening fills through the SL/TP gate. ---
  const posByCoin = new Map(snapshot.map((p) => [p.coin, p]));
  const seen = new Set(book.seenFillIds ?? []);
  let newOpens = 0;
  let newRejected = 0;
  // fills arrive newest-first; process oldest-first for a sane journal.
  for (const fill of [...fills].reverse()) {
    const fid = `${fill.hash}-${fill.tid}`;
    if (seen.has(fid)) continue;
    seen.add(fid);
    const side = fill.dir === 'Open Long' ? 'long' : fill.dir === 'Open Short' ? 'short' : null;
    if (!side) continue;
    const pos = posByCoin.get(fill.coin);
    const raw = fillToRawTrade(fill, stopForCoin(orders, fill.coin, side), {
      leverage: pos?.leverage ?? null,
      liquidationPx: pos?.liquidationPx ?? null,
    });
    if (!raw) continue;
    const norm = normalizeMirroredTrade(raw, trader);
    if (!norm.ok) {
      book.rejected.push({ at: nowIso, reason: norm.reason, detail: norm.detail ?? null, raw });
      newRejected++;
    } else {
      book.shadowOpens = book.shadowOpens ?? [];
      book.shadowOpens.push({ ...norm.trade, at: nowIso });
      newOpens++;
    }
  }
  book.seenFillIds = [...seen].slice(-4000);
  book.lastPollAt = nowIso;
  book.status = 'paper-shadow-polling';
  fs.writeFileSync(bookFile, JSON.stringify(book, null, 2) + '\n');
  const count = (st) => active.filter((p) => p.mirrorStatus === st).length;
  return {
    trader: trader.id,
    positions: active.length,
    mirroredWithAltaStop: count('MIRRORED_WITH_ALTA_STOP'),
    mirroredWithTraderStop: count('MIRRORED_WITH_TRADER_STOP'),
    rejectedNoStopPositions: count('REJECTED_NO_STOP'),
    newStopExits, newTraderCloses, stillExcludedAfterExit,
    newOpens, newRejected, totalRejected: book.rejected.length,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const registry = JSON.parse(fs.readFileSync(path.join(here, 'registry.json'), 'utf8'));
  const only = process.argv[2] ?? null;
  const targets = registry.traders.filter(
    (t) => t.source === 'invo_hyperliquid' && t.tier === 'A' && (!only || t.id === only),
  );
  if (!targets.length) { console.error('no invo_hyperliquid tier-A traders in registry'); process.exit(2); }
  for (const t of targets) {
    try { console.log(JSON.stringify(await pollTrader(t, here))); }
    catch (e) { console.log(JSON.stringify({ trader: t.id, error: String(e.message ?? e) })); }
  }
}
