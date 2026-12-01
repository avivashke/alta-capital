// Regime features, derived from the candles the system already has. Nothing here fetches data or
// adds search parameters: these are fixed, dimensionless descriptions of the market state that
// signals can condition on and that the book builder uses to cut sub-periods for resilience tests.
//
// Four families of features, per bar:
//   vol     — gated/realised volatility level and how unusual it is   (atrPct, volPct, volRatio)
//   slope   — curve structure: short EMA versus long EMA and its slope
//   range   — dispersion of movement (true range / close versus its own long mean)
//   mom     — momentum at three horizons and their alignment
//
// The regime label is a deterministic function of slope and volatility, so the same bar is the same
// regime in calibration, in the walk-forward folds and in any later report.

import { atr, ema, roc } from './indicators.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function regimeFeatures(candles, opts = {}) {
  const shortP = Math.max(5, Math.round(opts.shortAtr || 14));
  const longP = Math.max(20, Math.round(opts.longAtr || 60));
  const fastP = Math.max(5, Math.round(opts.fastEma || 20));
  const slowP = Math.max(20, Math.round(opts.slowEma || 60));
  const lookback = Math.max(120, Math.round(opts.volLook || 250));
  const closes = candles.map((c) => c.c);
  const atrShort = atr(candles, shortP);
  const atrLong = atr(candles, longP);
  const fast = ema(closes, fastP);
  const slow = ema(closes, slowP);
  const momShort = roc(closes, 5);
  const momMid = roc(closes, 20);
  const momLong = roc(closes, 60);

  const atrPct = closes.map((c, i) => (atrShort[i] && c > 0 ? (atrShort[i] / c) * 100 : null));
  const volRatio = atrPct.map((v, i) => (v != null && atrLong[i] && closes[i] > 0 ? v / ((atrLong[i] / closes[i]) * 100) : null));
  const slope = closes.map((c, i) => (fast[i] != null && slow[i] > 0 ? fast[i] / slow[i] - 1 : null));
  const rangePct = candles.map((c, i) => {
    const tr = atrShort[i];
    return tr && c.c > 0 ? (tr / c.c) * 100 : null;
  });

  // Percentile of current volatility inside its own trailing window: this is the "gated volatility"
  // part — absolute ATR% is not comparable across assets, its rank is.
  const volPct = atrPct.map((v, i) => {
    if (v == null) return null;
    let below = 0;
    let total = 0;
    for (let j = Math.max(0, i - lookback); j < i; j += 1) {
      if (atrPct[j] == null) continue;
      total += 1;
      if (atrPct[j] <= v) below += 1;
    }
    return total > 60 ? clamp01(below / total) : null;
  });

  // The label has to describe the tape, not the last two weeks: a 200-bar trend filter with its own
  // slope. Measuring 2022 with EMA20/EMA60 labelled most of it "bull" (violent rallies inside a
  // downtrend), which is exactly the mislabeling this gate exists to prevent.
  const trend = ema(closes, Math.max(100, Math.round(opts.trendEma || 200)));
  const trendSlopeP = Math.max(5, Math.round(opts.trendSlope || 20));
  const trendSlope = closes.map((_, i) => (trend[i] != null && trend[i - trendSlopeP] > 0 ? trend[i] / trend[i - trendSlopeP] - 1 : null));
  const volCalm = opts.volCalm == null ? 0.98 : Number(opts.volCalm);
  const confirm = Math.max(1, Math.round(opts.confirm || 5));
  const raw = closes.map((c, i) => {
    const tr = trend[i];
    const ts = trendSlope[i];
    const v = volPct[i];
    if (tr == null || ts == null) return null;
    // Extreme volatility overrides direction: that is when trend following stops working.
    if (v != null && v >= volCalm) return 'sideways';
    if (c > tr && ts > 0) return 'bull';
    if (c < tr && ts < 0) return 'bear';
    return 'sideways';
  });
  const label = new Array(raw.length).fill(null);
  let state = null;
  let pending = null;
  let pendingRun = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const want = raw[i];
    if (want == null) { label[i] = state; continue; }
    if (state == null) { state = want; label[i] = state; continue; }
    if (want === state) { pending = null; pendingRun = 0; label[i] = state; continue; }
    if (want === pending) pendingRun += 1;
    else { pending = want; pendingRun = 1; }
    if (pendingRun >= confirm) { state = pending; pending = null; pendingRun = 0; }
    label[i] = state;
  }

  return { atrPct, volPct, volRatio, slope, rangePct, momShort, momMid, momLong, label };
}

/** Contiguous runs of one regime label, long enough to be a real sample. */
export function regimeSegments(candles, { minBars = 60, maxPerLabel = 3, ...opts } = {}) {
  const { label } = regimeFeatures(candles, opts);
  const runs = [];
  let start = null;
  let current = null;
  for (let i = 0; i < label.length; i += 1) {
    const l = label[i];
    if (l !== current) {
      if (current && start != null && i - start >= minBars) runs.push({ label: current, from: start, to: i });
      current = l;
      start = l == null ? null : i;
    }
  }
  if (current && start != null && label.length - start >= minBars) runs.push({ label: current, from: start, to: label.length });
  const out = [];
  for (const l of ['bull', 'bear', 'sideways']) {
    out.push(...runs.filter((r) => r.label === l).sort((a, b) => (b.to - b.from) - (a.to - a.from)).slice(0, maxPerLabel));
  }
  return out.sort((a, b) => a.from - b.from);
}

/** The train window as a partition into regime periods: fixed-size blocks classified by their
 * majority label, then consecutive blocks with the same label merged. This covers the whole slice
 * (no gaps, no leftover bars) and gives periods long enough to hold a real sample of trades. */
export function regimePeriods(candles, { block = 60, minBlocks = 2, ...opts } = {}) {
  const { label } = regimeFeatures(candles, opts);
  const blocks = [];
  for (let i = 0; i < label.length; i += block) {
    const end = Math.min(label.length, i + block);
    const counts = {};
    for (let j = i; j < end; j += 1) if (label[j]) counts[label[j]] = (counts[label[j]] || 0) + 1;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    blocks.push({ from: i, to: end, label: best ? best[0] : null });
  }
  const periods = [];
  for (const b of blocks) {
    const last = periods[periods.length - 1];
    if (last && last.label === b.label) last.to = b.to;
    else periods.push({ label: b.label, from: b.from, to: b.to });
  }
  return periods.filter((p) => p.label && (p.to - p.from) >= block * minBlocks - 1);
}

/** Alignment of the three momentum horizons: +1 all up, -1 all down, 0 mixed. */
export function momentumAlignment(f) {
  return f.momShort.map((_, i) => {
    const a = f.momShort[i];
    const b = f.momMid[i];
    const c = f.momLong[i];
    if (a == null || b == null || c == null) return 0;
    if (a > 0 && b > 0 && c > 0) return 1;
    if (a < 0 && b < 0 && c < 0) return -1;
    return 0;
  });
}
