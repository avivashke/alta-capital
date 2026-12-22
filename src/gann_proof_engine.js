// Gann Proof Engine — walk-forward evaluation with random and shifted-date controls.
//
// Design rules:
//  - Every rule is pre-registered before a run. The hash covers the rule, parameters,
//    sample thresholds and control settings.
//  - Walk-forward: each fold is judged only on candles up to the fold end. A pivot is
//    known only after its confirmation bar (see detectMajorPivots in gann.js).
//  - Controls are mandatory: shifted target dates and random anchor pivots. The engine
//    uses the WORST of the control p-values (max), so passing needs to beat both.
//  - No DB, no network. Deterministic when a seed is given. Node only (uses node:crypto).

import crypto from 'node:crypto';
import { detectMajorPivots } from './gann.js';

export const PROOF_ENGINE_VERSION = 'gann-proof-1.1.0';

export const PROOF_DEFAULTS = {
  folds: 5,
  minTrainShare: 0.4,
  minSamples: 30,
  minLift: 1.15,
  minPositiveFoldShare: 0.6,
  trials: 150,
  maxShiftBars: 6,
  minShiftBars: 3,
  alpha: 0.05,
  seed: 20261221,
};

export function hashSeed(text) {
  let h = 2166136261 >>> 0;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Small deterministic PRNG (mulberry32). Same seed -> same sequence. */
export function makeRng(seed) {
  let a = (typeof seed === 'number' ? seed : hashSeed(seed)) >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** Pre-registers one claim. Returns a frozen record with a SHA-256 claim hash. */
export function preRegister(spec) {
  if (!spec || !spec.id) throw new Error('preRegister needs spec.id');
  const claimHash = crypto.createHash('sha256').update(stableStringify(spec)).digest('hex');
  return Object.freeze({
    engineVersion: PROOF_ENGINE_VERSION,
    claimId: String(spec.id),
    claimHash,
    registeredAt: new Date().toISOString(),
    spec: JSON.parse(JSON.stringify(spec)),
  });
}

/** Walk-forward fold plan: anchored. Test blocks cover the last (1 - minTrainShare) of bars. */
export function splitWalkForward(n, { folds = PROOF_DEFAULTS.folds, minTrainBars = null, minTrainShare = PROOF_DEFAULTS.minTrainShare } = {}) {
  if (!Number.isFinite(n) || n < 30) return [];
  const minTrain = Number.isFinite(minTrainBars) ? Math.max(20, Math.floor(minTrainBars)) : Math.floor(n * minTrainShare);
  if (n - minTrain < 10) return [];
  const usableFolds = Math.max(1, Math.min(Math.floor(folds), Math.floor((n - minTrain) / 10)));
  const size = Math.floor((n - minTrain) / usableFolds);
  const out = [];
  for (let f = 0; f < usableFolds; f++) {
    const testStart = minTrain + f * size;
    const testEnd = f === usableFolds - 1 ? n - 1 : testStart + size - 1;
    out.push({ fold: f + 1, trainStart: 0, trainEnd: testStart - 1, testStart, testEnd });
  }
  return out;
}

function barMsOf(candles) {
  const n = Math.min(60, candles.length - 1);
  if (n < 1) return 86400000;
  let sum = 0;
  for (let i = candles.length - n; i < candles.length; i++) sum += candles[i].t - candles[i - 1].t;
  return Math.max(1, sum / n);
}

/**
 * Random anchor pivots: same count as real pivots, random bar indices and prices,
 * same confirmation delay. Used as the permuted-anchor control.
 */
export function randomAnchorPivots(candles, rng, { lookback = 12, confirmBars = lookback } = {}) {
  const confirm = Math.max(lookback, Number.isFinite(confirmBars) ? confirmBars : lookback);
  const real = detectMajorPivots(candles, lookback, { confirmBars: confirm });
  const n = candles.length;
  const lo = lookback;
  const hi = n - 1 - confirm;
  if (hi < lo || real.length === 0) return [];
  const span = hi - lo + 1;
  const seen = new Set();
  const out = [];
  for (let k = 0; k < real.length; k++) {
    let idx = lo + Math.floor(rng() * span);
    let guard = 0;
    while (seen.has(idx) && guard < 20) { idx = lo + Math.floor(rng() * span); guard += 1; }
    seen.add(idx);
    const type = rng() < 0.5 ? 'high' : 'low';
    const bar = candles[idx];
    out.push({
      idx, t: bar.t, price: type === 'high' ? bar.h : bar.l, type,
      knownIdx: idx + confirm, knownAt: candles[idx + confirm].t, confirmBars: confirm, random: true,
    });
  }
  return out.sort((a, b) => a.idx - b.idx);
}

/**
 * Evaluates one rule on candles[0..toIdx]. Pivots are detected inside the prefix only,
 * unless pivotsOverride is given (used by the random-anchor control).
 */
export function evaluateWindow(candles, {
  rule, params = {}, pivotOpts = {}, fromIdx = 0, toIdx = candles.length - 1,
  shiftBars = 0, pivotsOverride = null, costBps = 0,
} = {}) {
  if (!rule || typeof rule.evaluate !== 'function') throw new Error('evaluateWindow needs rule.evaluate');
  const prefix = candles.slice(0, toIdx + 1);
  const lookback = pivotOpts.lookback ?? 12;
  const confirmBars = pivotOpts.confirmBars ?? lookback;
  const pivots = pivotsOverride || detectMajorPivots(prefix, lookback, { confirmBars });
  const raw = rule.evaluate({ candles: prefix, pivots, params, fromIdx, toIdx, shiftBars });
  const predictions = (raw?.predictions || []).filter((p) => (
    Number.isFinite(p.decisionIdx) && p.decisionIdx >= fromIdx && p.decisionIdx <= toIdx
    && (!Number.isFinite(p.dueIdx) || p.dueIdx <= toIdx)
  ));
  const samples = predictions.length;
  const hits = predictions.reduce((n, p) => n + (p.hit ? 1 : 0), 0);
  // Optional trade economics. A rule may attach grossReturnPct (already in the
  // strategy's own direction). Cost is a round-trip in basis points and is shown
  // for information only: it is NOT part of the hit-rate pass/fail decision.
  const returns = predictions.map((p) => p.grossReturnPct).filter((x) => Number.isFinite(x));
  const costPct = (Number(costBps) || 0) / 100;
  const grossSum = returns.reduce((s, x) => s + x, 0);
  const netSum = returns.reduce((s, x) => s + x - costPct, 0);
  return {
    samples,
    hits,
    hitRate: samples ? hits / samples : 0,
    returnSamples: returns.length,
    grossSum,
    netSum,
    predictions,
  };
}

/**
 * Anchored walk-forward. Each fold slices candles to its test end, so no fold can see
 * data after the fold. Returns pooled and per-fold results.
 */
export function walkForward(candles, {
  rule, params = {}, pivotOpts = {}, folds = PROOF_DEFAULTS.folds,
  minTrainBars = null, minTrainShare = PROOF_DEFAULTS.minTrainShare, shiftBars = 0, costBps = 0,
} = {}) {
  const plan = splitWalkForward(candles.length, { folds, minTrainBars, minTrainShare });
  const foldResults = [];
  let samples = 0;
  let hits = 0;
  let returnSamples = 0;
  let grossSum = 0;
  let netSum = 0;
  for (const f of plan) {
    const r = evaluateWindow(candles, {
      rule, params, pivotOpts, fromIdx: f.testStart, toIdx: f.testEnd, shiftBars, costBps,
    });
    foldResults.push({
      fold: f.fold, trainStart: f.trainStart, trainEnd: f.trainEnd,
      testStart: f.testStart, testEnd: f.testEnd,
      samples: r.samples, hits: r.hits, hitRate: r.hitRate,
    });
    samples += r.samples;
    hits += r.hits;
    returnSamples += r.returnSamples;
    grossSum += r.grossSum;
    netSum += r.netSum;
  }
  const tested = foldResults.filter((f) => f.samples > 0);
  return {
    samples, hits,
    hitRate: samples ? hits / samples : 0,
    returnSamples,
    avgGrossPct: returnSamples ? +(grossSum / returnSamples).toFixed(4) : null,
    avgNetPct: returnSamples ? +(netSum / returnSamples).toFixed(4) : null,
    folds: foldResults,
    testedFolds: tested.length,
  };
}

/**
 * Fold-consistency gate, version fold-gate-1.1.0 (pre-registered 2026-12-21).
 * The old gate counted a fold as positive only when its hit rate was > 0.5, which is
 * impossible for low base-rate time-cycle rules. The corrected gate counts a tested fold
 * (samples > 0) as positive when its hit rate is strictly above `baseline`, where
 * baseline = max(shifted-date control mean, random-anchor control mean) for the same run.
 */
export function foldConsistency(folds, baseline) {
  const cut = Number.isFinite(baseline) ? baseline : 0;
  const tested = (folds || []).filter((f) => f && f.samples > 0);
  const positiveFolds = tested.filter((f) => f.hitRate > cut).length;
  return {
    baseline: cut,
    testedFolds: tested.length,
    positiveFolds,
    positiveFoldShare: tested.length ? positiveFolds / tested.length : 0,
    foldAboveBaseline: (folds || []).map((f) => (f && f.samples > 0 ? f.hitRate > cut : null)),
  };
}

function summarizeRates(rates) {
  const sorted = [...rates].sort((a, b) => a - b);
  const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  return { trials: sorted.length, mean: +mean.toFixed(4), p95: +p95.toFixed(4), max: sorted.length ? +sorted[sorted.length - 1].toFixed(4) : 0 };
}

function pooledRate(list) {
  let s = 0; let h = 0;
  for (const x of list) { s += x.samples; h += x.hits; }
  return s ? h / s : 0;
}

function minShiftFor(rule, params) {
  const v = rule && rule.minPlaceboShiftBars;
  const n = typeof v === 'function' ? Number(v(params || {})) : Number(v);
  return Math.max(1, Number.isFinite(n) ? n : PROOF_DEFAULTS.minShiftBars);
}

/** Shifted-date control: target dates are moved by a random bar offset outside the rule's own tolerance. */
export function shiftedDateControl(candles, opts = {}) {
  return summarizeRates(shiftedDateRates(candles, opts));
}

/** Permuted-anchor control: real pivots are replaced by random pivots with the same count. */
export function randomAnchorControl(candles, opts = {}) {
  return summarizeRates(randomAnchorRates(candles, opts));
}

/** Empirical one-sided p-value: share of controls at or above the observed value. */
export function empiricalP(observed, summary) {
  if (!summary || !summary.trials) return 1;
  // We only keep the summary in results; callers that need exact counts use empiricalPFromRates.
  return observed > summary.max ? 1 / (summary.trials + 1) : null;
}

// Exact p-value from a list of control rates.
export function empiricalPFromRates(observed, rates) {
  if (!Array.isArray(rates) || rates.length === 0) return 1;
  const ge = rates.filter((r) => r >= observed).length;
  return (1 + ge) / (rates.length + 1);
}

/** Benjamini-Hochberg FDR correction. Returns q-values and reject flags. */
export function benjaminiHochberg(pValues, alpha = 0.05) {
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const q = new Array(m).fill(1);
  let running = 1;
  for (let rank = m; rank >= 1; rank--) {
    const { p, i } = order[rank - 1];
    running = Math.min(running, (p * m) / rank);
    q[i] = Math.min(1, running);
  }
  return pValues.map((p, i) => ({ p, q: +q[i].toFixed(6), reject: q[i] <= alpha }));
}

function controlSummaryWithP(observed, summary) {
  // Recompute p from the stored summary when possible. The exact count is carried as `ge`.
  const p = summary && typeof summary.ge === 'number'
    ? (1 + summary.ge) / (summary.trials + 1)
    : (observed > (summary?.max ?? 1) ? 1 / ((summary?.trials || 0) + 1) : null);
  return { ...summary, pValue: p == null ? null : +p.toFixed(5) };
}

function withGe(observed, rates, summary) {
  const ge = rates.filter((r) => r >= observed).length;
  return { ...summary, ge, pValue: +((1 + ge) / (rates.length + 1)).toFixed(5) };
}

export function perFoldConsistency(folds) {
  const tested = (folds || []).filter((f) => f && f.samples > 0);
  const positiveFolds = tested.filter((f) => f.hitRate > (Number.isFinite(f.foldControlBaseline) ? f.foldControlBaseline : 0)).length;
  return {
    testedFolds: tested.length,
    positiveFolds,
    positiveFoldShare: tested.length ? positiveFolds / tested.length : 0,
    foldAboveOwnBaseline: (folds || []).map((f) => (
      f && f.samples > 0
        ? f.hitRate > (Number.isFinite(f.foldControlBaseline) ? f.foldControlBaseline : 0)
        : null
    )),
  };
}

// Internal versions that also return per-fold control means so fold baselines are exact.
function shiftedDateRatesDetailed(candles, opts) {
  const rng = makeRng(`${opts.seed ?? PROOF_DEFAULTS.seed}:shifted`);
  const rates = [];
  const foldSums = [];
  const foldCounts = [];
  const maxShiftBars = opts.maxShiftBars ?? PROOF_DEFAULTS.maxShiftBars;
  const minShiftBars = minShiftFor(opts.rule, opts.params);
  for (let t = 0; t < (opts.trials ?? PROOF_DEFAULTS.trials); t++) {
    const mag = minShiftBars + Math.floor(rng() * maxShiftBars);
    const shift = rng() < 0.5 ? -mag : mag;
    const wf = walkForward(candles, { ...opts, shiftBars: shift });
    if (wf.samples > 0) rates.push(wf.hitRate);
    wf.folds.forEach((f, idx) => {
      if (f.samples > 0) {
        foldSums[idx] = (foldSums[idx] || 0) + f.hitRate;
        foldCounts[idx] = (foldCounts[idx] || 0) + 1;
      }
    });
  }
  const foldMeans = foldSums.map((s, idx) => (foldCounts[idx] ? +(s / foldCounts[idx]).toFixed(4) : 0));
  return { rates, foldMeans };
}

function shiftedDateRates(candles, opts) {
  return shiftedDateRatesDetailed(candles, opts).rates;
}

function randomAnchorRatesDetailed(candles, opts) {
  const rng = makeRng(`${opts.seed ?? PROOF_DEFAULTS.seed}:anchors`);
  const plan = splitWalkForward(candles.length, { folds: opts.folds, minTrainBars: opts.minTrainBars, minTrainShare: opts.minTrainShare });
  const lookback = opts.pivotOpts?.lookback ?? 12;
  const confirmBars = opts.pivotOpts?.confirmBars ?? lookback;
  const rates = [];
  const foldSums = new Array(plan.length).fill(0);
  const foldCounts = new Array(plan.length).fill(0);
  for (let t = 0; t < (opts.trials ?? PROOF_DEFAULTS.trials); t++) {
    const foldOut = [];
    for (let idx = 0; idx < plan.length; idx++) {
      const f = plan[idx];
      const prefix = candles.slice(0, f.testEnd + 1);
      const pivotsOverride = randomAnchorPivots(prefix, rng, { lookback, confirmBars });
      const r = evaluateWindow(candles, {
        rule: opts.rule, params: opts.params, pivotOpts: opts.pivotOpts,
        fromIdx: f.testStart, toIdx: f.testEnd, pivotsOverride,
      });
      foldOut.push(r);
      if (r.samples > 0) {
        foldSums[idx] += r.hitRate;
        foldCounts[idx] += 1;
      }
    }
    if (foldOut.reduce((n, x) => n + x.samples, 0) > 0) rates.push(pooledRate(foldOut));
  }
  const foldMeans = foldSums.map((s, idx) => (foldCounts[idx] ? +(s / foldCounts[idx]).toFixed(4) : 0));
  return { rates, foldMeans };
}

function randomAnchorRates(candles, opts) {
  return randomAnchorRatesDetailed(candles, opts).rates;
}

/**
 * Full proof run for one pre-registered claim.
 * Pass needs ALL of: enough samples, beat both controls by minLift, worst p <= alpha,
 * and enough fold consistency. Every failed condition is listed in `failures`.
 */
export function runProof(candles, {
  rule, params = {}, hypothesis = '', pivotOpts = {},
  folds = PROOF_DEFAULTS.folds, minTrainBars = null, minTrainShare = PROOF_DEFAULTS.minTrainShare,
  minSamples = PROOF_DEFAULTS.minSamples, minLift = PROOF_DEFAULTS.minLift,
  minPositiveFoldShare = PROOF_DEFAULTS.minPositiveFoldShare,
  trials = PROOF_DEFAULTS.trials, maxShiftBars = PROOF_DEFAULTS.maxShiftBars,
  alpha = PROOF_DEFAULTS.alpha, seed = PROOF_DEFAULTS.seed,
  extraControlRate = null, costBps = 0,
} = {}) {
  if (!rule || typeof rule.evaluate !== 'function' || !rule.id) throw new Error('runProof needs rule.id and rule.evaluate');
  const spec = {
    id: rule.id, family: rule.family || null, hypothesis, params,
    pivotOpts, folds, minTrainShare, minSamples, minLift, minPositiveFoldShare,
    trials, maxShiftBars, minShiftBars: minShiftFor(rule, params), alpha, seed, costBps,
    foldGate: 'fold hit rate > max(shifted mean, random-anchor mean); share >= minPositiveFoldShare',
  };
  const registration = preRegister(spec);
  const wf = walkForward(candles, { rule, params, pivotOpts, folds, minTrainBars, minTrainShare, costBps });
  const shiftsDet = shiftedDateRatesDetailed(candles, { rule, params, pivotOpts, folds, minTrainBars, minTrainShare, trials, maxShiftBars, seed });
  const anchorsDet = randomAnchorRatesDetailed(candles, { rule, params, pivotOpts, folds, minTrainBars, minTrainShare, trials, seed });
  const shifts = shiftsDet.rates;
  const anchors = anchorsDet.rates;
  const shifted = withGe(wf.hitRate, shifts, summarizeRates(shifts));
  const randomAnchors = withGe(wf.hitRate, anchors, summarizeRates(anchors));
  const enrichedFolds = wf.folds.map((f, idx) => {
    const sMean = shiftsDet.foldMeans[idx] ?? shifted.mean ?? 0;
    const aMean = anchorsDet.foldMeans[idx] ?? randomAnchors.mean ?? 0;
    const base = +Math.max(sMean, aMean).toFixed(4);
    return {
      ...f,
      shiftedControlMean: sMean,
      anchorControlMean: aMean,
      foldControlBaseline: base,
      aboveFoldBaseline: f.samples > 0 ? f.hitRate > base : null,
    };
  });
  const perFoldGate = perFoldConsistency(enrichedFolds);
  const pWorst = Math.max(shifted.pValue ?? 1, randomAnchors.pValue ?? 1, extraControlRate ? empiricalPFromRates(wf.hitRate, extraControlRate) : 0);
  // A control mean of 0 with a positive observed rate is the strongest result, not a failure.
  const safeLift = (obs, mean) => (mean > 0 ? obs / mean : (obs > 0 ? 99 : 0));
  const liftShifted = safeLift(wf.hitRate, shifted.mean);
  const liftAnchors = safeLift(wf.hitRate, randomAnchors.mean);
  // Corrected fold gate: a fold is positive when it beats the stricter control mean.
  const foldGate = foldConsistency(wf.folds, Math.max(shifted.mean ?? 0, randomAnchors.mean ?? 0));

  const failures = [];
  if (wf.samples < minSamples) failures.push(`too few samples: ${wf.samples} < ${minSamples}`);
  if (wf.samples === 0) failures.push('no predictions resolved in the test folds');
  if (liftShifted < minLift) failures.push(`lift vs shifted dates ${liftShifted.toFixed(2)} < ${minLift}`);
  if (liftAnchors < minLift) failures.push(`lift vs random anchors ${liftAnchors.toFixed(2)} < ${minLift}`);
  if (pWorst > alpha) failures.push(`worst control p-value ${pWorst.toFixed(4)} > ${alpha}`);
  if (foldGate.positiveFoldShare < minPositiveFoldShare) failures.push(`positive fold share ${foldGate.positiveFoldShare.toFixed(2)} < ${minPositiveFoldShare}`);

  return {
    engineVersion: PROOF_ENGINE_VERSION,
    claimId: registration.claimId,
    claimHash: registration.claimHash,
    registeredAt: registration.registeredAt,
    spec,
    samples: wf.samples,
    hits: wf.hits,
    hitRate: +wf.hitRate.toFixed(4),
    folds: enrichedFolds,
    positiveFoldShare: +foldGate.positiveFoldShare.toFixed(3),
    perFoldPositiveShare: +perFoldGate.positiveFoldShare.toFixed(3),
    foldBaseline: +foldGate.baseline.toFixed(4),
    foldPositiveCount: foldGate.positiveFolds,
    foldTestedCount: foldGate.testedFolds,
    controls: {
      shiftedDates: shifted,
      randomAnchors,
      liftVsShifted: +liftShifted.toFixed(3),
      liftVsAnchors: +liftAnchors.toFixed(3),
    },
    costs: {
      roundTripBps: Number(costBps) || 0,
      tradeable: wf.returnSamples > 0,
      samplesWithReturn: wf.returnSamples,
      avgGrossPct: wf.avgGrossPct,
      avgNetPct: wf.avgNetPct,
      note: wf.returnSamples > 0
        ? 'net = gross minus round-trip cost; shown for information, not a pass criterion'
        : 'rule has no trade return; hit-rate timing test only, costs do not apply',
    },
    pValue: +pWorst.toFixed(5),
    alpha,
    pass: failures.length === 0,
    failures,
  };
}

export const __internal = { barMsOf, controlSummaryWithP, empiricalP, shiftedDateRates, randomAnchorRates };
