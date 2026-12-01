// Trade-level profitability of the bot fleet, measured on the system's own history.
//
// The Gann gate decides which levels are "proven" — and since the timeframe hole was closed
// each bot reads the gate of the frame it trades. This module answers the money question:
// replay the bot's real entries/stops/fees with its take-profit taken from
//   (a) the levels of the 1d gate   (the old, wrong-frame behaviour), and
//   (b) the levels of the gate for the bot's own timeframe (the new behaviour),
// then compare pooled trades, win rate, expectancy (R), profit factor, drawdown and return.
//
// No new strategy logic: both runs go through the same `runBacktest` (after the optional
// `gateLevels` hook), same params, same candles, same fees — the level origin is the only
// variable.

import { runBacktest } from './backtest.js';
import { STRATEGIES, defaultsFor } from './strategies.js';

export const MIN_TRADES_FOR_VERDICT = 20;

/** Only levels the gate proved may be traded; `gate.levels` already carries that flag. */
export function gateLevelPrices(gate) {
  if (!gate || gate.ok === false) return [];
  return (gate.levels || [])
    .filter((l) => l && (l.proven === undefined || l.proven))
    .map((l) => Number(l.price))
    .filter((p) => Number.isFinite(p) && p > 0);
}

/** Pools per-asset trade lists into one sample: win rate, expectancy, PF, DD, return. */
export function poolTrades(trades) {
  const list = (trades || []).filter(Boolean);
  const n = list.length;
  if (!n) {
    return { trades: 0, wins: 0, winRate: 0, avgR: 0, expectancyR: 0, expectancyPct: 0, profitFactor: 0, maxDrawdownPct: 0, totalReturnPct: 0, grossWin: 0, grossLoss: 0 };
  }
  let grossWin = 0;
  let grossLoss = 0;
  let sumR = 0;
  let sumR2 = 0;
  let sumPct = 0;
  let wins = 0;
  for (const t of list) {
    const pnl = Number(t.pnl) || 0;
    const r = Number(t.rMultiple) || 0;
    sumR += r;
    sumR2 += r * r;
    sumPct += Number(t.pnlPct) || 0;
    if (pnl > 0) { wins += 1; grossWin += pnl; } else { grossLoss += Math.abs(pnl); }
  }
  // Pooled equity curve from the trades' own percentages (each trade is sized off capital,
  // so summing their % returns reproduces the portfolio path closely and gives a real DD).
  let equity = 100;
  let peak = 100;
  let maxDD = 0;
  for (const t of list) {
    equity *= 1 + (Number(t.pnlPct) || 0) / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
  }
  const meanR = sumR / n;
  const variance = n > 1 ? Math.max(0, (sumR2 - n * meanR * meanR) / (n - 1)) : 0;
  return {
    trades: n,
    wins,
    winRate: +((wins / n) * 100).toFixed(1),
    avgR: +meanR.toFixed(3),
    // Sampling error of the expectancy: a 0.02R "improvement" over 30 trades is noise.
    rStderr: +(Math.sqrt(variance / n)).toFixed(3),
    expectancyR: +meanR.toFixed(3),
    expectancyPct: +(sumPct / n).toFixed(3),
    profitFactor: +(grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0)).toFixed(2),
    maxDrawdownPct: +maxDD.toFixed(2),
    totalReturnPct: +(equity - 100).toFixed(2),
    grossWin: +grossWin.toFixed(2),
    grossLoss: +grossLoss.toFixed(2),
  };
}

/** Replays one bot on one candle series with a given level source. */
export function runLevelBacktest({ candles, strategyId, params = {}, levels = [], cfg = {} }) {
  const res = runBacktest(candles, strategyId, params, { ...cfg, gateLevels: levels });
  return { trades: res.trades || [], metrics: res.metrics };
}

/**
 * Variants tried when the own-frame levels do not beat the 1d levels: each one changes the
 * *use* of the level source (how far the level must be, how greedy the target, entry
 * confirmation near the level) — never the entry/exit engine itself.
 */
export const TUNING_VARIANTS = [
  // Level usage: how far the proven level must be, and how greedy the target may be.
  { id: 'level-min-1.5R', label: 'רמת יעד של 1.5R לפחות', cfg: { levelMinR: 1.5 } },
  { id: 'level-cap-3R', label: 'יעד רמה חסום ל-3R', cfg: { levelMaxR: 3 } },
  { id: 'level-min-1.5R-cap-3R', label: 'רמת יעד 1.5R–3R', cfg: { levelMinR: 1.5, levelMaxR: 3 } },
  { id: 'level-confirm-2%', label: 'אישור כניסה ליד רמה מוכחת (2%)', cfg: { levelConfirmPct: 0.02 } },
  { id: 'level-confirm-4%', label: 'אישור כניסה ליד רמה מוכחת (4%)', cfg: { levelConfirmPct: 0.04 } },
  // Signal quality filters (the same ones the live signal path supports): a trend/quality
  // gate is the second lever the user allows when the level source alone is not enough.
  { id: 'adx-gate-20', label: 'פילטר מגמה ADX ≥ 20', cfg: { adxGate: 20 } },
  { id: 'adx-gate-25', label: 'פילטר מגמה ADX ≥ 25', cfg: { adxGate: 25 } },
  { id: 'er-gate-0.25', label: 'פילטר יעילות מגמה ER ≥ 0.25', cfg: { erGate: 0.25 } },
  { id: 'er-gate-0.35', label: 'פילטר יעילות מגמה ER ≥ 0.35', cfg: { erGate: 0.35 } },
  // Combination: proven-level confirmation plus a trend filter.
  { id: 'confirm-4%-adx-20', label: 'אישור רמה 4% + ADX ≥ 20', cfg: { levelConfirmPct: 0.04, adxGate: 20 } },
  // Trade management is part of the measured configuration and the live room executes the same
  // ladder, so tightening or loosening the trail is a legitimate lever.
  { id: 'trail-from-1.0R', label: 'טרייל מ-1.0R', cfg: { trailFromR: 1.0 } },
  { id: 'trail-from-2.0R', label: 'טרייל מ-2.0R', cfg: { trailFromR: 2.0 } },
  { id: 'trail-atr-1.8', label: 'טרייל ATR רחב (1.8)', cfg: { trailAtr: 1.8 } },
  { id: 'be-at-0.5R', label: 'פריצת שוויון ב-0.5R', cfg: { beAtR: 0.5 } },
  // Crypto majors and equity indices carry a positive drift: shorting them was pure cost.
  { id: 'long-only', label: 'לונג בלבד (ביטול שורטים)', cfg: { longOnly: true } },
  // Volatility-targeted sizing: same signals, exposure scaled inversely to the current ATR so a
  // quiet market does not carry the same risk as a violent one.
  { id: 'vol-target', label: 'סייזינג מותאם תנודה (Vol Target)', cfg: { volTarget: true } },
];

/**
 * Deterministic parameter *neighbourhood* around the bot's current settings: small, bounded
 * moves (±30%) on each search dimension instead of random jumps across the whole space, which
 * is what survives on a short training window.
 */
export function paramNeighborhood(strategyId, current = null, { max = 16, steps = [0.7, 1.3] } = {}) {
  const space = STRATEGIES[strategyId]?.space;
  if (!space) return [];
  const base = { ...(defaultsFor(strategyId) || {}), ...(current || {}) };
  const round = (spec, v) => (spec.type === 'int' ? Math.round(v) : Math.round(v * 1000) / 1000);
  const out = [];
  for (const [key, spec] of Object.entries(space)) {
    if (spec.type === 'bool') continue;
    const cur = Number(base[key]);
    if (!Number.isFinite(cur)) continue;
    for (const s of steps) {
      const val = round(spec, Math.max(spec.min, Math.min(spec.max, cur * s)));
      if (!Number.isFinite(val) || val === cur) continue;
      out.push({ id: `${key}=${val}`, params: { ...base, [key]: val } });
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Deterministic parameter candidates around the bot's current settings (one-parameter moves
 * to the space bounds plus the space midpoints). Used only when level usage and filters are
 * not enough to make the bot profitable — the entry/stop geometry itself is re-measured.
 */
export function paramGrid(strategyId, current = null, { max = 14 } = {}) {
  const space = STRATEGIES[strategyId]?.space;
  if (!space) return [];
  const base = { ...(defaultsFor(strategyId) || {}), ...(current || {}) };
  const out = [{ id: 'current', params: base }];
  const round = (spec, v) => (spec.type === 'int' ? Math.round(v) : Math.round(v * 1000) / 1000);
  const half = Math.max(4, Math.floor(max / 2));
  for (const [key, spec] of Object.entries(space)) {
    if (spec.type === 'bool') continue;
    for (const v of [spec.min, (spec.min + spec.max) / 2, spec.max]) {
      const val = round(spec, v);
      if (!Number.isFinite(val) || val === base[key]) continue;
      out.push({ id: `${key}=${val}`, params: { ...base, [key]: val } });
      if (out.length >= half) break;
    }
    if (out.length >= half) break;
  }
  // Deterministic pseudo-random combinations (seeded by the strategy) so a bot whose edge
  // needs two parameters moved at once can still find a profitable geometry.
  let seed = Array.from(String(strategyId)).reduce((a, c) => (a * 31 + c.charCodeAt(0)) & 0x7fffffff, 7) || 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; out.length < max && i < max * 3; i++) {
    const params = { ...base };
    for (const [key, spec] of Object.entries(space)) {
      if (spec.type === 'bool') continue;
      if (rnd() < 0.6) params[key] = round(spec, spec.min + rnd() * (spec.max - spec.min));
    }
    out.push({ id: `rnd-${i + 1}`, params });
  }
  return out;
}

/** Splits a candle series into in-sample / holdout for honest tuning checks. */
export function splitHoldout(candles, { holdoutPct = 0.3, minBars = 200 } = {}) {
  if (!Array.isArray(candles) || candles.length < minBars) return { inSample: candles || [], holdout: [] };
  const cut = Math.floor(candles.length * (1 - holdoutPct));
  return { inSample: candles.slice(0, cut), holdout: candles.slice(cut) };
}

/** Picks the decisive sample: the bot's own asset when it has enough trades, else the pool. */
export function pickBasis({ own, pooled }, minTrades = MIN_TRADES_FOR_VERDICT) {
  if (own?.trades >= minTrades) return { basis: 'own-symbol', sample: own };
  if (pooled?.trades >= minTrades) return { basis: 'catalogue-pool', sample: pooled };
  return { basis: 'none', sample: own?.trades >= pooled?.trades ? own : pooled };
}

/** Does the own-frame gate actually make money over the 1d levels on this sample? */
export function verdictFor(before, after, { minTrades = MIN_TRADES_FOR_VERDICT, blockedReason = null } = {}) {
  if (blockedReason) {
    return {
      status: 'blocked',
      verdict: 'חסום בשער של מסגרתו',
      reason: `${blockedReason}${before.trades ? ` · במצב 1d היו ${before.trades} עסקאות (expectancy ${before.expectancyR}R, PF ${before.profitFactor})` : ''}`,
    };
  }
  if (after.trades < minTrades) {
    return {
      status: 'insufficient',
      verdict: 'אין מספיק נתונים למדידה',
      reason: `${after.trades} עסקאות < סף ${minTrades} במסגרת הבוט${before.trades ? ` · במצב 1d: ${before.trades} עסקאות` : ''}`,
    };
  }
  const deltaR = +(after.expectancyR - before.expectancyR).toFixed(3);
  const deltaPf = +(after.profitFactor - before.profitFactor).toFixed(2);
  const improves = after.expectancyR > before.expectancyR && after.profitFactor >= Math.min(before.profitFactor, 1.05);
  return {
    status: improves ? 'improves' : 'not-improved',
    verdict: improves ? 'השער פר-מסגרת משפר' : 'לא משפר',
    reason: `${after.trades} עסקאות · expectancy ${before.expectancyR}R → ${after.expectancyR}R (${deltaR >= 0 ? '+' : ''}${deltaR}) · PF ${before.profitFactor} → ${after.profitFactor} (${deltaPf >= 0 ? '+' : ''}${deltaPf}) · win ${before.winRate}% → ${after.winRate}%`,
  };
}

// --- Walk-forward (out-of-sample) validation --------------------------------------------
// A tuned configuration that is only positive on the bars used to tune it is curve fitting.
// The history is cut into chronological blocks; each fold tunes on the past and is measured on
// the next, never-seen block. The runtime config is the one chosen on the last training block,
// so it was selected on everything except the final out-of-sample block.

export const MIN_OOS_TRADES = 12;
export const OOS_MIN_PROFIT_FACTOR = 1.05;

/** Chronological expanding-window folds: fold k trains on blocks 0..k and tests on block k+1. */
export function walkForwardWindows(candles, { folds = 3, warmup = 60, minTestBars = 60 } = {}) {
  const n = Array.isArray(candles) ? candles.length : 0;
  const start = Math.max(Number(warmup) || 0, 1);
  const usable = n - start;
  if (usable <= 0) return [];
  const block = Math.floor(usable / (folds + 1));
  if (block < minTestBars) return [];
  const out = [];
  for (let k = 1; k <= folds; k++) {
    const trainTo = start + block * k;
    const testTo = k === folds ? n : start + block * (k + 1);
    if (testTo - trainTo < minTestBars) continue;
    out.push({
      fold: out.length + 1,
      trainFrom: start,
      trainTo,
      testFrom: trainTo,
      testTo,
      trainBars: trainTo - start,
      testBars: testTo - trainTo,
    });
  }
  return out;
}

/** One verdict object for the whole out-of-sample record of a bot × timeframe. */
export function oosSummary({ folds = [], pooled = null, minTrades = MIN_OOS_TRADES } = {}) {
  const list = (folds || []).filter(Boolean);
  const agg = pooled || { trades: 0, winRate: 0, expectancyR: 0, profitFactor: 0, maxDrawdownPct: 0, totalReturnPct: 0 };
  const positiveFolds = list.filter((f) => f.positive).length;
  const enough = (Number(agg.trades) || 0) >= minTrades;
  const majority = list.length > 0 && positiveFolds >= Math.max(2, list.length - 1);
  const positive = enough && Number(agg.expectancyR) > 0 && Number(agg.profitFactor) >= OOS_MIN_PROFIT_FACTOR && majority;
  let verdict;
  let reason;
  if (!list.length) {
    verdict = 'אין חלון מחוץ למדגם';
    reason = 'לא נמצאה היסטוריה מספקת לחלוקה כרונולוגית';
  } else if (!enough) {
    verdict = 'אין מדגם מחוץ למדגם';
    reason = `${agg.trades || 0} עסקאות OOS < סף ${minTrades}`;
  } else if (positive) {
    verdict = 'רווחי מחוץ למדגם';
    reason = `${agg.trades} עסקאות · ${positiveFolds}/${list.length} פולדים חיוביים · expectancy ${agg.expectancyR}R · PF ${agg.profitFactor}`;
  } else {
    verdict = 'לא רווחי מחוץ למדגם';
    reason = `${agg.trades} עסקאות · ${positiveFolds}/${list.length} פולדים חיוביים · expectancy ${agg.expectancyR}R · PF ${agg.profitFactor}`;
  }
  return {
    folds: list.length,
    positiveFolds,
    trades: agg.trades || 0,
    winRate: agg.winRate || 0,
    expectancyR: agg.expectancyR || 0,
    profitFactor: agg.profitFactor || 0,
    maxDrawdownPct: agg.maxDrawdownPct || 0,
    totalReturnPct: agg.totalReturnPct || 0,
    measured: list.length > 0 && (agg.trades || 0) > 0,
    positive,
    verdict,
    reason,
  };
}

/** Live status the fleet must enforce for a measured bot. */
export function liveStatusFor({ blockedReason = null, oos, minTrades = MIN_OOS_TRADES } = {}) {
  if (blockedReason) return { liveStatus: 'disabled', reason: blockedReason };
  const o = oos || {};
  if (!o.folds || (o.trades || 0) < Math.min(minTrades, 1) || !o.measured) {
    return { liveStatus: 'info-only', reason: o.reason || 'אין מדגם מחוץ למדגם — מידע בלבד' };
  }
  if ((o.trades || 0) < minTrades) return { liveStatus: 'info-only', reason: o.reason || 'מדגם OOS קטן — מידע בלבד' };
  if (o.positive) return { liveStatus: 'active-tuned', reason: o.reason || 'רווחי מחוץ למדגם' };
  return { liveStatus: 'disabled', reason: o.reason || 'לא רווחי מחוץ למדגם' };
}

/** Trade-count-weighted mean expectancy: a 40-trade bot must not weigh like a 3-trade bot. */
export function weightedExpectancy(entries = []) {
  let w = 0;
  let sum = 0;
  for (const e of entries) {
    const n = Number(e?.trades) || 0;
    if (n <= 0) continue;
    w += n;
    sum += n * (Number(e.expectancyR) || 0);
  }
  return w > 0 ? +(sum / w).toFixed(3) : 0;
}

/** Human line for the UI: always shows the frame and the real trade sample. */
export function profitabilityLine(row) {
  if (!row) return 'אין דוח רווחיות';
  const s = row.after || {};
  const tag = row.gateStatus === 'improves' ? '✅ משפר' : row.gateStatus === 'tuned' ? '🔧 כוונן' : row.gateStatus === 'blocked' ? '⛔ חסום' : 'ℹ️ מידע בלבד';
  return `${tag} · שער ${row.gateTf || row.tf} · ${s.trades ?? 0} עסקאות · ${s.winRate ?? 0}% הצלחה · ${s.expectancyR ?? 0}R לעסקה`;
}
