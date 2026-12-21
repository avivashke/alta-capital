// Tests for the first Gann proof-engine step:
//   - causal pivot detection (no lookahead)
//   - source/claim labels on existing Gann rules
//   - walk-forward engine with shifted-date and random-anchor controls
//   - planted-cycle pass and random-walk failure
// Run: DB_MODE=local node --no-warnings scripts/test_gann_proof_engine.mjs

import { detectMajorPivots } from '../src/gann.js';
import { GANN_LAB_CONFIGS, GANN_CLAIM_SOURCES, GANN_CLAIM_LEVELS, runGannLab, labelGannConfig } from '../src/gann_lab.js';
import {
  runProof, walkForward, evaluateWindow, splitWalkForward, makeRng,
  benjaminiHochberg, preRegister, randomAnchorPivots, PROOF_DEFAULTS, foldConsistency,
} from '../src/gann_proof_engine.js';
import { timeCycleRule, sq9LevelRule } from '../src/gann_proof_rules.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}

const DAY = 86400000;

// Deterministic triangle wave: highs/lows every `period / 2` bars, full cycle every `period`.
function triangleCandles({ bars = 800, period = 30, low = 100, high = 120, t0 = Date.UTC(2020, 0, 1) } = {}) {
  const out = [];
  let prev = low;
  for (let i = 0; i < bars; i++) {
    const ph = (i % period) / period;
    const v = ph < 0.5 ? low + (high - low) * (ph / 0.5) : high - (high - low) * ((ph - 0.5) / 0.5);
    out.push({ t: t0 + i * DAY, o: prev, h: v + 0.2, l: v - 0.2, c: v, v: 1000 });
    prev = v;
  }
  return out;
}

// Deterministic seeded random walk (no planted cycle).
function randomWalkCandles({ bars = 1000, seed = 42, t0 = Date.UTC(2020, 0, 1) } = {}) {
  const rng = makeRng(seed);
  const out = [];
  let price = 100;
  for (let i = 0; i < bars; i++) {
    const o = price;
    const drift = (rng() - 0.5) * 2.2;
    const c = Math.max(5, o + drift + Math.sin(i / 7.3) * 0.15);
    const hi = Math.max(o, c) + rng() * 0.8;
    const lo = Math.min(o, c) - rng() * 0.8;
    out.push({ t: t0 + i * DAY, o, h: hi, l: lo, c, v: 1000 });
    price = c;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Pivot lookahead fix
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 300, period: 30 });
  const confirm = 4;
  const pivots = detectMajorPivots(candles, 3, { confirmBars: confirm });
  assert(pivots.length > 10, `pivot detector finds pivots (${pivots.length})`);
  assert(pivots.every((p) => p.knownIdx === p.idx + confirm), 'every pivot knownIdx = idx + confirmBars');
  assert(pivots.every((p) => p.knownAt === candles[p.knownIdx].t), 'every pivot knownAt = confirmation bar time');
  assert(pivots.every((p) => p.knownIdx <= candles.length - 1), 'no pivot is confirmed beyond the data');
  assert(pivots.every((p) => p.idx <= candles.length - 1 - confirm), 'no pivot is detected inside the confirmation gap');

  // Truncating the series must not change any pivot already confirmed before the cut.
  const cut = 181;
  const truncated = detectMajorPivots(candles.slice(0, cut), 3, { confirmBars: confirm });
  const fullKnown = pivots.filter((p) => p.knownIdx < cut);
  const key = (p) => `${p.idx}|${p.t}|${p.type}|${p.price}|${p.knownIdx}`;
  assert(JSON.stringify(truncated.map(key)) === JSON.stringify(fullKnown.map(key)),
    'confirmed pivots are identical on truncated data (no future knowledge)');

  // Default call signature stays compatible.
  const legacy = detectMajorPivots(candles, 3);
  assert(legacy.length > 0 && legacy.every((p) => Number.isFinite(p.knownIdx)), '2-argument call remains compatible and causal');
}

// ---------------------------------------------------------------------------
// 2. Source and claim labels on existing Gann rules
// ---------------------------------------------------------------------------
{
  assert(GANN_LAB_CONFIGS.length >= 47, `existing rule catalogue loaded (${GANN_LAB_CONFIGS.length} rules)`);
  const validSources = new Set(Object.keys(GANN_CLAIM_SOURCES));
  const validLevels = new Set(Object.keys(GANN_CLAIM_LEVELS));
  const missing = GANN_LAB_CONFIGS.filter((c) => !c.sourceId || !c.source || !c.sourceRef || !c.claimLevel || !c.claim
    || !validSources.has(c.sourceId) || !validLevels.has(c.claimLevel));
  assert(missing.length === 0, `every rule has source, sourceRef, claimLevel and claim (missing: ${missing.map((c) => c.id).join(',') || 'none'})`);
  const levels = new Set(GANN_LAB_CONFIGS.map((c) => c.claimLevel));
  assert(levels.has('primary') && levels.has('interpretation'), 'rules separate primary sources from later interpretations');
  assert(GANN_CLAIM_CONFIG_CHECKS(), 'key rules map to the right source and claim level (sq9/cycle=primary, Jenkins=S1 interpretation, orb/225=interpretation)');
  function GANN_CLAIM_CONFIG_CHECKS() {
    const byId = Object.fromEntries(GANN_LAB_CONFIGS.map((c) => [c.id, c]));
    return byId.sq9_90.claimLevel === 'primary' && byId.cycle_90.claimLevel === 'primary'
      && byId.jenkins_sqrt_45.sourceId === 'S1' && byId.jenkins_sqrt_45.claimLevel === 'interpretation'
      && byId.cycle_30_orb.claimLevel === 'interpretation' && byId.cycle_225.claimLevel === 'interpretation'
      && byId.cycle_225.sourceId === 'S7';
  }
  assert(labelGannConfig({ id: 'custom_x', family: 'mystery', rule: 'r' }).sourceId === 'ALTA', 'unknown rule is labelled as Alta hypothesis');
}

// ---------------------------------------------------------------------------
// 3. Walk-forward plan and no lookahead inside a fold
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 600, period: 30 });
  const rule = timeCycleRule({ days: 30, typeMatch: true });
  const plan = splitWalkForward(candles.length, { folds: 5, minTrainShare: 0.4 });
  assert(plan.length === 5, `walk-forward builds 5 folds (${plan.length})`);
  assert(plan[0].testStart === Math.floor(600 * 0.4) && plan[4].testEnd === 599, 'test blocks cover the tail of the series');
  assert(plan.every((f, i) => i === 0 || f.testStart === plan[i - 1].testEnd + 1), 'test blocks are contiguous and non-overlapping');
  assert(plan.every((f) => f.trainEnd === f.testStart - 1), 'each fold trains only on data before its test block');

  const wf = walkForward(candles, { rule, pivotOpts: { lookback: 3, confirmBars: 3 }, folds: 5 });
  assert(wf.samples > 20, `walk-forward resolves predictions (${wf.samples})`);
  assert(wf.folds.every((f) => f.samples === 0 || f.hitRate > 0), 'fold results are present');
  assert(wf.samples === wf.folds.reduce((n, f) => n + f.samples, 0), 'pooled samples equal sum of folds');

  // Evaluate one fold directly and inspect every prediction for causality.
  const f0 = plan[0];
  const res = evaluateWindow(candles, { rule, pivotOpts: { lookback: 3, confirmBars: 3 }, fromIdx: f0.testStart, toIdx: f0.testEnd });
  assert(res.predictions.every((p) => p.decisionIdx >= f0.testStart && p.decisionIdx <= f0.testEnd), 'predictions decide only inside the test block');
  assert(res.predictions.every((p) => p.dueIdx <= f0.testEnd), 'predictions are resolved inside the test block');
  assert(res.predictions.every((p) => p.decisionIdx >= p.anchorKnownIdx), 'no prediction is made before its anchor pivot is confirmed');

  // Truncating the future beyond the fold must not change the fold result.
  const truncatedCandles = candles.slice(0, f0.testEnd + 1);
  const truncated = evaluateWindow(truncatedCandles, { rule, pivotOpts: { lookback: 3, confirmBars: 3 }, fromIdx: f0.testStart, toIdx: f0.testEnd });
  assert(truncated.samples === res.samples && truncated.hits === res.hits, 'fold result does not change when future bars are removed');
}

// ---------------------------------------------------------------------------
// 4. Causality of the price rule (Sq9)
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 500, period: 24 });
  const rule = sq9LevelRule({ degree: 90, horizonBars: 60 });
  const res = evaluateWindow(candles, { rule, pivotOpts: { lookback: 3, confirmBars: 3 }, fromIdx: 100, toIdx: 480 });
  assert(res.predictions.every((p) => p.decisionIdx > p.anchorKnownIdx), 'Sq9 tests start only after the anchor is confirmed');
  assert(res.predictions.every((p) => p.dueIdx <= 480), 'Sq9 predictions resolve inside the window');
}

// ---------------------------------------------------------------------------
// 4b. Fast time-window lookup equals the brute-force scan (semantic equivalence)
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 900, period: 47 });
  const pivots = detectMajorPivots(candles, 3, { confirmBars: 3 });
  const rule = timeCycleRule({ days: 30, typeMatch: true });
  const got = rule.evaluate({ candles, pivots, params: { days: 30, typeMatch: true }, fromIdx: 100, toIdx: 880 }).predictions;
  // Brute-force reference: scan every pivot for every target.
  const DAY = 86400000;
  const ms = DAY;
  const tol = 2 * ms;
  const lastT = candles[880].t;
  const ref = [];
  const seen = new Set();
  for (const p of pivots) {
    if (p.idx > 880) continue;
    const knownT = p.knownAt;
    for (let k = 1; k <= 40; k++) {
      const target = p.t + k * 30 * DAY;
      if (target > lastT) break;
      if (target < knownT) continue;
      let di = -1;
      for (let i = 0; i <= 880; i++) if (candles[i].t >= target) { di = i; break; }
      if (di < 100 || di > 880) continue;
      if (target + tol + 4 * ms > lastT) continue;
      const near = pivots.find((q) => q.idx > p.idx && Math.abs(q.t - target) <= tol && q.type === p.type && q.knownIdx <= 880);
      const key = `${p.idx}:${Math.round(target)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ref.push({ decisionIdx: di, dueIdx: Math.min(880, di + 2 + 3 + 1), anchorIdx: p.idx, target, hit: !!near });
    }
  }
  assert(got.length === ref.length && got.length > 50, `time-cycle window lookup returns the same prediction count as brute force (${got.length} vs ${ref.length})`);
  const same = got.length === ref.length && got.every((g, i) => g.decisionIdx === ref[i].decisionIdx && g.anchorIdx === ref[i].anchorIdx && g.hit === ref[i].hit && Math.round(g.target) === Math.round(ref[i].target));
  assert(same, 'time-cycle window lookup matches brute force prediction by prediction');
}

// ---------------------------------------------------------------------------
// 5. Random and shifted-date controls: seeded, reproducible, real
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 700, period: 30 });
  const rule = timeCycleRule({ days: 30, typeMatch: true });
  const opts = {
    rule, pivotOpts: { lookback: 3, confirmBars: 3 }, folds: 4,
    trials: 60, maxShiftBars: 6, seed: 1234,
  };
  const a = runProof(candles, opts);
  const b = runProof(candles, opts);
  assert(a.claimHash === b.claimHash, 'pre-registration hash is stable for the same claim');
  assert(a.hitRate === b.hitRate && a.pValue === b.pValue, 'controls are reproducible with the same seed');
  assert(a.controls.shiftedDates.trials === 60 && a.controls.randomAnchors.trials === 60, 'both controls ran the requested trials');
  assert(a.controls.shiftedDates.mean < a.hitRate, 'shifted dates score below the planted cycle');
  assert(a.controls.randomAnchors.mean < a.hitRate, 'random anchors score below the planted cycle');
  assert(a.pass === true && a.failures.length === 0, `planted 30-bar cycle passes the proof engine (hitRate ${a.hitRate}, p ${a.pValue}, liftShift ${a.controls.liftVsShifted})`);

  // Shifted dates change the hash (claim is different).
  const c = runProof(candles, { ...opts, seed: 9999 });
  assert(c.claimHash !== a.claimHash, 'a different seed is a different pre-registered claim');
  assert(c.pass === true, 'planted cycle still passes with a different control seed');

  // Random anchor pivots have the same count as real pivots and stay causal.
  const rng = makeRng(7);
  const real = detectMajorPivots(candles, 3, { confirmBars: 3 });
  const fake = randomAnchorPivots(candles, rng, { lookback: 3, confirmBars: 3 });
  assert(fake.length === real.length, 'random-anchor control keeps the same anchor count');
  assert(fake.every((p) => p.knownIdx === p.idx + 3 && p.knownIdx < candles.length), 'random anchors are causal');
  const fake2 = randomAnchorPivots(candles, makeRng(7), { lookback: 3, confirmBars: 3 });
  assert(JSON.stringify(fake.map((p) => p.idx)) === JSON.stringify(fake2.map((p) => p.idx)), 'random anchors are seeded');
}

// ---------------------------------------------------------------------------
// 6. Failure case: random walk must not pass
// ---------------------------------------------------------------------------
{
  const rw = randomWalkCandles({ bars: 1200, seed: 42 });
  const rule = timeCycleRule({ days: 30, typeMatch: false });
  const res = runProof(rw, {
    rule, hypothesis: 'time cycle 30d on a random walk (negative control)',
    pivotOpts: { lookback: 3, confirmBars: 3 }, folds: 5, trials: 80, maxShiftBars: 6, seed: 20261221,
  });
  console.log(`  random walk result: samples ${res.samples}, hitRate ${res.hitRate}, liftShift ${res.controls.liftVsShifted}, p ${res.pValue}, pass ${res.pass}`);
  console.log(`  failures: ${res.failures.join('; ') || 'none'}`);
  assert(res.pass === false, 'random walk does not pass the proof engine');
  assert(res.failures.length > 0, 'failed random-walk run lists its failure reasons');

  const rwRule = sq9LevelRule({ degree: 90 });
  const rwSq9 = runProof(rw, {
    rule: rwRule, pivotOpts: { lookback: 3, confirmBars: 3 }, folds: 5, trials: 60, seed: 20261221,
  });
  console.log(`  random walk Sq9 result: samples ${rwSq9.samples}, hitRate ${rwSq9.hitRate}, liftAnchor ${rwSq9.controls.liftVsAnchors}, p ${rwSq9.pValue}, pass ${rwSq9.pass}`);
  assert(rwSq9.pass === false, 'Sq9 on a random walk does not pass the proof engine');
}

// ---------------------------------------------------------------------------
// 7. Multiple-testing correction
// ---------------------------------------------------------------------------
{
  const out = benjaminiHochberg([0.001, 0.01, 0.04, 0.2], 0.05);
  assert(Math.abs(out[0].q - 0.004) < 1e-9 && out[0].reject === true, 'BH q-value for p=0.001 (m=4) is 0.004');
  assert(out[1].reject === true && out[2].reject === false && out[3].reject === false, 'BH rejects only the first two at alpha 0.05');
}

// ---------------------------------------------------------------------------
// 8. Existing lab still runs, uses causal pivots, and labels each row
// ---------------------------------------------------------------------------
{
  const candles = triangleCandles({ bars: 420, period: 30 });
  const lab = runGannLab(candles, { lookback: 4 });
  assert(lab.ok === true && lab.rows.length === GANN_LAB_CONFIGS.length, `existing lab still runs (${lab.rows.length} rows)`);
  assert(lab.rows.every((r) => r.sourceId && r.claimLevel && r.claim), 'lab output rows carry source and claim labels');
  assert(Array.isArray(lab.pivots) || typeof lab.pivots === 'number', 'lab pivot summary unchanged in shape');
}

// ---------------------------------------------------------------------------
// 9. Defaults
// ---------------------------------------------------------------------------
{
  assert(PROOF_DEFAULTS.trials >= 100 && PROOF_DEFAULTS.alpha === 0.05, 'proof defaults: >=100 control trials, alpha 0.05');
  const reg = preRegister({ id: 'x', params: { b: 2, a: 1 } });
  assert(reg.claimHash === preRegister({ id: 'x', params: { a: 1, b: 2 } }).claimHash, 'pre-registration hash ignores key order');
}

// ---------------------------------------------------------------------------
// 10. Corrected fold-consistency gate (fold-gate-1.1.0, pre-registered 2026-12-21)
// ---------------------------------------------------------------------------
{
  const mk = (rates) => rates.map((r) => (r == null ? { samples: 0, hitRate: 0 } : { samples: 100, hitRate: r }));
  // Low base-rate time-cycle folds: 0.12, 0.14, 0.09, 0.10 against baseline 0.10 -> 2 of 4? 0.12,0.14 only, 0.10 is not strictly above.
  const low = foldConsistency(mk([0.12, 0.14, 0.09, 0.10]), 0.10);
  assert(low.testedFolds === 4 && low.positiveFolds === 2 && low.positiveFoldShare === 0.5, 'low hit rates above the control baseline count as positive folds (old >0.5 rule gave 0)');
  const a = foldConsistency(mk([0.12, 0.14, 0.11, 0.15]), 0.10);
  assert(a.positiveFoldShare === 1 && a.positiveFolds === 4, 'all folds above the control baseline give share 1.0');
  const b = foldConsistency(mk([0.12, 0.14, 0.10, 0.08]), 0.10);
  assert(b.positiveFolds === 2 && b.positiveFoldShare === 0.5 && b.foldAboveBaseline[2] === false, 'fold equal to the baseline is not positive (strict >)');
  const c = foldConsistency(mk([0.09, null, 0.08, 0.10]), 0.10);
  assert(c.testedFolds === 3 && c.positiveFolds === 0 && c.positiveFoldShare === 0 && c.foldAboveBaseline[1] === null, 'folds with no samples are ignored and stay null in the per-fold flags');
  const empty = foldConsistency([], 0.1);
  assert(empty.testedFolds === 0 && empty.positiveFoldShare === 0, 'no tested folds gives share 0');
  const baseCheck = foldConsistency(mk([0.16, 0.14, 0.13, 0.12, 0.11]), 0.12);
  assert(baseCheck.positiveFolds === 3 && baseCheck.positiveFoldShare === 0.6, 'share 0.6 meets the unchanged gate threshold');

  // runProof uses the stricter control mean as the fold baseline.
  const candles = triangleCandles({ bars: 700, period: 30 });
  const rule = timeCycleRule({ days: 30, typeMatch: true });
  const res = runProof(candles, { rule, pivotOpts: { lookback: 3, confirmBars: 3 }, folds: 4, trials: 40, seed: 1234 });
  const expectBase = Math.max(res.controls.shiftedDates.mean, res.controls.randomAnchors.mean);
  assert(Math.abs(res.foldBaseline - expectBase) < 1e-6, `runProof fold baseline equals the stricter control mean (${res.foldBaseline})`);
  const tested = res.folds.filter((f) => f.samples > 0);
  const recomputed = tested.length ? tested.filter((f) => f.hitRate > expectBase).length / tested.length : 0;
  assert(Math.abs(res.positiveFoldShare - Math.round(recomputed * 1000) / 1000) < 1e-9 && res.pass === true, 'runProof reports the corrected fold share and the planted cycle still passes');
}

console.log(`\nGann proof engine checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
