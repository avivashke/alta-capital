// Generate the Alta -> MT5 signal file (mt-bridge/outbox/signals.json).
// Phase P0 (preparation): the ONLY signal source is an optional hand-authored
// mt-bridge/outbox/manual-signals.json (an array of signal objects) used for
// demo-terminal testing. Per-strategy automatic emission gets wired ONLY after
// a strategy completes forward proof (30/30) AND Aviv approves it per strategy.
// Every file is stamped demoOnly=true; OPEN signals without SL+TP are rejected.
// Run: /opt/node26/bin/node mt-bridge/generate_signals.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outbox = path.join(ROOT, 'mt-bridge', 'outbox');
fs.mkdirSync(outbox, { recursive: true });

const manualPath = path.join(outbox, 'manual-signals.json');
let manual = [];
if (fs.existsSync(manualPath)) {
  manual = JSON.parse(fs.readFileSync(manualPath, 'utf8'));
  if (!Array.isArray(manual)) throw new Error('manual-signals.json must be an array');
}

const REQUIRED = ['signalId', 'strategyId', 'magic', 'symbol', 'action', 'stopLoss', 'takeProfit', 'riskPct', 'expiresAt'];
const now = Date.now();
const signals = [];
const rejected = [];
for (const s of manual) {
  const missing = REQUIRED.filter((k) => s[k] === undefined);
  if (missing.length) { rejected.push({ signalId: s.signalId || null, reason: `missing: ${missing.join(',')}` }); continue; }
  if (String(s.signalId).length < 8) { rejected.push({ signalId: s.signalId, reason: 'signalId too short' }); continue; }
  if (!['OPEN_LONG', 'OPEN_SHORT', 'CLOSE_ALL'].includes(s.action)) { rejected.push({ signalId: s.signalId, reason: 'bad action' }); continue; }
  if (s.action !== 'CLOSE_ALL' && !(typeof s.stopLoss === 'number' && typeof s.takeProfit === 'number')) {
    rejected.push({ signalId: s.signalId, reason: 'OPEN without numeric SL+TP refused (protection guard)' }); continue;
  }
  if (!(Number(s.riskPct) >= 0 && Number(s.riskPct) <= 5)) { rejected.push({ signalId: s.signalId, reason: 'riskPct out of range 0..5' }); continue; }
  if (new Date(s.expiresAt).getTime() <= now) { rejected.push({ signalId: s.signalId, reason: 'already expired' }); continue; }
  signals.push({
    entryType: 'MARKET', entryPrice: null, symbolAlta: null, timeframe: null, reason: null,
    ...s,
  });
}

const file = {
  version: 'alta-signal-1.0.0',
  generatedAt: new Date().toISOString(),
  source: 'alta-capital@asus-alta (generate_signals.mjs)',
  demoOnly: true,
  signals,
};
fs.writeFileSync(path.join(outbox, 'signals.json'), JSON.stringify(file, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, out: 'mt-bridge/outbox/signals.json', emitted: signals.length, rejected }));
