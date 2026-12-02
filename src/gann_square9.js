// Gann Square of 9 — full calculator logic ported from the "מחשבון תאריכים ומחירים לפי הריבוע של 9" workbook.
// Provides price levels (Square of 9 up/down from a pivot), range-eighths (high-low divided into 8),
// and Gann time cycles (day/week offsets from a date).

// Square of 9 price levels: levels = (sqrt(pivot) ± i*step)^2, step in sqrt-space (default 0.25 = 1/8 turn).
export function square9Levels(pivot, count = 12, step = 0.25) {
  const root = Math.sqrt(Math.max(Number(pivot) || 1, 1e-9));
  const up = [];
  const down = [];
  for (let i = 1; i <= count; i++) {
    const inc = i * step;
    up.push(Math.pow(root + inc, 2));
    down.push(Math.pow(Math.max(root - inc, 0.05), 2));
  }
  return { up, down, root };
}

// Build a Gann Square of 9 from TWO chosen price points (high & low) instead of a single pivot.
// The square "opens" on both points: levels are derived from each anchor and merged,
// and the range between them defines the square's 8/8 (100%) span (range eighths).
export function square9FromTwoPoints(highPrice, lowPrice, count = 12, step = 0.25) {
  const hi = Number(highPrice);
  const lo = Number(lowPrice);
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return { up: [], down: [], range: 0, levels: [] };
  const high = Math.max(hi, lo);
  const low = Math.min(hi, lo);
  const range = high - low;
  // Levels from the high (downward) and from the low (upward), Square of 9 style.
  const fromHigh = square9Levels(high, count, step);
  const fromLow = square9Levels(low, count, step);
  // Range eighths across the two chosen points.
  const eighths = rangeEighths(high, low);
  // Merge unique levels (rounded) sorted ascending.
  const set = new Set();
  const all = [...fromHigh.down, ...fromLow.up, ...eighths, high, low];
  for (const v of all) set.add(+v.toFixed(6));
  const levels = [...set].sort((a, b) => a - b);
  return { high, low, range, up: fromLow.up, down: fromHigh.down, eighths, levels, fromHigh, fromLow };
}

// Nearest up level strictly above price, and nearest down level strictly below price.
export function nearestLevels(price, count = 12, step = 0.25) {
  const { up, down } = square9Levels(price, count, step);
  const upLevel = up.find((v) => v > price) || up[up.length - 1];
  const downLevel = [...down].reverse().find((v) => v < price) || down[0];
  return { upLevel, downLevel, up, down };
}

// Range eighths: divide [low, high] into 8 equal parts (Gann range vibration).
export function rangeEighths(high, low) {
  const hi = Number(high);
  const lo = Number(low);
  if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi <= lo) return [];
  const step = (hi - lo) / 8;
  const out = [];
  for (let i = 0; i <= 8; i++) out.push(lo + step * i);
  return out;
}

// Gann time cycles: offsets in days (including half-days) from a start date.
export function gannTimeCycles(startDate, maxDays = 28) {
  const base = startDate instanceof Date ? startDate.getTime() : new Date(startDate).getTime();
  if (!Number.isFinite(base)) return [];
  const out = [];
  for (let d = 0.5; d <= maxDays; d += 0.5) {
    out.push(new Date(base + d * 86400000));
  }
  return out;
}

// Convert a Gann angle (degrees) to a price vibration: price = (sqrt(base) ± deg/360*2)^2? 
// Gann: 360° = 2 units in sqrt space, so 1° = 2/360 = 1/180.
export function angleToPrice(basePrice, degrees, direction = 1) {
  const root = Math.sqrt(Math.max(Number(basePrice) || 1, 1e-9));
  const inc = (Number(degrees) || 0) / 180; // degrees -> sqrt units
  const newRoot = direction >= 0 ? root + inc : root - inc;
  return Math.pow(Math.max(newRoot, 0.05), 2);
}

// Standard Gann square-of-9 degree offsets (45°, 90°, 135°, 180°, 225°, 270°, 315°, 360°)
// expressed as sqrt-space increments (deg/180).
export const GANN_DEGREES = [45, 90, 135, 180, 225, 270, 315, 360];

export function degreeLevels(price) {
  const up = GANN_DEGREES.map((d) => angleToPrice(price, d, 1));
  const down = GANN_DEGREES.map((d) => angleToPrice(price, d, -1));
  return { up, down };
}