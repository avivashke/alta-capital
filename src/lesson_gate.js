// Single shared definition of the proven-lesson bar (hardened 2026-12-20).
// Before: improved && delta > 0. A +0.2 delta on a -10.52 OOS marked
// improved=1 and became a bias.
// After: all four must hold. Thresholds come from existing gates:
//   MIN_OOS_AFTER=1.5 — firm treats OOS < 1.5 as weak (deskWeak in firm.js).
//   MIN_DELTA=1.0 — 10x promotionDelta=0.1 (store.js settings).
//   MIN_TRADES=12 — MIN_OOS_TRADES (bot_profitability.js).
//   MIN_MEASUREMENTS=2 — repeat check; one lucky run is not proof.
// Pure module with no imports: safe for browser bundles, firm, layers
// and the brain DB. Every writer and reader of lessons must use this.
export const LESSON_PROVEN_MIN_OOS_AFTER = 1.5;
export const LESSON_PROVEN_MIN_DELTA = 1.0;
export const LESSON_PROVEN_MIN_TRADES = 12;
export const LESSON_PROVEN_MIN_MEASUREMENTS = 2;

export function isLessonProven(outcome, { minOosAfter = LESSON_PROVEN_MIN_OOS_AFTER, minDelta = LESSON_PROVEN_MIN_DELTA, minTrades = LESSON_PROVEN_MIN_TRADES, minMeasurements = LESSON_PROVEN_MIN_MEASUREMENTS } = {}) {
  if (!outcome) return false;
  const after = Number(outcome.oosAfter);
  const delta = Number(outcome.oosDelta);
  const trades = Number(outcome.oosTrades ?? outcome.trades);
  const measurements = Number(outcome.measurements);
  if (!Number.isFinite(after) || !Number.isFinite(delta)) return false;
  if (!(after >= minOosAfter)) return false;
  if (!(delta >= minDelta)) return false;
  if (!Number.isFinite(trades) || !(trades >= minTrades)) return false;
  if (!Number.isFinite(measurements) || !(measurements >= minMeasurements)) return false;
  return true;
}
