// Proven-level target selection, shared by the backtest engine and the live trading room.
//
// The Gann proof gate supplies levels; a trade's take-profit is the nearest *proven* level in
// the trade direction, bounded by how many R are acceptable. Keeping this in one module means
// the runtime (Nostro trading room) opens exactly the target geometry that was measured, and
// the profitability report cannot drift from what the fleet actually trades.

/** Normalises gate levels (numbers or {price}) into a sorted-positive unique price list. */
export function normalizeLevels(levels) {
  const raw = Array.isArray(levels) ? levels : [];
  return raw
    .map((l) => (typeof l === 'number' ? l : Number(l?.price)))
    .filter((p) => Number.isFinite(p) && p > 0);
}

/**
 * Nearest proven level in the trade direction between minR and maxR of stop distance.
 * Falls back to the fixed R multiple when no proven level sits inside the window.
 */
export function levelTargetFromLevels({ levels, entry, dir, stopDist, rr = 2, minR = 0.9, maxR = 6 } = {}) {
  const list = normalizeLevels(levels);
  const fallback = entry + dir * stopDist * rr;
  if (!list.length || !Number.isFinite(entry) || !(stopDist > 0)) return fallback;
  const seq = dir > 0
    ? [...new Set(list)].sort((a, b) => a - b)
    : [...new Set(list)].sort((a, b) => b - a);
  const minDist = stopDist * (Number.isFinite(minR) ? minR : 0.9);
  const maxDist = stopDist * (Number.isFinite(maxR) ? maxR : 6);
  for (const p of seq) {
    const dist = Math.abs(p - entry);
    if (dist < minDist) continue;
    if (dist > maxDist) break;
    return p;
  }
  return fallback;
}

/** Entry confirmation: a proven level must sit within `confirmPct` of the entry price. */
export function levelConfirmsEntry({ levels, entry, dir, confirmPct = 0 } = {}) {
  const pct = Number(confirmPct);
  if (!(pct > 0)) return true;
  const list = normalizeLevels(levels);
  if (!list.length) return true;
  const seq = dir > 0
    ? [...new Set(list)].sort((a, b) => b - a)
    : [...new Set(list)].sort((a, b) => a - b);
  const band = entry * pct;
  return seq.some((p) => Math.abs(p - entry) <= band);
}
