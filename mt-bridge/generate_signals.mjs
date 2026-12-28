// Generate the Alta -> MT5 signal file (mt-bridge/outbox/signals.json) and
// deliver it to the MT5 Common Files drop (AltaSignals.json), atomically.
//
// Sources:
//   - mt-bridge/outbox/manual-signals.json   (hand-authored demo-terminal tests)
//   - mt-bridge/outbox/strategy-signals.json (written by signal_mirror.mjs from
//     the strategies' forward ledgers — the frozen-rule evaluation stays the
//     single source of truth; the mirror only translates ledger state into
//     signals, it never re-implements strategy rules)
//
// Venue gate (mt-bridge/venue-config.json): a strategy signal is delivered to
// the MT5 EA only when the strategy's venue is "mt5". Signals for a strategy
// whose venue is still "pending" are written to outbox/held-signals.json with
// the reason — generated and journaled, never silently dropped, never sent to
// a venue that cannot execute the strategy's real instrument.
// See reports/platform-decision-demo-execution-2026-12-28.md.
//
// Contract (signal.schema.json): demoOnly=true always. Every OPEN_* requires a
// numeric stopLoss. takeProfit must be numeric UNLESS exitMode=METHOD_EXIT, in
// which case it must be null (TP_ABSENT_BY_METHOD — a TP is never invented;
// the position is closed by an explicit CLOSE_ALL when the method exit fires).
// Expired signals are rejected here AND dead-lettered by the EA — never
// executed late, never retried.
// Run: /opt/node26/bin/node mt-bridge/generate_signals.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outbox = path.join(ROOT, 'mt-bridge', 'outbox');
fs.mkdirSync(outbox, { recursive: true });

function readArray(p) {
  if (!fs.existsSync(p)) return [];
  const v = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (!Array.isArray(v)) throw new Error(`${path.basename(p)} must be an array`);
  return v;
}
const manual = readArray(path.join(outbox, 'manual-signals.json')).map((s) => ({ ...s, _origin: 'manual' }));
const strat = readArray(path.join(outbox, 'strategy-signals.json')).map((s) => ({ ...s, _origin: 'strategy' }));

let venueCfg = { strategies: {} };
try {
  venueCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'mt-bridge', 'venue-config.json'), 'utf8'));
} catch { /* no config: strategy signals are held by default */ }
const venueOf = (id) => (venueCfg.strategies && venueCfg.strategies[id]) || null;

const REQUIRED = ['signalId', 'strategyId', 'magic', 'symbol', 'action', 'stopLoss', 'takeProfit', 'riskPct', 'expiresAt'];
const now = Date.now();
const signals = [];
const held = [];
const rejected = [];
for (const s of [...strat, ...manual]) {
  const origin = s._origin; delete s._origin;
  const missing = REQUIRED.filter((k) => s[k] === undefined);
  if (missing.length) { rejected.push({ signalId: s.signalId || null, reason: `missing: ${missing.join(',')}` }); continue; }
  if (String(s.signalId).length < 8) { rejected.push({ signalId: s.signalId, reason: 'signalId too short' }); continue; }
  if (!['OPEN_LONG', 'OPEN_SHORT', 'CLOSE_ALL'].includes(s.action)) { rejected.push({ signalId: s.signalId, reason: 'bad action' }); continue; }
  const exitMode = s.exitMode || 'TP_PRICE';
  if (!['TP_PRICE', 'METHOD_EXIT'].includes(exitMode)) { rejected.push({ signalId: s.signalId, reason: `bad exitMode ${exitMode}` }); continue; }
  if (s.action !== 'CLOSE_ALL') {
    if (typeof s.stopLoss !== 'number') { rejected.push({ signalId: s.signalId, reason: 'OPEN without numeric SL refused (protection guard)' }); continue; }
    if (exitMode === 'METHOD_EXIT' && s.takeProfit !== null) { rejected.push({ signalId: s.signalId, reason: 'METHOD_EXIT signal must carry takeProfit=null (TP_ABSENT_BY_METHOD)' }); continue; }
    if (exitMode === 'TP_PRICE' && typeof s.takeProfit !== 'number') { rejected.push({ signalId: s.signalId, reason: 'OPEN without numeric TP refused (protection guard)' }); continue; }
  }
  if (!(Number(s.riskPct) >= 0 && Number(s.riskPct) <= 5)) { rejected.push({ signalId: s.signalId, reason: 'riskPct out of range 0..5' }); continue; }
  if (new Date(s.expiresAt).getTime() <= now) { rejected.push({ signalId: s.signalId, reason: 'already expired' }); continue; }
  if (origin === 'strategy') {
    const v = venueOf(s.strategyId);
    if (!v || v.venue !== 'mt5') {
      held.push({ signalId: s.signalId, strategyId: s.strategyId, reason: v ? v.reason : 'no venue configured for strategy' });
      continue;
    }
  }
  signals.push({ entryType: 'MARKET', entryPrice: null, symbolAlta: null, timeframe: null, reason: null, exitMode, ...s, exitMode });
}

const file = {
  version: 'alta-signal-1.0.0',
  generatedAt: new Date().toISOString(),
  source: 'alta-capital@asus-alta (generate_signals.mjs)',
  demoOnly: true,
  signals,
};
const outPath = path.join(outbox, 'signals.json');
fs.writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n');
fs.writeFileSync(path.join(outbox, 'held-signals.json'), JSON.stringify({ generatedAt: file.generatedAt, held }, null, 2) + '\n');

// Deliver to the MT5 Common Files drop (the EA's only input). Atomic rename so
// the EA never reads a half-written file.
const commonDir = process.env.ALTA_MT5_COMMON_FILES
  || path.join(os.homedir(), '.mt5', 'drive_c', 'users', 'aviva', 'AppData', 'Roaming', 'MetaQuotes', 'Terminal', 'Common', 'Files');
let delivered = false;
if (fs.existsSync(commonDir)) {
  const tmp = path.join(commonDir, 'AltaSignals.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(file, null, 2) + '\n');
  fs.renameSync(tmp, path.join(commonDir, 'AltaSignals.json'));
  delivered = true;
}
console.log(JSON.stringify({ ok: true, out: 'mt-bridge/outbox/signals.json', emitted: signals.length, held: held.length, rejected, deliveredToMt5: delivered }));
