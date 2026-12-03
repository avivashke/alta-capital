// ATSA 24/7 AI Quant Team — 6 Specialist Agents + Evolver + 7-Test Robustness Gate (with DSR) + Demotion Engine
// Native JavaScript ESM integration of roan-maverick/ai-trading-strategy-agents for Alta Capital.
//
// Pipeline:
//   1. Pure-Statistics Quant Analyst (Hurst, Variance Ratio, Half-Life, Fair-Value Gap, Shock Study, Seasonality)
//   2. 6 Specialist Quant Agents (+ optional parallel LLM ideation via Gemini/OpenAI/Anthropic/Groq/Ollama)
//   3. Strict AST Whitelist Validator (src/atsa_dsl.js — zero eval)
//   4. Fast Next-Open Backtester (30% unseen OOS split, 5-fold Walk-Forward, 2x fee+slippage Stress)
//   5. 7-Test Brutal Robustness Gate including Bailey & Lopez de Prado (2014) Deflated Sharpe Ratio (DSR)
//      with Correlation-Clustered Effective Trials (Lopez de Prado 2019)
//   6. Multi-Generation Strategy Evolver (mutates leaders & repairs rejection reasons)
//   7. Fresh-Data Re-Validation & Automatic Demotion Engine (demotes decayed winners immediately)

import {
  prepareBarSeries,
  validateDslExpression,
  backtestDslStrategy,
  sma,
  ema,
  rollingStd,
  zscore,
  fairValue,
  fvGap,
  rollingVwap,
} from './atsa_dsl.js';

const EULER_GAMMA = 0.5772156649015329;

export const DEFAULT_ATSA_GATE = {
  minTrades: 20,
  minSharpeIs: 0.50,
  minSharpeOos: 0.50,
  maxDrawdown: 0.35,
  minWfPositive: 0.60,
  minStressSharpe: 0.25,
  minDsr: 0.90,
  feeBps: 5,
  slippageBps: 5,
  oosFraction: 0.30,
  wfFolds: 5,
  allowShort: true,
};

export const ATSA_PERSONAS = [
  {
    key: 'momentum_hunter',
    title: 'Momentum Hunter',
    heTitle: 'צייד מומנטום',
    icon: '🚀',
    mandate: 'Find persistent trends and time-series momentum using EMA/SMA structure, ROC, Donchian breakouts and ADX trend-strength filters.',
  },
  {
    key: 'mean_reversion_sniper',
    title: 'Mean-Reversion Sniper',
    heTitle: 'צלף חזרה לממוצע',
    icon: '🎯',
    mandate: 'Fade short-term overreactions using RSI, z-score shock bars, Bollinger bands and Stochastics, preferably aligned with the primary trend.',
  },
  {
    key: 'volatility_breakout',
    title: 'Volatility Breakout',
    heTitle: 'פריצת תנודתיות',
    icon: '⚡',
    mandate: 'Exploit volatility compression -> expansion cycles by combining stdev/ATR squeezes with Donchian range breakouts.',
  },
  {
    key: 'fair_value_arbitrageur',
    title: 'Fair-Value Arbitrageur',
    heTitle: 'ארביטראז׳ שווי הוגן',
    icon: '⚖️',
    mandate: 'Trade statistical mispricings vs rolling regression fair value and VWAP (fv_gap extremes), exiting as the gap closes.',
  },
  {
    key: 'regime_switcher',
    title: 'Regime Strategist',
    heTitle: 'אסטרטג משטרי שוק',
    icon: '🧭',
    mandate: 'Detect market regime (trending vs ranging, calm vs volatile) with ADX, linreg_slope, stdev ratios and SMA200, trading only style-matched entries.',
  },
  {
    key: 'seasonality_miner',
    title: 'Seasonality Miner',
    heTitle: 'כורה עונתיות ואירועים',
    icon: '🗓️',
    mandate: 'Combine statistically meaningful calendar effects (dow/month |t| > 1.8) and post-shock continuation/reversal with trend/vol filters.',
  },
];

// ============================================================================
// 1. PROBABILITY & DEFLATED SHARPE RATIO (BAILEY & LOPEZ DE PRADO 2012/2014/2019)
// ============================================================================

export function normCdf(z) {
  if (!Number.isFinite(z) || z === 0) return 0.5;
  if (z > 8) return 1;
  if (z < -8) return 0;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

// Peter J. Acklam inverse standard normal CDF (accurate to ~1.15e-9)
export function invNormCdf(p) {
  if (!(p > 0) || !(p < 1)) return p <= 0 ? -8 : 8;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

function moments(returns) {
  let n = 0;
  let sum = 0;
  for (let i = 0; i < returns.length; i++) {
    const v = returns[i];
    if (Number.isFinite(v)) { sum += v; n++; }
  }
  if (n < 4) return { sr: 0, skew: 0, kurt: 3, n };
  const mean = sum / n;
  let m2 = 0;
  for (let i = 0; i < returns.length; i++) {
    const v = returns[i];
    if (Number.isFinite(v)) m2 += (v - mean) ** 2;
  }
  const sdPop = Math.sqrt(m2 / n);
  const sdSample = Math.sqrt(m2 / (n - 1));
  if (sdSample <= 1e-12 || sdPop <= 1e-12) return { sr: 0, skew: 0, kurt: 3, n };
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < returns.length; i++) {
    const v = returns[i];
    if (Number.isFinite(v)) {
      const z = (v - mean) / sdPop;
      m3 += z * z * z;
      m4 += z * z * z * z;
    }
  }
  return { sr: mean / sdSample, skew: m3 / n, kurt: m4 / n, n };
}

export function annualizedSharpe(returns, periodsPerYear = 252) {
  const { sr, n } = moments(returns);
  if (n < 3) return 0;
  return sr * Math.sqrt(periodsPerYear);
}

export function probabilisticSharpe(returns, srBenchmark = 0) {
  const { sr, skew, kurt, n } = moments(returns);
  if (n < 4) return 0;
  const denom = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (denom <= 1e-12) return 0;
  return normCdf(((sr - srBenchmark) * Math.sqrt(n - 1)) / Math.sqrt(denom));
}

export function expectedMaxSharpe(trialSharpes) {
  const s = (trialSharpes || []).filter(Number.isFinite);
  const n = s.length;
  if (n < 2) return 0;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const variance = s.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  if (variance <= 0) return 0;
  const a = invNormCdf(1 - 1 / n);
  const b = invNormCdf(1 - 1 / (n * Math.E));
  return Math.sqrt(variance) * ((1 - EULER_GAMMA) * a + EULER_GAMMA * b);
}

export function deflatedSharpe(returns, trialSharpes) {
  return probabilisticSharpe(returns, expectedMaxSharpe(trialSharpes));
}

// Greedy correlation clustering (Lopez de Prado 2019) so 30 re-tunes of one strategy count as 1 independent idea
export function effectiveTrials(returnStreams, corrThreshold = 0.70) {
  const m = returnStreams.length;
  if (m === 0) return { clusterSharpes: [], nEff: 0, labels: [] };
  const T = Math.min(...returnStreams.map((r) => r.length));
  const labels = new Array(m).fill(-1);
  const srs = new Array(m).fill(0);
  const standardized = new Array(m).fill(null);
  const liveIdx = [];

  for (let i = 0; i < m; i++) {
    const r = returnStreams[i];
    const offset = r.length - T;
    let sum = 0;
    for (let t = 0; t < T; t++) sum += Number.isFinite(r[offset + t]) ? r[offset + t] : 0;
    const mean = sum / T;
    let sq = 0;
    for (let t = 0; t < T; t++) {
      const v = (Number.isFinite(r[offset + t]) ? r[offset + t] : 0) - mean;
      sq += v * v;
    }
    const sd = Math.sqrt(sq / T);
    if (sd > 1e-12) {
      const z = new Float64Array(T);
      for (let t = 0; t < T; t++) {
        z[t] = ((Number.isFinite(r[offset + t]) ? r[offset + t] : 0) - mean) / sd;
      }
      standardized[i] = z;
      srs[i] = mean / Math.sqrt(sq / Math.max(1, T - 1));
      liveIdx.push(i);
    }
  }

  if (liveIdx.length < 2) {
    if (liveIdx.length === 1) labels[liveIdx[0]] = 0;
    return { clusterSharpes: liveIdx.map((i) => srs[i]), nEff: liveIdx.length, labels };
  }

  // Sort by |SR| descending
  const order = [...liveIdx].sort((a, b) => Math.abs(srs[b]) - Math.abs(srs[a]));
  const unassigned = new Set(liveIdx);
  const clusterSharpes = [];

  for (const i of order) {
    if (!unassigned.has(i)) continue;
    const zi = standardized[i];
    const members = [];
    for (const j of unassigned) {
      const zj = standardized[j];
      let dot = 0;
      for (let t = 0; t < T; t++) dot += zi[t] * zj[t];
      const corr = dot / T;
      if (corr >= corrThreshold) members.push(j);
    }
    const cId = clusterSharpes.length;
    let srSum = 0;
    for (const j of members) {
      unassigned.delete(j);
      labels[j] = cId;
      srSum += srs[j];
    }
    clusterSharpes.push(srSum / members.length);
  }

  return { clusterSharpes, nEff: clusterSharpes.length, labels };
}

export function summarizeSlice(returns, positions, tradeReturns, periodsPerYear = 252) {
  const n = returns.length;
  let eq = 1;
  let peak = 1;
  let mdd = 0;
  let exposed = 0;
  for (let i = 0; i < n; i++) {
    const r = Number.isFinite(returns[i]) ? returns[i] : 0;
    eq *= (1 + r);
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? 1 - eq / peak : 0;
    if (dd > mdd) mdd = dd;
    if (positions && positions[i] !== 0) exposed++;
  }
  const years = Math.max(n / periodsPerYear, 1e-6);
  const cagr = eq > 0 ? Math.pow(eq, 1 / years) - 1 : -1;
  const sr = annualizedSharpe(returns, periodsPerYear);
  let wins = 0;
  let winSum = 0;
  let lossSum = 0;
  for (let i = 0; i < tradeReturns.length; i++) {
    const tr = tradeReturns[i];
    if (tr > 0) { wins++; winSum += tr; }
    else if (tr < 0) lossSum += -tr;
  }
  const pf = lossSum > 0 ? Math.min(99, winSum / lossSum) : (winSum > 0 ? 9.99 : 0);
  return {
    totalReturn: round4(eq - 1),
    cagr: round4(cagr),
    sharpe: round3(sr),
    maxDrawdown: round4(mdd),
    calmar: mdd > 1e-6 ? round3(cagr / mdd) : 0,
    trades: tradeReturns.length,
    winRate: tradeReturns.length ? round4(wins / tradeReturns.length) : 0,
    profitFactor: round2(pf),
    exposure: n ? round3(exposed / n) : 0,
  };
}

// ============================================================================
// 2. PURE-STATISTICS QUANT ANALYST BRIEF (NO LLM VIBES)
// ============================================================================

export function hurstExponent(logPrices, maxLag = 50) {
  const n = logPrices.length;
  const hi = Math.min(maxLag, Math.floor(n / 4));
  if (hi < 7) return NaN;
  const xs = [];
  const ys = [];
  for (let lag = 2; lag < hi; lag++) {
    let sum = 0;
    const m = n - lag;
    for (let i = 0; i < m; i++) sum += logPrices[i + lag] - logPrices[i];
    const mean = sum / m;
    let sq = 0;
    for (let i = 0; i < m; i++) {
      const d = (logPrices[i + lag] - logPrices[i]) - mean;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / m);
    if (sd > 0) {
      xs.push(Math.log(lag));
      ys.push(Math.log(sd));
    }
  }
  if (xs.length < 5) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den > 0 ? num / den : NaN;
}

export function meanReversionHalfLife(logPrices) {
  const n = logPrices.length;
  if (n < 30) return NaN;
  let sumX = 0;
  for (let i = 0; i < n - 1; i++) sumX += logPrices[i];
  const meanX = sumX / (n - 1);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n - 1; i++) {
    const xl = logPrices[i] - meanX;
    const y = logPrices[i + 1] - logPrices[i];
    num += xl * y;
    den += xl * xl;
  }
  const beta = den > 0 ? num / den : 0;
  if (beta >= 0) return Infinity;
  return -Math.log(2) / beta;
}

export function varianceRatio(returns, q = 5) {
  const n = returns.length;
  if (n < q * 10) return NaN;
  let s1 = 0;
  for (let i = 0; i < n; i++) s1 += returns[i];
  const m1 = s1 / n;
  let v1 = 0;
  for (let i = 0; i < n; i++) v1 += (returns[i] - m1) ** 2;
  v1 /= (n - 1);
  if (v1 <= 1e-12) return NaN;

  const rq = [];
  for (let i = 0; i <= n - q; i++) {
    let acc = 0;
    for (let k = 0; k < q; k++) acc += returns[i + k];
    rq.push(acc);
  }
  const mq = rq.reduce((a, b) => a + b, 0) / rq.length;
  const vq = rq.reduce((a, b) => a + (b - mq) ** 2, 0) / (rq.length - 1);
  return vq / (q * v1);
}

export function analyzeMarketBrief(series, periodsPerYear = 252) {
  const n = series.length;
  const c = series.close;
  const r = series.ret;
  const lookback = Math.min(n, 750);
  const start = n - lookback;
  const recentLogP = new Float64Array(lookback);
  const recentR = new Float64Array(lookback);
  for (let i = 0; i < lookback; i++) {
    recentLogP[i] = Math.log(c[start + i]);
    recentR[i] = r[start + i];
  }

  const sma50 = sma(c, 50);
  const sma200 = sma(c, 200);
  const vol20 = rollingStd(r, 20);
  const validVols = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(vol20[i])) validVols.push(vol20[i]);
  const lastVol = validVols[validVols.length - 1] || 0;
  const volPct = validVols.length ? validVols.filter((v) => v <= lastVol).length / validVols.length : 0.5;

  const fvReg = fairValue(c, 100)[n - 1];
  const fvEma = ema(c, 50)[n - 1];
  const fvVwap = rollingVwap(series.high, series.low, c, series.volume, 50)[n - 1];
  const fvs = [fvReg, fvEma, fvVwap].filter(Number.isFinite);
  const compositeFv = fvs.length ? fvs.reduce((a, b) => a + b, 0) / fvs.length : c[n - 1];
  const gapArr = fvGap(c, 60);
  const lastGap = gapArr[n - 1];

  const hurst = hurstExponent(recentLogP);
  const vr = varianceRatio(recentR, 5);
  const hl = meanReversionHalfLife(recentLogP.slice(Math.max(0, lookback - 250)));

  // Shock event study (forward 3-bar return after |zscore(ret, 20)| > 1.8)
  const zRet = zscore(r, 20);
  const shockStudy = {};
  for (const [lbl, isDown] of [['after_big_down_bar', true], ['after_big_up_bar', false]]) {
    const fwds = [];
    for (let i = 20; i < n - 5; i++) {
      const hit = isDown ? zRet[i] < -1.8 : zRet[i] > 1.8;
      if (hit) fwds.push(c[i + 4] / c[i + 1] - 1);
    }
    if (fwds.length >= 12) {
      const mean = fwds.reduce((a, b) => a + b, 0) / fwds.length;
      const sd = Math.sqrt(fwds.reduce((a, b) => a + (b - mean) ** 2, 0) / (fwds.length - 1));
      const tStat = sd > 1e-12 ? mean / (sd / Math.sqrt(fwds.length)) : 0;
      shockStudy[lbl] = {
        events: fwds.length,
        meanFwdBps: round1(mean * 1e4),
        hitRate: round2(fwds.filter((x) => x > 0).length / fwds.length),
        tStat: round2(tStat),
      };
    } else {
      shockStudy[lbl] = { events: fwds.length, meanFwdBps: 0, hitRate: 0, tStat: 0 };
    }
  }

  // Day-of-week seasonality
  const dowNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const seasonality = {};
  let bestDow = null;
  for (let d = 0; d < 7; d++) {
    const arr = [];
    for (let i = 1; i < n; i++) if (series.dow[i] === d) arr.push(r[i]);
    if (arr.length >= 25) {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / (arr.length - 1));
      const tStat = sd > 1e-12 ? mean / (sd / Math.sqrt(arr.length)) : 0;
      seasonality[dowNames[d]] = { dow: d, meanBps: round1(mean * 1e4), tStat: round2(tStat) };
      if (!bestDow || Math.abs(tStat) > Math.abs(bestDow.tStat)) {
        bestDow = { day: dowNames[d], dow: d, meanBps: round1(mean * 1e4), tStat: round2(tStat) };
      }
    }
  }

  const trendUp = Number.isFinite(sma200[n - 1]) && c[n - 1] > sma200[n - 1] && sma50[n - 1] > sma200[n - 1];
  const trendDn = Number.isFinite(sma200[n - 1]) && c[n - 1] < sma200[n - 1] && sma50[n - 1] < sma200[n - 1];
  const trend = trendUp ? 'uptrend' : trendDn ? 'downtrend' : 'range';
  const volRegime = volPct > 0.8 ? 'high' : volPct < 0.2 ? 'low' : 'normal';
  const character = Number.isFinite(hurst) && Number.isFinite(vr)
    ? (hurst > 0.54 || vr > 1.08 ? 'trending' : hurst < 0.46 || vr < 0.92 ? 'mean-reverting' : 'random-walk')
    : 'unknown';

  return {
    symbol: series.symbol,
    bars: n,
    from: new Date(series.ts[0]).toISOString().slice(0, 10),
    to: new Date(series.ts[n - 1]).toISOString().slice(0, 10),
    lastPrice: round2(c[n - 1]),
    trend,
    volRegime,
    annVolPct: round1(lastVol * Math.sqrt(periodsPerYear) * 100),
    volPercentile: round2(volPct),
    character,
    hurst: Number.isFinite(hurst) ? round3(hurst) : null,
    varianceRatio: Number.isFinite(vr) ? round3(vr) : null,
    halfLifeBars: Number.isFinite(hl) && hl < 500 ? round1(hl) : null,
    compositeFairValue: round2(compositeFv),
    mispricingZ: Number.isFinite(lastGap) ? round2(lastGap) : 0,
    shockStudy,
    bestSeasonality: bestDow,
    seasonality,
  };
}

// ============================================================================
// 3. 6 SPECIALIST QUANT AGENTS + STRATEGY EVOLVER (OFFLINE + OPTIONAL LLM)
// ============================================================================

function hashId(symbol, rules) {
  const str = `${symbol}|${rules.entry_long || ''}|${rules.exit_long || ''}|${rules.entry_short || ''}|${rules.exit_short || ''}|${rules.stop_loss || 0}|${rules.take_profit || 0}|${rules.max_hold_bars || 0}`;
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function generateSpecialistHypotheses(brief) {
  const proposals = [];
  const add = (agent, name, rules) => {
    proposals.push({
      id: hashId(brief.symbol, rules),
      symbol: brief.symbol,
      agent,
      name,
      generation: 1,
      source: 'quant_swarm',
      rules: {
        entry_long: rules.entry_long || null,
        exit_long: rules.exit_long || null,
        entry_short: rules.entry_short || null,
        exit_short: rules.exit_short || null,
        stop_loss: rules.stop_loss || null,
        take_profit: rules.take_profit || null,
        max_hold_bars: rules.max_hold_bars || null,
      },
    });
  };

  // --- Agent 1: Momentum Hunter (18 ideas) ---
  for (const [f, s] of [[8, 21], [10, 30], [12, 26], [15, 45], [20, 50], [20, 60]]) {
    add('momentum_hunter', `EMA ${f}/${s} Trend Follow`, {
      entry_long: `ema(close,${f}) > ema(close,${s}) and adx(14) > 18`,
      exit_long: `ema(close,${f}) < ema(close,${s})`,
      stop_loss: 0.08,
    });
    add('momentum_hunter', `EMA ${f}/${s} Cross + Macro Filter`, {
      entry_long: `ema(close,${f}) > ema(close,${s}) and close > sma(close,200)`,
      exit_long: `ema(close,${f}) < ema(close,${s})`,
      stop_loss: 0.07,
    });
  }
  for (const lb of [15, 20, 30, 50]) {
    add('momentum_hunter', `Donchian ${lb} Breakout`, {
      entry_long: `close >= highest(close,${lb}) and close > sma(close,100)`,
      exit_long: `close <= lowest(close,${Math.max(8, Math.round(lb / 2))})`,
      stop_loss: 0.08,
    });
  }
  for (const rN of [10, 20]) {
    add('momentum_hunter', `ROC(${rN}) Momentum Long/Short`, {
      entry_long: `roc(close,${rN}) > 0.03 and close > sma(close,100)`,
      exit_long: `roc(close,${rN}) < 0`,
      entry_short: `roc(close,${rN}) < -0.05 and close < sma(close,150) and adx(14) > 22`,
      exit_short: `roc(close,${rN}) > 0`,
      stop_loss: 0.07,
    });
  }

  // --- Agent 2: Mean-Reversion Sniper (18 ideas) ---
  for (const [p, lo, hi] of [[2, 12, 65], [5, 25, 60], [7, 28, 60], [14, 30, 58], [14, 35, 65]]) {
    add('mean_reversion_sniper', `RSI(${p}) Dip Sniper in Uptrend`, {
      entry_long: `rsi(close,${p}) < ${lo} and close > sma(close,200)`,
      exit_long: `rsi(close,${p}) > ${hi}`,
      stop_loss: 0.06,
      max_hold_bars: 12,
    });
    add('mean_reversion_sniper', `RSI(${p}) Pure Mean-Rev`, {
      entry_long: `rsi(close,${p}) < ${lo}`,
      exit_long: `rsi(close,${p}) > ${hi}`,
      stop_loss: 0.05,
      max_hold_bars: 10,
    });
  }
  for (const [zT, hold] of [[1.6, 4], [1.8, 5], [2.0, 5], [2.2, 7]]) {
    add('mean_reversion_sniper', `Shock Reversal: -${zT}σ Down Bar (Hold ${hold})`, {
      entry_long: `zscore(ret,20) < -${zT}`,
      max_hold_bars: hold,
      stop_loss: 0.06,
    });
  }
  for (const [n, k] of [[20, 1.8], [20, 2.0], [20, 2.2], [30, 2.0]]) {
    add('mean_reversion_sniper', `Bollinger(${n},${k}) Snapback`, {
      entry_long: `close < bb_lower(close,${n},${k}) and close > sma(close,200)`,
      exit_long: `close > sma(close,${n})`,
      stop_loss: 0.06,
      max_hold_bars: 15,
    });
  }

  // --- Agent 3: Volatility Breakout (14 ideas) ---
  for (const [sq, hiN, hold] of [[10, 15, 20], [10, 20, 25], [15, 20, 30], [12, 25, 25]]) {
    add('volatility_breakout', `Vol Squeeze(${sq}) -> ${hiN}-Bar Breakout`, {
      entry_long: `stdev(ret,${sq}) < stdev(ret,60) * 0.85 and close >= highest(close,${hiN})`,
      exit_long: `close < ema(close,${hiN})`,
      stop_loss: 0.07,
      max_hold_bars: hold,
    });
    add('volatility_breakout', `Low-Vol Expansion Breakout (${hiN})`, {
      entry_long: `pct_rank(atr(14),100) < 0.45 and close > highest(high,${hiN}) * 0.995`,
      exit_long: `close < sma(close,${Math.round(hiN * 0.75)})`,
      stop_loss: 0.06,
    });
  }
  for (const [n, k] of [[20, 1.5], [20, 2.0], [30, 1.8]]) {
    add('volatility_breakout', `Upper BB(${n},${k}) Vol Expansion`, {
      entry_long: `close > bb_upper(close,${n},${k}) and adx(14) > 20`,
      exit_long: `close < sma(close,${n})`,
      stop_loss: 0.07,
    });
  }
  for (const mult of [1.2, 1.5, 1.8]) {
    add('volatility_breakout', `ATR Breakout Impulse (${mult}x)`, {
      entry_long: `close - lag(close,1) > atr(14) * ${mult} and close > sma(close,100)`,
      exit_long: `close < ema(close,15)`,
      stop_loss: 0.06,
      max_hold_bars: 20,
    });
  }

  // --- Agent 4: Fair-Value Arbitrageur (14 ideas) ---
  for (const [n, th] of [[40, -1.5], [60, -1.5], [60, -1.8], [60, -2.0], [80, -1.6], [100, -1.5]]) {
    add('fair_value_arbitrageur', `FV Gap(${n}) < ${th} Mispricing Long`, {
      entry_long: `fv_gap(close,${n}) < ${th}`,
      exit_long: `fv_gap(close,${n}) > 0.2`,
      stop_loss: 0.07,
      max_hold_bars: 18,
    });
    add('fair_value_arbitrageur', `FV Gap(${n}) < ${th} + Uptrend`, {
      entry_long: `fv_gap(close,${n}) < ${th} and close > sma(close,200)`,
      exit_long: `fv_gap(close,${n}) > 0.3`,
      stop_loss: 0.06,
      max_hold_bars: 16,
    });
  }
  for (const vw of [20, 50]) {
    add('fair_value_arbitrageur', `VWAP(${vw}) Discount Reversion`, {
      entry_long: `close < vwap(${vw}) * 0.96 and rsi(close,14) < 42 and close > sma(close,200)`,
      exit_long: `close > vwap(${vw})`,
      stop_loss: 0.06,
      max_hold_bars: 15,
    });
  }

  // --- Agent 5: Regime Strategist (14 ideas) ---
  for (const [adxT, fast, slow] of [[18, 10, 40], [20, 12, 50], [22, 20, 60], [25, 15, 50]]) {
    add('regime_switcher', `ADX>${adxT} Trend Regime EMA(${fast}/${slow})`, {
      entry_long: `adx(14) > ${adxT} and ema(close,${fast}) > ema(close,${slow}) and linreg_slope(close,50) > 0`,
      exit_long: `ema(close,${fast}) < ema(close,${slow}) or adx(14) < 14`,
      stop_loss: 0.07,
    });
  }
  for (const [slopeN, rsiT] of [[50, 40], [100, 38], [100, 42], [150, 45]]) {
    add('regime_switcher', `Positive Slope(${slopeN}) Pullback RSI<${rsiT}`, {
      entry_long: `linreg_slope(close,${slopeN}) > 0 and rsi(close,10) < ${rsiT}`,
      exit_long: `rsi(close,10) > 65`,
      stop_loss: 0.06,
      max_hold_bars: 14,
    });
  }
  for (const [volCap, rocN] of [[0.75, 10], [0.70, 20], [0.80, 15]]) {
    add('regime_switcher', `Calm Regime (Vol<${volCap}) Momentum ROC(${rocN})`, {
      entry_long: `pct_rank(stdev(ret,20),120) < ${volCap} and roc(close,${rocN}) > 0.015 and close > sma(close,100)`,
      exit_long: `roc(close,${rocN}) < -0.01 or close < sma(close,100)`,
      stop_loss: 0.07,
    });
  }
  for (const [mF, mS, mSig] of [[12, 26, 9], [8, 21, 5], [10, 30, 9]]) {
    add('regime_switcher', `Regime-Gated MACD(${mF},${mS},${mSig})`, {
      entry_long: `macd(close,${mF},${mS}) > macd_signal(close,${mF},${mS},${mSig}) and close > sma(close,150)`,
      exit_long: `macd(close,${mF},${mS}) < macd_signal(close,${mF},${mS},${mSig})`,
      stop_loss: 0.07,
    });
  }

  // --- Agent 6: Seasonality & Event Miner (12 ideas) ---
  const sigDow = brief.bestSeasonality;
  if (sigDow && sigDow.meanBps > 0) {
    const enterDow = (sigDow.dow + 6) % 7; // Fire at prior day close -> fill at target day open
    add('seasonality_miner', `Strong ${sigDow.day} Drift + Trend Filter`, {
      entry_long: `dow == ${enterDow} and close > sma(close,100)`,
      max_hold_bars: 2,
      stop_loss: 0.05,
    });
    add('seasonality_miner', `Strong ${sigDow.day} Drift + Dip`, {
      entry_long: `dow == ${enterDow} and rsi(close,14) < 55`,
      max_hold_bars: 3,
      stop_loss: 0.05,
    });
  }
  for (const [d, hold] of [[0, 3], [0, 5], [4, 2], [6, 3]]) {
    add('seasonality_miner', `DOW=${d} Trend-Aligned Swing (Hold ${hold})`, {
      entry_long: `dow == ${d} and close > sma(close,150) and rsi(close,14) < 62`,
      max_hold_bars: hold,
      stop_loss: 0.06,
    });
  }
  for (const [k, hold] of [[2, 4], [3, 5], [2, 6]]) {
    add('seasonality_miner', `Down-Streak(${k}) Rebound in Uptrend`, {
      entry_long: `streak(ret < 0, ${k}) and close > sma(close,150)`,
      max_hold_bars: hold,
      stop_loss: 0.05,
    });
    add('seasonality_miner', `Up-Streak(${k}) Continuation`, {
      entry_long: `streak(ret > 0, ${k}) and close > sma(close,100) and adx(14) > 20`,
      max_hold_bars: hold + 2,
      stop_loss: 0.06,
    });
  }

  return proposals;
}

// Strategy Evolver: mutates top Generation N leaders to create Generation N+1 variants
export function evolveStrategies(leaders, symbol, generation = 2) {
  const evolved = [];
  const seen = new Set();

  for (const ev of leaders.slice(0, 10)) {
    const base = ev.strategy.rules;
    const baseName = ev.strategy.name;

    const variants = [
      // 1. Add macro SMA200 trend regime filter
      base.entry_long && !base.entry_long.includes('sma(close,200)')
        ? { suffix: '+SMA200', rules: { ...base, entry_long: `(${base.entry_long}) and close > sma(close,200)` } }
        : null,
      // 2. Add calm-volatility filter
      base.entry_long && !base.entry_long.includes('pct_rank')
        ? { suffix: '+CalmVol', rules: { ...base, entry_long: `(${base.entry_long}) and pct_rank(stdev(ret,20),120) < 0.85` } }
        : null,
      // 3. Tighten stop-loss & add take-profit
      { suffix: '+SL5/TP14', rules: { ...base, stop_loss: 0.05, take_profit: 0.14 } },
      // 4. Wider trailing-room stop-loss
      { suffix: '+SL10', rules: { ...base, stop_loss: 0.10, take_profit: null } },
      // 5. Add ADX trend filter
      base.entry_long && !base.entry_long.includes('adx(')
        ? { suffix: '+ADX18', rules: { ...base, entry_long: `(${base.entry_long}) and adx(14) > 18` } }
        : null,
      // 6. Drop short side if present (often improves crypto Sharpe)
      base.entry_short
        ? { suffix: '+LongOnly', rules: { ...base, entry_short: null, exit_short: null } }
        : null,
      // 7. Add max-hold cap to reduce drawdown duration
      !base.max_hold_bars
        ? { suffix: '+Hold15', rules: { ...base, max_hold_bars: 15 } }
        : { suffix: `+Hold${Math.max(3, Math.round(base.max_hold_bars * 1.4))}`, rules: { ...base, max_hold_bars: Math.max(3, Math.round(base.max_hold_bars * 1.4)) } },
    ].filter(Boolean);

    for (const v of variants) {
      const id = hashId(symbol, v.rules);
      if (seen.has(id)) continue;
      seen.add(id);
      evolved.push({
        id,
        symbol,
        agent: 'evolver',
        parentAgent: ev.strategy.agent,
        name: `${baseName} [${v.suffix}]`,
        generation,
        source: 'evolver',
        rules: v.rules,
      });
    }
  }
  return evolved;
}

// Optional parallel LLM Swarm ideation (uses user's configured Gemini/Claude/GPT/Groq/Ollama via callback)
export async function generateLlmSwarmProposals(brief, llmCallFn) {
  if (typeof llmCallFn !== 'function') return [];
  const briefCompact = JSON.stringify({
    symbol: brief.symbol,
    bars: brief.bars,
    trend: brief.trend,
    volRegime: brief.volRegime,
    character: brief.character,
    hurst: brief.hurst,
    varianceRatio: brief.varianceRatio,
    halfLifeBars: brief.halfLifeBars,
    mispricingZ: brief.mispricingZ,
    shockStudy: brief.shockStudy,
    bestSeasonality: brief.bestSeasonality,
  });

  const allowedRef = 'Allowed vars: open,high,low,close,volume,ret,dow,hour,month. Allowed fns: sma,ema,rsi,zscore,roc,pct_rank,macd,macd_signal,stoch_k,adx,stdev,atr,highest,lowest,bb_upper,bb_lower,fair_value,fv_gap,linreg_slope,vwap,lag,rising,falling,streak,cross_above,cross_below.';

  const tasks = ATSA_PERSONAS.map(async (persona) => {
    try {
      const prompt = `You are ${persona.title}. Mandate: ${persona.mandate}\nMarket Brief: ${briefCompact}\n${allowedRef}\nReturn ONLY a JSON array of 3 distinct strategies: [{"name":"...","entry_long":"...","exit_long":"... or null","stop_loss":0.06,"max_hold_bars":10}]. Keep expressions simple and valid.`;
      const raw = await llmCallFn({
        system: 'You are an institutional quantitative researcher. Output valid JSON array only, no markdown fences.',
        prompt,
        persona: persona.key,
      });
      const text = String(raw || '').trim();
      const match = text.match(/\[[\s\S]*\]/);
      if (!match) return [];
      const arr = JSON.parse(match[0]);
      if (!Array.isArray(arr)) return [];
      const validOut = [];
      for (const item of arr.slice(0, 4)) {
        if (!item?.entry_long) continue;
        const v1 = validateDslExpression(item.entry_long);
        const v2 = item.exit_long ? validateDslExpression(item.exit_long) : { ok: true };
        const v3 = item.entry_short ? validateDslExpression(item.entry_short) : { ok: true };
        const v4 = item.exit_short ? validateDslExpression(item.exit_short) : { ok: true };
        if (!v1.ok || !v2.ok || !v3.ok || !v4.ok) continue;
        const rules = {
          entry_long: String(item.entry_long).trim(),
          exit_long: item.exit_long ? String(item.exit_long).trim() : null,
          entry_short: item.entry_short ? String(item.entry_short).trim() : null,
          exit_short: item.exit_short ? String(item.exit_short).trim() : null,
          stop_loss: Number(item.stop_loss) > 0 ? Math.min(0.25, Number(item.stop_loss)) : 0.07,
          take_profit: Number(item.take_profit) > 0 ? Math.min(0.60, Number(item.take_profit)) : null,
          max_hold_bars: Number(item.max_hold_bars) > 0 ? Math.min(90, Math.round(Number(item.max_hold_bars))) : null,
        };
        validOut.push({
          id: hashId(brief.symbol, rules),
          symbol: brief.symbol,
          agent: persona.key,
          name: String(item.name || `${persona.title} LLM`).slice(0, 64),
          generation: 1,
          source: 'llm',
          rules,
        });
      }
      return validOut;
    } catch {
      return [];
    }
  });

  const settled = await Promise.all(tasks);
  return settled.flat();
}

// ============================================================================
// 4. FULL EVALUATION + 7-TEST BRUTAL ROBUSTNESS GATE
// ============================================================================

export function evaluateStrategyOnSeries(series, strategy, gateCfg = DEFAULT_ATSA_GATE, periodsPerYear = 252) {
  const cfg = { ...DEFAULT_ATSA_GATE, ...gateCfg };
  try {
    // 1. Validate all rules before executing
    for (const k of ['entry_long', 'exit_long', 'entry_short', 'exit_short']) {
      if (strategy.rules?.[k]) {
        const v = validateDslExpression(strategy.rules[k]);
        if (!v.ok) throw new Error(`Invalid ${k}: ${v.error}`);
      }
    }

    // 2. Full realistic backtest (next-open fills, fees + slippage)
    const fullRun = backtestDslStrategy(series, strategy.rules, {
      feeBps: cfg.feeBps,
      slippageBps: cfg.slippageBps,
      allowShort: cfg.allowShort,
    });

    const n = fullRun.returns.length;
    const split = Math.floor(n * (1 - cfg.oosFraction));
    const isReturns = fullRun.returns.subarray(0, split);
    const oosReturns = fullRun.returns.subarray(split);

    // 3. Walk-forward 5-slice stability
    const wfFolds = Math.max(3, Number(cfg.wfFolds) || 5);
    const foldLen = Math.floor(n / wfFolds);
    let wfPos = 0;
    for (let f = 0; f < wfFolds; f++) {
      const sl = fullRun.returns.subarray(f * foldLen, f === wfFolds - 1 ? n : (f + 1) * foldLen);
      if (annualizedSharpe(sl, periodsPerYear) > 0) wfPos++;
    }
    const wfPositive = wfPos / wfFolds;

    // 4. 2x Cost Stress test (double fees + double slippage)
    const stressRun = backtestDslStrategy(series, strategy.rules, {
      feeBps: cfg.feeBps * 2,
      slippageBps: cfg.slippageBps * 2,
      allowShort: cfg.allowShort,
    });
    const stressSharpe = annualizedSharpe(stressRun.returns, periodsPerYear);

    const fullMetrics = summarizeSlice(fullRun.returns, fullRun.positions, fullRun.tradeReturns, periodsPerYear);
    const isMetrics = summarizeSlice(isReturns, fullRun.positions.subarray(0, split), [], periodsPerYear);
    const oosMetrics = summarizeSlice(oosReturns, fullRun.positions.subarray(split), [], periodsPerYear);

    return {
      symbol: series.symbol,
      strategy,
      error: null,
      returns: fullRun.returns,
      signalNow: fullRun.signalNow,
      full: fullMetrics,
      inSample: isMetrics,
      outOfSample: oosMetrics,
      wfPositive: round3(wfPositive),
      stressSharpe: round3(stressSharpe),
      dsr: 0,
      trialsEff: 0,
      cluster: -1,
      variants: 1,
      passed: false,
      score: -99,
      checks: {},
      reasons: [],
    };
  } catch (err) {
    return {
      symbol: series.symbol,
      strategy,
      error: err.message,
      returns: null,
      signalNow: 'FLAT',
      full: null,
      inSample: null,
      outOfSample: null,
      wfPositive: 0,
      stressSharpe: -99,
      dsr: 0,
      trialsEff: 0,
      cluster: -1,
      variants: 1,
      passed: false,
      score: -99,
      checks: {},
      reasons: [`error: ${err.message}`],
    };
  }
}

export function applyAtsaGate(evals, gateCfg = DEFAULT_ATSA_GATE) {
  const cfg = { ...DEFAULT_ATSA_GATE, ...gateCfg };
  const valid = evals.filter((e) => !e.error && e.returns && e.returns.length > 10);
  const { clusterSharpes, nEff, labels } = effectiveTrials(valid.map((e) => e.returns), 0.70);
  valid.forEach((e, idx) => { e.cluster = labels[idx]; });

  for (const ev of evals) {
    if (ev.error || !ev.returns || !ev.full) {
      ev.passed = false;
      ev.score = -99;
      ev.dsr = 0;
      continue;
    }
    ev.dsr = round3(deflatedSharpe(ev.returns, clusterSharpes));
    ev.trialsEff = nEff;

    const f = ev.full;
    const is = ev.inSample;
    const oos = ev.outOfSample;

    const checks = {
      trades: f.trades >= cfg.minTrades,
      sharpe_is: is.sharpe >= cfg.minSharpeIs,
      sharpe_oos: oos.sharpe >= cfg.minSharpeOos,
      drawdown: f.maxDrawdown <= cfg.maxDrawdown,
      walk_forward: ev.wfPositive >= cfg.minWfPositive,
      cost_stress: ev.stressSharpe >= cfg.minStressSharpe,
      deflated_sharpe: ev.dsr >= cfg.minDsr,
    };

    const reasons = [];
    if (!checks.trades) reasons.push(`מעט מדי עסקאות (${f.trades} < ${cfg.minTrades})`);
    if (!checks.sharpe_is) reasons.push(`Sharpe IS ${is.sharpe} < ${cfg.minSharpeIs}`);
    if (!checks.sharpe_oos) reasons.push(`Sharpe OOS ${oos.sharpe} < ${cfg.minSharpeOos}`);
    if (!checks.drawdown) reasons.push(`Drawdown ${(f.maxDrawdown * 100).toFixed(1)}% > ${(cfg.maxDrawdown * 100).toFixed(0)}%`);
    if (!checks.walk_forward) reasons.push(`Walk-Forward ${(ev.wfPositive * 100).toFixed(0)}% < ${(cfg.minWfPositive * 100).toFixed(0)}%`);
    if (!checks.cost_stress) reasons.push(`נופל בעומס 2× עלויות (Sharpe ${ev.stressSharpe})`);
    if (!checks.deflated_sharpe) reasons.push(`DSR ${ev.dsr} < ${cfg.minDsr} (חשד למזל/Data Mining)`);

    ev.checks = checks;
    ev.reasons = reasons;
    ev.passed = reasons.length === 0;

    const raw = (0.5 * oos.sharpe + 0.3 * Math.min(is.sharpe, 3) + 0.2 * Math.max(-3, Math.min(3, f.calmar))) * (0.5 + 0.5 * ev.wfPositive);
    ev.score = round3(raw * Math.max(ev.dsr, 0));
  }

  return { evals, nEff };
}

export function distinctWinners(evals) {
  const passed = evals.filter((e) => e.passed).sort((a, b) => b.score - a.score);
  const bestByCluster = new Map();
  const counts = new Map();
  for (const ev of passed) {
    const key = `${ev.symbol}:${ev.cluster >= 0 ? ev.cluster : ev.strategy.id}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!bestByCluster.has(key)) bestByCluster.set(key, ev);
  }
  const out = [];
  for (const [key, ev] of bestByCluster.entries()) {
    ev.variants = counts.get(key) || 1;
    out.push(ev);
  }
  return out.sort((a, b) => b.score - a.score);
}

// Serialize winner into ATSA universal bot-readable JSON format
export function toWinnerJson(ev) {
  return {
    id: ev.strategy.id,
    symbol: ev.symbol,
    agent: ev.strategy.agent,
    name: ev.strategy.name,
    generation: ev.strategy.generation || 1,
    source: ev.strategy.source || 'quant_swarm',
    rules: ev.strategy.rules,
    signal_now: ev.signalNow,
    status: 'ACTIVE',
    cluster: ev.cluster,
    variants: ev.variants || 1,
    score: ev.score,
    checks: ev.checks,
    metrics: {
      sharpe_in_sample: ev.inSample?.sharpe ?? 0,
      sharpe_out_of_sample: ev.outOfSample?.sharpe ?? 0,
      sharpe_full: ev.full?.sharpe ?? 0,
      deflated_sharpe: ev.dsr,
      stress_2x_sharpe: ev.stressSharpe,
      wf_positive_pct: round1((ev.wfPositive || 0) * 100),
      max_drawdown: ev.full?.maxDrawdown ?? 0,
      total_return: ev.full?.totalReturn ?? 0,
      cagr: ev.full?.cagr ?? 0,
      trades: ev.full?.trades ?? 0,
      win_rate: ev.full?.winRate ?? 0,
      profit_factor: ev.full?.profitFactor ?? 0,
      effective_trials: ev.trialsEff || 0,
    },
    verifiedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 5. FULL MULTI-SYMBOL SWARM HUNT + RE-VALIDATION / DEMOTION ENGINE
// ============================================================================

export async function runAtsaSwarmHunt({
  datasets, // Array of { symbol, candles, periodsPerYear?, source? }
  previousWinners = [],
  gateCfg = DEFAULT_ATSA_GATE,
  generations = 3,
  llmCallFn = null,
} = {}) {
  const startedAt = Date.now();
  const allEvals = [];
  const briefs = [];
  const activeWinners = [];
  const demotedWinners = [];

  const agentStats = {};
  for (const p of [...ATSA_PERSONAS, { key: 'evolver', title: 'Strategy Evolver', heTitle: 'אבולוציית אסטרטגיות', icon: '🧬' }]) {
    agentStats[p.key] = { key: p.key, title: p.title, heTitle: p.heTitle, icon: p.icon, pitched: 0, survived: 0, bestName: null, bestScore: -99 };
  }

  // Re-validate yesterday's stored winners on fresh data & demote any that decayed!
  const prevBySymbol = new Map();
  for (const w of previousWinners || []) {
    if (!w?.symbol || !w?.rules) continue;
    if (!prevBySymbol.has(w.symbol)) prevBySymbol.set(w.symbol, []);
    prevBySymbol.get(w.symbol).push(w);
  }

  for (const ds of datasets || []) {
    if (!ds?.candles || ds.candles.length < 180) continue;
    const periodsPerYear = ds.periodsPerYear || (/BTC|ETH|SOL/i.test(ds.symbol) ? 365 : 252);
    const series = prepareBarSeries(ds.candles, ds.symbol);
    const brief = analyzeMarketBrief(series, periodsPerYear);
    brief.dataSource = ds.source || 'Real Market Data';
    briefs.push(brief);

    // Generation 1: 6 Specialist Quant Agents (+ optional parallel LLM ideas)
    const gen1Map = new Map();
    for (const s of generateSpecialistHypotheses(brief)) gen1Map.set(s.id, s);
    if (typeof llmCallFn === 'function') {
      const llmIdeas = await generateLlmSwarmProposals(brief, llmCallFn);
      for (const s of llmIdeas) gen1Map.set(s.id, s);
    }
    // Also inject previous winners for this symbol so they are strictly re-tested on fresh bars
    const prevList = prevBySymbol.get(ds.symbol) || [];
    for (const pw of prevList) {
      if (!gen1Map.has(pw.id)) {
        gen1Map.set(pw.id, {
          id: pw.id,
          symbol: ds.symbol,
          agent: pw.agent || 'evolver',
          name: pw.name,
          generation: pw.generation || 1,
          source: 'revalidated_incumbent',
          rules: pw.rules,
        });
      }
    }

    const symEvals = [];
    const seenIds = new Set();
    const evalBatch = (strats) => {
      for (const st of strats) {
        if (seenIds.has(st.id)) continue;
        seenIds.add(st.id);
        const ev = evaluateStrategyOnSeries(series, st, gateCfg, periodsPerYear);
        symEvals.push(ev);
        const bucket = agentStats[st.agent] || agentStats.evolver;
        bucket.pitched++;
      }
    };

    evalBatch(Array.from(gen1Map.values()));

    // Generations 2..N: Strategy Evolver mutates the strongest leaders & repairs failure modes
    const gens = Math.max(1, Math.min(3, Number(generations) || 3));
    for (let g = 2; g <= gens; g++) {
      applyAtsaGate(symEvals, gateCfg);
      const topLeaders = [...symEvals]
        .filter((e) => !e.error && e.outOfSample && e.full?.trades >= 12)
        .sort((a, b) => (b.outOfSample.sharpe + b.inSample.sharpe * 0.5) - (a.outOfSample.sharpe + a.inSample.sharpe * 0.5))
        .slice(0, 10);
      const evolved = evolveStrategies(topLeaders, ds.symbol, g);
      evalBatch(evolved);
    }

    // Final 7-Test Brutal Robustness Gate with correlation-clustered effective trials
    applyAtsaGate(symEvals, gateCfg);
    allEvals.push(...symEvals);

    // Check incumbent winners for demotion
    const evalById = new Map(symEvals.map((e) => [e.strategy.id, e]));
    for (const pw of prevList) {
      const freshEv = evalById.get(pw.id);
      if (freshEv && !freshEv.passed) {
        demotedWinners.push({
          ...pw,
          status: 'DEMOTED',
          demotedAt: new Date().toISOString(),
          demotionReasons: freshEv.reasons,
          freshOosSharpe: freshEv.outOfSample?.sharpe ?? 0,
          freshDsr: freshEv.dsr,
        });
      }
    }

    // Extract distinct cluster winners for this symbol
    const symWinners = distinctWinners(symEvals);
    for (const w of symWinners) {
      activeWinners.push(toWinnerJson(w));
      const bucket = agentStats[w.strategy.agent] || agentStats.evolver;
      bucket.survived++;
      if (w.score > bucket.bestScore) {
        bucket.bestScore = w.score;
        bucket.bestName = `${w.symbol}: ${w.strategy.name}`;
      }
    }
  }

  // Build 7-Test Survival Funnel Counters across all tested strategies
  const funnel = {
    totalTested: allEvals.length,
    passedTrades: 0,
    passedSharpeIs: 0,
    passedSharpeOos: 0,
    passedDrawdown: 0,
    passedWf: 0,
    passedStress2x: 0,
    passedDsr: 0,
    distinctSurvivors: activeWinners.length,
  };
  for (const e of allEvals) {
    const c = e.checks || {};
    if (c.trades) {
      funnel.passedTrades++;
      if (c.sharpe_is) {
        funnel.passedSharpeIs++;
        if (c.sharpe_oos) {
          funnel.passedSharpeOos++;
          if (c.drawdown) {
            funnel.passedDrawdown++;
            if (c.walk_forward) {
              funnel.passedWf++;
              if (c.cost_stress) {
                funnel.passedStress2x++;
                if (c.deflated_sharpe) funnel.passedDsr++;
              }
            }
          }
        }
      }
    }
  }

  // Sort active winners globally by composite DSR-adjusted score
  activeWinners.sort((a, b) => b.score - a.score);

  // Sample of recently killed strategies (for live transparency)
  const killedSamples = allEvals
    .filter((e) => !e.passed && e.full)
    .sort((a, b) => (b.inSample?.sharpe || 0) - (a.inSample?.sharpe || 0))
    .slice(0, 12)
    .map((e) => ({
      symbol: e.symbol,
      agent: e.strategy.agent,
      name: e.strategy.name,
      isSharpe: e.inSample?.sharpe ?? 0,
      oosSharpe: e.outOfSample?.sharpe ?? 0,
      stressSharpe: e.stressSharpe,
      dsr: e.dsr,
      reasons: e.reasons,
    }));

  return {
    engine: 'Alta Capital × ATSA 24/7 AI Quant Swarm',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    usedLlm: typeof llmCallFn === 'function',
    gateConfig: { ...DEFAULT_ATSA_GATE, ...gateCfg },
    funnel,
    agents: Object.values(agentStats),
    briefs,
    winners: activeWinners,
    demoted: demotedWinners,
    killedSamples,
  };
}

// ============================================================================
// 6. SYNTHETIC DEMO BENCHMARK MARKETS (EXPLICIT `atsa live --demo` MODE ONLY!)
// ============================================================================

export function buildDemoMarkets(bars = 1600) {
  // Deterministic Mulberry32 PRNG so demo benchmark is reproducible
  const mkRng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const randn = (rng) => {
    const u = Math.max(1e-9, rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  const makeCandles = (closes, seed) => {
    const rng = mkRng(seed);
    const startMs = Date.UTC(2021, 0, 1);
    return closes.map((c, i) => {
      const prev = i > 0 ? closes[i - 1] : c;
      const o = prev * (1 + randn(rng) * 0.002);
      const hi = Math.max(o, c) * (1 + Math.abs(randn(rng)) * 0.006);
      const lo = Math.min(o, c) * (1 - Math.abs(randn(rng)) * 0.006);
      return { t: startMs + i * 86400000, o, h: hi, l: lo, c, v: 1000 + Math.round(rng() * 5000) };
    });
  };

  // DEMO-A: Persistent Trend Regimes (momentum inefficiency)
  const rngA = mkRng(101);
  const cA = [100];
  let drift = 0.003;
  for (let i = 1; i < bars; i++) {
    if (rngA() < 0.014) drift = -drift;
    const r = drift + 0.011 * randn(rngA);
    cA.push(Math.max(5, cA[i - 1] * (1 + r)));
  }

  // DEMO-C: Shock Reversal (strong bounce over next 5 bars after -2 sigma down bar)
  const rngC = mkRng(303);
  const cC = [100];
  let bounceLeft = 0;
  for (let i = 1; i < bars; i++) {
    let r = 0.0003 + 0.012 * randn(rngC);
    if (bounceLeft > 0) {
      r += 0.011;
      bounceLeft--;
    } else if (rngC() < 0.032) {
      r = -0.036 - Math.abs(randn(rngC)) * 0.01;
      bounceLeft = 4;
    }
    cC.push(Math.max(5, cC[i - 1] * (1 + r)));
  }

  return [
    { symbol: 'DEMO-A', candles: makeCandles(cA, 111), periodsPerYear: 252, source: 'DEMO_SYNTHETIC (Hidden Trend Edge)' },
    { symbol: 'DEMO-C', candles: makeCandles(cC, 333), periodsPerYear: 252, source: 'DEMO_SYNTHETIC (Hidden Shock Reversal)' },
  ];
}

function round1(n) { return Math.round((Number(n) || 0) * 10) / 10; }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
function round4(n) { return Math.round((Number(n) || 0) * 10000) / 10000; }
