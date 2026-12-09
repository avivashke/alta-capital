// Statistical hardening: walk-forward folds, Monte Carlo bootstrap, parameter sensitivity,
// and a single 0-100 robustness score used by the promotion gates.

import { runBacktest, evaluate } from './backtest.js';
import { PROOF_MIN_FOLDS, PROOF_MIN_BARS, proofMinBarsFor } from './config.js';
import { STRATEGIES } from './strategies.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Deterministic PRNG: a proof must give the same verdict when it is re-run, so
// Monte Carlo resampling is seeded from the trade sequence instead of Math.random.
function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Deterministic re-training candidates for one walk-forward fold: instead of
 * random mutations (which made fold pass-rates jitter between identical runs),
 * each candidate nudges one parameter by a fixed fraction of its range.
 */
function foldCandidates(strategyId, params, count) {
  const space = STRATEGIES[strategyId]?.space || {};
  const keys = Object.keys(space);
  const out = [params];
  if (!keys.length) return out;
  for (let i = 0; i < count; i++) {
    const p = { ...params };
    for (let step = 0; step < keys.length; step++) {
      const key = keys[(i + step) % keys.length];
      const spec = space[key];
      if (!spec) continue;
      if (spec.type === 'bool') {
        p[key] = step === 0 ? !p[key] : p[key];
        continue;
      }
      const dir = (i + step) % 2 === 0 ? 1 : -1;
      const magnitude = 0.06 * (1 + Math.floor((i + step) / keys.length));
      const base = Number(p[key]);
      const v = clamp((Number.isFinite(base) ? base : spec.min) + dir * (spec.max - spec.min) * magnitude, spec.min, spec.max);
      p[key] = spec.type === 'int' ? Math.round(v) : +v.toFixed(2);
    }
    out.push(p);
  }
  return out;
}

function stdev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
}

/**
 * Anchored walk-forward: each fold retrains on history up to the fold start,
 * then trades the unseen slice. Returns per-fold results + consistency.
 */
export function walkForward({ candles, strategyId, params, cfg, folds = 4, retrainSamples = 4, gapBars = 20 }) {
  const n = candles.length;
  const warmup = Math.min(220, Math.floor(n * 0.2));
  const usable = n - warmup;
  const foldSize = Math.floor(usable / folds);
  // A gap between the training bars and the tested bars. Without it the last
  // training bar is the bar before the first test bar, and a filter chosen on one
  // tick can still look like it predicted the next.
  if (!params || foldSize < 50) {
    return {
      folds: [], consistency: 0, positiveFolds: 0, totalFolds: 0,
      avgReturn: 0, worstReturn: 0, dispersion: 0,
      note: 'נתונים קצרים מדי ל-walk-forward (צריך יותר נרות)',
    };
  }
  const results = [];
  for (let f = 0; f < folds; f++) {
    const testStart = warmup + f * foldSize;
    const testEnd = f === folds - 1 ? n : testStart + foldSize;
    const gap = Math.max(0, Math.min(Number(gapBars) || 0, Math.max(0, testStart - 2)));
    const train = candles.slice(0, Math.max(1, testStart - gap));
    const test = candles.slice(Math.max(0, testStart - warmup), testEnd);
    let bestParams = params;
    let bestScore = -Infinity;
    const candidates = foldCandidates(strategyId, params, retrainSamples);
    for (const candidate of candidates) {
      const ev = evaluate(train, strategyId, candidate, cfg);
      const sc = (ev.full?.returnPct ?? -1e9) + (ev.full?.profitFactor ?? 0) * 2 - (ev.full?.maxDrawdownPct ?? 0) * 0.4;
      if (sc > bestScore) {
        bestScore = sc;
        bestParams = candidate;
      }
    }
    // `startIdx: warmup` guarantees the traded slice begins exactly at the fold's
    // test start: the earlier bars in the slice are indicator warm-up only, so the
    // fold never trades a bar it was trained on (no in-sample leakage).
    const res = runBacktest(test, strategyId, bestParams, { ...cfg, startIdx: warmup });
    results.push({
      fold: f + 1,
      from: candles[testStart]?.t || null,
      to: candles[testEnd - 1]?.t || null,
      returnPct: res.metrics.returnPct,
      trades: res.metrics.trades,
      profitFactor: res.metrics.profitFactor,
      maxDrawdownPct: res.metrics.maxDrawdownPct,
    });
  }
  const returns = results.map((r) => r.returnPct);
  const positiveFolds = results.filter((r) => r.returnPct > 0).length;
  return {
    folds: results,
    consistency: +(positiveFolds / results.length).toFixed(2),
    positiveFolds,
    totalFolds: results.length,
    avgReturn: +(returns.reduce((a, b) => a + b, 0) / returns.length).toFixed(2),
    worstReturn: +Math.min(...returns).toFixed(2),
    dispersion: +stdev(returns).toFixed(2),
  };
}

/** Bootstrap the trade sequence to see how much of the result is luck. */
export function monteCarlo(trades, { iterations = 700, ruinDD = 35 } = {}) {
  if (!trades || trades.length < 5) {
    return { available: false, note: 'פחות מ־5 עסקאות — אין בסיס סטטיסטי ל-Monte Carlo' };
  }
  const pcts = trades.map((t) => t.pnlPct);
  const returns = [];
  const dds = [];
  const rand = seededRandom(pcts.length * 2654435761 + Math.round(pcts.reduce((s, v) => s + v * 100, 0)));
  for (let i = 0; i < iterations; i++) {
    let equity = 100;
    let peak = 100;
    let dd = 0;
    for (let k = 0; k < pcts.length; k++) {
      equity *= 1 + pcts[Math.floor(rand() * pcts.length)] / 100;
      if (equity > peak) peak = equity;
      const cur = ((peak - equity) / peak) * 100;
      if (cur > dd) dd = cur;
    }
    returns.push(equity - 100);
    dds.push(dd);
  }
  returns.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
  return {
    available: true,
    iterations,
    p05: +q(returns, 0.05).toFixed(2),
    p50: +q(returns, 0.5).toFixed(2),
    p95: +q(returns, 0.95).toFixed(2),
    ddP95: +q(dds, 0.95).toFixed(2),
    probProfit: +(returns.filter((r) => r > 0).length / returns.length).toFixed(2),
    ruinProb: +(dds.filter((d) => d > ruinDD).length / dds.length).toFixed(2),
    histogram: buildHistogram(returns, 18),
  };
}

function buildHistogram(values, bins) {
  if (!values.length) return [];
  const min = values[0];
  const max = values[values.length - 1];
  const width = (max - min) / bins || 1;
  const out = new Array(bins).fill(0);
  for (const v of values) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((v - min) / width)));
    out[idx]++;
  }
  return out.map((count, i) => ({ from: +(min + i * width).toFixed(2), to: +(min + (i + 1) * width).toFixed(2), count }));
}

/** Nudge every parameter by ±15% and measure how fragile the result is. */
export function parameterSensitivity({ candles, strategyId, params, cfg }) {
  const space = STRATEGIES[strategyId]?.space;
  if (!space || !params) return { available: false, sensitivity: 1, samples: [], note: 'אין פרמטרים לבדיקה' };
  const base = runBacktest(candles, strategyId, params, cfg);
  const samples = [];
  for (const [key, spec] of Object.entries(space)) {
    for (const factor of [0.85, 1.15]) {
      const p = { ...params };
      if (spec.type === 'int') {
        p[key] = Math.max(spec.min, Math.min(spec.max, Math.round((params[key] || spec.min) * factor)));
      } else if (spec.type === 'float') {
        p[key] = Math.max(spec.min, Math.min(spec.max, +((params[key] || spec.min) * factor).toFixed(2)));
      } else {
        p[key] = !params[key];
      }
      const res = runBacktest(candles, strategyId, p, cfg);
      samples.push({ key, factor, returnPct: res.metrics.returnPct, profitFactor: res.metrics.profitFactor, trades: res.metrics.trades });
    }
  }
  const returns = samples.map((s) => s.returnPct);
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const sd = stdev(returns);
  return {
    available: true,
    baseReturn: base.metrics.returnPct,
    mean: +mean.toFixed(2),
    sd: +sd.toFixed(2),
    sensitivity: +clamp(sd / (Math.abs(base.metrics.returnPct) + 1), 0, 3).toFixed(2),
    brokenSamples: samples.filter((s) => s.trades < 3).length,
    samples,
  };
}

/** 0-100: how much of the edge survives folds, resampling and parameter noise. */
export function robustnessScore({ isMetrics, oosMetrics, walkForward: wf, monteCarlo: mc, sensitivity }) {
  const oosRatio = isMetrics && oosMetrics
    ? clamp(oosMetrics.returnPct / Math.max(Math.abs(isMetrics.returnPct), 1), -0.5, 1.2)
    : 0;
  const consistency = wf?.consistency ?? 0;
  const mcProb = mc?.available ? mc.probProfit : 0;
  const sens = 1 - clamp(sensitivity?.sensitivity ?? 1, 0, 1);
  const ddOk = oosMetrics ? clamp(1 - oosMetrics.maxDrawdownPct / 40, 0, 1) : 0;
  const raw = 100 * (
    0.28 * clamp(consistency, 0, 1) +
    0.26 * mcProb +
    0.18 * clamp(oosRatio, 0, 1) +
    0.16 * sens +
    0.12 * ddOk
  );
  return Math.round(clamp(raw, 0, 100));
}

export function assessStrategy({ candles, strategyId, params, cfg, isMetrics = null, oosMetrics = null, folds = 4, mcIterations = 700 }) {
  const wf = walkForward({ candles, strategyId, params, cfg, folds });
  const base = runBacktest(candles, strategyId, params, cfg);
  const mc = monteCarlo(base.trades, { iterations: mcIterations });
  const sens = parameterSensitivity({ candles, strategyId, params, cfg });
  const robustness = robustnessScore({ isMetrics, oosMetrics, walkForward: wf, monteCarlo: mc, sensitivity: sens });
  return {
    robustness,
    walkForward: wf,
    monteCarlo: mc,
    sensitivity: sens,
    trades: base.trades.length,
    assessedAt: Date.now(),
  };
}

/** How many walk-forward folds a history deserves: one fold per ~250 usable bars. */
export function foldsForHistory(bars) {
  const warmup = Math.min(220, Math.floor(bars * 0.2));
  return clamp(Math.floor((bars - warmup) / 250), 4, 14);
}

/**
 * Deep profitability proof — the gate behind every published version, dry-run and
 * live paper bot.
 *
 * It is deliberately expensive and broad: the ENTIRE available history is split
 * into as many anchored walk-forward folds as the data supports (up to 14), each
 * fold retrains on its past and then trades a slice it has never seen, and every
 * trade is bootstrapped thousands of times. The verdict reports the evidence it
 * used (bars, date window, years, per-fold results) so a verdict can never again
 * hide behind "it ran fast": a thin history fails on bars, a regime-dependent
 * edge fails on fold consistency, and a lucky sequence fails on Monte Carlo.
 */
export function deepProof({
  candles,
  strategyId,
  params,
  cfg = {},
  minBars = null,
  tf = null,
  symbol = null,
  folds = null,
  mcIterations = 2000,
  minPositiveFoldRatio = 0.6,
  minTradesPerFold = null,
}) {
  const n = Array.isArray(candles) ? candles.length : 0;
  const requiredBars = minBars ?? (tf ? proofMinBarsFor(symbol, tf) : 0) ?? 0;
  const base = n ? runBacktest(candles, strategyId, params, cfg) : { trades: [], metrics: { trades: 0, returnPct: 0, profitFactor: 0, maxDrawdownPct: 0 } };
  const foldCount = Math.max(1, Math.min(folds || foldsForHistory(n), foldsForHistory(n)));
  const wf = walkForward({ candles, strategyId, params, cfg, folds: foldCount });
  const mc = monteCarlo(base.trades, { iterations: mcIterations });
  const from = n ? candles[0].t : null;
  const to = n ? candles[n - 1].t : null;
  const years = from && to ? +((to - from) / (365.25 * 86400 * 1000)).toFixed(1) : 0;
  const foldTrades = wf.folds.reduce((s, f) => s + (f.trades || 0), 0);
  const avgTradesPerFold = wf.folds.length ? +(foldTrades / wf.folds.length).toFixed(1) : 0;

  // Trade-count thresholds scale with the history: a weekly strategy that trades
  // ten times in eleven years is normal, while a 4h strategy needs dozens of trades.
  const requiredTrades = clamp(Math.round(n / 400), 8, 25);
  const requiredTradesPerFold = minTradesPerFold ?? (n < 1200 ? 2 : 3);

  const reasons = [];
  if (n < requiredBars) reasons.push(`היסטוריה קצרה מדי (${n}/${requiredBars} נרות)`);
  if (!wf.totalFolds) reasons.push(wf.note || 'אין folds מספיקים ל-walk-forward');
  else if (wf.totalFolds < Math.min(PROOF_MIN_FOLDS, foldCount)) reasons.push(`מעט מדי חלונות בדיקה (${wf.totalFolds})`);
  if (wf.totalFolds && wf.consistency < minPositiveFoldRatio) {
    reasons.push(`רק ${wf.positiveFolds}/${wf.totalFolds} חלונות חיוביים (${Math.round(wf.consistency * 100)}%)`);
  }
  if (wf.totalFolds && avgTradesPerFold < requiredTradesPerFold) reasons.push(`מעט מדי עסקאות לחלון (${avgTradesPerFold})`);
  if (wf.totalFolds && !(wf.avgReturn > 0)) reasons.push(`תשואה ממוצעת לא חיובית בין החלונות (${wf.avgReturn}%)`);
  if (wf.totalFolds && wf.worstReturn <= -20) reasons.push(`חלון אחד הפסיד ${wf.worstReturn}% — שבירות למשטר שוק`);
  if (!mc.available) reasons.push('אין בסיס עסקאות ל-Monte Carlo');
  else if (mc.probProfit < 0.55) reasons.push(`הסתברות רווח ב-Monte Carlo ${Math.round(mc.probProfit * 100)}%`);
  if (!(base.metrics.trades >= requiredTrades)) reasons.push(`מעט מדי עסקאות בסך הכל (${base.metrics.trades}/${requiredTrades})`);

  return {
    pass: reasons.length === 0,
    reasons,
    bars: n,
    requiredBars,
    // True when the asset class itself caps intraday history (e.g. 4h equities).
    assetLimited: requiredBars < (PROOF_MIN_BARS[tf] ?? requiredBars),
    from,
    to,
    years,
    strategyId,
    folds: wf.folds,
    foldsRun: wf.totalFolds,
    positiveFolds: wf.positiveFolds,
    consistency: wf.consistency,
    avgReturn: wf.avgReturn,
    worstReturn: wf.worstReturn,
    dispersion: wf.dispersion,
    avgTradesPerFold,
    full: base.metrics,
    monteCarlo: mc.available
      ? { iterations: mc.iterations, probProfit: mc.probProfit, p05: mc.p05, p50: mc.p50, p95: mc.p95, ddP95: mc.ddP95 }
      : { available: false },
    at: Date.now(),
  };
}
