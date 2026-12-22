// Causal Gann Event-Study Evaluator with Matched Placebo Controls (src/gann/proof/events.js).
// Tests whether Gann cycle/Sq9 windows align with macro/FOMC/turning-point shock reactions
// more often than matched non-event placebo dates outside the event exclusion zone.
import { detectMajorPivots } from '../../gann.js';
import { makeRng, empiricalPFromRates, benjaminiHochberg, preRegister } from '../../gann_proof_engine.js';

// Public FOMC scheduled decision dates (2024-2026 inventory, UTC midnight anchor)
export const LOCAL_FOMC_EVENT_DATES = Object.freeze([
  '2024-01-31', '2024-03-20', '2024-05-01', '2024-06-12', '2024-07-31', '2024-09-18', '2024-11-07', '2024-12-18',
  '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
]);

export function mapEventsToBarIndices(candles, eventTimestamps = []) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const out = [];
  const seen = new Set();
  for (const rawTs of eventTimestamps) {
    const ts = typeof rawTs === 'string' ? Date.parse(`${rawTs}T00:00:00Z`) : Number(rawTs);
    if (!Number.isFinite(ts)) continue;
    let lo = 0;
    let hi = candles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].t >= ts) hi = mid;
      else lo = mid + 1;
    }
    if (candles[lo].t >= ts && !seen.has(lo)) {
      seen.add(lo);
      out.push(lo);
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * Evaluates whether pre-known Gann cycle targets (projected causally from confirmed pivots
 * strictly BEFORE each event bar) hit within `±orbBars` of the event dates at a higher rate
 * than `trials` matched non-event placebo date sets.
 */
export function runGannEventStudy(candles, {
  id = 'gann_event_study',
  eventIndices = null,
  eventDates = LOCAL_FOMC_EVENT_DATES,
  cycleBars = [49, 90],
  orbBars = 1,
  maxRecentPivots = 8,
  maxMultiples = 3,
  lookback = 12,
  confirmBars = 12,
  trials = 200,
  minEvents = 8,
  minLift = 1.2,
  alpha = 0.05,
  seed = 20261222,
} = {}) {
  const spec = { id, cycleBars, orbBars, lookback, confirmBars, trials, minEvents, minLift, alpha, seed };
  const reg = preRegister(spec);
  const rawIdx = Array.isArray(eventIndices) ? eventIndices : mapEventsToBarIndices(candles, eventDates);
  const warmup = lookback + confirmBars + Math.min(...cycleBars);
  const validEvents = rawIdx.filter((idx) => idx >= warmup && idx < candles.length - orbBars);
  const confirm = Math.max(lookback, Number.isFinite(confirmBars) ? confirmBars : lookback);
  // Pre-compute local symmetric/causal pivots once; filter p.knownIdx <= causalCut per event
  const masterPivots = detectMajorPivots(candles, lookback, { confirmBars: confirm });

  const scoreIndexSet = (indices) => {
    if (!indices.length) return { samples: 0, hits: 0, hitRate: 0 };
    let hits = 0;
    for (const evIdx of indices) {
      // Strictly causal: only pivots confirmed strictly prior to (evIdx - orbBars)
      const causalCut = Math.max(0, evIdx - orbBars - 1);
      const allPivots = masterPivots.filter((p) => Number.isFinite(p.knownIdx) && p.knownIdx <= causalCut && p.idx + confirm <= causalCut);
      const pivots = maxRecentPivots > 0 ? allPivots.slice(-maxRecentPivots) : allPivots;
      let hit = false;
      for (const p of pivots) {
        for (const cyc of cycleBars) {
          for (let mult = 1; mult <= maxMultiples; mult++) {
            const targetIdx = p.idx + cyc * mult;
            if (Math.abs(targetIdx - evIdx) <= orbBars) { hit = true; break; }
          }
          if (hit) break;
        }
        if (hit) break;
      }
      if (hit) hits += 1;
    }
    return { samples: indices.length, hits, hitRate: hits / indices.length };
  };

  const obs = scoreIndexSet(validEvents);

  // Build exclusion mask around real events (±(orbBars + 2)) for clean matched placebos
  const excluded = new Set();
  for (const e of validEvents) {
    for (let d = -(orbBars + 2); d <= orbBars + 2; d++) excluded.add(e + d);
  }
  const candidatePool = [];
  for (let i = warmup; i < candles.length - orbBars; i++) {
    if (!excluded.has(i)) candidatePool.push(i);
  }

  const rng = makeRng(`${seed}:${id}:event_placebo`);
  const placeboRates = [];
  if (validEvents.length > 0 && candidatePool.length >= validEvents.length) {
    for (let t = 0; t < trials; t++) {
      const picked = [];
      const used = new Set();
      let guard = 0;
      while (picked.length < validEvents.length && guard < validEvents.length * 30) {
        const cand = candidatePool[Math.floor(rng() * candidatePool.length)];
        guard += 1;
        if (!used.has(cand)) { used.add(cand); picked.push(cand); }
      }
      if (picked.length === validEvents.length) {
        placeboRates.push(scoreIndexSet(picked).hitRate);
      }
    }
  }

  const placeboMean = placeboRates.length
    ? placeboRates.reduce((a, b) => a + b, 0) / placeboRates.length
    : 0;
  const pValue = empiricalPFromRates(obs.hitRate, placeboRates);
  const lift = placeboMean > 0 ? obs.hitRate / placeboMean : (obs.hitRate > 0 ? 99 : 0);

  const failures = [];
  if (obs.samples < minEvents) failures.push(`too few events: ${obs.samples} < ${minEvents}`);
  if (lift < minLift) failures.push(`lift vs matched placebos ${lift.toFixed(2)} < ${minLift}`);
  if (pValue > alpha) failures.push(`empirical p-value ${pValue.toFixed(4)} > ${alpha}`);

  return {
    claimId: reg.claimId,
    claimHash: reg.claimHash,
    samples: obs.samples,
    hits: obs.hits,
    hitRate: +obs.hitRate.toFixed(4),
    placeboTrials: placeboRates.length,
    placeboMean: +placeboMean.toFixed(4),
    lift: +lift.toFixed(3),
    pValue: +pValue.toFixed(5),
    alpha,
    pass: failures.length === 0,
    failures,
  };
}

export function runBatchEventStudies(studies = [], alpha = 0.05) {
  const fdr = benjaminiHochberg(studies.map((s) => s.pValue), alpha);
  return studies.map((s, idx) => ({
    ...s,
    qValue: fdr[idx].q,
    fdrReject: fdr[idx].reject,
    passWithFdr: s.pass && fdr[idx].reject,
  }));
}
