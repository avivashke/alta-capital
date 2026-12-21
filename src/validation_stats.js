// Validation statistics for honest strategy selection.
//
// Pure module, no imports. Used by the head-to-head tournament and its tests.
// Methods follow the published backtest-overfitting literature:
//   - Probabilistic / deflated Sharpe ratio: Bailey & Lopez de Prado (2014, 2021).
//     The deflated Sharpe adjusts the observed Sharpe for the number of trials,
//     sample length, skew and kurtosis.
//   - Benjamini-Hochberg false discovery rate: controls the share of false
//     positives across a family of strategy tests.
//   - CSCV probability of backtest overfitting (PBO): Bailey, Borwein,
//     Lopez de Prado & Zhu (2014). The share of splits where the in-sample best
//     configuration lands below the out-of-sample median.

export const EULER_MASCHERONI = 0.5772156649015329;

/** Standard normal CDF (Abramowitz & Stegun 26.2.17, max error ~7.5e-8). */
export function normalCdf(x) {
  const z = Number(x) || 0;
  const sign = z < 0 ? -1 : 1;
  const a = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = sign * (1 - poly * Math.exp(-a * a));
  return 0.5 * (1 + erf);
}

/** Standard normal inverse CDF (Acklam's rational approximation). */
export function normalInv(p) {
  const q = Math.min(1 - 1e-12, Math.max(1e-12, Number(p) || 0.5));
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (q < pLow) {
    const r = Math.sqrt(-2 * Math.log(q));
    return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  }
  if (q > pHigh) return -normalInv(1 - q);
  const r = q - 0.5;
  const s = r * r;
  return (((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r
    / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

/**
 * Bar-return statistics from an equity curve [{v}] (or [{t,v}]).
 * Sharpe is annualised with sqrt(barsPerYear); t-stat and one-sided p-value
 * test mean bar return > 0 (normal approximation, large-sample).
 */
export function sharpeStats(curve, { barsPerYear = 365, initial = null } = {}) {
  const values = (Array.isArray(curve) ? curve : []).map((p) => Number(p?.v)).filter((v) => Number.isFinite(v));
  if (initial != null && Number.isFinite(Number(initial))) values.unshift(Number(initial));
  if (values.length < 3) {
    return { n: 0, mean: 0, sd: 0, sharpe: 0, skew: 0, kurt: 3, tStat: 0, pValue: 1, maxDrawdownPct: 0 };
  }
  const rets = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1] > 0) rets.push(values[i] / values[i - 1] - 1);
  }
  const n = rets.length;
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  let m2 = 0; let m3 = 0; let m4 = 0;
  for (const r of rets) {
    const d = r - mean;
    m2 += d * d; m3 += d * d * d; m4 += d * d * d * d;
  }
  m2 /= n; m3 /= n; m4 /= n;
  const sd = Math.sqrt(m2);
  const sharpe = sd > 0 ? (mean / sd) * Math.sqrt(barsPerYear) : 0;
  const skew = sd > 0 ? m3 / (sd ** 3) : 0;
  const kurt = sd > 0 ? m4 / (sd ** 4) : 3;
  const tStat = sd > 0 ? (mean / sd) * Math.sqrt(n) : 0;
  const pValue = 1 - normalCdf(tStat);
  let peak = values[0];
  let maxDd = 0;
  for (const v of values) {
    if (v > peak) peak = v;
    const dd = peak > 0 ? ((peak - v) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  return {
    n: n,
    mean: +mean.toFixed(8),
    sd: +sd.toFixed(8),
    sharpe: +sharpe.toFixed(3),
    skew: +skew.toFixed(3),
    kurt: +kurt.toFixed(3),
    tStat: +tStat.toFixed(3),
    pValue: +pValue.toExponential(4),
    pValueNum: pValue,
    maxDrawdownPct: +maxDd.toFixed(2),
  };
}

/** Standard deviation of per-period Sharpe estimates across trials. */
export function trialSharpeSd(annualizedSharpes, barsPerYear = 365) {
  const vals = (annualizedSharpes || []).map(Number).filter(Number.isFinite);
  if (vals.length < 2) return 0;
  const per = vals.map((s) => s / Math.sqrt(barsPerYear));
  const mean = per.reduce((a, b) => a + b, 0) / per.length;
  const v = per.reduce((a, b) => a + (b - mean) ** 2, 0) / (per.length - 1);
  return Math.sqrt(v);
}

/**
 * Deflated Sharpe ratio (Bailey & Lopez de Prado).
 * Returns the probability that the true (per-period) Sharpe is above zero after
 * accounting for `trials` tests, sample length, skew and kurtosis.
 */
export function deflatedSharpe({
  sharpe, periods = 0, skew = 0, kurt = 3, trials = 1, trialSharpeSd: trialSd = 0, barsPerYear = 365,
} = {}) {
  const n = Math.max(0, Number(periods) || 0);
  const sr = (Number(sharpe) || 0) / Math.sqrt(barsPerYear);
  const N = Math.max(1, Number(trials) || 1);
  const sdTrials = Math.max(0, Number(trialSd) || 0);
  const sr0 = N > 1 && sdTrials > 0
    ? sdTrials * ((1 - EULER_MASCHERONI) * normalInv(1 - 1 / N) + EULER_MASCHERONI * normalInv(1 - 1 / (N * Math.E)))
    : 0;
  const denomSq = 1 - (Number(skew) || 0) * sr + (((Number(kurt) || 3) - 1) / 4) * sr * sr;
  const denom = Math.sqrt(Math.max(1e-12, denomSq));
  const z = n > 1 ? ((sr - sr0) * Math.sqrt(n - 1)) / denom : 0;
  return {
    dsr: +normalCdf(z).toFixed(4),
    srPerPeriod: +sr.toFixed(6),
    sr0PerPeriod: +sr0.toFixed(6),
    z: +z.toFixed(3),
  };
}

/** Benjamini-Hochberg FDR q-values for a family of p-values. */
export function benjaminiHochberg(pValues, alpha = 0.05) {
  const p = (pValues || []).map((v) => Math.min(1, Math.max(0, Number(v) || 1)));
  const m = p.length;
  const order = p.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const q = new Array(m).fill(1);
  let running = 1;
  for (let k = m - 1; k >= 0; k--) {
    const rank = k + 1;
    const val = order[k].v * m / rank;
    running = Math.min(running, val);
    q[order[k].i] = Math.min(1, running);
  }
  return {
    m,
    alpha,
    q: q.map((v) => +v.toFixed(5)),
    qNum: q,
    pass: q.map((v) => v <= alpha),
    anyPass: q.some((v) => v <= alpha),
  };
}

/**
 * CSCV probability of backtest overfitting (PBO).
 * `matrix` is one row per configuration, one column per contiguous time block
 * of returns. The blocks are split into S equal groups; for every choice of
 * S/2 in-sample groups the in-sample best configuration is checked against its
 * out-of-sample rank. PBO = share of splits where that configuration is below
 * the out-of-sample median.
 */
export function probabilityOfBacktestOverfitting(matrix, { maxGroups = 10 } = {}) {
  const rows = (matrix || []).map((r) => (r || []).map((v) => Number(v) || 0)).filter((r) => r.length > 0);
  const nCfg = rows.length;
  const cols = nCfg ? Math.min(...rows.map((r) => r.length)) : 0;
  if (nCfg < 2 || cols < 4) return { pbo: null, combos: 0, groups: 0, reason: 'need at least 2 configs and 4 blocks' };
  let S = Math.min(maxGroups, cols);
  if (S % 2 === 1) S -= 1;
  if (S < 4) return { pbo: null, combos: 0, groups: 0, reason: 'not enough blocks' };
  const half = S / 2;
  const blockLen = Math.floor(cols / S);
  if (blockLen < 1) return { pbo: null, combos: 0, groups: 0, reason: 'empty blocks' };
  const blockMeans = rows.map((r) => {
    const out = [];
    for (let g = 0; g < S; g++) {
      const from = g * blockLen;
      const to = from + blockLen;
      let sum = 0;
      for (let c = from; c < to; c++) sum += r[c];
      out.push(sum / blockLen);
    }
    return out;
  });
  // Enumerate all choices of `half` groups out of S.
  const combos = [];
  const pick = (start, chosen) => {
    if (chosen.length === half) { combos.push([...chosen]); return; }
    for (let g = start; g < S; g++) { chosen.push(g); pick(g + 1, chosen); chosen.pop(); }
  };
  pick(0, []);
  let overfit = 0;
  for (const isGroups of combos) {
    const isSet = new Set(isGroups);
    const oosGroups = [];
    for (let g = 0; g < S; g++) if (!isSet.has(g)) oosGroups.push(g);
    const isScore = blockMeans.map((b) => isGroups.reduce((s, g) => s + b[g], 0) / half);
    const oosScore = blockMeans.map((b) => oosGroups.reduce((s, g) => s + b[g], 0) / oosGroups.length);
    let best = 0;
    for (let i = 1; i < nCfg; i++) if (isScore[i] > isScore[best]) best = i;
    const bestOos = oosScore[best];
    const below = oosScore.filter((v) => v < bestOos - 1e-12).length;
    const tied = oosScore.filter((v) => Math.abs(v - bestOos) <= 1e-12).length;
    const rank = below + (tied + 1) / 2; // average (mid) rank for ties
    const omega = rank / (nCfg + 1);
    if (omega <= 0.5) overfit += 1;
  }
  return {
    pbo: +(overfit / combos.length).toFixed(3),
    combos: combos.length,
    groups: S,
    configs: nCfg,
    blocksPerGroup: blockLen,
  };
}
