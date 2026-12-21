// Gann Proof Lab.
//
// The Gann module already computes a lot (Square of 9, fans, box, Jenkins, Gannzilla,
// hexagon, planetary longitudes, lookback multiples). This module turns every one of
// those techniques into an EXPLICIT, TESTABLE CONFIGURATION, runs it on the asset's own
// history, and keeps only the configurations that beat their own baseline. Forecasts in
// the UI are generated from those proven configurations, never from a fresh theory.
//
// Everything here is pure math on candles the page already has: no network, no LLM.

import { detectMajorPivots, gannSq9Price } from './gann.js';

const DAY = 86400000;

// ---------------------------------------------------------------------------
// Claim provenance. Every rule carries a source and a claim level so the module
// separates (a) what Gann or a named source said, (b) later interpretations, and
// (c) Alta's own hypotheses. Source ids match reports/gann-programme-plan-2026-12-21.md.
// ---------------------------------------------------------------------------
export const GANN_CLAIM_SOURCES = {
  S1: { id: 'jenkins_owned', label: 'Michael Jenkins software (owned)', ref: 'S1: data/jenkins MSJ_GannSQ9, MasterCalculator, SquareRoots; michaeljenkinstradingresources.com' },
  S2: { id: 'jenkins_books', label: 'Michael Jenkins books (paid, public descriptions only)', ref: 'S2: stockcyclesforecast.com price list and book descriptions' },
  S3: { id: 'gannzilla', label: 'Gannzilla (free official app/docs)', ref: 'S3: gannzilla.com/docs' },
  S5: { id: 'optuma_kb', label: 'Optuma knowledge base (benchmark)', ref: 'S5: optuma.com/kb/gann-and-astro/gann-tools' },
  S6: { id: 'gann_primary', label: 'W.D. Gann primary works', ref: 'S6: archive.org Truth of the Stock Tape (1923), The Tunnel Thru the Air (1927); Master Commodities Course' },
  S7: { id: 'gann_later', label: 'Later Gann interpretations', ref: 'S7: Daniel Ferrera and other secondary explanations' },
  ALTA: { id: 'alta', label: 'Alta own hypothesis / operationalisation', ref: 'Alta research programme, reports/gann-programme-plan-2026-12-21.md' },
};

export const GANN_CLAIM_LEVELS = {
  primary: 'What Gann or the named source said',
  interpretation: 'Later interpretation or operationalisation of the source',
  alta_hypothesis: 'Alta own hypothesis',
};

// Attaches source and claim labels to one configuration from its family/id.
export function labelGannConfig(cfg) {
  const id = String(cfg.id || '');
  const family = cfg.family;
  const src = (key, claim, claimLevel, ref = null) => ({
    ...cfg,
    sourceId: key,
    source: GANN_CLAIM_SOURCES[key].id,
    sourceLabel: GANN_CLAIM_SOURCES[key].label,
    sourceRef: ref || GANN_CLAIM_SOURCES[key].ref,
    claimLevel,
    claim,
  });
  if (family === 'time') {
    if (cfg.orb) return src('ALTA', `A confirmed pivot recurs near ${cfg.days} calendar days later, within a ±6% time window.`, 'interpretation');
    if (cfg.typeMatch) return src('S6', `Highs recur about ${cfg.days} days after highs, lows after lows (homologous cycle).`, 'interpretation');
    if (cfg.days === 225) return src('S7', `A confirmed pivot recurs about 225 calendar days later (Venus cycle).`, 'interpretation');
    return src('S6', `A confirmed pivot recurs about ${cfg.days} calendar days later and marks a turning point.`, 'primary');
  }
  if (family === 'confluence') return src('S6', 'Two or more Gann cycle dates that fall close together mark a stronger turning point.', 'interpretation');
  if (family === 'price') return src('S6', `A Square of 9 level ${cfg.degree}° from a confirmed pivot acts as support or resistance.`, 'primary');
  if (family === 'angle') return src('S6', `Price tends to respect the ${cfg.ratio}x1 Gann fan line drawn from a confirmed pivot.`, 'primary');
  if (family === 'angleBounce') return src('ALTA', `Price that touches the ${cfg.ratio}x1 fan line from a confirmed pivot holds away from it by one ATR.`, 'interpretation');
  if (family === 'box') return src('ALTA', `Price that crosses the ${Math.round((cfg.pct || 0) * 100)}% level of the last 60-bar range returns past it by 0.8 ATR.`, 'interpretation');
  if (family === 'jenkinsSqrt') return src('S1', `A price level (sqrt(P) ± ${cfg.degree}/360)^2 from a confirmed pivot acts as support or resistance.`, 'interpretation');
  if (family === 'jenkinsTime') return src('S1', `A turning point recurs ${cfg.square} bars after a confirmed pivot (Jenkins natural square).`, 'interpretation');
  if (family === 'jenkinsWave') return src('S1', 'A 45° line from point C at the slope of wave A→B acts as support or resistance.', 'interpretation');
  return src('ALTA', String(cfg.rule || cfg.label || id), 'interpretation');
}

// ---------------------------------------------------------------------------
// Configurations: each one is a named rule with parameters and the reason it exists.
// ---------------------------------------------------------------------------
export const GANN_LAB_CONFIGS = [
  // --- Time cycles (calendar days from a pivot) ----------------------------
  { id: 'cycle_30', family: 'time', days: 30, label: 'מחזור 30 יום', origin: 'חלוקת המעגל ל-12 · הירח', rule: 'פיבוט + 30 יום' },
  { id: 'cycle_45', family: 'time', days: 45, label: 'מחזור 45 יום', origin: 'שמינית מעגל 360°', rule: 'פיבוט + 45 יום' },
  { id: 'cycle_60', family: 'time', days: 60, label: 'מחזור 60 יום', origin: 'הקסגון 60°', rule: 'פיבוט + 60 יום' },
  { id: 'cycle_90', family: 'time', days: 90, label: 'מחזור 90 יום', origin: 'רבע מעגל · Gannzilla', rule: 'פיבוט + 90 יום' },
  { id: 'cycle_120', family: 'time', days: 120, label: 'מחזור 120 יום', origin: 'משולש 120°', rule: 'פיבוט + 120 יום' },
  { id: 'cycle_144', family: 'time', days: 144, label: 'מחזור 144 יום', origin: 'ריבוע 12 (144) — המספר של גאן', rule: 'פיבוט + 144 יום' },
  { id: 'cycle_180', family: 'time', days: 180, label: 'מחזור 180 יום', origin: 'חצי מעגל 180°', rule: 'פיבוט + 180 יום' },
  { id: 'cycle_225', family: 'time', days: 225, label: 'מחזור 225 יום', origin: 'מחזור נוגה', rule: 'פיבוט + 225 יום' },
  { id: 'cycle_270', family: 'time', days: 270, label: 'מחזור 270 יום', origin: '270° · שלושת רבעי מעגל', rule: 'פיבוט + 270 יום' },
  { id: 'cycle_365', family: 'time', days: 365, label: 'מחזור 365 יום', origin: 'מחזור השמש השנתי', rule: 'פיבוט + 365 יום' },

  // --- Same cycles with Gann's orb tolerance (a window, not a bar) ----------
  { id: 'cycle_30_orb', family: 'time', days: 30, orb: true, label: 'מחזור 30 יום · אורב', origin: 'חלון סביב המחזור', rule: 'פיבוט + 30 יום ± 6%' },
  { id: 'cycle_45_orb', family: 'time', days: 45, orb: true, label: 'מחזור 45 יום · אורב', origin: 'חלון סביב המחזור', rule: 'פיבוט + 45 יום ± 6%' },
  { id: 'cycle_60_orb', family: 'time', days: 60, orb: true, label: 'מחזור 60 יום · אורב', origin: 'חלון סביב המחזור', rule: 'פיבוט + 60 יום ± 6%' },
  { id: 'cycle_90_orb', family: 'time', days: 90, orb: true, label: 'מחזור 90 יום · אורב', origin: 'חלון סביב המחזור', rule: 'פיבוט + 90 יום ± 6%' },
  { id: 'cycle_144_orb', family: 'time', days: 144, orb: true, label: 'מחזור 144 יום · אורב', origin: 'ריבוע 12 · חלון', rule: 'פיבוט + 144 יום ± 6%' },
  { id: 'cycle_180_orb', family: 'time', days: 180, orb: true, label: 'מחזור 180 יום · אורב', origin: 'חצי מעגל · חלון', rule: 'פיבוט + 180 יום ± 6%' },
  { id: 'cycle_225_orb', family: 'time', days: 225, orb: true, label: 'מחזור 225 יום · אורב', origin: 'נוגה · חלון', rule: 'פיבוט + 225 יום ± 6%' },
  { id: 'cycle_365_orb', family: 'time', days: 365, orb: true, label: 'מחזור 365 יום · אורב', origin: 'שמש · חלון', rule: 'פיבוט + 365 יום ± 6%' },

  // --- Type-matched cycles: high→high, low→low (Gann's trend cycles) --------
  { id: 'cycle_90_type', family: 'time', days: 90, typeMatch: true, label: 'מחזור 90 יום · שיא↔שיא', origin: 'מחזור מגמה הומולוגי', rule: 'שיא→שיא / שפל→שפל' },
  { id: 'cycle_144_type', family: 'time', days: 144, typeMatch: true, label: 'מחזור 144 יום · שיא↔שיא', origin: 'מחזור מגמה הומולוגי', rule: 'שיא→שיא / שפל→שפל' },
  { id: 'cycle_180_type', family: 'time', days: 180, typeMatch: true, label: 'מחזור 180 יום · שיא↔שיא', origin: 'מחזור מגמה הומולוגי', rule: 'שיא→שיא / שפל→שפל' },
  { id: 'cycle_365_type', family: 'time', days: 365, typeMatch: true, label: 'מחזור 365 יום · שיא↔שיא', origin: 'מחזור שנתי הומולוגי', rule: 'שיא→שיא / שפל→שפל' },

  // --- Multi-cycle confluence ----------------------------------------------
  { id: 'cycle_confluence', family: 'confluence', days: [30, 45, 90, 144, 180, 225, 365], label: 'התכנסות מחזורים (2+)', origin: 'עיקרון ההתכנסות של גאן', rule: 'שני מחזורים ומעלה באותו חלון' },

  // --- Square of 9 price levels from an anchor pivot ------------------------
  { id: 'sq9_45', family: 'price', degree: 45, label: 'Sq9 · 45°', origin: 'אלכסון אורדינלי', rule: 'עוגן ± 45°' },
  { id: 'sq9_90', family: 'price', degree: 90, label: 'Sq9 · 90°', origin: 'הצלב הקרדינלי — הזווית החזקה', rule: 'עוגן ± 90°' },
  { id: 'sq9_180', family: 'price', degree: 180, label: 'Sq9 · 180°', origin: 'חצי סיבוב — היפוך מגמה', rule: 'עוגן ± 180°' },
  { id: 'sq9_360', family: 'price', degree: 360, label: 'Sq9 · 360°', origin: 'סיבוב שלם — ריבוע מלא', rule: 'עוגן ± 360°' },

  // --- Gann fan angles ------------------------------------------------------
  { id: 'fan_1x1', family: 'angle', ratio: 1, label: 'מניפה 1x1 (45°)', origin: 'קו האיזון של גאן', rule: 'מחיר מול קו 1x1 מהעוגן' },
  { id: 'fan_1x2', family: 'angle', ratio: 2, label: 'מניפה 1x2', origin: 'מגמה מואצת', rule: 'מחיר מול קו 1x2 מהעוגן' },
  { id: 'fan_2x1', family: 'angle', ratio: 0.5, label: 'מניפה 2x1', origin: 'מגמה מתונה', rule: 'מחיר מול קו 2x1 מהעוגן' },

  { id: 'fan_1x1_touch', family: 'angleBounce', ratio: 1, label: 'מניפה 1x1 · נגיעה', origin: '1x1 כתמיכה/התנגדות', rule: 'מחיר נוגע ב-1x1 — מחזיק?' },
  { id: 'fan_1x2_touch', family: 'angleBounce', ratio: 2, label: 'מניפה 1x2 · נגיעה', origin: '1x2 כתמיכה', rule: 'מחיר נוגע ב-1x2 — מחזיק?' },
  { id: 'fan_2x1_touch', family: 'angleBounce', ratio: 0.5, label: 'מניפה 2x1 · נגיעה', origin: '2x1 כתמיכה', rule: 'מחיר נוגע ב-2x1 — מחזיק?' },

  // --- Gann box -------------------------------------------------------------
  { id: 'box_50', family: 'box', pct: 0.5, label: 'תיבת גאן · 50%', origin: 'שיווי משקל זמן/מחיר', rule: 'אחזור 50% של הטווח מחזיק?' },

  // --- Michael Jenkins: Square Root harmonics (sqrt(P) ± deg/360)^2 ---------
  { id: 'jenkins_sqrt_45', family: 'jenkinsSqrt', degree: 45, label: 'ג׳נקינס · שורש ±45°', origin: 'Michael Jenkins · Square Root Calculator', rule: 'עוגן ± 45° בשורש הריבועי' },
  { id: 'jenkins_sqrt_90', family: 'jenkinsSqrt', degree: 90, label: 'ג׳נקינס · שורש ±90°', origin: 'Michael Jenkins · Square Root Calculator', rule: 'עוגן ± 90° בשורש הריבועי' },
  { id: 'jenkins_sqrt_180', family: 'jenkinsSqrt', degree: 180, label: 'ג׳נקינס · שורש ±180°', origin: 'Michael Jenkins · Square Root Calculator', rule: 'עוגן ± 180° בשורש הריבועי' },
  { id: 'jenkins_sqrt_360', family: 'jenkinsSqrt', degree: 360, label: 'ג׳נקינס · שורש ±360°', origin: 'Michael Jenkins · Square Root Calculator', rule: 'עוגן ± 360° (ריבוע שלם)' },

  // --- Michael Jenkins: Master Time Calculator natural squares (in bars) ----
  { id: 'jenkins_sq_16', family: 'jenkinsTime', square: 16, label: 'ג׳נקינס · ריבוע 16', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 16 נרות (4²)' },
  { id: 'jenkins_sq_25', family: 'jenkinsTime', square: 25, label: 'ג׳נקינס · ריבוע 25', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 25 נרות (5²)' },
  { id: 'jenkins_sq_36', family: 'jenkinsTime', square: 36, label: 'ג׳נקינס · ריבוע 36', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 36 נרות (6²)' },
  { id: 'jenkins_sq_49', family: 'jenkinsTime', square: 49, label: 'ג׳נקינס · ריבוע 49', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 49 נרות (7²)' },
  { id: 'jenkins_sq_64', family: 'jenkinsTime', square: 64, label: 'ג׳נקינס · ריבוע 64', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 64 נרות (8²)' },
  { id: 'jenkins_sq_81', family: 'jenkinsTime', square: 81, label: 'ג׳נקינס · ריבוע 81', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 81 נרות (9²)' },
  { id: 'jenkins_sq_100', family: 'jenkinsTime', square: 100, label: 'ג׳נקינס · ריבוע 100', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 100 נרות (10²)' },
  { id: 'jenkins_sq_144', family: 'jenkinsTime', square: 144, label: 'ג׳נקינס · ריבוע 144', origin: 'Michael Jenkins · Master Time Calculator', rule: 'פיבוט + 144 נרות (12²)' },

  // --- Michael Jenkins: 45° wave angle from Point C (A→B slope) -------------
  { id: 'jenkins_wave_45', family: 'jenkinsWave', label: 'ג׳נקינס · זווית גל 45° (A→B→C)', origin: 'Michael Jenkins · The Past as the Foundation of the Future', rule: 'קו 45° מנקודה C בשיפוע גל A→B' },
].map(labelGannConfig);

// Thresholds that decide whether a configuration earned the right to forecast.
export const GANN_LAB_GATES = {
  minSamples: 25,        // fewer events than this is noise, not evidence
  minHitRate: 0.55,      // turning points / holds must land at least this often
  minLift: 1.15,         // ...and beat the asset's own random baseline by this much
  minAngleEdge: 0,       // an angle must point the right way on average
  minPriceBounce: 0.6,   // a Sq9 level must hold (not slice) at least this often
};

function barMs(candles) {
  const n = Math.min(60, candles.length - 1);
  let sum = 0;
  for (let i = candles.length - n; i < candles.length; i++) sum += candles[i].t - candles[i - 1].t;
  return Math.max(1, sum / n);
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

// ---------------------------------------------------------------------------
// Evaluators. Each returns { samples, hits, hitRate, baseline, lift, ...numbers }
// measured on THIS asset's candles. No look-ahead: every projection is checked only
// against bars that came after it.
// ---------------------------------------------------------------------------

function evalTimeCycle(candles, pivots, days, { orb = false, typeMatch = false } = {}) {
  const ms = barMs(candles);
  const period = days * DAY;
  // Gann traders work with an "orb" of tolerance around a cycle date, not a single bar;
  // tight mode keeps it to two bars so the two conventions can be compared honestly.
  const tolBars = orb ? Math.max(2, Math.round((period / ms) * 0.06)) : 2;
  const tol = tolBars * ms;
  const lastT = candles[candles.length - 1].t;
  const targetTypes = typeMatch ? ['high', 'low'] : [null];
  let projections = 0;
  let hits = 0;
  const windows = [];
  for (const p of pivots) {
    const knownT = Number.isFinite(p.knownAt) ? p.knownAt : p.t;
    for (let k = 1; k <= 40; k++) {
      const target = p.t + k * period;
      if (target > lastT) break;
      // CAUSAL: the anchor must be confirmed before the projected date is acted on.
      if (target < knownT) continue;
      for (const type of targetTypes) {
        projections += 1;
        const near = pivots.find((q) => Math.abs(q.t - target) <= tol && (!type || q.type === type));
        if (near) { hits += 1; windows.push(new Date(target).toISOString().slice(0, 10)); }
      }
    }
  }
  // Baseline measured the same way: share of bars sitting within the same tolerance of a
  // pivot (of the same type when the configuration is type-matched).
  const typedPivots = typeMatch ? pivots.filter((q) => q.type === 'high' || q.type === 'low').length : pivots.length;
  const baseline = Math.min(0.95, (typedPivots * (2 * tolBars + 1)) / Math.max(1, candles.length));
  const hitRate = projections ? hits / projections : 0;
  return {
    samples: projections,
    hits,
    hitRate: +hitRate.toFixed(3),
    baseline: +baseline.toFixed(3),
    lift: baseline > 0 ? +(hitRate / baseline).toFixed(2) : 0,
    toleranceBars: tolBars,
    examples: windows.slice(-3),
  };
}

function evalSq9Level(candles, pivots, degree, formula = 'sq9') {
  const atr = atrSeries(candles);
  const last = candles.length - 1;
  let events = 0;
  let bounces = 0;
  let breakouts = 0;
  const anchors = pivots.slice(-40);
  for (const p of anchors) {
    // CAUSAL: the level is only usable after the anchor pivot is confirmed.
    const start = Math.max(p.idx + 2, (Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx) + 1);
    if (start >= last - 6) continue;
    for (const dir of [1, -1]) {
      // Gann Sq9: (sqrt(P) ± deg/45)^2. Jenkins Square Root Calculator: (sqrt(P) ± deg/360)^2.
      let level;
      if (formula === 'jenkins') {
        const root = Math.sqrt(p.price) + dir * (degree / 360);
        if (root <= 0) continue;
        level = root * root;
      } else {
        level = gannSq9Price(p.price, degree, dir);
      }
      if (!level) continue;
      let touched = -1;
      for (let i = start; i < Math.min(last - 5, start + 160); i++) {
        if (Math.abs(candles[i].c - level) <= 0.35 * atr[i]) { touched = i; break; }
      }
      if (touched < 0) continue;
      events += 1;
      const stop = Math.min(last, touched + 6);
      let best = 0;
      let worst = 0;
      for (let i = touched + 1; i <= stop; i++) {
        const move = candles[i].c - level;
        if (move > best) best = move;
        if (move < worst) worst = move;
      }
      // Held = price came to the level and moved away by at least one ATR on the side it
      // approached from; broke = closed through it by the same distance.
      const approachedFromAbove = candles[touched].c >= level;
      const held = approachedFromAbove ? -worst >= 1 * atr[touched] : best >= 1 * atr[touched];
      const broke = approachedFromAbove ? -best >= 1 * atr[touched] : -worst >= 1 * atr[touched];
      if (held && !broke) bounces += 1;
      if (broke && !held) breakouts += 1;
    }
  }
  const decided = bounces + breakouts;
  const bounceRate = decided ? bounces / decided : 0;
  return {
    samples: events,
    hits: bounces,
    hitRate: +bounceRate.toFixed(3),
    baseline: 0.5,
    lift: +(bounceRate / 0.5).toFixed(2),
    breakouts,
  };
}

function evalFanAngle(candles, pivots, ratio) {
  const last = candles.length - 1;
  let highs = -Infinity;
  let lows = Infinity;
  for (const c of candles) { if (c.h > highs) highs = c.h; if (c.l < lows) lows = c.l; }
  const scale = Math.max(1e-9, (highs - lows) / Math.max(1, candles.length)); // price per bar for 1x1
  let above = 0; let aboveWin = 0; let below = 0; let belowWin = 0;
  let sumAbove = 0; let sumBelow = 0;
  const horizon = 10;
  for (const p of pivots.slice(-40)) {
    const startIdx = Math.max(p.idx + 1, (Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx) + 1);
    for (let i = startIdx; i < Math.min(last - horizon, p.idx + 200); i++) {
      const line = p.price + ratio * scale * (i - p.idx);
      const fwd = (candles[i + horizon].c - candles[i].c) / candles[i].c * 100;
      if (candles[i].c >= line) { above += 1; sumAbove += fwd; if (fwd > 0) aboveWin += 1; }
      else { below += 1; sumBelow += fwd; if (fwd < 0) belowWin += 1; }
    }
  }
  const samples = above + below;
  const hits = aboveWin + belowWin;
  const edge = samples ? ((sumAbove / Math.max(1, above)) + (-sumBelow / Math.max(1, below))) / 2 : 0;
  return {
    samples,
    hits,
    hitRate: samples ? +(hits / samples).toFixed(3) : 0,
    baseline: 0.5,
    lift: samples ? +((hits / samples) / 0.5).toFixed(2) : 0,
    edgePct: +edge.toFixed(3),
    aboveShare: samples ? +(above / samples).toFixed(2) : 0,
  };
}

function evalAngleBounce(candles, pivots, ratio) {
  const atr = atrSeries(candles);
  const last = candles.length - 1;
  let hi = -Infinity; let lo = Infinity;
  for (const c of candles) { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; }
  const scale = Math.max(1e-9, (hi - lo) / Math.max(1, candles.length));
  let tests = 0; let holds = 0;
  for (const p of pivots.slice(-40)) {
    const startIdx = Math.max(p.idx + 2, (Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx) + 1);
    for (let i = startIdx; i < Math.min(last - 6, p.idx + 260); i++) {
      const line = p.price + ratio * scale * (i - p.idx);
      if (Math.abs(candles[i].c - line) > 0.35 * atr[i]) continue; // only when price is AT the angle
      tests += 1;
      const fromAbove = candles[i].c >= line;
      const stop = Math.min(last, i + 6);
      let best = 0; let worst = 0;
      for (let k = i + 1; k <= stop; k++) {
        const mv = candles[k].c - line;
        if (mv > best) best = mv;
        if (mv < worst) worst = mv;
      }
      const held = fromAbove ? -worst >= atr[i] : best >= atr[i];
      if (held) holds += 1;
    }
  }
  const hitRate = tests ? holds / tests : 0;
  return {
    samples: tests,
    hits: holds,
    hitRate: +hitRate.toFixed(3),
    baseline: 0.5,
    lift: +(hitRate / 0.5).toFixed(2),
  };
}

/** Multi-cycle confluence: bars where 2+ Gann cycles (from any recent pivot) overlap. */
function evalCycleConfluence(candles, pivots, daysList) {
  const ms = barMs(candles);
  const lastT = candles[candles.length - 1].t;
  const tol = 6 * ms;
  const marks = [];
  for (const [ai, p] of pivots.slice(-25).entries()) {
    for (let k = 1; k <= 8; k++) {
      for (const d of daysList) {
        const t = p.t + k * d * DAY;
        const knownT = Number.isFinite(p.knownAt) ? p.knownAt : p.t;
        if (t < p.t + 10 * DAY || t < knownT || t - lastT > 120 * DAY) continue;
        marks.push({ t, days: d, anchor: ai });
      }
    }
  }
  marks.sort((a, b) => a.t - b.t);
  const clusters = [];
  for (const m of marks) {
    const c = clusters[clusters.length - 1];
    if (c && m.t - c.t <= 4 * DAY) { c.members.push(m); c.t = m.t; }
    else clusters.push({ t: m.t, members: [m] });
  }
  const byCluster = new Map();
  const nextWindows = [];
  let windows = 0;
  let withPivot = 0;
  for (const c of clusters) {
    if (c.members.length < 2) continue;
    if (c.t > lastT) {
      nextWindows.push({ t: c.t, cycles: new Set(c.members.map((m) => `${m.anchor}|${m.days}`)).size });
      continue;
    }
    const distinct = new Set(c.members.map((m) => `${m.anchor}|${m.days}`)).size;
    if (distinct < 2) continue;
    windows += 1;
    const hit = pivots.some((q) => Math.abs(q.t - c.t) <= tol);
    if (hit) withPivot += 1;
    const cell = byCluster.get(distinct) || { n: 0, hit: 0 };
    cell.n += 1; if (hit) cell.hit += 1;
    byCluster.set(distinct, cell);
  }
  const baseline = Math.min(0.95, (pivots.length * (2 * 6 + 1)) / Math.max(1, candles.length));
  const hitRate = windows ? withPivot / windows : 0;
  return {
    samples: windows,
    hits: withPivot,
    hitRate: +hitRate.toFixed(3),
    baseline: +baseline.toFixed(3),
    lift: baseline > 0 ? +(hitRate / baseline).toFixed(2) : 0,
    nextWindows: nextWindows.sort((a, b) => a.t - b.t).slice(0, 6),
    byCluster: [...byCluster.entries()].map(([k, v]) => ({ cycles: k, samples: v.n, hitRate: +(v.hit / v.n).toFixed(3) })).sort((a, b) => a.cycles - b.cycles),
  };
}

/** Michael Jenkins Master Time Calculator: natural square cycles counted in BARS from a pivot. */
function evalJenkinsTime(candles, pivots, square) {
  const lastIdx = candles.length - 1;
  const tolBars = 2;
  let projections = 0;
  let hits = 0;
  const windows = [];
  for (const p of pivots.slice(-60)) {
    const knownIdx = Number.isFinite(p.knownIdx) ? p.knownIdx : p.idx;
    for (let k = 1; k <= 12; k++) {
      const targetIdx = p.idx + square * k;
      if (targetIdx > lastIdx) break;
      if (targetIdx < knownIdx) continue;
      projections += 1;
      const near = pivots.find((q) => Math.abs(q.idx - targetIdx) <= tolBars);
      if (near) {
        hits += 1;
        const c = candles[Math.min(lastIdx, targetIdx)];
        if (c) windows.push(new Date(c.t).toISOString().slice(0, 10));
      }
    }
  }
  const baseline = Math.min(0.95, (pivots.length * (2 * tolBars + 1)) / Math.max(1, candles.length));
  const hitRate = projections ? hits / projections : 0;
  return {
    samples: projections,
    hits,
    hitRate: +hitRate.toFixed(3),
    baseline: +baseline.toFixed(3),
    lift: baseline > 0 ? +(hitRate / baseline).toFixed(2) : 0,
    toleranceBars: tolBars,
    examples: windows.slice(-3),
  };
}

/** Michael Jenkins 45° wave angle: line from Point C at the slope of wave A→B. */
function evalJenkinsWave(candles, pivots) {
  const atr = atrSeries(candles);
  const last = candles.length - 1;
  let tests = 0;
  let holds = 0;
  for (let k = 0; k + 2 < pivots.length; k++) {
    const A = pivots[k];
    const B = pivots[k + 1];
    const C = pivots[k + 2];
    if (!A || !B || !C) continue;
    const barsAB = Math.max(1, Math.abs(B.idx - A.idx));
    const slope = Math.abs(B.price - A.price) / barsAB;
    if (!(slope > 0)) continue;
    const dir = B.price >= A.price ? 1 : -1;
    const start = Math.max(C.idx + 1, (Number.isFinite(C.knownIdx) ? C.knownIdx : C.idx) + 1);
    const end = Math.min(last - 6, C.idx + 80);
    for (let i = start; i < end; i++) {
      const line = C.price + dir * slope * (i - C.idx);
      if (Math.abs(candles[i].c - line) > 0.35 * atr[i]) continue;
      tests += 1;
      const fromAbove = candles[i].c >= line;
      let best = 0;
      let worst = 0;
      for (let j = i + 1; j <= Math.min(last, i + 6); j++) {
        const mv = candles[j].c - line;
        if (mv > best) best = mv;
        if (mv < worst) worst = mv;
      }
      const held = fromAbove ? -worst >= atr[i] : best >= atr[i];
      if (held) holds += 1;
    }
  }
  const hitRate = tests ? holds / tests : 0;
  return {
    samples: tests,
    hits: holds,
    hitRate: +hitRate.toFixed(3),
    baseline: 0.5,
    lift: +(hitRate / 0.5).toFixed(2),
  };
}

function evalBoxHold(candles, pct) {
  const atr = atrSeries(candles);
  const window = 60;
  let tests = 0; let holds = 0;
  for (let i = window + 1; i < candles.length - 8; i++) {
    let hi = -Infinity; let lo = Infinity;
    for (let j = i - window; j < i; j++) { if (candles[j].h > hi) hi = candles[j].h; if (candles[j].l < lo) lo = candles[j].l; }
    const level = lo + pct * (hi - lo);
    const prev = candles[i - 1].c;
    const cur = candles[i].c;
    if ((prev - level) * (cur - level) > 0) continue; // no crossing in this bar
    tests += 1;
    let rejected = false;
    for (let k = i + 1; k <= Math.min(candles.length - 1, i + 4); k++) {
      const back = prev >= level ? candles[k].c >= level : candles[k].c <= level;
      const far = Math.abs(candles[k].c - level) >= 0.8 * atr[i];
      if (back && far) { rejected = true; break; }
    }
    if (rejected) holds += 1;
  }
  const hitRate = tests ? holds / tests : 0;
  return {
    samples: tests,
    hits: holds,
    hitRate: +hitRate.toFixed(3),
    baseline: 0.5,
    lift: +(hitRate / 0.5).toFixed(2),
  };
}

function verdictFor(cfg, r) {
  const g = GANN_LAB_GATES;
  const reasons = [];
  if (r.samples < g.minSamples) reasons.push(`מדגם קטן (${r.samples} < ${g.minSamples})`);
  if (cfg.family === 'time' || cfg.family === 'jenkinsTime') {
    if (r.hitRate < g.minHitRate) reasons.push(`פגיעה ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minHitRate * 100)}%`);
    if (r.lift < g.minLift) reasons.push(`ליפט ${r.lift} < ${g.minLift}`);
  } else if (cfg.family === 'confluence') {
    if (r.hitRate < g.minHitRate) reasons.push(`פגיעה ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minHitRate * 100)}%`);
    if (r.lift < g.minLift) reasons.push(`ליפט ${r.lift} < ${g.minLift}`);
  } else if (cfg.family === 'angleBounce' || cfg.family === 'jenkinsWave') {
    if (r.hitRate < g.minPriceBounce) reasons.push(`החזקה ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minPriceBounce * 100)}%`);
  } else if (cfg.family === 'price' || cfg.family === 'jenkinsSqrt') {
    if (r.hitRate < g.minPriceBounce) reasons.push(`החזקה ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minPriceBounce * 100)}%`);
  } else if (cfg.family === 'angle') {
    if (r.hitRate < g.minHitRate) reasons.push(`כיוון נכון ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minHitRate * 100)}%`);
    if (!(r.edgePct > g.minAngleEdge)) reasons.push(`יתרון תשואה ${r.edgePct}% ≤ 0`);
  } else if (cfg.family === 'box') {
    if (r.hitRate < g.minPriceBounce) reasons.push(`החזקה ${Math.round(r.hitRate * 100)}% < ${Math.round(g.minPriceBounce * 100)}%`);
  }
  return { pass: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// Forecast from proven configurations only.
// ---------------------------------------------------------------------------
function buildForecast(candles, pivots, rows) {
  const lastT = candles[candles.length - 1].t;
  const lastPrice = candles[candles.length - 1].c;
  const ms = barMs(candles);
  const passing = rows.filter((r) => r.pass);

  // Dates: project the passing time cycles from the most recent pivots, merge nearby dates.
  const votes = [];
  for (const r of passing.filter((x) => x.family === 'time')) {
    for (const p of pivots.slice(-3)) {
      for (let k = 1; k <= 6; k++) {
        const t = p.t + k * r.days * DAY;
        if (t <= lastT) continue;
        if (t - lastT > 120 * DAY) break;
        votes.push({ t, days: r.days, config: r.label, hitRate: r.hitRate, lift: r.lift });
      }
    }
  }
  // Jenkins natural-square cycles are counted in bars: project them with the bar length.
  for (const r of passing.filter((x) => x.family === 'jenkinsTime')) {
    for (const p of pivots.slice(-3)) {
      for (let k = 1; k <= 8; k++) {
        const t = p.t + k * r.square * ms;
        if (t <= lastT) continue;
        if (t - lastT > 120 * DAY) break;
        votes.push({ t, days: Math.max(1, Math.round((t - lastT) / DAY)), config: r.label, hitRate: r.hitRate, lift: r.lift });
      }
    }
  }
  const dateGroups = [];
  for (const v of votes.sort((a, b) => a.t - b.t)) {
    const g = dateGroups.find((x) => Math.abs(x.t - v.t) <= 3 * DAY);
    if (g) { g.votes.push(v); g.t = Math.round((g.t * (g.votes.length - 1) + v.t) / g.votes.length); }
    else dateGroups.push({ t: v.t, votes: [v] });
  }
  const dates = dateGroups
    .map((g) => ({
      date: new Date(g.t).toISOString().slice(0, 10),
      daysAhead: Math.max(1, Math.round((g.t - lastT) / DAY)),
      configs: [...new Set(g.votes.map((v) => v.config))],
      strength: g.votes.length,
      confidence: Math.min(95, Math.round(45 + 12 * g.votes.length + 100 * (Math.max(...g.votes.map((v) => v.hitRate)) - 0.5))),
    }))
    .sort((a, b) => b.strength - a.strength || a.daysAhead - b.daysAhead)
    .slice(0, 5);

  // A passing multi-cycle confluence adds its own forward windows.
  for (const r of passing.filter((x) => x.family === 'confluence')) {
    for (const w of r.nextWindows || []) {
      dates.push({
        date: new Date(w.t).toISOString().slice(0, 10),
        daysAhead: Math.max(1, Math.round((w.t - lastT) / DAY)),
        configs: [`התכנסות ${w.cycles} מחזורים`],
        strength: w.cycles,
        confidence: Math.min(95, Math.round(45 + 8 * w.cycles + 100 * (r.hitRate - 0.5))),
        proven: true,
      });
    }
  }
  // Unproven watch windows: never presented as a forecast — shown so the trader knows when
  // the module's own cycles *would* have called a turn, with their measured hit rate attached.
  const watch = [];
  const bestCycles = rows
    .filter((r) => r.family === 'time' && !r.pass && r.lift)
    .sort((a, b) => b.lift - a.lift)
    .slice(0, 2);
  for (const r of bestCycles) {
    const p = pivots[pivots.length - 1];
    if (!p) continue;
    for (let k = 1; k <= 3; k++) {
      const t = p.t + k * r.days * DAY;
      if (t <= lastT || t - lastT > 120 * DAY) continue;
      watch.push({
        date: new Date(t).toISOString().slice(0, 10),
        daysAhead: Math.max(1, Math.round((t - lastT) / DAY)),
        config: r.label,
        hitRate: r.hitRate,
        lift: r.lift,
      });
    }
  }

  // Levels: nearest proven Sq9 levels around the current price with their measured hold rate.
  const atr = atrSeries(candles)[candles.length - 1] || lastPrice * 0.01;
  const levels = [];
  for (const r of passing.filter((x) => x.family === 'price' || x.family === 'jenkinsSqrt')) {
    for (const p of pivots.slice(-10)) {
      for (const dir of [1, -1]) {
        let price;
        if (r.family === 'jenkinsSqrt') {
          const root = Math.sqrt(p.price) + dir * (r.degree / 360);
          if (root <= 0) continue;
          price = root * root;
        } else {
          price = gannSq9Price(p.price, r.degree, dir);
        }
        if (!price) continue;
        const distPct = ((price - lastPrice) / lastPrice) * 100;
        if (Math.abs(distPct) > 30 || Math.abs(distPct) < 0.15) continue;
        if (Math.abs(price - lastPrice) < 0.35 * atr) continue;
        levels.push({
          price: +price.toFixed(2),
          distPct: +distPct.toFixed(2),
          side: price > lastPrice ? 'התנגדות' : 'תמיכה',
          config: r.label,
          holdRate: r.hitRate,
          anchor: +p.price.toFixed(2),
          anchorType: p.type === 'high' ? 'שיא' : 'שפל',
        });
      }
    }
  }
  const nearest = [];
  for (const lv of levels.sort((a, b) => lvSort(a) - lvSort(b))) {
    if (nearest.some((x) => Math.abs(x.price - lv.price) / lastPrice < 0.004)) continue;
    nearest.push(lv);
    if (nearest.length >= 6) break;
  }
  function lvSort(l) { return Math.abs(l.distPct); }

  // Bias: current side of each passing fan angle.
  const bias = [];
  for (const r of passing.filter((x) => x.family === 'angle')) {
    const p = pivots[pivots.length - 1];
    if (!p) continue;
    let hi = -Infinity; let lo = Infinity;
    for (const c of candles) { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; }
    const scale = Math.max(1e-9, (hi - lo) / candles.length);
    const line = p.price + r.ratio * scale * (candles.length - 1 - p.idx);
    bias.push({
      config: r.label,
      above: lastPrice >= line,
      line: +line.toFixed(2),
      hitRate: r.hitRate,
      edgePct: r.edgePct,
    });
  }

  const box = passing.find((x) => x.family === 'box');
  dates.sort((a, b) => b.strength - a.strength || a.daysAhead - b.daysAhead);
  return { dates: dates.slice(0, 5), watch: watch.slice(0, 4), levels: nearest, bias, box: box ? { label: box.label, holdRate: box.hitRate, samples: box.samples } : null, lastPrice, lastT, barMs: ms };
}

/**
 * Runs every configuration on the asset's own history and returns the lab report.
 * Pure and deterministic: the same candles always produce the same verdicts.
 */
export function runGannLab(candles, { lookback = 12, configs = GANN_LAB_CONFIGS } = {}) {
  if (!Array.isArray(candles) || candles.length < 120) {
    return { ok: false, error: 'צריך לפחות 120 נרות אמת כדי לבדוק קונפיגורציות גאן', rows: [] };
  }
  const pivots = detectMajorPivots(candles, lookback);
  const rows = configs.map((cfg) => {
    let r;
    if (cfg.family === 'time') r = evalTimeCycle(candles, pivots, cfg.days, { orb: !!cfg.orb, typeMatch: !!cfg.typeMatch });
    else if (cfg.family === 'jenkinsTime') r = evalJenkinsTime(candles, pivots, cfg.square);
    else if (cfg.family === 'confluence') r = evalCycleConfluence(candles, pivots, cfg.days);
    else if (cfg.family === 'price') r = evalSq9Level(candles, pivots, cfg.degree, 'sq9');
    else if (cfg.family === 'jenkinsSqrt') r = evalSq9Level(candles, pivots, cfg.degree, 'jenkins');
    else if (cfg.family === 'angle') r = evalFanAngle(candles, pivots, cfg.ratio);
    else if (cfg.family === 'angleBounce') r = evalAngleBounce(candles, pivots, cfg.ratio);
    else if (cfg.family === 'jenkinsWave') r = evalJenkinsWave(candles, pivots);
    else r = evalBoxHold(candles, cfg.pct);
    const verdict = verdictFor(cfg, r);
    const row = { ...cfg, ...r, ...verdict };
    if (cfg.family === 'angleBounce' || cfg.family === 'box' || cfg.family === 'price' || cfg.family === 'jenkinsSqrt' || cfg.family === 'jenkinsWave') {
      row.complement = {
        label: (cfg.family === 'price' || cfg.family === 'jenkinsSqrt') ? 'פריצת הרמה' : 'פריצת הקו',
        hitRate: +(1 - r.hitRate).toFixed(3),
      };
    }
    return row;
  });
  const passing = rows.filter((r) => r.pass);
  const forecast = buildForecast(candles, pivots, rows);
  return {
    ok: true,
    tested: rows.length,
    passed: passing.length,
    bars: candles.length,
    pivots: pivots.length,
    from: candles[0].t,
    to: candles[candles.length - 1].t,
    provider: candles.__provider || null,
    synthetic: !!candles.__synthetic,
    rows: rows.sort((a, b) => Number(b.pass) - Number(a.pass) || (b.lift || 0) - (a.lift || 0)),
    forecast,
  };
}

/** One line the UI can show: what the lab says about the next move. */
export function gannLabHeadline(lab) {
  if (!lab?.ok) return 'אין מספיק נתונים לבדיקה';
  const f = lab.forecast;
  const next = f?.dates?.[0];
  const level = f?.levels?.[0];
  const parts = [];
  parts.push(`${lab.passed}/${lab.tested} קונפיגורציות עברו את הבדיקה ההיסטורית`);
  if (next) parts.push(`חלון זמן קרוב: ${next.date} (${next.daysAhead} ימי מסחר, ${next.strength} מחזורים מצביעים)`);
  if (level) parts.push(`${level.side} מוכחת ב-${level.price} (${level.config}, החזקה ${Math.round(level.holdRate * 100)}%)`);
  return parts.join(' · ');
}

// External knowledge integrated into the module, so the page explains where a rule
// comes from instead of presenting it as magic.
export const GANN_KNOWLEDGE = [
  { kind: 'github', title: 'Galarius/gann-square', url: 'https://github.com/Galarius/gann-square', note: 'בונה ריבוע גאן מבוסס תאריכים (Python) — בסיס לבדיקת מחזורי זמן.' },
  { kind: 'github', title: 'gann-enigma/GannLab', url: 'https://github.com/gann-enigma/GannLab', note: 'כלי Sq9, הקסגון וריבוע מחיר/זמן — השוואת נוסחאות ומקדמים.' },
  { kind: 'github', title: 'jayden-clark/Gann_Squared_Nine', url: 'https://github.com/jayden-clark/Gann_Squared_Nine', note: 'מימוש Sq9 נקי לקריאה + אותות CSV — מאמת את נוסחת השורש הריבועי.' },
  { kind: 'github', title: 'BlueprintResearch/Gann-and-Financial-Astrology-Indicators', url: 'https://github.com/BlueprintResearch/Gann-and-Financial-Astrology-Indicators', note: 'אינדיקטורים פתוחים ב-Pine לגאן ואסטרו — מחזורי כוכבים.' },
  { kind: 'github', title: 'passiontrader/geometric-trading-engine', url: 'https://github.com/passiontrader/geometric-trading-engine', note: 'ספר חוקים מלא לזמן/מחיר, Sq9/4 וניהול סיכון — בסיס לשערי ההוכחה.' },
  { kind: 'github', title: 'sivaram311/wd-gann-xauusd', url: 'https://github.com/sivaram311/wd-gann-xauusd', note: 'בקטסט היסטורי של זוויות וריבועי מחיר/זמן על זהב — מתודולוגיה להשוואה.' },
  { kind: 'youtube', title: 'GannAstroTrader · Gann Square of 9 Masterclass', url: 'https://www.youtube.com/watch?v=bPdMDlfDpss', note: 'מחזורי זמן ונקודות כניסה על NVDA/AAPL/GOOGL — המקור לבלופרינטים של הבוטים.' },
];
