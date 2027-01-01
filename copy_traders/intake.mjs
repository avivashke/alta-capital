#!/usr/bin/env node
// Copy-trading mirrored-trade intake. PAPER/DEMO ONLY — writes only to
// copy_traders/books/<bookId>.json. Never talks to a broker, never emits
// Alta bridge signals. A trade that should have been mirrored and was not is
// a plumbing fault: rejections are journaled in the book, not dropped.
//
// Usage:
//   node copy_traders/intake.mjs validate            # validate registry.json
//   node copy_traders/intake.mjs ingest <traderId> <file.json>
//       file.json: array of raw source trades
//       {sourceTradeId, symbol, side, entryPrice, exitPrice, stopLoss,
//        takeProfit, openedAt, closedAt}
//       Stop handling per the Alta stop policy (lib.computeAltaStop, design
//       doc §8, Aviv 2027-01-01): a raw trade may carry leverage/liquidationPx
//       so a missing trader stop gets the Alta rule stop attached instead of
//       a rejection; REJECTED_NO_STOP remains for trades with neither.
//       Closed trades (exitPrice present) are friction-adjusted and appended;
//       trades failing the SL/TP mechanism rule are appended to `rejected`
//       with their reason — visible in the book, counted in reports.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTrader, normalizeMirroredTrade, applyFriction, tradePnlPct, evaluateGate } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(here, 'registry.json'), 'utf8'));

function bookPath(bookId) { return path.join(here, 'books', `${bookId}.json`); }
function loadBook(trader) {
  const p = bookPath(trader.bookId);
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  return {
    bookId: trader.bookId, traderId: trader.id, kind: 'copy-trader', paperOnly: true, demoOnly: true,
    initialNotionalUsd: 10000, frictionBps: 10, startedAt: new Date().toISOString(),
    status: 'paper-journal', trades: [], rejected: [],
  };
}
function saveBook(book) { fs.writeFileSync(bookPath(book.bookId), JSON.stringify(book, null, 2) + '\n'); }

const [cmd, traderId, file] = process.argv.slice(2);
if (cmd === 'validate') {
  let bad = 0;
  for (const t of registry.traders) {
    const errs = validateTrader(t);
    if (errs.length) { bad++; console.log(`INVALID ${t.id}: ${errs.join('; ')}`); }
    else console.log(`ok ${t.id} tier=${t.tier} mode=${t.mirrorMode}`);
  }
  process.exit(bad ? 1 : 0);
}
if (cmd === 'ingest') {
  const trader = registry.traders.find((t) => t.id === traderId);
  if (!trader) { console.error(`unknown trader ${traderId}`); process.exit(2); }
  if (trader.tier === 'W' || trader.mirrorMode === 'none') {
    console.error(`${traderId} is watchlist tier W — observation only, mirroring refused`);
    process.exit(3);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const book = loadBook(trader);
  let added = 0, rejected = 0;
  for (const r of raw) {
    const norm = normalizeMirroredTrade(r, trader);
    if (!norm.ok) { book.rejected.push({ at: new Date().toISOString(), reason: norm.reason, raw: r }); rejected++; continue; }
    if (norm.trade.exitPrice == null) {
      book.rejected.push({ at: new Date().toISOString(), reason: 'OPEN_TRADE_NOT_JOURNALED_UNTIL_CLOSE', raw: r });
      rejected++; continue;
    }
    const t = applyFriction(norm.trade, book.frictionBps);
    t.pnlPct = Number(tradePnlPct(t).toFixed(4));
    book.trades.push(t); added++;
  }
  book.gate = evaluateGate(book.trades, { startedAt: book.startedAt });
  saveBook(book);
  console.log(`${traderId}: added=${added} rejected=${rejected} totalClosed=${book.trades.length} gatePass=${book.gate.pass}`);
  process.exit(0);
}
console.error('usage: intake.mjs validate | ingest <traderId> <file.json>');
process.exit(2);
