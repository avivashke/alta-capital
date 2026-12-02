#!/usr/bin/env node
// Continuous book optimizer: explores book composition, sizing, exit management and the entry
// families against prop-firm rules, using ONLY the training slice of the data.
//
// Hard rules (enforced in code, not by convention):
//   1. Every experiment runs buildBook({ calibrationOnly: true }) and the result must not carry a
//      holdout at all. If one appears, the daemon aborts instead of writing the experiment.
//   2. Ranking is OUT-OF-SAMPLE INSIDE THE TRAINING SLICE (walk-forward): the training slice is cut
//      into consecutive folds and a candidate is ranked on its weakest fold, not on its best split.
//      Admission needs a majority of profitable folds, a minimum number of folds and a minimum
//      number of trades in every fold.
//   3. The gate, the thresholds, the firm limits and the payout engine are imported, never edited.
//   4. A daily compute budget (default 20h per rolling 24h), resumable state, single-instance lock,
//      and a yield every iteration so signals (stop) and the heartbeat actually run.
//
// Usage:
//   node scripts/research/optimize.mjs             # run forever (bounded by the daily budget)
//   node scripts/research/optimize.mjs --once      # one experiment, printed
//   node scripts/research/optimize.mjs --status    # budget, throughput, walk-forward leaderboard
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
// The top-40 board only keeps the strongest books overall, so a family that never lands in a
// top book (gann_time_cycle) had no record at all and the desks running it could not follow
// the book. This board keeps the best measured book per family, with the same real numbers.
const BY_STRATEGY = path.join(DIR, 'by-strategy.json');
const STATE_FILE = path.join(DIR, 'state.json');
const LOG = path.join(DIR, 'optimizer.log');

fs.mkdirSync(CANDLE_DIR, { recursive: true });

const argv = process.argv.slice(2);
const ONCE = argv.includes('--once');
const SHOW_STATUS = argv.includes('--status');
const hoursArg = argv.indexOf('--hours');
const BUDGET_HOURS = hoursArg >= 0 ? Math.max(0.1, Number(argv[hoursArg + 1]) || 20) : 20;
const CANDLE_TTL_MS = 20 * 3600 * 1000;

// Walk-forward admission, declared before any run. A recorded holdout verdict can tighten these
// (never loosen them) through data/research/verdict.json — that is how the search reacts to a
// candidate that failed outside the training slice.
const LESSON = readJson(path.join(DIR, 'verdict.json'), null);
const FOLDS = 5;
const MIN_FOLDS = 5;
const MIN_TRADES_PER_FOLD = Math.max(5, Number(LESSON?.tighten?.minTradesPerFold) || 5);
const POSITIVE_FOLD_SHARE = Math.min(1, Math.max(0.6, Number(LESSON?.tighten?.positiveShare) || 0.6));
const MIN_REGIME_PERIODS = 3;
const MIN_REGIME_LABELS = 2;
const MIN_REGIME_TRADES = Math.max(8, Number(LESSON?.tighten?.minRegimeTrades) || 8);
const MIN_WEAKEST_REGIME = Math.max(0, Number(LESSON?.tighten?.minWeakestRegime) || 0);
const MIN_WEAKEST_FOLD = Math.max(0, Number(LESSON?.tighten?.minWeakestFold) || 0);
const BLOCKED = (LESSON?.blocked || []).map((ids) => [...ids].sort().join('+'));
const RULE_BASE = 'rank by weakest walk-forward fold payout (then median fold payout, then train payout); admit only with train pass>=80%, train breach<=10%, 0 train leverage breaches';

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

// Two independent 32-bit mixes: a single FNV-1a id collided at this volume, and a collision means
// the board replaced one book with another under the same id while desks had adopted the first.
function hash(str) {
  let h1 = 2166136261;
  let h2 = 2166136261 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519) ^ (h2 >>> 13);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

// ---------------------------------------------------------------- data ----
const { getCandles } = await import('../../src/market.js');
const { buildBook } = await import('../../src/book_builder.js');
const { STRATEGIES } = await import('../../src/strategies.js');
const { PROP_FIRM_PROFILES, NOSTRO_DEEP_SYMBOLS, DEFAULT_NOSTRO_RULES } = await import('../../src/nostro.js');

const FIRM = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo') || PROP_FIRM_PROFILES[0];
const RULES = { ...DEFAULT_NOSTRO_RULES, accountSize: 100000 };
// Every family the engine has, so the search can build books that behave differently in a
// downtrend (regime_trend shorts it) and in chop (the reversion families). This used to be a
// hand-written list that silently dropped gann_time_cycle and quant_volatility_stack: the
// daemon then never produced a board for a strategy the desks actually run. It is now read
// from the engine registry, so a family added to src/strategies.js is searchable immediately.
const DEEP_STRATEGIES = Object.keys(STRATEGIES);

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
  const k = 1 + Math.floor(rnd() * 4);
  const ids = [];
  while (ids.length < k) {
    const id = pick(rnd, DEEP_STRATEGIES);
    if (!ids.includes(id)) ids.push(id);
  }
  const params = {};
  for (const id of ids) params[id] = sampleParams(rnd, id);
  const manages = [
    null,
    { timeStopBars: 4 },
    { timeStopBars: 8 },
    { timeStopBars: 12 },
    { timeStopBars: 21 },
    { timeStopBars: 45 },
    { beAtR: 0.6, trailFromR: 1.2 },
    { trailFromR: 2.5, trailAtr: 2.2, trailR: 1.0 },
    { timeStopBars: 8, beAtR: 0.8 },
    { timeStopBars: 21, beAtR: 1.0, trailFromR: 2.0 },
  ];
  return {
    strategies: ids,
    params,
    legCount: pick(rnd, [4, 6, 8, 10, 12, 15]),
    volTargetPct: pick(rnd, [15, 16, 17, 18, 20, 22]),
    maxPerSymbol: pick(rnd, [1, 2, 3]),
    weighting: rnd() < 0.25 ? 'sharpetilt' : 'equal',
    maxAssetWeightPct: 45,
    manage: pick(rnd, manages),
  };
}

// ------------------------------------------------------- focused sweep ----
// `--focus=<strategy>` replaces the uniform draw over the whole strategy registry with a
// stratified sweep of one family's parameter box: key j moves as ((i*(2j+1)) mod N)/N, so every
// parameter is covered evenly across the box and no two parameters travel together (a lattice
// does, and then a whole band of the box is never seen). Partners around the focus family are
// still drawn from the registry, and the book knobs (legs, sizing, exits) are still sampled.
const focusArg = argv.find((a) => a.startsWith('--focus='));
const FOCUS = focusArg ? focusArg.slice('--focus='.length) : null;
if (FOCUS && !STRATEGIES[FOCUS]) {
  console.error(`--focus: unknown strategy ${FOCUS}`);
  process.exit(2);
}
const runsArg = argv.indexOf('--runs');
const FOCUS_RUNS = runsArg >= 0 ? Math.max(1, Number(argv[runsArg + 1]) || 200) : 200;
const SWEEP_N = 997;

function focusParams(index) {
  const space = STRATEGIES[FOCUS]?.space || {};
  const out = {};
  Object.keys(space).sort().forEach((key, j) => {
    const spec = space[key];
    const u = ((index * (2 * j + 1) + 13 * j) % SWEEP_N + 0.5) / SWEEP_N;
    if (spec.type === 'bool') out[key] = u > 0.5;
    else if (spec.type === 'int') out[key] = Math.round(spec.min + u * (spec.max - spec.min));
    else out[key] = Math.round((spec.min + u * (spec.max - spec.min)) * 10) / 10;
  });
  return out;
}

function focusConfig(seed, index) {
  const rnd = mulberry32(seed);
  const base = sampleConfig(seed);
  const pool = DEEP_STRATEGIES.filter((id) => id !== FOCUS);
  const partners = [];
  const k = 1 + Math.floor(rnd() * 3);
  while (partners.length < k) {
    const id = pick(rnd, pool);
    if (!partners.includes(id)) partners.push(id);
  }
  const strategies = [FOCUS, ...partners];
  const params = { [FOCUS]: focusParams(index) };
  for (const id of partners) params[id] = sampleParams(mulberry32((seed ^ hash(id).length * 7919) >>> 0), id);
  return { ...base, strategies, params };
}

// `--from=<entry id>` turns the focused sweep into a hill climb around one measured book: the
// focus family's parameters move by up to ±12.5% of their box, the partners keep their measured
// parameters most of the time and the sizing/exit knobs stay as recorded. This is how a book that
// misses one gate by a small margin (weakest regime $391 vs a $500 floor) gets refined on purpose
// instead of waiting for a uniform draw to land there again.
const withArg = argv.find((a) => a.startsWith('--with='));
const WITH = withArg ? withArg.slice('--with='.length).split(',').map((s) => s.trim()).filter(Boolean) : [];
for (const id of WITH) if (!STRATEGIES[id]) { console.error(`--with: unknown strategy ${id}`); process.exit(2); }

/** Force a family into the book when the missing gate is coverage: a book that never trades chop
 * cannot be positive in a sideways period, so a reversion leg has to be in the book on purpose. */
function withPartners(cfg, seed) {
  if (!WITH.length) return cfg;
  const rnd = mulberry32((seed ^ 0x5bf03635) >>> 0);
  for (const id of WITH) {
    if (cfg.strategies.includes(id)) continue;
    cfg.strategies = [...cfg.strategies, id];
    cfg.params[id] = sampleParams(rnd, id);
  }
  return cfg;
}

/** Best recorded experiment that contains the focus family, ranked by the gate itself: an
 * admissible book first, then a book positive in every regime, then the weakest fold. */
function bestFocusRow() {
  if (!fs.existsSync(RESULTS)) return null;
  let best = null;
  let bestScore = null;
  for (const line of fs.readFileSync(RESULTS, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row?.cfg?.strategies?.includes(FOCUS) || !row.folds?.length) continue;
    const wf = walkForwardSummary(row.folds);
    const rg = regimeSummary(row.regimes || []);
    const score = [Number(wf.ok && rg.ok), Number(rg.ok), wf.weakest || 0, wf.median || 0];
    const better = !bestScore || score.some((v, i) => v !== bestScore[i] && v > bestScore[i] && score.slice(0, i).every((x, j) => x === bestScore[j]));
    if (better) { best = row; bestScore = score; }
  }
  return best;
}

let FROM_ENTRY = null;
if (argv.includes('--from-best')) {
  const row = bestFocusRow();
  if (!row) { console.error(`--from-best: no recorded experiment contains ${FOCUS}`); process.exit(2); }
  FROM_ENTRY = {
    id: row.id,
    cfg: row.cfg,
    params: row.cfg.params?.[FOCUS],
    weakestFold: row.weakestFold ?? 0,
    medianFold: row.medianFold ?? 0,
    positiveFolds: '',
    regimeWeakest: row.regimeWeakest ?? 0,
    reason: 'seed',
  };
}

const fromArg = argv.find((a) => a.startsWith('--from='));
const FROM = fromArg ? fromArg.slice('--from='.length) : null;
if (!FROM_ENTRY && FROM) {
  for (const board of [readJson(BY_STRATEGY, { entries: [] }), readJson(BEST, { entries: [] })]) {
    const found = (board.entries || []).find((e) => e.id === FROM);
    if (found) { FROM_ENTRY = found; break; }
  }
  if (!FROM_ENTRY) {
    console.error(`--from: no recorded book ${FROM}`);
    process.exit(2);
  }
}

function mutateFocusParams(rnd, from) {
  const space = STRATEGIES[FOCUS]?.space || {};
  const out = {};
  for (const [key, spec] of Object.entries(space)) {
    const start = Number(from?.[key] ?? (spec.min + spec.max) / 2);
    const v = start + (rnd() - 0.5) * (spec.max - spec.min) * 0.25;
    const clamped = Math.min(spec.max, Math.max(spec.min, v));
    out[key] = spec.type === 'int' ? Math.round(clamped) : Math.round(clamped * 10) / 10;
  }
  return out;
}

function fromConfig(seed) {
  const rnd = mulberry32(seed);
  const src = FROM_ENTRY.cfg || {};
  const jitter = sampleConfig(seed);
  const strategies = [...(src.strategies || [FOCUS])];
  const params = {};
  for (const id of strategies) {
    if (id === FOCUS) params[id] = mutateFocusParams(rnd, FROM_ENTRY.params || src.params?.[id]);
    else params[id] = src.params?.[id] && rnd() < 0.65 ? { ...src.params[id] } : sampleParams(rnd, id);
  }
  return {
    ...src,
    strategies,
    params,
    legCount: rnd() < 0.7 ? src.legCount : jitter.legCount,
    volTargetPct: rnd() < 0.7 ? src.volTargetPct : jitter.volTargetPct,
    maxPerSymbol: rnd() < 0.7 ? src.maxPerSymbol : jitter.maxPerSymbol,
    manage: rnd() < 0.7 ? src.manage : jitter.manage,
  };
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
    walkForward: { folds: FOLDS },
    regimeFolds: true,
    weighting: cfg.weighting || 'equal',
    maxAssetWeightPct: cfg.maxAssetWeightPct || 100,
    manage: cfg.manage,
    firm: FIRM,
    rules: RULES,
  });
  // Guard: a calibration-only run must never carry holdout numbers.
  if (!res.ok) return { ok: false, reason: res.reason };
  if ('holdout' in res || 'payout' in res) {
    throw new Error('calibration-only run produced holdout/payout fields — refusing to continue');
  }
  return { ok: true, train: res.train, payout: res.payoutTrain, folds: res.folds || [], regimes: res.regimes || [], leverage: res.leverage, legs: res.legs.length, volScale: res.volScale };
}

/** Walk-forward admission: the candidate has to survive most folds, each fold has to be a real
 * sample (enough trades) and every fold has to stay inside the firm's leverage limits. */
function walkForwardSummary(folds) {
  if (!folds || folds.length < MIN_FOLDS) return { ok: false, reason: 'folds', positive: folds ? folds.filter((f) => f.payoutMedian > 0 && f.passed > 0).length : 0, weakest: 0, median: 0 };
  if (folds.some((f) => f.trades < MIN_TRADES_PER_FOLD)) return { ok: false, reason: 'thin-fold', positive: folds.filter((f) => f.payoutMedian > 0 && f.passed > 0).length, weakest: Math.min(...folds.map((f) => f.payoutMedian)), median: 0 };
  const positive = folds.filter((f) => f.payoutMedian > 0 && f.passed > 0).length;
  const weakest = Math.min(...folds.map((f) => f.payoutMedian));
  const sorted = [...folds.map((f) => f.payoutMedian)].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const share = positive / folds.length;
  if (share < POSITIVE_FOLD_SHARE) return { ok: false, reason: 'unstable', positive, share, weakest, median };
  if (weakest < MIN_WEAKEST_FOLD) return { ok: false, reason: 'weak-fold', positive, share, weakest, median };
  return { ok: true, reason: null, positive, share, weakest, median };
}

/** Cross-regime resilience: positive in EVERY regime period that contains a real sample, and the
 * candidate has to prove itself in at least two different kinds of tape. */
function regimeSummary(regimes) {
  const evaluated = (regimes || []).filter((r) => r.trades >= MIN_REGIME_TRADES && r.windows >= 1);
  const labels = [...new Set(evaluated.map((r) => r.label))];
  const positive = evaluated.filter((r) => r.payoutMedian > 0 && r.passed > 0).length;
  const weakest = evaluated.length ? Math.min(...evaluated.map((r) => r.payoutMedian)) : 0;
  const base = { evaluated: evaluated.length, labels, positive, weakest, rows: evaluated };
  if (evaluated.length < MIN_REGIME_PERIODS) return { ok: false, reason: 'few-regimes', ...base };
  if (labels.length < MIN_REGIME_LABELS) return { ok: false, reason: 'one-regime', ...base };
  if (positive < evaluated.length) return { ok: false, reason: 'regime-loss', ...base };
  if (weakest < MIN_WEAKEST_REGIME) return { ok: false, reason: 'weak-regime', ...base };
  return { ok: true, reason: null, ...base };
}

function admissible(row) {
  if (!(row.train.passRate >= 80 && row.train.breachRate <= 10 && row.leverage.leverageBreaches === 0)) return { ok: false, reason: 'train', positive: 0, weakest: 0, median: 0 };
  const wf = walkForwardSummary(row.folds);
  // Always measure the regime gate, so a candidate that dies on folds still shows how it behaves
  // across bull/bear/sideways instead of reporting an empty cell.
  const rg = regimeSummary(row.regimes);
  const ok = wf.ok && rg.ok;
  return { ...wf, regime: rg, ok, reason: ok ? null : (wf.ok ? rg.reason : wf.reason) };
}

function loadState() {
  return readJson(STATE_FILE, { spend: {}, experiments: 0, startedAt: Date.now(), totalMs: 0, coolingUntil: 0, seed: 1 });
}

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

function pruneRuns(state, now = Date.now()) {
  const oldest = Math.floor((now - 24 * 3600 * 1000) / 3600000);
  state.spend = state.spend || {};
  for (const k of Object.keys(state.spend)) if (Number(k) < oldest) delete state.spend[k];
  return state;
}

function spentLastDay(state, now = Date.now()) {
  const oldest = Math.floor((now - 24 * 3600 * 1000) / 3600000);
  return Object.entries(state.spend || {}).filter(([k]) => Number(k) >= oldest).reduce((s, [, ms]) => s + ms, 0);
}

function ruleLine() {
  return `${RULE_BASE}, >=${MIN_FOLDS} folds, >=${MIN_TRADES_PER_FOLD} trades and >0 payout in >=${Math.round(POSITIVE_FOLD_SHARE * 100)}% of folds${MIN_WEAKEST_FOLD ? `, weakest fold >= $${MIN_WEAKEST_FOLD}` : ''}, positive in every bull/bear/sideways period (>=${MIN_REGIME_PERIODS} periods, >=${MIN_REGIME_LABELS} labels, >=${MIN_REGIME_TRADES} trades each${MIN_WEAKEST_REGIME ? `, weakest period >= $${MIN_WEAKEST_REGIME}` : ''})${BLOCKED.length ? `, blocked ${BLOCKED.join(' | ')}` : ''}`;
}

/** Internal search objective (never a gate): a book that passes a challenge inside bear AND
 * sideways, keeps every period above $500 and its weakest period above $1,000. */
const GOAL = { minPeriodPass: 1, minPeriodPayout: 500, minWeakestRegime: 1000 };
function goalSummary(regimes) {
  const byLabel = (label) => (regimes || []).filter((r) => r.label === label);
  const bear = byLabel('bear');
  const side = byLabel('sideways');
  const bearPass = bear.length ? Math.max(...bear.map((r) => r.passRate)) : 0;
  const sidePass = side.length ? Math.max(...side.map((r) => r.passRate)) : 0;
  const weakest = regimes?.length ? Math.min(...regimes.map((r) => r.payoutMedian)) : 0;
  const hit = bearPass > 0 && sidePass > 0 && weakest >= GOAL.minWeakestRegime;
  return { bearPass, sidePass, weakest, hit, score: (bearPass > 0 ? 1 : 0) + (sidePass > 0 ? 1 : 0) + Math.min(1, weakest / GOAL.minWeakestRegime) };
}

function updateGoalBoard(row, wf) {
  const g = goalSummary(wf.regime?.rows);
  const file = path.join(DIR, 'goals.json');
  const board = readJson(file, { entries: [] });
  const entries = (board.entries || []).filter((e) => e.id !== row.id);
  entries.push({
    id: row.id, goal: g.hit, bearPass: g.bearPass, sidePass: g.sidePass, weakestRegime: g.weakest,
    weakestFold: wf.weakest ?? 0, medianFold: wf.median ?? 0, cfg: row.cfg, admissible: wf.ok,
    regimes: (wf.regime?.rows || []).map((r) => ({ label: r.label, bars: r.bars, pass: r.passRate, trades: r.trades, payout: r.payoutMedian })), at: Date.now(),
  });
  entries.sort((a, b) => (Number(b.goal) - Number(a.goal)) || (b.weakestRegime - a.weakestRegime) || (b.weakestFold - a.weakestFold));
  writeJsonAtomic(file, { updatedAt: Date.now(), goal: GOAL, entries: entries.slice(0, 30) });
  return g;
}

function updateLeaderboard(row, wf) {
  const board = readJson(BEST, { updatedAt: 0, entries: [] });
  const entries = (board.entries || []).filter((e) => e.id !== row.id);
  entries.push({
    id: row.id,
    cfg: row.cfg,
    admissible: wf.ok,
    weakestFold: wf.weakest ?? 0,
    medianFold: wf.median ?? 0,
    positiveFolds: `${wf.positive ?? 0}/${row.folds.length}`,
    folds: row.folds.map((f) => ({ i: f.index, pass: f.passRate, breach: f.breachRate, trades: f.trades, cycles: f.cycles, passed: f.passed, payout: f.payoutMedian })),
    regimes: (wf.regime?.rows || []).map((r) => ({ label: r.label, bars: r.bars, window: r.windows, pass: r.passRate, trades: r.trades, cycles: r.cycles, passed: r.passed, payout: r.payoutMedian })),
    regimesEvaluated: wf.regime?.evaluated ?? 0,
    regimesPositive: wf.regime?.positive ?? 0,
    regimeWeakest: wf.regime?.weakest ?? 0,
    trainPass: row.train.passRate,
    trainBreach: row.train.breachRate,
    trainPayout: row.payout.medianPayoutUsd,
    maxLev: row.leverage.maxLeverageUsed,
    levBreaches: row.leverage.leverageBreaches,
    legs: row.legs,
    at: Date.now(),
  });
  // Weakest fold first, then median fold, then the full-train payout.
  entries.sort((a, b) => (Number(b.admissible) - Number(a.admissible)) || (b.weakestFold - a.weakestFold) || (b.medianFold - a.medianFold) || (b.trainPayout - a.trainPayout));
  writeJsonAtomic(BEST, { updatedAt: Date.now(), rule: ruleLine(), folds: FOLDS, entries: entries.slice(0, 40) });
}

const strategyRank = (e) => [Number(e.admissible), Number(e.weakestFold || 0), Number(e.medianFold || 0), Number(e.trainPayout || 0)];

function updateStrategyBoard(row, wf) {
  const board = readJson(BY_STRATEGY, { updatedAt: 0, entries: [] });
  const entries = (board.entries || []).slice();
  const paramsFor = row.cfg?.params || {};
  for (const strategy of Object.keys(paramsFor)) {
    const rec = {
      strategy,
      id: row.id,
      cfg: row.cfg,
      params: paramsFor[strategy],
      admissible: wf.ok,
      // The failing gate travels with the record, so a family that stays below the bar is shown
      // with its real numbers AND the reason instead of a softened "not yet" line.
      reason: wf.ok ? null : (wf.reason || 'gate'),
      regimeOk: !!wf.regime?.ok,
      regimeWeakest: wf.regime?.weakest ?? 0,
      regimePositive: `${wf.regime?.positive ?? 0}/${wf.regime?.evaluated ?? 0}`,
      weakestFold: wf.weakest ?? 0,
      medianFold: wf.median ?? 0,
      positiveFolds: `${wf.positive ?? 0}/${row.folds.length}`,
      foldsRun: row.folds.length,
      folds: row.folds.map((f) => ({ i: f.index, pass: f.passRate, breach: f.breachRate, trades: f.trades, payout: f.payoutMedian })),
      regimes: (wf.regime?.rows || []).map((r) => ({ label: r.label, bars: r.bars, pass: r.passRate, trades: r.trades, payout: r.payoutMedian })),
      trainPass: row.train.passRate,
      trainBreach: row.train.breachRate,
      trainPayout: row.payout.medianPayoutUsd,
      at: Date.now(),
    };
    const i = entries.findIndex((e) => e.strategy === strategy);
    if (i === -1) { entries.push(rec); continue; }
    const [ra, rw, rm, rt] = strategyRank(rec);
    const [ca, cw, cm, ct] = strategyRank(entries[i]);
    if (ra > ca || (ra === ca && (rw > cw || (rw === cw && (rm > cm || (rm === cm && rt > ct)))))) entries[i] = rec;
  }
  entries.sort((a, b) => a.strategy.localeCompare(b.strategy));
  writeJsonAtomic(BY_STRATEGY, {
    updatedAt: Date.now(),
    gate: {
      minWeakestFold: MIN_WEAKEST_FOLD,
      positiveShare: POSITIVE_FOLD_SHARE,
      minTradesPerFold: MIN_TRADES_PER_FOLD,
      minWeakestRegime: MIN_WEAKEST_REGIME,
      minRegimeTrades: MIN_REGIME_TRADES,
      minRegimePeriods: MIN_REGIME_PERIODS,
      minRegimeLabels: MIN_REGIME_LABELS,
    },
    entries,
  });
}

function printStatus() {
  const state = loadState();
  const board = readJson(BEST, { entries: [], updatedAt: 0 });
  const spent = spentLastDay(state);
  console.log(`goal: bearPass>0 ${state.bearPassCount || 0} · sidewaysPass>0 ${state.sidePassCount || 0} · goal hit ${state.goalCount || 0}`);
  console.log(`experiments: ${state.experiments} · spent last 24h: ${(spent / 3600000).toFixed(2)}h of ${BUDGET_HOURS}h · seed ${state.seed} · admissible ${state.admissibleCount || 0} · walk-forward pass ${state.regimePassCount || 0} · regime-rejected ${state.regimeRejected || 0}`);
  console.log(`avg per experiment: ${state.experiments ? ((state.totalMs / state.experiments) / 1000).toFixed(1) : '0'}s · heartbeat: ${state.heartbeat ? new Date(state.heartbeat).toISOString() : '-'} · pid ${state.pid || '-'}`);
  console.log(`rule: ${ruleLine()}`);
  console.log(`regime gate: >=${MIN_REGIME_PERIODS} periods, >=${MIN_REGIME_LABELS} labels, >=${MIN_REGIME_TRADES} trades/period, positive in every period, weakest >= $${MIN_WEAKEST_REGIME}`);
  for (const e of board.entries.slice(0, 6)) {
    console.log(`  ${e.admissible ? 'ADMIT ' : 'reject'} worst $${String(e.weakestFold).padStart(5)} median $${String(e.medianFold).padStart(5)} folds ${e.positiveFolds} · regimes ${e.regimesPositive}/${e.regimesEvaluated} (weakest $${e.regimeWeakest}) · train $${e.trainPayout} ${e.trainPass}%/${e.trainBreach}% · lev ${e.maxLev}x · ${e.cfg.strategies.join('+')} @${e.cfg.volTargetPct}% n=${e.cfg.legCount} cap=${e.cfg.maxPerSymbol} ${e.cfg.manage ? JSON.stringify(e.cfg.manage) : 'default'}`);
  }
}

// ---------------------------------------------------------------- main ----
if (SHOW_STATUS) {
  printStatus();
  process.exit(0);
}

log(`optimizer start · budget ${BUDGET_HOURS}h/24h · pid ${process.pid}${ONCE ? ' · once' : ''} · walk-forward ${FOLDS} folds`);
log(`verdict.json applied: positiveShare>=${POSITIVE_FOLD_SHARE} · trades/fold>=${MIN_TRADES_PER_FOLD} · weakestFold>=$${MIN_WEAKEST_FOLD} · regimes>=${MIN_REGIME_PERIODS}/${MIN_REGIME_LABELS} labels · trades/period>=${MIN_REGIME_TRADES} · weakestRegime>=$${MIN_WEAKEST_REGIME}${BLOCKED.length ? ` · blocked ${BLOCKED.join(' | ')}` : ''}`);

let state = loadState();
state.seed = Number(state.seed) || 1;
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

const seen = new Set();
for (const file of [SEEN_FILE, RESULTS]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { seen.add(file === SEEN_FILE ? line.trim() : JSON.parse(line).id); } catch { /* ignore malformed tail */ }
  }
}
log(`resuming with ${state.experiments} experiments recorded, ${seen.size} configs known, seed ${state.seed}`);

const universe = await loadUniverse();
const symbols = Object.keys(universe);
log(`universe: ${symbols.length} symbols (${symbols.join(', ')})`);
if (symbols.length < 2) {
  log('no usable history — stopping');
  process.exit(1);
}

let running = true;
const stop = () => { running = false; log('stop requested'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

let focusRuns = 0;
if (FOCUS) log(`focused sweep: ${FOCUS} · ${FOCUS_RUNS} runs · stratified over ${Object.keys(STRATEGIES[FOCUS]?.space || {}).sort().join(',')}`);
if (FROM_ENTRY) log(`hill climb from ${FROM_ENTRY.id}: weakest $${FROM_ENTRY.weakestFold} median $${FROM_ENTRY.medianFold} regimes weak $${FROM_ENTRY.regimeWeakest || 0}${WITH.length ? ` · forcing ${WITH.join('+')}` : ''}`);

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

  const seed = (state.seed * 2654435761 + state.experiments * 2654435761 + Date.now()) % 4294967296 >>> 0;
  let cfg = null;
  let id = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const cfgSeed = (seed + attempt * 7919) >>> 0;
    const candidate = withPartners(FROM_ENTRY
      ? fromConfig(cfgSeed)
      : FOCUS
        ? focusConfig(cfgSeed, state.experiments + attempt)
        : sampleConfig(cfgSeed), cfgSeed);
    const key = hash(JSON.stringify(candidate));
    if (seen.has(key)) continue;
    if (BLOCKED.includes([...candidate.strategies].sort().join('+'))) continue;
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
      ? { id, at: t0, ms, cfg, train: r.train, payout: r.payout, folds: r.folds, regimes: r.regimes, leverage: r.leverage, legs: r.legs }
      : { id, at: t0, ms, cfg, ok: false, reason: r.reason };
  } catch (err) {
    log(`experiment ${id} failed: ${String(err && err.message)}`);
    writeJsonAtomic(STATE_FILE, { ...state, heartbeat: Date.now() });
    process.exit(2); // guard trip: stop, do not retry silently
  }

  if (row.train) {
    const wf = admissible(row);
    row.admissible = wf.ok;
    row.weakestFold = wf.weakest ?? 0;
    row.medianFold = wf.median ?? 0;
    row.regimeWeakest = wf.regime?.weakest ?? 0;
    if (wf.ok && !wf.regime.ok) state.regimeRejected = (state.regimeRejected || 0) + 1;
    if (wf.regime?.ok) state.regimePassCount = (state.regimePassCount || 0) + 1;
    const informative = row.admissible || row.weakestFold >= 500 || row.payout.medianPayoutUsd >= 2500;
    if (informative) {
      fs.appendFileSync(RESULTS, `${JSON.stringify(row)}\n`);
      log(`#${state.experiments + 1} ${row.admissible ? 'ADMIT ' : 'reject'} worst $${row.weakestFold} median $${row.medianFold} folds ${wf.positive}/${row.folds.length} · train $${row.payout.medianPayoutUsd} ${row.train.passRate}%/${row.train.breachRate}% lev ${row.leverage.maxLeverageUsed}x ${row.cfg.strategies.join('+')} @${row.cfg.volTargetPct}% n=${row.cfg.legCount} cap=${row.cfg.maxPerSymbol} ${row.cfg.manage ? JSON.stringify(row.cfg.manage) : 'default'} (${(row.ms / 1000).toFixed(1)}s)`);
    }
    if (row.admissible) state.admissibleCount = (state.admissibleCount || 0) + 1;
    const goal = updateGoalBoard(row, wf);
    if (goal.hit) state.goalCount = (state.goalCount || 0) + 1;
    if (goal.bearPass > 0) state.bearPassCount = (state.bearPassCount || 0) + 1;
    if (goal.sidePass > 0) state.sidePassCount = (state.sidePassCount || 0) + 1;
    updateLeaderboard(row, wf);
    updateStrategyBoard(row, wf);
  } else {
    log(`#${state.experiments + 1} skipped: ${row.reason}`);
  }

  state.experiments += 1;
  state.seed = (state.seed + 1) % 2147483647;
  state.totalMs += row.ms || 0;
  addSpend(state, row.ms || 0);
  state.heartbeat = Date.now();
  sinceWrite += 1;
  if (sinceWrite >= 5 || ONCE) {
    writeJsonAtomic(STATE_FILE, pruneRuns(state));
    sinceWrite = 0;
  }
  if (ONCE) break;
  if (FOCUS) {
    focusRuns += 1;
    if (focusRuns >= FOCUS_RUNS) { log(`focused sweep reached ${focusRuns} runs — stopping`); break; }
  }
  // Yield to the event loop every iteration, so SIGTERM/SIGINT are handled and the heartbeat is
  // written even while the search is saturated.
  await new Promise((r) => setTimeout(r, 0));
}

state = pruneRuns(state);
state.heartbeat = Date.now();
writeJsonAtomic(STATE_FILE, state);
log(`optimizer exit · ${state.experiments} experiments recorded`);
