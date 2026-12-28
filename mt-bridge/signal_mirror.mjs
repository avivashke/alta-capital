// Signal mirror: translates the gate-passed strategies' forward-ledger state
// into bridge signals, WITHOUT re-implementing any strategy rule. The frozen
// forward runners remain the single source of truth for entries/exits; this
// script only watches the ledgers they write.
//
//   HM1_Rsi2AltSwing_BNB_1d — the horizon runner keeps a live `openPosition`
//     in its ledger. Mirror transitions:
//       no position -> position : emit OPEN_LONG (exitMode=METHOD_EXIT,
//                                 takeProfit=null, stopLoss from the ledger)
//       position -> no position : emit CLOSE_ALL
//       position A -> position B: CLOSE_ALL(A) then OPEN_LONG(B)
//     Emitted signals go to mt-bridge/outbox/strategy-signals.json;
//     generate_signals.mjs delivers them only if the strategy's venue in
//     mt-bridge/venue-config.json is "mt5" (otherwise they are held and
//     journaled — see reports/platform-decision-demo-execution-2026-12-28.md).
//
//   BOX_A_QQQ_1h — its runner books completed intraday sessions after the
//     fact (no live openPosition), so there is no live state to mirror.
//     Newly closed paper trades are journaled as WOULD_EXECUTE_CLOSED
//     evidence. Live BOX emission requires the approved venue's real-time
//     feed and is intentionally NOT duplicated here against delayed data.
//
// Every emission is appended to mt-bridge/journal/signals-YYYYMMDD.jsonl.
// Run: /opt/node26/bin/node mt-bridge/signal_mirror.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'mt-bridge');
const OUTBOX = path.join(BRIDGE, 'outbox');
const STATE_DIR = path.join(BRIDGE, 'state');
const JOURNAL_DIR = path.join(BRIDGE, 'journal');
for (const d of [OUTBOX, STATE_DIR, JOURNAL_DIR]) fs.mkdirSync(d, { recursive: true });

const cfg = JSON.parse(fs.readFileSync(path.join(BRIDGE, 'venue-config.json'), 'utf8'));
const now = new Date();
const nowIso = now.toISOString();
const journalPath = path.join(JOURNAL_DIR, `signals-${nowIso.slice(0, 10).replaceAll('-', '')}.jsonl`);
const journal = (entry) => fs.appendFileSync(journalPath, JSON.stringify({ ts: nowIso, ...entry }) + '\n');

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}
function writeJsonAtomic(p, v) {
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2) + '\n');
  fs.renameSync(tmp, p);
}
const stratFile = path.join(OUTBOX, 'strategy-signals.json');
function upsertStrategySignals(ownPrefixes, newSignals) {
  const cur = readJson(stratFile, []);
  const kept = cur.filter((s) => !ownPrefixes.some((p) => String(s.signalId).startsWith(p)));
  writeJsonAtomic(stratFile, [...kept, ...newSignals]);
}
const stamp = (isoLike) => String(isoLike ?? '').replace(/[^0-9]/g, '').slice(0, 14) || String(Date.parse(nowIso));

// ---- HM1: live-position mirror ----
const HM1 = 'HM1_Rsi2AltSwing_BNB_1d';
const hm1Cfg = cfg.strategies[HM1];
const hm1Ledger = readJson(path.join(ROOT, hm1Cfg.ledgerPath), null);
const hm1StatePath = path.join(STATE_DIR, `mirror-${HM1}.json`);
const hm1State = readJson(hm1StatePath, { openKey: null });
let hm1Events = [];
if (hm1Ledger) {
  const pos = hm1Ledger.openPosition || null;
  const openKey = pos ? `${pos.entryAt}|${pos.entryPx}` : null;
  const emitted = [];
  if (hm1State.openKey && hm1State.openKey !== openKey) {
    const closeSig = {
      signalId: `HM1CLOSE-${stamp(hm1State.openKey.split('|')[0])}`,
      strategyId: HM1, magic: hm1Cfg.magic, symbol: hm1Cfg.venueSymbol, symbolAlta: 'BNBUSDT',
      action: 'CLOSE_ALL', stopLoss: null, takeProfit: null, exitMode: 'METHOD_EXIT',
      riskPct: 0, timeframe: '1d', expiresAt: new Date(now.getTime() + 26 * 3600e3).toISOString(),
      reason: 'HM1 method exit fired in forward ledger (close > EMA(5) or 10 bars or stop)',
    };
    emitted.push(closeSig);
    hm1Events.push({ kind: 'SIGNAL', signal: closeSig });
  }
  if (openKey && hm1State.openKey !== openKey) {
    if (typeof pos.stopLoss !== 'number') {
      hm1Events.push({ kind: 'ERROR', strategyId: HM1, reason: 'ledger openPosition has no numeric stopLoss — OPEN refused (protection guard)' });
    } else {
      const openSig = {
        signalId: `HM1-${stamp(pos.entryAt)}`,
        strategyId: HM1, magic: hm1Cfg.magic, symbol: hm1Cfg.venueSymbol, symbolAlta: 'BNBUSDT',
        action: 'OPEN_LONG', entryPrice: typeof pos.entryPx === 'number' ? pos.entryPx : null,
        stopLoss: pos.stopLoss, takeProfit: null, exitMode: 'METHOD_EXIT',
        riskPct: 1.0, timeframe: '1d', expiresAt: new Date(now.getTime() + 26 * 3600e3).toISOString(),
        reason: `HM1 frozen rules: RSI(2)<10 above EMA200 on BNB 1d; stop = entry - 2.0*ATR(14) = ${pos.stopLoss}; exit by method (close>EMA(5) or 10 bars) — TP_ABSENT_BY_METHOD`,
      };
      emitted.push(openSig);
      hm1Events.push({ kind: 'SIGNAL', signal: openSig });
    }
  }
  if (emitted.length) upsertStrategySignals(['HM1-', 'HM1CLOSE-'], emitted);
  if (hm1State.openKey !== openKey) writeJsonAtomic(hm1StatePath, { openKey, updatedAt: nowIso });
}
for (const e of hm1Events) journal(e);

// ---- BOX: closed-trade journal ----
const BOX = 'BOX_A_QQQ_1h';
const boxCfg = cfg.strategies[BOX];
const boxLedger = readJson(path.join(ROOT, boxCfg.ledgerPath), null);
const boxStatePath = path.join(STATE_DIR, `mirror-${BOX}.json`);
const boxState = readJson(boxStatePath, { seen: [] });
let boxNew = 0;
if (boxLedger) {
  const seen = new Set(boxState.seen || []);
  for (const t of boxLedger.trades || []) {
    const key = `${t.entryAt}|${t.side}|${t.entry}`;
    if (seen.has(key)) continue;
    seen.add(key);
    boxNew += 1;
    journal({ kind: 'WOULD_EXECUTE_CLOSED', strategyId: BOX, note: 'closed paper-engine trade on real Yahoo QQQ data; live execution pending venue approval', trade: t });
  }
  if (boxNew) writeJsonAtomic(boxStatePath, { seen: [...seen], updatedAt: nowIso });
}

console.log(JSON.stringify({ ok: true, hm1Events: hm1Events.length, boxNewClosedTrades: boxNew, hm1OpenKey: hm1State.openKey }));
