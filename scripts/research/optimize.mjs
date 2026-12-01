#!/usr/bin/env node
// Continuous book optimizer: explores book composition, sizing, exit management and the entry
// families against prop-firm rules, using ONLY the training slice of the data.
//
// Hard rules (enforced in code, not by convention):
//   1. Every experiment runs buildBook({ calibrationOnly: true }) and the result must not carry a
//      holdout at all. If one appears, the daemon aborts instead of writing the experiment.
//   2. Selection is the declared rule: maximise TRAIN median payout subject to TRAIN success
//      >= 80%, TRAIN breach <= 10% and zero TRAIN leverage breaches.
//   3. Nothing here touches the gate, the thresholds, the firm limits or the payout engine.
//   4. A daily compute budget (default 20h per rolling 24h) with resumable state, so it can run
//      around the clock, survive a restart and never spin past the budget.
//
// Usage:
//   node scripts/research/optimize.mjs            # run forever (bounded by the daily budget)
//   node scripts/research/optimize.mjs --once     # one experiment, printed
//   node scripts/research/optimize.mjs --status    # budget, throughput, leaderboard
//   node scripts/research/optimize.mjs --hours 6   # smaller daily budget

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'data', 'research');
const CANDLE_DIR = path.join(DIR, 'candles');
const RESULTS = path.join(DIR, 'results.jsonl');
const SEEN_FILE = path.join(DIR, 'seen.jsonl');
const BEST = path.join(DIR, 'leaderboard.json');
const STATE_FILE = path.join(DIR, 'state.json');
const LOG = path.join(DIR, 'optimizer.log');

fs.mkdirSync(CANDLE_DIR, { recursive: true });

const argv = process.argv.slice(2);
const ONCE = argv.includes('--once');
const SHOW_STATUS = argv.includes('--status');
const hoursArg = argv.indexOf('--hours');
const BUDGET_HOURS = hoursArg >= 0 ? Math.max(0.1, Number(argv[hoursArg + 1]) || 20) : 20;
const CANDLE_TTL_MS = 20 * 3600 * 1000;

function log(line) {
  const row = `${new Date().toISOString()} ${line}`;
  console.log(row);
  try { fs.appendFileSync(LOG, `${row}\n`); } catch { /* logging is best effort */ }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------- data ----
const { getCandles } = await import('../../src/market.js');
const { buildBook } = await import('../../src/book_builder.js');
const { STRATEGIES } = await import('../../src/strategies.js');
const { PROP_FIRM_PROFILES, NOSTRO_DEEP_SYMBOLS, DEFAULT_NOSTRO_RULES } = await import('../../src/nostro.js');

const FIRM = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo') || PROP_FIRM_PROFILES[0];
const RULES = { ...DEFAULT_NOSTRO_RULES, accountSize: 100000 };
const DEEP_STRATEGIES = ['ema_trend', 'supertrend_adx', 'breakout', 'gann_swing_sq9', 'macd_swing', 'momentum', 'squeeze_breakout', 'ignition_continuation'];

async function loadCandles(symbol) {
  const file = path.join(CANDLE_DIR, `${symbol.replace(/[^A-Za-z0-9]/g, '_')}_1d.json`);
  const cached = readJson(file, null);
  if (cached && Date.now() - cached.fetchedAt < CANDLE_TTL_MS && cached.candles?.length > 200) return cached.candles;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const candles = await getCandles(symbol, '1d', { limit: 4000, force: attempt > 0 });
      if (Array.isArray(candles) && candles.length > 200) {
        writeJsonAtomic(file, { fetchedAt: Date.now(), candles });
        return candles;
      }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  if (cached?.candles?.length > 200) return cached.candles;
  return null;
}

async function loadUniverse() {
  const out = {};
  for (const symbol of NOSTRO_DEEP_SYMBOLS) {
    const candles = await loadCandles(symbol);
    if (candles) out[symbol] = candles;
  }
  return out;
}

// ------------------------------------------------------------ sampling ----
function sampleParams(rnd, strategyId) {
  const space = STRATEGIES[strategyId]?.space || {};
  const out = {};
  for (const [key, spec] of Object.entries(space)) {
    const u = rnd();
    if (spec.type === 'bool') out[key] = u > 0.5;
    else if (spec.type === 'int') out[key] = Math.round(spec.min + u * (spec.max - spec.min));
    else out[key] = Math.round((spec.min + u * (spec.max - spec.min)) * 10) / 10;
  }
  return out;
}

const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

function sampleConfig(seed) {
  const rnd = mulberry32(seed);
  const k = 1 + Math.floor(rnd() * 4); // 1..4 strategy families in the book
  const ids = [];
  while (ids.length < k) {
    const id = pick(rnd, DEEP_STRATEGIES);
    if (!ids.includes(id)) ids.push(id);
  }
  const params = {};
  for (const id of ids) params[id] = sampleParams(rnd, id);
  const manages = [
    null,
    { timeStopBars: 8 },
    { timeStopBars: 21 },
    { beAtR: 0.6, trailFromR: 1.2 },
    { trailFromR: 2.5, trailAtr: 2.2, trailR: 1.0 },
    { timeStopBars: 8, beAtR: 0.8 },
  ];
  const cfg = {
    strategies: ids,
    params,
    legCount: pick(rnd, [6, 8, 10, 12, 15]),
    volTargetPct: pick(rnd, [15, 16, 17, 18]),
    maxPerSymbol: pick(rnd, [1, 2, 3]),
    manage: pick(rnd, manages),
  };
  return cfg;
}

// ------------------------------------------------------------- running ----
function runExperiment(cfg, universe) {
  const specs = [];
  for (const symbol of Object.keys(universe)) {
    for (const id of cfg.strategies) {
      specs.push({ symbol, strategyId: id, candles: universe[symbol], params: cfg.params[id] });
    }
  }
  const res = buildBook({
    symbolSpecs: specs,
    tf: '1d',
    legCount: cfg.legCount,
    volTargetPct: cfg.volTargetPct,
    bars: 4000,
    maxPerSymbol: cfg.maxPerSymbol,
    calibrationOnly: true,
    manage: cfg.manage,
    firm: FIRM,
    rules: RULES,
  });
  // Guard: a calibration-only run must never carry holdout numbers.
  if (!res.ok) return { ok: false, reason: res.reason };
  if ('holdout' in res || 'payout' in res) {
    throw new Error('calibration-only run produced holdout/payout fields — refusing to continue');
  }
  return {
    ok: true,
    train: res.train,
    payout: res.payoutTrain,
    leverage: res.leverage,
    legs: res.legs.length,
    volScale: res.volScale,
  };
}

function feasible(row) {
  return row.train.passRate >= 80 && row.train.breachRate <= 10 && row.leverage.leverageBreaches === 0;
}

function loadState() {
  return readJson(STATE_FILE, { spend: {}, experiments: 0, startedAt: Date.now(), totalMs: 0, coolingUntil: 0 });
}

// Compute spend is tracked in hourly buckets, so the rolling 24h budget stays accurate even at
// thousands of short experiments per hour (a per-run list would silently age out).
function hourKey(t = Date.now()) {
  return String(Math.floor(t / 3600000));
}

function addSpend(state, ms) {
  const key = hourKey();
  state.spend = state.spend || {};
  state.spend[key] = (state.spend[key] || 0) + ms;
  const oldest = Math.floor((Date.now() - 24 * 3600 * 1000) / 3600000);
  for (const k of Object.keys(state.spend)) if (Number(k) < oldest) delete state.spend[k];
  return state;
}

function spentLastDay(state, now = Date.now()) {
  const oldest = Math.floor((now - 24 * 3600 * 1000) / 3600000);
  return Object.entries(state.spend || {}).filter(([k]) => Number(k) >= oldest).reduce((s, [, ms]) => s + ms, 0);
}

function updateLeaderboard(row) {
  const board = readJson(BEST, { updatedAt: 0, entries: [] });
  const key = row.id;
  const entries = (board.entries || []).filter((e) => e.id !== key);
  entries.push({
    id: key,
    cfg: row.cfg,
    feasible: row.feasible,
    score: row.feasible ? row.payout.medianPayoutUsd : 0,
    trainPass: row.train.passRate,
    trainBreach: row.train.breachRate,
    trainUnresolved: row.train.unresolvedRate,
    payout: row.payout.medianPayoutUsd,
    payoutPassed: row.payout.passed,
    payoutCycles: row.payout.cycles,
    maxLev: row.leverage.maxLeverageUsed,
    levBreaches: row.leverage.leverageBreaches,
    legs: row.legs,
    at: Date.now(),
  });
  entries.sort((a, b) => (Number(b.feasible) - Number(a.feasible)) || (b.score - a.score) || (a.trainBreach - b.trainBreach));
  writeJsonAtomic(BEST, { updatedAt: Date.now(), rule: 'max TRAIN median payout s.t. train pass>=80%, breach<=10%, leverageBreaches==0', entries: entries.slice(0, 40) });
}

function pruneRuns(state, now = Date.now()) {
  const oldest = Math.floor((now - 24 * 3600 * 1000) / 3600000);
  state.spend = state.spend || {};
  for (const k of Object.keys(state.spend)) if (Number(k) < oldest) delete state.spend[k];
  return state;
}

function printStatus() {
  const state = loadState();
  const board = readJson(BEST, { entries: [], updatedAt: 0 });
  const spent = spentLastDay(state);
  const budgetMs = BUDGET_HOURS * 3600 * 1000;
  console.log(`experiments: ${state.experiments} · spent last 24h: ${(spent / 3600000).toFixed(2)}h of ${BUDGET_HOURS}h · feasible found: ${state.feasibleCount || 0}`);
  console.log(`avg per experiment: ${state.experiments ? ((state.totalMs / state.experiments) / 1000).toFixed(1) : '0'}s · last heartbeat: ${state.heartbeat ? new Date(state.heartbeat).toISOString() : '-'}`);
  console.log(`leaderboard: ${board.entries.length} rows · rule: ${board.rule || '-'}`);
  for (const e of board.entries.slice(0, 8)) {
    console.log(`  ${e.feasible ? 'FEASIBLE' : 'reject  '} $${String(e.payout).padStart(5)} · train ${e.trainPass}%/${e.trainBreach}% · lev ${e.maxLev}x · legs ${e.legs} · ${e.cfg.strategies.join('+')} @ ${e.cfg.volTargetPct}% · legCount ${e.cfg.legCount} · cap ${e.cfg.maxPerSymbol} · ${e.cfg.manage ? JSON.stringify(e.cfg.manage) : 'default exits'}`);
  }
}

// ---------------------------------------------------------------- main ----
if (SHOW_STATUS) {
  printStatus();
  process.exit(0);
}

log(`optimizer start · budget ${BUDGET_HOURS}h/24h · pid ${process.pid}${ONCE ? ' · once' : ''}`);
const seen = new Set();
for (const file of [SEEN_FILE, RESULTS]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { seen.add(file === SEEN_FILE ? line.trim() : JSON.parse(line).id); } catch { /* ignore malformed tail */ }
  }
}
log(`resuming with ${seen.size} recorded experiments`);

const universe = await loadUniverse();
const symbols = Object.keys(universe);
log(`universe: ${symbols.length} symbols (${symbols.join(', ')})`);
if (symbols.length < 2) {
  log('no usable history — stopping');
  process.exit(1);
}

let state = loadState();
// Single instance: a second copy (or a launchd restart while the old one lives) exits quietly.
if (!ONCE && state.pid && state.pid !== process.pid) {
  try {
    process.kill(state.pid, 0);
    log(`another optimizer is already running (pid ${state.pid}) — exiting`);
    process.exit(0);
  } catch { /* the recorded pid is gone, take over */ }
}
state.pid = process.pid;
state.budgetHours = BUDGET_HOURS;
writeJsonAtomic(STATE_FILE, state);
let running = true;
const stop = () => { running = false; log('stop requested'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

let sinceWrite = 0;
while (running) {
  const spent = spentLastDay(state);
  if (!ONCE && spent >= BUDGET_HOURS * 3600 * 1000) {
    state = pruneRuns(state);
    state.coolingUntil = Date.now() + 10 * 60 * 1000;
    writeJsonAtomic(STATE_FILE, { ...state, heartbeat: Date.now() });
    log(`daily budget spent (${(spent / 3600000).toFixed(2)}h) — cooling until ${new Date(state.coolingUntil).toISOString()}`);
    await new Promise((r) => setTimeout(r, 10 * 60 * 1000));
    continue;
  }

  const seed = (Date.now() ^ (state.experiments * 2654435761)) >>> 0;
  let cfg = null;
  let id = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = sampleConfig(seed + attempt * 7919);
    const key = hash(JSON.stringify(candidate));
    if (seen.has(key)) continue;
    cfg = candidate;
    id = key;
    break;
  }
  if (!cfg) {
    log('sampler exhausted the dedupe retries — stopping');
    break;
  }
  seen.add(id);
  fs.appendFileSync(SEEN_FILE, `${id}\n`);

  const t0 = Date.now();
  let row;
  try {
    const r = runExperiment(cfg, universe);
    const ms = Date.now() - t0;
    row = r.ok
      ? { id, at: t0, ms, cfg, feasible: feasible(r), train: r.train, payout: r.payout, leverage: r.leverage, legs: r.legs }
      : { id, at: t0, ms, cfg, ok: false, reason: r.reason };
  } catch (err) {
    log(`experiment ${id} failed: ${String(err && err.message)}`);
    break; // a guard trip or a hard error stops the loop; it is not retried silently
  }

  const informative = row.train && (row.feasible || row.payout.medianPayoutUsd >= 2500);
  if (informative) fs.appendFileSync(RESULTS, `${JSON.stringify(row)}\n`);
  if (row.train) {
    if (row.feasible) state.feasibleCount = (state.feasibleCount || 0) + 1;
    updateLeaderboard(row);
    if (informative) log(`#${state.experiments + 1} ${row.feasible ? 'FEASIBLE' : 'reject  '} $${row.payout.medianPayoutUsd} train ${row.train.passRate}%/${row.train.breachRate}% lev ${row.leverage.maxLeverageUsed}x legs ${row.legs} ${row.cfg.strategies.join('+')} @${row.cfg.volTargetPct}% n=${row.cfg.legCount} cap=${row.cfg.maxPerSymbol} ${row.cfg.manage ? JSON.stringify(row.cfg.manage) : 'default'} (${(row.ms / 1000).toFixed(1)}s)`);
  } else {
    log(`#${state.experiments + 1} skipped: ${row.reason}`);
  }

  state.experiments += 1;
  state.totalMs += row.ms || 0;
  addSpend(state, row.ms || 0);
  state.heartbeat = Date.now();
  sinceWrite += 1;
  if (sinceWrite >= 5 || ONCE) {
    writeJsonAtomic(STATE_FILE, pruneRuns(state));
    sinceWrite = 0;
  }
  if (ONCE) break;
}

state = pruneRuns(state);
state.heartbeat = Date.now();
writeJsonAtomic(STATE_FILE, state);
log(`optimizer exit · ${state.experiments} experiments in this run state`);
