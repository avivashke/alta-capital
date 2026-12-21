// First historical Gann proof on real 1d deep-history candles (READ-ONLY on the DB).
//
// Protocol is fixed before any result is computed:
//   - Engine: gann_proof_engine.js (causal pivots, anchored walk-forward, 5 folds,
//     minTrainShare 0.4, shifted-date + random-anchor controls, 150 trials, seed 20261221).
//   - Rules: pre-registered time cycles and Square-of-9 / Jenkins square-root levels.
//   - Family: every (rule, asset) test is one member of the family. Benjamini-Hochberg FDR
//     at 0.05 is applied across ALL tests. A rule passes only if the engine passes AND q <= 0.05.
//   - Costs: 20 bps round trip on the fade-trade return of price rules (information only;
//     it is not part of the hit-rate pass criterion).
//   - No bot or desk is created. No promotion. Results include failures and nulls.
//
// Run: node --no-warnings scripts/run_gann_proof_1d.mjs
// Optional env: PROOF_TF (1d default; 4h, 1w supported), PROOF_TRIALS (default 150),
//               PROOF_ASSETS (comma list), PROOF_LIMIT_BARS (0=all)

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { preRegister, runProof, benjaminiHochberg, PROOF_DEFAULTS, PROOF_ENGINE_VERSION } from '../src/gann_proof_engine.js';
import { timeCycleRule, sq9LevelRule } from '../src/gann_proof_rules.js';

const DATE_TAG = '2026-12-21';
const TF = ['1d', '4h', '1w'].includes(process.env.PROOF_TF) ? process.env.PROOF_TF : '1d';
const OUT_JSON = `reports/gann-proof-${TF}-${DATE_TAG}.json`;
const PRE_JSON = `reports/gann-proof-${TF}-preregistration-${DATE_TAG}.json`;

const DEFAULT_ASSETS = {
  '1d': ['^GSPC', 'SPY', 'AAPL', 'GE', 'XOM', 'USDJPY=X', 'GC=F', 'BTCUSDT'],
  // Deep 4h crypto history (2019-2026) plus SPY 4h (short history, from 2024-12-17).
  '4h': ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'SPY'],
  '1w': ['^GSPC', 'SPY', 'AAPL', 'GE', 'XOM', '^N225', 'GC=F', 'BTCUSDT'],
};
const ASSETS = (process.env.PROOF_ASSETS
  ? process.env.PROOF_ASSETS.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_ASSETS[TF]);
const TRIALS = Number(process.env.PROOF_TRIALS) || PROOF_DEFAULTS.trials;
const LIMIT_BARS = Number(process.env.PROOF_LIMIT_BARS) || 0;
const COST_BPS = 20;
const PIVOT_OPTS = { lookback: 12, confirmBars: 12 };
const MIN_BARS = TF === '1w' ? 500 : 1500;

const CYCLE_DAYS = [30, 45, 49, 60, 90, 120, 144, 180, 225, 270, 360];
const SQ9_DEGREES = [45, 90, 180, 360];
const JENKINS_DEGREES = [45, 90];

const RULES = [
  ...CYCLE_DAYS.map((days) => ({
    rule: timeCycleRule({ days, typeMatch: true }),
    params: { days, typeMatch: true },
    hypothesis: `High-to-high / low-to-low turning point recurs ${days} calendar days after a confirmed pivot (±2 bars).`,
  })),
  ...SQ9_DEGREES.map((degree) => ({
    rule: sq9LevelRule({ degree, formula: 'sq9', horizonBars: 160, holdBars: 6 }),
    params: { degree, formula: 'sq9' },
    hypothesis: `Square-of-9 ${degree}° level from a confirmed pivot holds for at least 1 ATR within 6 bars.`,
  })),
  ...JENKINS_DEGREES.map((degree) => ({
    rule: sq9LevelRule({ degree, formula: 'jenkins', horizonBars: 160, holdBars: 6 }),
    params: { degree, formula: 'jenkins' },
    hypothesis: `Jenkins square-root ${degree}° level from a confirmed pivot holds for at least 1 ATR within 6 bars.`,
  })),
];

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const candleStmt = db.prepare(`SELECT t, o, h, l, c, v FROM candles_cache
  WHERE symbol = ? AND tf = ? ORDER BY t ASC`);

function loadCandles(symbol) {
  let rows = candleStmt.all(symbol, TF).map((r) => ({
    t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v || 0),
  })).filter((c) => [c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) && c.c > 0);
  // Drop duplicate timestamps if any (keep last).
  const dedup = [];
  for (const c of rows) {
    if (dedup.length && dedup[dedup.length - 1].t === c.t) dedup[dedup.length - 1] = c;
    else dedup.push(c);
  }
  rows = dedup;
  if (LIMIT_BARS > 0 && rows.length > LIMIT_BARS) rows = rows.slice(-LIMIT_BARS);
  return rows;
}

const candlesByAsset = {};
for (const sym of ASSETS) {
  const c = loadCandles(sym);
  if (c.length < MIN_BARS) {
    console.log(`[skip] ${sym}: only ${c.length} ${TF} candles (< ${MIN_BARS})`);
    continue;
  }
  candlesByAsset[sym] = c;
  console.log(`[data] ${sym}: ${c.length} bars ${new Date(c[0].t).toISOString().slice(0, 10)} .. ${new Date(c[c.length - 1].t).toISOString().slice(0, 10)}`);
}

// Pre-register every claim before running anything.
const claims = [];
for (const sym of Object.keys(candlesByAsset)) {
  for (const r of RULES) {
    const spec = {
      id: r.rule.id, family: r.rule.family, hypothesis: r.hypothesis, params: r.params,
      pivotOpts: PIVOT_OPTS, folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare,
      minSamples: PROOF_DEFAULTS.minSamples, minLift: PROOF_DEFAULTS.minLift,
      minPositiveFoldShare: PROOF_DEFAULTS.minPositiveFoldShare, trials: TRIALS,
      maxShiftBars: PROOF_DEFAULTS.maxShiftBars,
      minShiftBars: (() => { const v = r.rule.minPlaceboShiftBars; return Math.max(1, Number(typeof v === 'function' ? v(r.params) : v) || PROOF_DEFAULTS.minShiftBars); })(),
      alpha: PROOF_DEFAULTS.alpha, seed: PROOF_DEFAULTS.seed, costBps: COST_BPS, asset: sym, tf: TF,
      foldGate: 'fold hit rate > max(shifted mean, random-anchor mean); share >= minPositiveFoldShare',
    };
    const reg = preRegister(spec);
    claims.push({ asset: sym, ruleId: r.rule.id, family: r.rule.family, claimHash: reg.claimHash, spec });
  }
}
const prereg = {
  programme: 'Gann research programme - M2 first historical proof',
  engineVersion: PROOF_ENGINE_VERSION,
  protocol: {
    data: `data/alta.db candles_cache, tf=${TF}, read-only`,
    timeframe: TF,
    assets: Object.keys(candlesByAsset),
    pivotOpts: PIVOT_OPTS,
    folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare,
    controls: { shiftedDates: 'bar shifts outside rule tolerance', randomAnchors: 'same-count random pivots', trials: TRIALS, seed: PROOF_DEFAULTS.seed },
    pass: `samples >= ${PROOF_DEFAULTS.minSamples}, lift >= ${PROOF_DEFAULTS.minLift} vs BOTH controls, worst p <= ${PROOF_DEFAULTS.alpha}, fold gate >= ${PROOF_DEFAULTS.minPositiveFoldShare} (fold hit rate above max of the two control means), AND BH FDR q <= ${PROOF_DEFAULTS.alpha} across ALL tests`,
    costsBpsRoundTrip: COST_BPS,
    noPromotion: 'this run creates no bots or desks and promotes nothing',
  },
  claims,
};
fs.writeFileSync(PRE_JSON, JSON.stringify(prereg, null, 2));
console.log(`[prereg] ${claims.length} claims registered -> ${PRE_JSON}`);

const started = Date.now();
const tests = [];
let k = 0;
for (const sym of Object.keys(candlesByAsset)) {
  const candles = candlesByAsset[sym];
  for (const r of RULES) {
    k += 1;
    const t0 = Date.now();
    try {
      const res = runProof(candles, {
        rule: r.rule, params: r.params, hypothesis: r.hypothesis, pivotOpts: PIVOT_OPTS,
        folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare,
        trials: TRIALS, maxShiftBars: PROOF_DEFAULTS.maxShiftBars,
        alpha: PROOF_DEFAULTS.alpha, seed: PROOF_DEFAULTS.seed, costBps: COST_BPS,
      });
      tests.push({
        asset: sym, ruleId: r.rule.id, family: r.rule.family, claimHash: res.claimHash,
        samples: res.samples, hits: res.hits, hitRate: res.hitRate,
        shiftedMean: res.controls.shiftedDates.mean, randomAnchorsMean: res.controls.randomAnchors.mean,
        liftVsShifted: res.controls.liftVsShifted, liftVsAnchors: res.controls.liftVsAnchors,
        pValue: res.pValue, alpha: res.alpha, positiveFoldShare: res.positiveFoldShare,
        foldBaseline: res.foldBaseline,
        foldHitRates: res.folds.map((f) => (f.samples ? f.hitRate : null)),
        costs: res.costs, enginePass: res.pass, failures: res.failures,
      });
      console.log(`[test ${k}/${claims.length}] ${sym} ${r.rule.id}: samples=${res.samples} hit=${res.hitRate} liftShift=${res.controls.liftVsShifted} liftAnchor=${res.controls.liftVsAnchors} p=${res.pValue} pass=${res.pass} (${Date.now() - t0}ms)`);
    } catch (err) {
      tests.push({ asset: sym, ruleId: r.rule.id, family: r.rule.family, error: err.message });
      console.log(`[test ${k}/${claims.length}] ${sym} ${r.rule.id}: ERROR ${err.message}`);
    }
  }
}

// BH FDR across the whole family of valid tests.
const valid = tests.filter((t) => !t.error);
const bh = benjaminiHochberg(valid.map((t) => t.pValue), PROOF_DEFAULTS.alpha);
valid.forEach((t, i) => {
  t.qValue = bh[i].q;
  t.fdrReject = bh[i].reject;
  t.pass = t.enginePass === true && t.fdrReject === true;
});

// Per-rule aggregate across assets (reporting only; pass/fail stays per test + FDR).
const byRule = {};
for (const t of valid) {
  const cell = byRule[t.ruleId] || (byRule[t.ruleId] = {
    ruleId: t.ruleId, family: t.family, tests: 0, passed: 0, failed: 0,
    samples: 0, hits: 0, pValues: [], qValues: [], liftShiftSum: 0, liftAnchorSum: 0,
    netSamples: 0, netSum: 0,
  });
  cell.tests += 1;
  if (t.pass) cell.passed += 1; else cell.failed += 1;
  cell.samples += t.samples; cell.hits += t.hits;
  cell.pValues.push(t.pValue); cell.qValues.push(t.qValue);
  cell.liftShiftSum += t.liftVsShifted; cell.liftAnchorSum += t.liftVsAnchors;
  if (t.costs?.tradeable) { cell.netSamples += t.costs.samplesWithReturn; cell.netSum += t.costs.avgNetPct * t.costs.samplesWithReturn; }
}
const ruleSummary = Object.values(byRule).map((c) => ({
  ruleId: c.ruleId, family: c.family, tests: c.tests, passed: c.passed, failed: c.failed,
  samples: c.samples,
  pooledHitRate: c.samples ? +(c.hits / c.samples).toFixed(4) : null,
  avgLiftVsShifted: +(c.liftShiftSum / c.tests).toFixed(3),
  avgLiftVsAnchors: +(c.liftAnchorSum / c.tests).toFixed(3),
  minP: Math.min(...c.pValues), minQ: Math.min(...c.qValues),
  avgNetPct: c.netSamples ? +(c.netSum / c.netSamples).toFixed(4) : null,
}));

const passedTests = valid.filter((t) => t.pass);
const report = {
  programme: `Gann research programme - M2 historical proof (${TF})`,
  timeframe: TF,
  engineVersion: PROOF_ENGINE_VERSION,
  generatedAt: new Date().toISOString(),
  runtimeMs: Date.now() - started,
  protocol: prereg.protocol,
  preregistrationFile: PRE_JSON,
  counts: {
    claims: claims.length, testsRun: tests.length, validTests: valid.length,
    enginePass: valid.filter((t) => t.enginePass).length,
    passedAfterFDR: passedTests.length, failedAfterFDR: valid.length - passedTests.length,
    errors: tests.filter((t) => t.error).length,
  },
  ruleSummary,
  passedTests,
  tests,
};
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));

console.log(`\n=== SUMMARY (runtime ${((Date.now() - started) / 1000).toFixed(1)}s) ===`);
console.log(`claims ${report.counts.claims} · valid ${report.counts.validTests} · engine-pass ${report.counts.enginePass} · pass after BH FDR ${report.counts.passedAfterFDR} · failed ${report.counts.failedAfterFDR}`);
for (const r of ruleSummary) {
  console.log(`${r.ruleId.padEnd(16)} fam=${String(r.family).padEnd(12)} pass ${r.passed}/${r.tests} hit=${r.pooledHitRate} liftShift=${r.avgLiftVsShifted} liftAnchor=${r.avgLiftVsAnchors} minP=${r.minP} minQ=${r.minQ} avgNet%=${r.avgNetPct}`);
}
if (passedTests.length) {
  console.log('\nTests passing engine + BH FDR:');
  for (const t of passedTests) {
    console.log(`  ${t.asset} ${t.ruleId}: n=${t.samples} hit=${t.hitRate} liftShift=${t.liftVsShifted} liftAnchor=${t.liftVsAnchors} p=${t.pValue} q=${t.qValue} posFolds=${t.positiveFoldShare}`);
  }
} else {
  console.log('\nNo test passed the engine + BH FDR. All results are failures or nulls.');
}
console.log(`\nWrote ${OUT_JSON}`);
