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
// - Each poll snapshots the trader's live positions into the book's
//   `shadowPositions` — that snapshot IS the shadow book's current holdings.
// - Each NEW opening fill since the last poll is run through
//   lib.normalizeMirroredTrade with the stop taken from the trader's own
//   resting trigger/stop orders (frontendOpenOrders) when one exists for
//   that coin+side. Hyperliquid fills do not carry the trader's stop, so
//   most openings journal as REJECTED_NO_STOP in `rejected` — visible,
//   counted, never silently dropped and never opened without a stop.
// - Openings that do carry an observable stop are recorded in
//   `shadowOpens` (not `trades`: the graduation gate counts only closed,
//   friction-adjusted mirrored trades, exactly like every other book).
//
// Usage: node copy_traders/invo_poll.mjs [traderId]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeMirroredTrade } from './lib.mjs';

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

// Pure: map a Hyperliquid fill to the intake raw-trade shape. Returns null
// for non-opening fills (closes/reduces are not new mirrored positions).
export function fillToRawTrade(fill, stopPx) {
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
  const [state, orders, fills] = await Promise.all([
    hl({ type: 'clearinghouseState', user: addr }),
    hl({ type: 'frontendOpenOrders', user: addr }),
    hl({ type: 'userFills', user: addr }),
  ]);
  book.shadowPositions = positionSnapshot(state);
  const seen = new Set(book.seenFillIds ?? []);
  let newOpens = 0;
  let newRejected = 0;
  // fills arrive newest-first; process oldest-first for a sane journal.
  for (const fill of [...fills].reverse()) {
    const fid = `${fill.hash}-${fill.tid}`;
    if (seen.has(fid)) continue;
    seen.add(fid);
    const raw = fillToRawTrade(fill, stopForCoin(orders, fill.coin, fill.dir === 'Open Long' ? 'long' : 'short'));
    if (!raw) continue;
    const norm = normalizeMirroredTrade(raw, trader);
    if (!norm.ok) {
      book.rejected.push({ at: new Date().toISOString(), reason: norm.reason, raw });
      newRejected++;
    } else {
      book.shadowOpens = book.shadowOpens ?? [];
      book.shadowOpens.push({ ...norm.trade, at: new Date().toISOString() });
      newOpens++;
    }
  }
  book.seenFillIds = [...seen].slice(-4000);
  book.lastPollAt = new Date().toISOString();
  book.status = 'paper-shadow-polling';
  fs.writeFileSync(bookFile, JSON.stringify(book, null, 2) + '\n');
  return { trader: trader.id, positions: book.shadowPositions.length, newOpens, newRejected, totalRejected: book.rejected.length };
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
