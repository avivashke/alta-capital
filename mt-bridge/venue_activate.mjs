// Venue activation — run ONCE per venue after its fake-money account exists
// and its API keys have been placed in the ASUS secret store:
//   ~/.secrets/alta-binance-testnet.env  (BINANCE_TESTNET_API_KEY / _SECRET)
//   ~/.secrets/alta-alpaca-paper.env     (ALPACA_PAPER_API_KEY_ID / _SECRET_KEY)
//
// For each venue whose credentials validate against a READ-ONLY account call,
// this script:
//   1. flips mt-bridge/venue-config.json: venue -> "binance-testnet" /
//      "alpaca-paper" (+ activatedAt stamp; the historical reason is kept),
//   2. updates the strategy ledger's demoExecution.venue / venueDetail so the
//      daily report names the real venue,
//   3. for HM1, resets the signal-mirror state file (per the platform
//      decision note: so a then-open position emits a fresh OPEN at flip).
// A venue whose credentials are missing or fail validation is left "pending"
// and reported — never half-activated. Key VALUES are never printed.
// Run: /opt/node26/bin/node mt-bridge/venue_activate.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'mt-bridge');
const SECRETS_DIR = path.join(os.homedir(), '.secrets');
const nowIso = new Date().toISOString();

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(p, v) { const t = `${p}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, p); }
function loadSecretEnv(file) {
  const p = path.join(SECRETS_DIR, file);
  if (!fs.existsSync(p)) return null;
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const cfgPath = path.join(BRIDGE, 'venue-config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const results = {};
let cfgChanged = false;

async function validateBinance() {
  const e = loadSecretEnv('alta-binance-testnet.env');
  if (!e || !e.BINANCE_TESTNET_API_KEY || !e.BINANCE_TESTNET_API_SECRET) return { ok: false, reason: 'secret file missing or incomplete' };
  const qs = new URLSearchParams({ timestamp: Date.now(), recvWindow: 10000 }).toString();
  const sig = crypto.createHmac('sha256', e.BINANCE_TESTNET_API_SECRET).update(qs).digest('hex');
  const res = await fetch(`https://testnet.binance.vision/api/v3/account?${qs}&signature=${sig}`, { headers: { 'X-MBX-APIKEY': e.BINANCE_TESTNET_API_KEY } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, reason: `account call -> ${res.status} ${body.msg || ''}`.trim() };
  if (body.canTrade !== true) return { ok: false, reason: 'account canTrade is not true' };
  const assets = (body.balances || []).filter((b) => Number(b.free) + Number(b.locked) > 0).map((b) => b.asset);
  return { ok: true, detail: `canTrade=true; non-zero assets: ${assets.join(', ') || 'none yet (use the testnet faucet)'}` };
}
async function validateAlpaca() {
  const e = loadSecretEnv('alta-alpaca-paper.env');
  if (!e || !e.ALPACA_PAPER_API_KEY_ID || !e.ALPACA_PAPER_API_SECRET_KEY) return { ok: false, reason: 'secret file missing or incomplete' };
  const res = await fetch('https://paper-api.alpaca.markets/v2/account', {
    headers: { 'APCA-API-KEY-ID': e.ALPACA_PAPER_API_KEY_ID, 'APCA-API-SECRET-KEY': e.ALPACA_PAPER_API_SECRET_KEY },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, reason: `account call -> ${res.status} ${body.message || ''}`.trim() };
  if (body.status !== 'ACTIVE') return { ok: false, reason: `account status ${body.status}` };
  return { ok: true, detail: `status=ACTIVE; trading_blocked=${body.trading_blocked}; equity=${body.equity}` };
}

const VENUES = [
  { strategyId: 'HM1_Rsi2AltSwing_BNB_1d', venue: 'binance-testnet', validate: validateBinance, label: 'binance-spot-testnet (fake funds, live market data)', resetMirror: true },
  { strategyId: 'BOX_A_QQQ_1h', venue: 'alpaca-paper', validate: validateAlpaca, label: 'alpaca-paper (fake funds, live market data)', resetMirror: false },
  // Multi-asset expansion (2026-12-28): the remaining gate-passed US
  // ETF/stock strategies share the same Alpaca paper account and flip
  // together the first time its API keys validate.
  { strategyId: 'E1_SPY_RSI2_1d', venue: 'alpaca-paper', validate: validateAlpaca, label: 'alpaca-paper (fake funds, live market data)', resetMirror: false },
  { strategyId: 'E1_QQQ_RSI2_1d', venue: 'alpaca-paper', validate: validateAlpaca, label: 'alpaca-paper (fake funds, live market data)', resetMirror: false },
  { strategyId: 'R3_MR_SPY_1d', venue: 'alpaca-paper', validate: validateAlpaca, label: 'alpaca-paper (fake funds, live market data)', resetMirror: false },
];

for (const v of VENUES) {
  const scfg = cfg.strategies?.[v.strategyId];
  if (!scfg) { results[v.strategyId] = { activated: false, reason: 'strategy missing from venue-config.json' }; continue; }
  if (scfg.venue === v.venue) { results[v.strategyId] = { activated: true, already: true }; continue; }
  const check = await v.validate().catch((e) => ({ ok: false, reason: String(e.message || e) }));
  if (!check.ok) { results[v.strategyId] = { activated: false, reason: check.reason }; continue; }
  scfg.venue = v.venue;
  cfgChanged = true;
  scfg.activatedAt = nowIso;
  scfg.activationNote = `Aviv approved the fake-money account on 2026-12-28; credentials validated read-only and stored in ~/.secrets (never in the repo). ${check.detail}`;
  // ledger demoExecution label
  const ledgerPath = path.join(ROOT, scfg.ledgerPath);
  const ledger = readJson(ledgerPath, null);
  if (ledger) {
    if (!ledger.demoExecution) ledger.demoExecution = { track: 'live-data-demo-execution', trades: [], closedTrades: 0, netPnlAfterFriction: 0, updatedAt: null };
    ledger.demoExecution.venue = v.label;
    ledger.demoExecution.venueDetail = `Activated ${nowIso}. ${check.detail}. Proof counters advance only from executed fills on this venue.`;
    ledger.demoExecution.updatedAt = nowIso;
    writeJsonAtomic(ledgerPath, ledger);
  }
  if (v.resetMirror) {
    const mp = path.join(BRIDGE, 'state', `mirror-${v.strategyId}.json`);
    if (fs.existsSync(mp)) fs.renameSync(mp, `${mp}.pre-activation-${nowIso.slice(0, 10)}`);
  }
  results[v.strategyId] = { activated: true, detail: check.detail };
}
if (cfgChanged) writeJsonAtomic(cfgPath, cfg);
console.log(JSON.stringify({ ok: true, results }, null, 2));
