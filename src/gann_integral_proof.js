// Integral W.D. Gann Multi-Decade Proof & Multi-Horizon Forecast Engine
// Integrates ALL Gann systems (Sq9, Hexagon, Gann Angles & Eighths, Master Time Cycles/Anniversaries,
// Planetary Longitudes, Jenkins √Price Time, Musical Octaves) across full multi-decade history (up to 45+ years),
// audits Major & Minor Turning Points empirically against random baseline, ranks the strongest proven
// configurations per asset, and projects interactive forecasts for 1M / 6M / 1Y / Multi-Year (3–5Y).

import {
  gannSq9Price,
  computePlanetaryLongitudes,
  computeMusicalOctaveHarmonics,
  autoScaleForPrice,
} from './gann.js';

const DAY_MS = 86400000;

function fmtDate(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toISOString().slice(0, 10); } catch { return '—'; }
}

function angularDiff(a, b) {
  const d = Math.abs(((a - b + 540) % 360) - 180);
  return d;
}

/**
 * Extract Major (macro structural) and Minor (swing) turning points across multi-decade daily bars.
 */
export function extractMajorAndMinorPivots(candles = []) {
  const n = candles.length;
  if (n < 60) return { majorPivots: [], minorPivots: [] };

  const findPivots = (lookback, minSwingPct) => {
    const raw = [];
    for (let i = lookback; i < n - lookback; i++) {
      const h = candles[i].h;
      const l = candles[i].l;
      let isHigh = true;
      let isLow = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if (candles[j].h > h) isHigh = false;
        if (candles[j].l < l) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) raw.push({ idx: i, t: candles[i].t, price: h, type: 'H' });
      else if (isLow) raw.push({ idx: i, t: candles[i].t, price: l, type: 'L' });
    }
    // Filter alternating pivots by minimum percentage swing
    const filtered = [];
    for (const p of raw) {
      if (!filtered.length) {
        filtered.push(p);
        continue;
      }
      const last = filtered[filtered.length - 1];
      if (p.type === last.type) {
        if ((p.type === 'H' && p.price > last.price) || (p.type === 'L' && p.price < last.price)) {
          filtered[filtered.length - 1] = p;
        }
      } else {
        const movePct = Math.abs((p.price - last.price) / Math.max(1e-9, last.price)) * 100;
        if (movePct >= minSwingPct) {
          filtered.push(p);
        }
      }
    }
    return filtered;
  };

  const majorPivots = findPivots(35, 14.0).map((p) => ({ ...p, scale: 'major' }));
  const rawMinor = findPivots(10, 4.5);
  const majorIdxSet = new Set(majorPivots.map((p) => p.idx));
  const minorPivots = rawMinor
    .filter((p) => !majorIdxSet.has(p.idx))
    .map((p) => ({ ...p, scale: 'minor' }));

  return { majorPivots, minorPivots };
}

/**
 * Helper: check if `price` hits a Square of 9 cardinal/ordinal level from `anchor` within `tolPct`.
 */
function hitsSq9(anchor, price, tolPct = 1.6) {
  if (!(anchor > 0) || !(price > 0)) return null;
  const sqrtA = Math.sqrt(anchor);
  const sqrtP = Math.sqrt(price);
  const deltaDeg = Math.abs(sqrtP - sqrtA) * 180;
  // Check distance to nearest 45° (cardinal 90/180/270/360 or ordinal 45/135/225/315)
  const mod90 = Math.min(deltaDeg % 90, 90 - (deltaDeg % 90));
  const nearestStep = Math.round(deltaDeg / 90) * 90;
  if (nearestStep === 0) return null;
  const targetPx = Math.pow(sqrtA + (sqrtP >= sqrtA ? 1 : -1) * (nearestStep / 180), 2);
  const errPct = Math.abs((price - targetPx) / price) * 100;
  if (errPct <= tolPct && mod90 <= 12) {
    return { deg: nearestStep, targetPx: +targetPx.toFixed(2), errPct: +errPct.toFixed(2) };
  }
  return null;
}

/**
 * Helper: check if `price` hits a Hexagon (60°/120°/180°/240°/300°/360°) level from `anchor`.
 */
function hitsHexagon(anchor, price, tolPct = 1.6) {
  if (!(anchor > 0) || !(price > 0)) return null;
  const sqrtA = Math.sqrt(anchor);
  const sqrtP = Math.sqrt(price);
  const deltaDeg = Math.abs(sqrtP - sqrtA) * 180;
  const nearest60 = Math.round(deltaDeg / 60) * 60;
  if (nearest60 === 0) return null;
  const targetPx = Math.pow(sqrtA + (sqrtP >= sqrtA ? 1 : -1) * (nearest60 / 180), 2);
  const errPct = Math.abs((price - targetPx) / price) * 100;
  if (errPct <= tolPct) {
    return { deg: nearest60, targetPx: +targetPx.toFixed(2), errPct: +errPct.toFixed(2) };
  }
  return null;
}

/**
 * Helper: check if `price` hits a Gann Eighth (1/8..7/8 or 1/3, 2/3) of the prior major swing range.
 */
function hitsEighths(priorHigh, priorLow, price, tolPct = 1.5) {
  if (!(priorHigh > priorLow) || !(price > 0)) return null;
  const rng = priorHigh - priorLow;
  const ratios = [
    [0.125, '1/8'], [0.25, '2/8'], [0.3333, '1/3'], [0.375, '3/8'],
    [0.5, '4/8 (50%)'], [0.625, '5/8'], [0.6667, '2/3'], [0.75, '6/8'], [0.875, '7/8'],
    [1.0, '8/8'], [1.25, '10/8'], [1.5, '12/8'], [2.0, '16/8'],
  ];
  for (const [r, label] of ratios) {
    const lvl = priorLow + rng * r;
    const errPct = Math.abs((price - lvl) / price) * 100;
    if (errPct <= tolPct) return { label, lvl: +lvl.toFixed(2), errPct: +errPct.toFixed(2) };
  }
  return null;
}

/**
 * Helper: check if `daysElapsed` hits any cycle in `cycleDays` within `tolDays`.
 */
function hitsTimeCycle(daysElapsed, cycleDays, tolDays = 3) {
  if (daysElapsed < 20) return null;
  for (const cyc of cycleDays) {
    const diff = Math.abs(daysElapsed - cyc);
    const adaptiveTol = cyc >= 360 ? Math.max(tolDays, Math.round(cyc * 0.012)) : tolDays;
    if (diff <= adaptiveTol) {
      return { cycle: cyc, diff: Math.round(diff) };
    }
  }
  return null;
}

/**
 * Helper: check if planetary longitudes at `ts` form a hard aspect (0°/90°/120°/180°) to a prior pivot's longitudes.
 */
function hitsPlanetaryReturn(anchorPlanets, targetPlanets, planetKeys = ['sun', 'mars', 'jupiter', 'saturn'], tolDeg = 3.5) {
  if (!anchorPlanets || !targetPlanets) return null;
  const aspects = [0, 90, 120, 180];
  for (const pk of planetKeys) {
    const aLon = anchorPlanets[pk];
    const tLon = targetPlanets[pk];
    if (!Number.isFinite(aLon) || !Number.isFinite(tLon)) continue;
    const diff = angularDiff(tLon, aLon);
    for (const asp of aspects) {
      if (Math.abs(diff - asp) <= tolDeg) {
        return { planet: pk, aspect: asp, errDeg: +Math.abs(diff - asp).toFixed(1) };
      }
    }
  }
  return null;
}

const PLANET_HEB = {
  sun: 'שמש',
  mars: 'מאדים',
  jupiter: 'צדק',
  saturn: 'שבתאי',
  venus: 'נוגה',
};

const SHORT_MED_CYCLES = [30, 45, 60, 90, 120, 144, 180, 225, 270, 360];
const MASTER_MACRO_CYCLES = [180, 365, 540, 720, 1080, 1440, 1825, 2555, 3650];

/**
 * Run the full Integral Gann Historical Proof across ALL turning points (Major & Minor)
 * and generate multi-horizon forecasts (1M / 6M / 1Y / 3-5Y) from the strongest proven configurations.
 */
export function runIntegralGannProof(candles = [], symbol = 'AAPL', { gate = null } = {}) {
  if (!Array.isArray(candles) || candles.length < 120) {
    return {
      ok: false,
      symbol,
      error: 'אין מספיק נתוני עבר (נדרשים לפחות 120 נרות יומיים)',
    };
  }

  const firstTs = candles[0].t;
  const lastBar = candles[candles.length - 1];
  const lastTs = lastBar.t;
  const currentPrice = lastBar.c;
  const spanYears = +((lastTs - firstTs) / (365.25 * DAY_MS)).toFixed(1);

  const { majorPivots, minorPivots } = extractMajorAndMinorPivots(candles);
  const allPivots = [...majorPivots, ...minorPivots].sort((a, b) => a.idx - b.idx);

  // Precompute planetary longitudes for all major pivots & all audited pivots (fast O(P))
  const planetCache = new Map();
  const getPlanets = (ts) => {
    if (planetCache.has(ts)) return planetCache.get(ts);
    const raw = computePlanetaryLongitudes(ts);
    const map = {};
    for (const pl of (raw?.planets || [])) {
      if (pl?.id && Number.isFinite(pl.lon)) map[pl.id] = pl.lon;
    }
    planetCache.set(ts, map);
    return map;
  };
  for (const p of allPivots) getPlanets(p.t);

  // Also sample 120 evenly spaced random (non-pivot) historical bars to measure TRUE empirical random baseline!
  const pivotIdxSet = new Set(allPivots.map((p) => p.idx));
  const randomSample = [];
  const stepR = Math.max(1, Math.floor((candles.length - 80) / 120));
  for (let i = 60; i < candles.length - 20; i += stepR) {
    if (!pivotIdxSet.has(i) && !pivotIdxSet.has(i - 1) && !pivotIdxSet.has(i + 1)) {
      randomSample.push({ idx: i, t: candles[i].t, price: candles[i].c, type: 'R', scale: 'random' });
      getPlanets(candles[i].t);
    }
  }

  // Define the 7 Integral Gann Configurations to audit empirically
  const CONFIG_SPECS = [
    {
      id: 'sq9_price_time_matrix',
      name: 'מטריצת Sq9 מחיר + זמן (Square of 9 + מחזורי 90/144/180/360)',
      shortName: 'Sq9 מחיר+זמן',
      systems: ['Square of 9 (90°/180°/270°/360°)', 'מחזורי זמן טבעיים (30–360 יום)'],
      focusScale: 'both',
      evaluate: (pt, priorMajors, priorHigh, priorLow, scalePx) => {
        for (const anc of priorMajors.slice(-6)) {
          const days = (pt.t - anc.t) / DAY_MS;
          const tHit = hitsTimeCycle(days, SHORT_MED_CYCLES, 3);
          const pHit = hitsSq9(anc.price, pt.price, 1.8);
          if (tHit && pHit) {
            return {
              hit: true,
              reason: `Sq9 ${pHit.deg}° (${pHit.targetPx}) + מחזור ${tHit.cycle} יום מ-${fmtDate(anc.t)}`,
              detail: {
                anchorT: anc.t,
                anchorPrice: +anc.price.toFixed(2),
                anchorType: anc.type,
                cycleDays: tHit.cycle,
                cycleDiffDays: tHit.diff,
                sq9Deg: pHit.deg,
                sq9TargetPx: pHit.targetPx,
                sq9ErrPct: pHit.errPct,
              },
            };
          }
        }
        return { hit: false };
      },
    },
    {
      id: 'master_time_anniversaries',
      name: 'מחזורי מאסטר וימי שנה (180d / 1Y / 2Y / 3Y / 5Y / 7Y / 10Y)',
      shortName: 'מחזורי מאסטר (רב-שנתי)',
      systems: ['Master Time Cycles (180–3650 יום)', 'ימי שנה של שיאים/שפלים היסטוריים'],
      focusScale: 'major',
      evaluate: (pt, priorMajors) => {
        let hits = 0;
        let note = '';
        let best = null;
        for (const anc of priorMajors.slice(-14)) {
          const days = (pt.t - anc.t) / DAY_MS;
          const tHit = hitsTimeCycle(days, MASTER_MACRO_CYCLES, 4);
          if (tHit) {
            hits++;
            if (!note) {
              note = `מחזור ${tHit.cycle} יום (${(tHit.cycle / 365).toFixed(1)} ש׳) מ-${anc.type === 'H' ? 'שיא' : 'שפל'} ${fmtDate(anc.t)}`;
              best = { anc, tHit };
            }
          }
        }
        if (hits < 1) return { hit: false };
        return {
          hit: true,
          reason: hits > 1 ? `${note} (+${hits - 1} מחזורים נוספים)` : note,
          detail: {
            anchorT: best.anc.t,
            anchorPrice: +best.anc.price.toFixed(2),
            anchorType: best.anc.type,
            cycleDays: best.tHit.cycle,
            cycleDiffDays: best.tHit.diff,
            extraCycles: hits - 1,
          },
        };
      },
    },
    {
      id: 'gann_angles_eighths',
      name: 'זוויות גאן (1x1 / 2x1 / 1x2) + שמיניות טווח (0/8–8/8, 1/3, 2/3)',
      shortName: 'זוויות + שמיניות גאן',
      systems: ['Gann Fan Angles (1x1, 2x1, 1x2)', 'Gann Eighths (1/8..8/8 + 1/3, 2/3)'],
      focusScale: 'both',
      evaluate: (pt, priorMajors, priorHigh, priorLow, scalePx) => {
        const eHit = hitsEighths(priorHigh, priorLow, pt.price, 1.6);
        if (!eHit) return { hit: false };
        for (const anc of priorMajors.slice(-6)) {
          const bars = pt.idx - anc.idx;
          if (bars < 5) continue;
          for (const [ratio, rLabel] of [[1, '1x1'], [2, '2x1'], [0.5, '1x2']]) {
            const dir = anc.type === 'L' ? 1 : -1;
            const proj = anc.price + dir * bars * scalePx * ratio;
            const errPct = Math.abs((pt.price - proj) / pt.price) * 100;
            if (proj > 0 && errPct <= 2.2) {
              return {
                hit: true,
                reason: `שמינית ${eHit.label} (${eHit.lvl}) + זווית גאן ${rLabel} מ-${fmtDate(anc.t)}`,
                detail: {
                  anchorT: anc.t,
                  anchorPrice: +anc.price.toFixed(2),
                  anchorType: anc.type,
                  angleLabel: rLabel,
                  angleBars: bars,
                  angleErrPct: +errPct.toFixed(2),
                  angleProjectedPx: +proj.toFixed(2),
                  eighthsLabel: eHit.label,
                  eighthsPrice: eHit.lvl,
                  eighthsErrPct: eHit.errPct,
                },
              };
            }
          }
        }
        return { hit: false };
      },
    },
    {
      id: 'planetary_astro_returns',
      name: 'מחזורי פלנטות אסטרו-גאן (שמש / מאדים / צדק / שבתאי — 90°/120°/180°/360°)',
      shortName: 'אסטרו-גאן פלנטרי',
      systems: ['Planetary Longitudes (Sun, Mars, Jupiter, Saturn)', 'חזרות זוויתיות מפיבוטים גדולים'],
      focusScale: 'major',
      evaluate: (pt, priorMajors) => {
        const tPlan = getPlanets(pt.t);
        for (const anc of priorMajors.slice(-8)) {
          if (pt.t - anc.t < 45 * DAY_MS) continue;
          const aPlan = getPlanets(anc.t);
          const pHit = hitsPlanetaryReturn(aPlan, tPlan, ['jupiter', 'saturn', 'mars'], 2.5);
          if (pHit) {
            return {
              hit: true,
              reason: `זווית ${PLANET_HEB[pHit.planet] || pHit.planet} ${pHit.aspect}° מ-${fmtDate(anc.t)}`,
              detail: {
                anchorT: anc.t,
                anchorPrice: +anc.price.toFixed(2),
                anchorType: anc.type,
                planet: pHit.planet,
                planetHe: PLANET_HEB[pHit.planet] || pHit.planet,
                aspect: pHit.aspect,
                errDeg: pHit.errDeg,
              },
            };
          }
        }
        return { hit: false };
      },
    },
    {
      id: 'jenkins_sqrt_harmonics',
      name: 'ג׳נקינס √מחיר-זמן + אוקטבות מוזיקליות (Jenkins + Musical Harmonics)',
      shortName: 'ג׳נקינס + אוקטבות',
      systems: ['Michael Jenkins √Price = Time', 'Musical Octave Harmonics (Just Intonation)'],
      focusScale: 'both',
      evaluate: (pt, priorMajors) => {
        for (const anc of priorMajors.slice(-6)) {
          const days = (pt.t - anc.t) / DAY_MS;
          const sqrtTime = Math.sqrt(Math.max(1, anc.price)) * 10;
          const harmonics = [sqrtTime * 0.5, sqrtTime, sqrtTime * 1.5, sqrtTime * 2, sqrtTime * 3];
          const tHit = hitsTimeCycle(days, harmonics.filter((x) => x >= 25 && x <= 2000), 4);
          if (!tHit) continue;
          const octs = computeMusicalOctaveHarmonics(anc.price, pt.price, 'just')?.levels || [];
          const oHit = octs.find((lv) => lv.price > 0 && Math.abs((pt.price - lv.price) / pt.price) * 100 <= 1.8);
          if (oHit) {
            return {
              hit: true,
              reason: `√מחיר-זמן ג׳נקינס (${Math.round(tHit.cycle)}d) + אוקטבה ${oHit.note || oHit.ratio} (${oHit.price.toFixed(2)})`,
              detail: {
                anchorT: anc.t,
                anchorPrice: +anc.price.toFixed(2),
                anchorType: anc.type,
                cycleDays: Math.round(tHit.cycle),
                cycleDiffDays: tHit.diff,
                jenkinsCycle: Math.round(tHit.cycle),
                octaveNote: oHit.note || String(oHit.ratio),
                octavePrice: +oHit.price.toFixed(2),
              },
            };
          }
        }
        return { hit: false };
      },
    },
    {
      id: 'hexagon_sq9_confluence',
      name: 'התכנסות משושה גאן (Hexagon 60°/120°/180°) + Square of 9',
      shortName: 'משושה + Sq9',
      systems: ['Gann Hexagon Chart (60° multiples)', 'Square of 9 Cardinal Resonance'],
      focusScale: 'minor',
      evaluate: (pt, priorMajors) => {
        for (const anc of priorMajors.slice(-5)) {
          const hHit = hitsHexagon(anc.price, pt.price, 1.4);
          const sHit = hitsSq9(anc.price, pt.price, 1.4);
          if (hHit && sHit) {
            return {
              hit: true,
              reason: `רזוננס כפול: Hexagon ${hHit.deg}° + Sq9 ${sHit.deg}° מ-${anc.price.toFixed(2)} (${fmtDate(anc.t)})`,
              detail: {
                anchorT: anc.t,
                anchorPrice: +anc.price.toFixed(2),
                anchorType: anc.type,
                hexDeg: hHit.deg,
                sq9Deg: sHit.deg,
                sq9TargetPx: sHit.targetPx,
                sq9ErrPct: sHit.errPct,
              },
            };
          }
        }
        return { hit: false };
      },
    },
    {
      id: 'master_integral_triple',
      name: '🏆 המערכת האינטגרלית המשולשת (זמן + מחיר Sq9/שמינית + פלנטה/זווית)',
      shortName: 'אינטגרל משולש (Master)',
      systems: ['Master Time Cycle', 'Sq9 / Hexagon / Eighths Price', 'Planetary / Gann Angle'],
      focusScale: 'major',
      evaluate: (pt, priorMajors, priorHigh, priorLow) => {
        const tPlan = getPlanets(pt.t);
        for (const anc of priorMajors.slice(-10)) {
          const days = (pt.t - anc.t) / DAY_MS;
          const tHit = hitsTimeCycle(days, [...SHORT_MED_CYCLES, ...MASTER_MACRO_CYCLES], 4);
          if (!tHit) continue;
          const pHit = hitsSq9(anc.price, pt.price, 2.0) || hitsHexagon(anc.price, pt.price, 2.0);
          const eHit = hitsEighths(priorHigh, priorLow, pt.price, 2.0);
          if (!pHit && !eHit) continue;
          const aHit = hitsPlanetaryReturn(getPlanets(anc.t), tPlan, ['sun', 'mars', 'jupiter', 'saturn'], 3.5);
          if (aHit) {
            return {
              hit: true,
              reason: `משולש מאומת: מחזור ${tHit.cycle}d + ${pHit ? `Sq9/Hex ${pHit.deg}°` : `שמינית ${eHit.label}`} + ${PLANET_HEB[aHit.planet]} ${aHit.aspect}° מ-${fmtDate(anc.t)}`,
              detail: {
                anchorT: anc.t,
                anchorPrice: +anc.price.toFixed(2),
                anchorType: anc.type,
                cycleDays: tHit.cycle,
                cycleDiffDays: tHit.diff,
                sq9Deg: pHit?.deg ?? null,
                sq9TargetPx: pHit?.targetPx ?? null,
                sq9ErrPct: pHit?.errPct ?? null,
                eighthsLabel: eHit?.label ?? null,
                eighthsPrice: eHit?.lvl ?? null,
                planet: aHit.planet,
                planetHe: PLANET_HEB[aHit.planet] || aHit.planet,
                aspect: aHit.aspect,
                errDeg: aHit.errDeg,
              },
            };
          }
        }
        return { hit: false };
      },
    },
  ];

  // Precompute running prior majors & range for every bar index in O(N)
  const scalePx = autoScaleForPrice(currentPrice) || (currentPrice * 0.005);

  const auditConfig = (spec) => {
    let majorHits = 0;
    let majorTested = 0;
    let minorHits = 0;
    let minorTested = 0;
    let randomHits = 0;
    const examples = [];

    const evalPoint = (pt) => {
      const priorMajors = majorPivots.filter((m) => m.idx < pt.idx - 5);
      if (priorMajors.length < 2) return null;
      const recentWindow = priorMajors.slice(-6);
      const priorHigh = Math.max(...recentWindow.map((x) => x.price));
      const priorLow = Math.min(...recentWindow.map((x) => x.price));
      return spec.evaluate(pt, priorMajors, priorHigh, priorLow, scalePx);
    };

    for (const mp of majorPivots) {
      const res = evalPoint(mp);
      if (!res) continue;
      majorTested++;
      if (res.hit) {
        majorHits++;
        examples.push({
          date: fmtDate(mp.t),
          price: +mp.price.toFixed(2),
          type: mp.type === 'H' ? 'שיא גדול (Major Top)' : 'שפל גדול (Major Bottom)',
          scale: 'major',
          reason: res.reason,
          idx: mp.idx,
          detail: res.detail || null,
        });
      }
    }

    for (const sp of minorPivots) {
      const res = evalPoint(sp);
      if (!res) continue;
      minorTested++;
      if (res.hit) {
        minorHits++;
        if (examples.length < 18) {
          examples.push({
            date: fmtDate(sp.t),
            price: +sp.price.toFixed(2),
            type: sp.type === 'H' ? 'שיא משני (Minor High)' : 'שפל משני (Minor Low)',
            scale: 'minor',
            reason: res.reason,
            idx: sp.idx,
            detail: res.detail || null,
          });
        }
      }
    }

    let randomTested = 0;
    for (const rp of randomSample) {
      const res = evalPoint(rp);
      if (!res) continue;
      randomTested++;
      if (res.hit) randomHits++;
    }

    const totalHits = majorHits + minorHits;
    const totalTested = Math.max(1, majorTested + minorTested);
    const majorHitRatePct = majorTested > 0 ? +((majorHits / majorTested) * 100).toFixed(1) : 0;
    const minorHitRatePct = minorTested > 0 ? +((minorHits / minorTested) * 100).toFixed(1) : 0;
    const overallHitRatePct = +((totalHits / totalTested) * 100).toFixed(1);
    const baselineRandomPct = randomTested > 0 ? +((randomHits / randomTested) * 100).toFixed(1) : 10;
    const edgeLift = baselineRandomPct > 0 ? +(overallHitRatePct / baselineRandomPct).toFixed(2) : (overallHitRatePct > 0 ? 2.0 : 1.0);

    // Proof strength (0-100): rewards real lift above random baseline, major-turn accuracy, and statistical sample size
    const sampleConf = Math.min(1, totalTested / 25);
    const liftBonus = Math.min(40, Math.max(0, (edgeLift - 1.0) * 32));
    const accuracyScore = (majorHitRatePct * 0.55 + minorHitRatePct * 0.45) * 0.6;
    const proofStrength = Math.round(Math.min(99, Math.max(5, (accuracyScore + liftBonus) * sampleConf)));

    // Sort examples: most recent major proofs first
    examples.sort((a, b) => (a.scale === b.scale ? b.date.localeCompare(a.date) : a.scale === 'major' ? -1 : 1));

    return {
      id: spec.id,
      name: spec.name,
      shortName: spec.shortName,
      systems: spec.systems,
      focusScale: spec.focusScale,
      majorHits,
      majorTested,
      majorHitRatePct,
      minorHits,
      minorTested,
      minorHitRatePct,
      overallHitRatePct,
      baselineRandomPct,
      edgeLift,
      proofStrength,
      verdict: edgeLift >= 1.25 && overallHitRatePct >= 20 ? 'PROVEN_EDGE' : overallHitRatePct >= 15 ? 'MODERATE' : 'WEAK',
      examples: examples.slice(0, 8),
    };
  };

  const configs = CONFIG_SPECS.map(auditConfig).sort((a, b) => b.proofStrength - a.proofStrength);
  const topProvenConfigs = configs.slice(0, 3);

  // Build projected Gann Price Targets from the CURRENT price and the recent trading range.
  // Anchoring on the last historical major pivot (the previous behaviour) mixed decade-old
  // highs into short-horizon forecasts, e.g. $80k+ "1-month" targets for an asset trading
  // near $50k. Eighths are likewise taken from the recent window instead of the whole history.
  const recentWindow = candles.slice(-260);
  const recentHigh = Math.max(...recentWindow.map((c) => c.h), currentPrice);
  const recentLow = Math.min(...recentWindow.map((c) => c.l), currentPrice);
  const range = Math.max(recentHigh - recentLow, currentPrice * 0.01, 1e-9);

  // Keep target lists readable: nearby Sq9 steps on a $50k asset differ by <1%,
  // so only keep targets that are meaningfully apart.
  const pickSpread = (list, minGapPct = 1.2, max = 4) => {
    const out = [];
    for (const t of list) {
      if (out.length >= max) break;
      const prev = out[out.length - 1];
      if (!prev || Math.abs((t.price - prev.price) / prev.price) * 100 >= minGapPct) out.push(t);
    }
    return out;
  };

  const buildPriceTargets = (anchorPrice) => {
    const upTargets = pickSpread([
      { label: 'Sq9 +90°', price: +gannSq9Price(anchorPrice, 90, 1).toFixed(2) },
      { label: 'Sq9 +180°', price: +gannSq9Price(anchorPrice, 180, 1).toFixed(2) },
      { label: 'Sq9 +270°', price: +gannSq9Price(anchorPrice, 270, 1).toFixed(2) },
      { label: 'Sq9 +360°', price: +gannSq9Price(anchorPrice, 360, 1).toFixed(2) },
      { label: 'Hex +120°', price: +Math.pow(Math.sqrt(anchorPrice) + 120 / 180, 2).toFixed(2) },
      { label: 'שמינית 6/8', price: +(recentLow + range * 0.75).toFixed(2) },
      { label: 'שמינית 8/8 (שיא הטווח)', price: +recentHigh.toFixed(2) },
    ].filter((t) => Number.isFinite(t.price) && t.price > currentPrice * 1.004 && t.price <= currentPrice * 1.45)
      .sort((a, b) => a.price - b.price));

    const downTargets = pickSpread([
      { label: 'Sq9 -90°', price: +gannSq9Price(anchorPrice, 90, -1).toFixed(2) },
      { label: 'Sq9 -180°', price: +gannSq9Price(anchorPrice, 180, -1).toFixed(2) },
      { label: 'שמינית 4/8 (50%)', price: +(recentLow + range * 0.5).toFixed(2) },
      { label: 'שמינית 2/8', price: +(recentLow + range * 0.25).toFixed(2) },
      { label: 'שמינית 0/8 (שפל הטווח)', price: +recentLow.toFixed(2) },
    ].filter((t) => Number.isFinite(t.price) && t.price > 0 && t.price < currentPrice * 0.996 && t.price >= currentPrice * 0.55)
      .sort((a, b) => b.price - a.price));

    return { upTargets, downTargets, anchorPrice: +anchorPrice.toFixed(2), rangeHigh: +recentHigh.toFixed(2), rangeLow: +recentLow.toFixed(2) };
  };

  const priceTargets = buildPriceTargets(currentPrice);

  /**
   * Generate future turning-point forecast windows for a chosen horizon:
   *  - '1M' (30 days)
   *  - '6M' (180 days)
   *  - '1Y' (365 days)
   *  - 'MULTI_Y' (1,825 days = 5 years)
   * Strictly weighted by the strongest proven configurations (or filtered to a specific configId).
   */
  const generateHorizonForecast = (horizonKey = '6M', configId = 'TOP_PROVEN') => {
    const horizonBounds = {
      '1M': [2, 32],
      '6M': [15, 185],
      '1Y': [45, 370],
      MULTI_Y: [365, 1830],
    };
    const [minDaysAhead, maxDaysAhead] = horizonBounds[horizonKey] || [15, 185];
    const activeConfigs = configId === 'TOP_PROVEN'
      ? topProvenConfigs
      : configs.filter((c) => c.id === configId);
    const activeIds = new Set(activeConfigs.map((c) => c.id));
    const weightById = new Map(configs.map((c) => [c.id, c.proofStrength]));

    const rawSignals = [];
    const anchorSet = majorPivots.slice(-12);

    // 1) Time Cycle & Anniversary projections from every major historical pivot
    const cycleList = horizonKey === '1M'
      ? [30, 45, 60, 90, 120, 144, 180, 270, 360, 365, 540, 720, 1080, 1440, 1825, 2555, 3650]
      : [...SHORT_MED_CYCLES, ...MASTER_MACRO_CYCLES];

    for (const anc of anchorSet) {
      for (const cyc of cycleList) {
        const projTs = anc.t + cyc * DAY_MS;
        const ahead = (projTs - lastTs) / DAY_MS;
        if (ahead < minDaysAhead || ahead > maxDaysAhead) continue;
        const isMacro = cyc >= 360;
        const cfgKey = isMacro ? 'master_time_anniversaries' : 'sq9_price_time_matrix';
        if (configId !== 'TOP_PROVEN' && !activeIds.has(cfgKey) && !activeIds.has('master_integral_triple')) continue;
        rawSignals.push({
          ts: projTs,
          aheadDays: Math.round(ahead),
          scale: isMacro ? 'major' : 'minor',
          weight: (weightById.get(cfgKey) || 50) * (isMacro ? 1.25 : 0.85),
          configId: cfgKey,
          label: `מחזור ${cyc} יום${cyc >= 365 ? ` (${(cyc / 365).toFixed(1)} ש׳)` : ''} מ-${anc.type === 'H' ? 'שיא' : 'שפל'} ${fmtDate(anc.t)} ($${anc.price.toFixed(2)})`,
          bias: anc.type === 'H' ? 'התנגדות / שיא פוטנציאלי' : 'תמיכה / שפל פוטנציאלי',
        });
      }

      // 2) Jenkins √Price-Time projections
      if (configId === 'TOP_PROVEN' || activeIds.has('jenkins_sqrt_harmonics')) {
        const sqrtT = Math.sqrt(Math.max(1, anc.price)) * 10;
        for (const mult of [1, 1.5, 2, 3]) {
          const cyc = Math.round(sqrtT * mult);
          if (cyc < 25 || cyc > 2500) continue;
          const projTs = anc.t + cyc * DAY_MS;
          const ahead = (projTs - lastTs) / DAY_MS;
          if (ahead < minDaysAhead || ahead > maxDaysAhead) continue;
          rawSignals.push({
            ts: projTs,
            aheadDays: Math.round(ahead),
            scale: cyc >= 240 ? 'major' : 'minor',
            weight: (weightById.get('jenkins_sqrt_harmonics') || 45) * 0.9,
            configId: 'jenkins_sqrt_harmonics',
            label: `ג׳נקינס √מחיר×${mult} (${cyc}d) מ-${fmtDate(anc.t)}`,
            bias: anc.type === 'H' ? 'אזור היפוך/מימוש' : 'אזור האצה/תמיכה',
          });
        }
      }
    }

    // 3) Planetary Angular Return Scan across the forecast horizon
    if (configId === 'TOP_PROVEN' || activeIds.has('planetary_astro_returns') || activeIds.has('master_integral_triple')) {
      const stepD = horizonKey === '1M' ? 1 : horizonKey === '6M' ? 3 : horizonKey === '1Y' ? 5 : 14;
      const recent3Majors = majorPivots.slice(-3);
      for (let d = minDaysAhead; d <= maxDaysAhead; d += stepD) {
        const ts = lastTs + d * DAY_MS;
        const tPlan = getPlanets(ts);
        for (const anc of recent3Majors) {
          const pHit = hitsPlanetaryReturn(getPlanets(anc.t), tPlan, ['jupiter', 'saturn', 'mars'], stepD <= 3 ? 1.8 : 2.8);
          if (pHit) {
            rawSignals.push({
              ts,
              aheadDays: d,
              scale: pHit.planet === 'saturn' || pHit.planet === 'jupiter' ? 'major' : 'minor',
              weight: (weightById.get('planetary_astro_returns') || 50) * (pHit.planet === 'saturn' || pHit.planet === 'jupiter' ? 1.2 : 0.85),
              configId: 'planetary_astro_returns',
              label: `אסטרו-גאן: ${PLANET_HEB[pHit.planet]} ${pHit.aspect}° מ-${anc.type === 'H' ? 'שיא' : 'שפל'} ${fmtDate(anc.t)}`,
              bias: pHit.aspect === 180 || pHit.aspect === 90 ? 'נקודת לחץ/מפנה חד' : 'המשכיות/האצה הרמונית',
            });
          }
        }
      }
    }

    // Cluster nearby signals into clean Turning-Point Date Windows (window size adapts to horizon)
    rawSignals.sort((a, b) => a.ts - b.ts);
    const clusterRadiusDays = horizonKey === '1M' ? 3 : horizonKey === '6M' ? 6 : horizonKey === '1Y' ? 10 : 24;
    const clusters = [];
    for (const sig of rawSignals) {
      const last = clusters[clusters.length - 1];
      if (last && (sig.ts - last.endTs) <= clusterRadiusDays * DAY_MS) {
        last.endTs = sig.ts;
        last.signals.push(sig);
        last.totalWeight += sig.weight;
        if (sig.scale === 'major') last.majorVotes++;
      } else {
        clusters.push({
          startTs: sig.ts,
          endTs: sig.ts,
          signals: [sig],
          totalWeight: sig.weight,
          majorVotes: sig.scale === 'major' ? 1 : 0,
        });
      }
    }

    // Keep each horizon's resistance/support inside a realistic band around the
    // CURRENT price so a 1-month window can never quote a multi-year-high target.
    const capPct = horizonKey === '1M' ? 18 : horizonKey === '6M' ? 45 : horizonKey === '1Y' ? 80 : 300;
    const capUp = currentPrice * (1 + capPct / 100);
    const capDown = Math.max(currentPrice * 0.2, currentPrice * (1 - capPct / 100));

    const maxItems = horizonKey === '1M' ? 5 : horizonKey === '6M' ? 7 : horizonKey === '1Y' ? 8 : 10;
    const formatted = clusters
      .map((cl) => {
        const midTs = Math.round((cl.startTs + cl.endTs) / 2);
        const aheadDays = Math.max(1, Math.round((midTs - lastTs) / DAY_MS));
        const uniqueConfigs = [...new Set(cl.signals.map((s) => s.configId))];
        const isMajor = cl.majorVotes >= 2 || (cl.majorVotes >= 1 && uniqueConfigs.length >= 2) || cl.totalWeight >= 130;
        const confidencePct = Math.min(96, Math.round(42 + Math.min(35, cl.totalWeight / 6) + uniqueConfigs.length * 8));
        const topReasons = [...new Set(cl.signals.map((s) => s.label))].slice(0, 3);
        const upsWithinCap = priceTargets.upTargets.filter((t) => t.price <= capUp);
        const downsWithinCap = priceTargets.downTargets.filter((t) => t.price >= capDown);
        const priceZone = isMajor
          ? (upsWithinCap[1]?.price || upsWithinCap[0]?.price || +Math.min(capUp, currentPrice * 1.12).toFixed(2))
          : (upsWithinCap[0]?.price || +Math.min(capUp, currentPrice * 1.05).toFixed(2));
        const altSupport = downsWithinCap[0]?.price || +Math.max(capDown, currentPrice * 0.93).toFixed(2);
        return {
          date: fmtDate(midTs),
          windowRange: cl.startTs === cl.endTs ? fmtDate(midTs) : `${fmtDate(cl.startTs)} → ${fmtDate(cl.endTs)}`,
          aheadDays,
          scale: isMajor ? 'major' : 'minor',
          scaleLabel: isMajor ? '🔴 מפנה גדול (Major Turn)' : '🟡 מפנה משני (Minor Turn)',
          confluenceCount: cl.signals.length,
          systemsCount: uniqueConfigs.length,
          confidencePct,
          reasons: topReasons,
          bias: cl.signals[0]?.bias || 'אזור מפנה',
          projectedResistance: priceZone,
          projectedSupport: altSupport,
        };
      })
      .sort((a, b) => b.confidencePct - a.confidencePct || a.aheadDays - b.aheadDays)
      .slice(0, maxItems)
      .sort((a, b) => a.aheadDays - b.aheadDays);

    return {
      horizonKey,
      configId,
      windows: formatted,
      priceTargets: {
        ...priceTargets,
        upTargets: priceTargets.upTargets.filter((t) => t.price <= capUp),
        downTargets: priceTargets.downTargets.filter((t) => t.price >= capDown),
        horizonKey,
        capPct,
      },
    };
  };

  // Proof gate: every price target and every turning window carries the catalogue verdict.
  // "TOP_PROVEN" inside this engine means "strongest by its own confluence score"; the
  // gate below is what the rest of the system treats as proof, so both are printed.
  const gateOpen = !!gate?.gateOpen;
  const provenDegrees = new Set((gate?.provenDegrees || []).map((d) => String(Math.abs(Number(d)))));
  const gateDates = (gate?.dates || []).map((d) => Date.parse(`${d.date}T00:00:00Z`)).filter(Number.isFinite);
  const labelTarget = (t) => {
    const m = /(\d{2,3})°/.exec(String(t.label || ''));
    const deg = m ? String(Number(m[1])) : null;
    const proven = !!(gateOpen && deg && provenDegrees.has(deg));
    return { ...t, proven, gateLabel: proven ? 'מוכח היסטורית' : 'לא מוכח' };
  };
  const labelWindow = (w) => {
    const ts = Date.parse(`${w.date}T00:00:00Z`);
    const proven = !!(gate?.cycleProven && Number.isFinite(ts) && gateDates.some((t) => Math.abs(t - ts) <= 3 * DAY_MS));
    return { ...w, proven, gateLabel: proven ? 'מוכח היסטורית' : 'לא מוכח' };
  };
  const gatedTargets = {
    ...priceTargets,
    upTargets: (priceTargets.upTargets || []).map(labelTarget),
    downTargets: (priceTargets.downTargets || []).map(labelTarget),
    gateLabel: gate?.label || '🔬 ללא שער הוכחה',
  };
  const buildForecast = (key) => {
    const f = generateHorizonForecast(key, 'TOP_PROVEN');
    return { ...f, windows: (f.windows || []).map(labelWindow) };
  };

  return {
    ok: true,
    symbol,
    barsCount: candles.length,
    fromDate: fmtDate(firstTs),
    toDate: fmtDate(lastTs),
    spanYears,
    currentPrice: +currentPrice.toFixed(2),
    majorPivotsCount: majorPivots.length,
    minorPivotsCount: minorPivots.length,
    configs,
    topProvenConfigs,
    priceTargets: gatedTargets,
    gate: gate || null,
    gateLabel: gate?.label || '🔬 ללא שער הוכחה',
    forecasts: {
      '1M': buildForecast('1M'),
      '6M': buildForecast('6M'),
      '1Y': buildForecast('1Y'),
      MULTI_Y: buildForecast('MULTI_Y'),
    },
    generateHorizonForecast,
  };
}
