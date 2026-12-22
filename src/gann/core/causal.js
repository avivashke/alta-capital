// Point-in-time (causal, zero-lookahead) Gann primitives (src/gann/core/causal.js).
// Every function strictly slices candles[0..barIdx] and enforces p.knownIdx <= barIdx.
import { detectMajorPivots, gannSq9Price } from '../../gann.js';

/**
 * Returns only pivots whose confirmation delay has elapsed by `barIdx` (`knownIdx <= barIdx`).
 * Slicing `candles` at `barIdx + 1` guarantees future bars cannot influence pivot detection.
 */
export function confirmedPivotsAt(candles, barIdx, { lookback = 12, confirmBars = lookback } = {}) {
  if (!Array.isArray(candles) || candles.length === 0 || barIdx < 0) return [];
  const end = Math.min(candles.length - 1, Math.floor(barIdx));
  const confirm = Math.max(lookback, Number.isFinite(confirmBars) ? confirmBars : lookback);
  const prefix = candles.slice(0, end + 1);
  const pivots = detectMajorPivots(prefix, lookback, { confirmBars: confirm });
  return pivots.filter((p) => Number.isFinite(p.knownIdx) && p.knownIdx <= end && p.idx + confirm <= end);
}

/**
 * Point-in-time Square-of-9 price projections anchored ONLY on the most recent
 * confirmed high and confirmed low known at `barIdx`.
 */
export function causalSq9LevelsAt(candles, barIdx, {
  lookback = 12,
  confirmBars = lookback,
  degrees = [45, 90, 135, 180, 270, 360],
} = {}) {
  const pivots = confirmedPivotsAt(candles, barIdx, { lookback, confirmBars });
  let lastHigh = null;
  let lastLow = null;
  for (let i = pivots.length - 1; i >= 0; i--) {
    if (!lastHigh && pivots[i].type === 'high') lastHigh = pivots[i];
    if (!lastLow && pivots[i].type === 'low') lastLow = pivots[i];
    if (lastHigh && lastLow) break;
  }
  const levels = [];
  if (lastLow) {
    for (const deg of degrees) {
      const px = gannSq9Price(lastLow.price, deg);
      if (Number.isFinite(px) && px > 0) levels.push({ anchorType: 'low', anchorIdx: lastLow.idx, knownIdx: lastLow.knownIdx, degree: deg, price: +px.toFixed(6) });
    }
  }
  if (lastHigh) {
    for (const deg of degrees) {
      const px = gannSq9Price(lastHigh.price, -deg);
      if (Number.isFinite(px) && px > 0) levels.push({ anchorType: 'high', anchorIdx: lastHigh.idx, knownIdx: lastHigh.knownIdx, degree: -deg, price: +px.toFixed(6) });
    }
  }
  return { barIdx, lastHigh, lastLow, levels };
}

/**
 * Verifies strict causal truncation invariance: evaluating `fn(candles, cutIdx)` on the
 * full history must produce identical JSON output to `fn(candles.slice(0, cutIdx + 1), cutIdx)`.
 */
export function verifyTruncationInvariance(fn, candles, cutIdx) {
  const onFull = JSON.stringify(fn(candles, cutIdx));
  const onPrefix = JSON.stringify(fn(candles.slice(0, cutIdx + 1), cutIdx));
  return { invariant: onFull === onPrefix, onFull, onPrefix };
}
