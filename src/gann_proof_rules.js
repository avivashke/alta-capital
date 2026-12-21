// Causal Gann rule evaluators for the proof engine.
//
// Every rule returns point-in-time predictions:
//   { decisionIdx, dueIdx, anchorIdx, target, hit }
// - decisionIdx: the bar at which the prediction is made (only data <= this bar is used).
// - dueIdx: the last bar needed to score it. A prediction whose dueIdx is past the
//   evaluation window is dropped as unresolved, never counted as a hit or a miss.
// - anchorIdx: the pivot that produced it. Pivots are only used after their knownIdx.
//
// Features: shiftBars moves the projected date (used by the shifted-date control).

import { gannSq9Price } from './gann.js';

const DAY = 86400000;

function barMsOf(candles) {
  const n = Math.min(60, candles.length - 1);
  if (n < 1) return DAY;
  let sum = 0;
  for (let i = candles.length - n; i < candles.length; i++) sum += candles[i].t - candles[i - 1].t;
  return Math.max(1, sum / n);
}

function lowerBoundBar(candles, targetT, toIdx) {
  let lo = 0; let hi = toIdx;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t >= targetT) hi = mid; else lo = mid + 1;
  }
  if (candles[lo].t < targetT) return -1;
  return lo;
}

function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(0);
  let acc = 0;
  for (let i = 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c),
    );
    acc = i <= period ? acc + tr / period : (acc * (period - 1) + tr) / period;
    out[i] = i >= period ? acc : tr;
  }
  return out;
}

/**
 * Calendar-day time cycle from a confirmed pivot: "a turning point recurs about N days
 * after a pivot". typeMatch requires high->high / low->low. orb uses the ±6% window.
 */
export function timeCycleRule({ days, orb = false, typeMatch = false } = {}) {
  const id = `cycle_${days}${orb ? '_orb' : ''}${typeMatch ? '_type' : ''}`;
  const toleranceBars = (params = {}) => {
    const d = Number.isFinite(params.days) ? params.days : days;
    const useOrb = params.orb ?? orb;
    const period = d * DAY;
    return useOrb ? Math.max(2, Math.round((period / DAY) * 0.06)) : 2;
  };
  return {
    id,
    family: 'time',
    // A placebo date must sit outside the rule's own tolerance window.
    minPlaceboShiftBars: (params = {}) => toleranceBars(params) + 1,
    evaluate({ candles, pivots, params = {}, fromIdx, toIdx, shiftBars = 0 }) {
      const d = Number.isFinite(params.days) ? params.days : days;
      const useOrb = params.orb ?? orb;
      const useType = params.typeMatch ?? typeMatch;
      const ms = barMsOf(candles);
      const period = d * DAY;
      const tolBars = useOrb ? Math.max(2, Math.round((period / ms) * 0.06)) : 2;
      const tol = tolBars * ms;
      const lastT = candles[toIdx].t;
      const predictions = [];
      const report = {};
      const confirmBarsMax = Math.max(0, ...pivots.map((p) => (Number.isFinite(p.confirmBars) ? p.confirmBars : 0)), 0);
      const resolutionT = tol + (confirmBarsMax + 1) * ms;
      const seen = new Set();
      // Pivots sorted by time once, so the +/- tol window lookup is a binary search
      // (same result as scanning every pivot for every target, much faster on 4h data).
      const byT = [...pivots].sort((a, b) => a.t - b.t);
      const tArr = byT.map((q) => q.t);
      const lowerT = (x) => {
        let lo = 0; let hi = byT.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (tArr[m] < x) lo = m + 1; else hi = m; }
        return lo;
      };
      for (const p of pivots) {
        if (p.idx > toIdx) continue;
        const knownT = Number.isFinite(p.knownAt) ? p.knownAt : p.t;
        for (let k = 1; k <= 40; k++) {
          const target = p.t + k * period + shiftBars * ms;
          if (target > lastT) break;
          if (target < knownT) continue; // CAUSAL: anchor must be confirmed first
          const di = lowerBoundBar(candles, target, toIdx);
          if (di < 0 || di < fromIdx || di > toIdx) continue;
          if (target + resolutionT > lastT) continue; // outcome cannot be fully known yet
          let near = null;
          for (let j = lowerT(target - tol); j < byT.length && tArr[j] <= target + tol; j++) {
            const q = byT[j];
            if (q.idx <= p.idx) continue;
            if (useType && q.type !== p.type) continue;
            if ((Number.isFinite(q.knownIdx) ? q.knownIdx : q.idx) <= toIdx) { near = q; break; }
          }
          const key = `${p.idx}:${Math.round(target)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const hit = !!near;
          predictions.push({
            decisionIdx: di,
            dueIdx: Math.min(toIdx, di + tolBars + confirmBarsMax + 1),
            anchorIdx: p.idx,
            anchorKnownIdx: Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx,
            target,
            hit,
          });
        }
      }
      void report;
      return { predictions };
    },
  };
}

/**
 * Square of 9 (or Jenkins square-root) price level from a confirmed pivot. The level is
 * tested only after the anchor is confirmed, and the hold outcome needs `holdBars` bars.
 */
export function sq9LevelRule({ degree = 90, formula = 'sq9', horizonBars = 160, holdBars = 6, maxAnchors = 40 } = {}) {
  const id = formula === 'jenkins' ? `jenkins_sqrt_${degree}` : `sq9_${degree}`;
  return {
    id,
    family: formula === 'jenkins' ? 'jenkinsSqrt' : 'price',
    // Price rules do not use target dates, so the date-shift control is not meaningful;
    // the random-anchor control is the primary control for them.
    minPlaceboShiftBars: 1,
    evaluate({ candles, pivots, params = {}, fromIdx, toIdx, shiftBars = 0 }) {
      void shiftBars; // price levels do not move with a date shift; use the random-anchor control
      const deg = Number.isFinite(params.degree) ? params.degree : degree;
      const atr = atrSeries(candles);
      const anchors = pivots.slice(-maxAnchors);
      const predictions = [];
      for (const p of anchors) {
        const knownIdx = Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx;
        const start = Math.max(p.idx + 2, knownIdx + 1);
        const end = Math.min(toIdx - holdBars, start + horizonBars);
        if (end <= start) continue;
        for (const dir of [1, -1]) {
          let level;
          if (formula === 'jenkins') {
            const root = Math.sqrt(p.price) + dir * (deg / 360);
            if (root <= 0) continue;
            level = root * root;
          } else {
            level = gannSq9Price(p.price, deg, dir);
          }
          if (!level) continue;
          for (let i = Math.max(start, fromIdx); i <= end; i++) {
            if (Math.abs(candles[i].c - level) > 0.35 * atr[i]) continue;
            if (i + holdBars > toIdx) break; // unresolved
            const fromAbove = candles[i].c >= level;
            let best = 0;
            let worst = 0;
            for (let j = i + 1; j <= i + holdBars; j++) {
              const mv = candles[j].c - level;
              if (mv > best) best = mv;
              if (mv < worst) worst = mv;
            }
            const hit = fromAbove ? -worst >= atr[i] : best >= atr[i];
            // Fade trade at the touch close for `holdBars` bars (information only).
            const dir = fromAbove ? -1 : 1;
            const grossReturnPct = dir * ((candles[i + holdBars].c - candles[i].c) / candles[i].c) * 100;
            predictions.push({
              decisionIdx: i,
              dueIdx: i + holdBars,
              anchorIdx: p.idx,
              anchorKnownIdx: knownIdx,
              target: level,
              hit,
              grossReturnPct,
            });
            break; // first touch per level and direction, same as the old lab
          }
        }
      }
      return { predictions };
    },
  };
}
