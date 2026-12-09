// Frozen holdout: a final slice of real history that no search, no filter and no
// parameter choice is allowed to see. Selection runs on the bars before it; the
// verdict is read once, after the fact.
//
// A 70/30 split whose "out-of-sample" window was read thousands of times during
// tuning is not out-of-sample. This module adds a gap between the training data
// and the frozen window, so the last bars an optimiser could touch are not the
// bars the verdict is graded on.

export const FROZEN_HOLDOUT = Object.freeze({
  pct: 0.15,
  minBars: 120,
  gapBars: 20,
});

/**
 * Split candles into a searchable prefix and a frozen tail with a gap between.
 * The holdout is opened by running the backtest on the FULL series with
 * `startIdx = holdoutStart`, so indicators warm up on bars the bot may see but
 * the trade window starts after the gap.
 */
export function splitFrozenHoldout(candles, options = {}) {
  const list = Array.isArray(candles) ? candles : [];
  const n = list.length;
  const pct = Number.isFinite(Number(options.pct)) ? Number(options.pct) : FROZEN_HOLDOUT.pct;
  const minBars = Number.isFinite(Number(options.minBars)) ? Number(options.minBars) : FROZEN_HOLDOUT.minBars;
  const gapBars = Number.isFinite(Number(options.gapBars)) ? Number(options.gapBars) : FROZEN_HOLDOUT.gapBars;
  const holdoutBars = Math.max(minBars, Math.floor(n * pct));
  if (!n || holdoutBars >= n) {
    return { ok: false, reason: 'short-history', trainEnd: n, holdoutStart: n, holdoutEnd: n, gapBars, holdoutBars: 0, trainBars: n };
  }
  const holdoutStart = Math.max(1, n - holdoutBars);
  const trainEnd = Math.max(1, holdoutStart - Math.max(0, gapBars));
  return {
    ok: trainEnd > 0 && n - holdoutStart > 0,
    trainEnd,
    holdoutStart,
    holdoutEnd: n,
    gapBars,
    holdoutBars: n - holdoutStart,
    trainBars: trainEnd,
    from: list[trainEnd]?.t || null,
    to: list[n - 1]?.t || null,
  };
}

/** The bars a parameter search may use: everything before the gap. */
export function trainCandlesFor(candles, options = {}) {
  const split = splitFrozenHoldout(candles, options);
  if (!split.ok) return { split, candles: [] };
  return { split, candles: candles.slice(0, split.trainEnd) };
}

/**
 * Verdict for the frozen window. A bot must be positive on bars no search could
 * touch — the only evidence that a positive number survives the next market.
 */
export function frozenHoldoutVerdict(metrics, { minReturnPct = 0, minTrades = 3 } = {}) {
  if (!metrics) return { ok: false, reasons: ['אין מדידת holdout'] };
  const reasons = [];
  if (!(Number(metrics.trades) >= minTrades)) reasons.push(`מעט מדי עסקאות ב-Holdout (${metrics.trades || 0}/${minTrades})`);
  if (!(Number(metrics.returnPct) > minReturnPct)) reasons.push(`Holdout לא חיובי (${metrics.returnPct ?? 0}%)`);
  return {
    ok: reasons.length === 0,
    reasons,
    returnPct: Number(metrics.returnPct) || 0,
    trades: Number(metrics.trades) || 0,
    profitFactor: Number(metrics.profitFactor) || 0,
  };
}
