#!/usr/bin/env node
// Paper-only runner for the gann_whatsapp_vip shadow desk.
// Reads VIP candidates from data/alta.db, 1h bars from raw_bars, the feed state file,
// and appends closed paper trades to data/gann_whatsapp_vip_ledger.json.
// No live orders. No change to the live desk or the cost gate.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listVipSignalCandidates, ensureVipSignalsTable } from '../src/whatsapp_vip_signals.js';
import { readFeedState, feedStateText, FEED_STATE_PATH } from '../src/whatsapp_feed_state.js';
import { processCandidates, emptyLedger, DESK_ID, DESK_SYMBOLS } from '../src/gann_whatsapp_vip_desk.js';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
export const LEDGER_PATH = path.join(ROOT, 'data', 'gann_whatsapp_vip_ledger.json');
const FEED_STATE_FILE = path.join(ROOT, 'data', 'whatsapp_feed_state.json');
const DB_PATH = path.join(ROOT, 'data', 'alta.db');

export function readLedger(filePath = LEDGER_PATH) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch { /* fall through */ }
  return null;
}

export function runDeskOnce({ dbPath = DB_PATH, ledgerPath = LEDGER_PATH, feedStatePath = FEED_STATE_FILE, now = Date.now(), persist = true } = {}) {
  const db = new DatabaseSync(dbPath);
  let candidates = [];
  let bars = [];
  try {
    ensureVipSignalsTable(db);
    candidates = listVipSignalCandidates(db);
    const placeholders = DESK_SYMBOLS.map(() => '?').join(',');
    bars = db.prepare(`SELECT symbol, tf, ts, open, high, low, close FROM raw_bars WHERE tf = '1h' AND symbol IN (${placeholders}) ORDER BY ts ASC`).all(...DESK_SYMBOLS);
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
  const feedState = readFeedState(feedStatePath === FEED_STATE_FILE ? FEED_STATE_PATH : feedStatePath);
  const prevLedger = readLedger(ledgerPath);
  const result = processCandidates({ candidates, feedState, bars: bars.map((b) => ({ ...b })), ledger: prevLedger || emptyLedger(now), now });
  if (persist) {
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
    fs.writeFileSync(ledgerPath, JSON.stringify(result.ledger, null, 2), 'utf8');
  }
  return {
    deskId: DESK_ID,
    paperOnly: true,
    feedState: feedState.state,
    feedText: feedStateText(feedState),
    candidates: candidates.length,
    actions: result.actions,
    verdict: result.verdict,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF)) {
  const statusOnly = process.argv.includes('--status');
  if (statusOnly) {
    const ledger = readLedger(LEDGER_PATH);
    const { deskVerdict } = await import('../src/gann_whatsapp_vip_desk.js');
    const feedState = readFeedState(FEED_STATE_FILE);
    console.log(JSON.stringify({
      deskId: DESK_ID,
      paperOnly: true,
      feedState: feedState.state,
      feedText: feedStateText(feedState),
      closedTrades: ledger?.trades?.length || 0,
      verdict: deskVerdict(ledger?.trades || []),
    }, null, 2));
  } else {
    const out = runDeskOnce();
    console.log(JSON.stringify(out, null, 2));
  }
}
