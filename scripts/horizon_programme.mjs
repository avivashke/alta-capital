// Horizon Programme — continuous multi-horizon strategy testing.
// Charter: reports/horizon-programme-charter-2026-12-27.md
// Frozen specs: reports/horizon-programme-preregistration-2026-12-27.md
// Paper only. Read-only on alta.db. Reuses the house proof machinery unchanged:
//   simulate / makeTrade / summarize        (scripts/ta_strategy_backtest.mjs)
//   splitWalkForward / makeRng / hashSeed   (src/gann_proof_engine.js)
//   benjaminiHochberg                       (src/validation_stats.js)
// Gates are copied verbatim from data/research/strategy-registry.json gatePolicy.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PROOF_DEFAULTS, splitWalkForward, makeRng, hashSeed } from '../src/gann_proof_engine.js';
import { benjaminiHochberg } from '../src/validation_stats.js';
import { simulate, makeTrade, summarize } from './ta_strategy_backtest.mjs';
import { ema, rsi, bollinger, donchian, atr } from '../src/indicators.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = path.join(ROOT, 'data', 'alta.db');
const PLACEBO_RUNS = 500;

export const TF_MS = { '15m': 900e3, '1h': 3600e3, '4h': 4 * 3600e3, '1d': 24 * 3600e3, '1w': 7 * 24 * 3600e3 };

let _db = null;
function db() {
  if (!_db) _db = new DatabaseSync(DB_PATH, { readOnly: true });
  return _db;
}

// Closed bars only: a bar is closed when ts + tf <= cutoff.
export function loadBarsGeneral(symbol, tf, cutoffMs) {
  if (tf === '1w') return loadWeekly(symbol, cutoffMs);
  const tfMs = TF_MS[tf];
  const rows = db().prepare('SELECT ts, open o, high h, low l, close c FROM raw_bars WHERE symbol = ? AND tf = ? ORDER BY ts ASC').all(symbol, tf);
  return { bars: rows.filter((r) => r.ts + tfMs <= cutoffMs), tfMs };
}

export function barCount(symbol, tf) {
  const r = db().prepare('SELECT COUNT(*) n FROM raw_bars WHERE symbol = ? AND tf = ?').get(symbol, tf);
  return r ? r.n : 0;
}

// Weekly bars aggregated from 1d raw_bars: UTC weeks starting Monday 00:00 UTC.
// A week is used only when fully closed at the cutoff and built from >= 5 daily bars.
export function aggregateWeekly(dailyBars, cutoffMs) {
  const DAY = 24 * 3600e3;
  const weeks = new Map();
  for (const b of dailyBars) {
    const dow = new Date(b.ts).getUTCDay(); // 0 = Sunday
    const weekStart = b.ts - ((dow + 6) % 7) * DAY;
    if (!weeks.has(weekStart)) weeks.set(weekStart, []);
    weeks.get(weekStart).push(b);
  }
  const out = [];
  for (const [weekStart, bs] of [...weeks.entries()].sort((a, b) => a[0] - b[0])) {
    if (weekStart + 7 * DAY > cutoffMs) continue; // week not closed yet
    if (bs.length < 5) continue;
    out.push({
      ts: weekStart,
      o: bs[0].o,
      h: Math.max(...bs.map((x) => x.h)),
      l: Math.min(...bs.map((x) => x.l)),
      c: bs[bs.length - 1].c,
    });
  }
  return out;
}

function loadWeekly(symbol, cutoffMs) {
  const rows = db().prepare('SELECT ts, open o, high h, low l, close c FROM raw_bars WHERE symbol = ? AND tf = ? ORDER BY ts ASC').all(symbol, '1d');
  const daily = rows.filter((r) => r.ts + TF_MS['1d'] <= cutoffMs);
  return { bars: aggregateWeekly(daily, cutoffMs), tfMs: TF_MS['1w'] };
}

// ---------------------------------------------------------------------------
// Frozen spec catalogue (batch 1). minBars = frozen data-sufficiency threshold.
// ---------------------------------------------------------------------------
export const SPECS = [
  { series: 'HS1_EmaFastCrossRsi_BTC_1h', spec: 'HS1', name: 'EMA(9/21) cross + EMA200 regime + RSI<70 veto, 1.5xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '1h', minBars: 4500, pooled: false },
  { series: 'HS1_EmaFastCrossRsi_ETH_1h', spec: 'HS1', name: 'EMA(9/21) cross + EMA200 regime + RSI<70 veto, 1.5xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '1h', minBars: 4500, pooled: false },
  { series: 'HS2_SqueezeBreakout_BTC_1h', spec: 'HS2', name: 'Bollinger squeeze (bandwidth < trailing-100 20th pct) breakout above upper band, exit mid band, 1.5xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '1h', minBars: 4500, pooled: false },
  { series: 'HS2_SqueezeBreakout_ETH_1h', spec: 'HS2', name: 'Bollinger squeeze (bandwidth < trailing-100 20th pct) breakout above upper band, exit mid band, 1.5xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '1h', minBars: 4500, pooled: false },
  { series: 'HS3_ConnorsRsi2_BTC_4h', spec: 'HS3', name: 'Connors RSI(2)<10 above EMA200, exit close>EMA(5) or RSI(2)>70, 2xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '4h', minBars: 4000, pooled: false },
  { series: 'HS3_ConnorsRsi2_ETH_4h', spec: 'HS3', name: 'Connors RSI(2)<10 above EMA200, exit close>EMA(5) or RSI(2)>70, 2xATR stop', horizon: 'short', bhFamily: 'SHORT-1', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '4h', minBars: 4000, pooled: false },
  { series: 'HS4_DonchianIgnition15m_BTC_15m', spec: 'HS4', name: 'Donchian(20) breakout, exit Donchian(10) low, 2xATR stop', horizon: 'short', bhFamily: 'SHORT-2', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '15m', minBars: 17280, pooled: false },
  { series: 'HS4_DonchianIgnition15m_ETH_15m', spec: 'HS4', name: 'Donchian(20) breakout, exit Donchian(10) low, 2xATR stop', horizon: 'short', bhFamily: 'SHORT-2', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '15m', minBars: 17280, pooled: false },
  { series: 'HM1_Rsi2AltSwing_SOL_1d', spec: 'HM1', name: 'RSI(2)<10 above EMA200, exit close>EMA(5) or 10 bars, 2xATR stop (swing gate)', horizon: 'medium', bhFamily: 'MEDIUM-1', gateClass: 'gann_swing', symbols: ['SOLUSDT'], tf: '1d', minBars: 1500, pooled: false },
  { series: 'HM1_Rsi2AltSwing_BNB_1d', spec: 'HM1', name: 'RSI(2)<10 above EMA200, exit close>EMA(5) or 10 bars, 2xATR stop (swing gate)', horizon: 'medium', bhFamily: 'MEDIUM-1', gateClass: 'gann_swing', symbols: ['BNBUSDT'], tf: '1d', minBars: 1500, pooled: false },
  { series: 'HM2_BollingerSnapback_BTC_1d', spec: 'HM2', name: 'Close below Bollinger(20,2) lower band, exit mid band or 10 bars, 1.5xATR stop (swing gate)', horizon: 'medium', bhFamily: 'MEDIUM-1', gateClass: 'gann_swing', symbols: ['BTCUSDT'], tf: '1d', minBars: 1500, pooled: false },
  { series: 'HM2_BollingerSnapback_ETH_1d', spec: 'HM2', name: 'Close below Bollinger(20,2) lower band, exit mid band or 10 bars, 1.5xATR stop (swing gate)', horizon: 'medium', bhFamily: 'MEDIUM-1', gateClass: 'gann_swing', symbols: ['ETHUSDT'], tf: '1d', minBars: 1500, pooled: false },
  { series: 'HL1_WeeklyEmaTrend_POOLED_1w', spec: 'HL1', name: 'Weekly EMA(10/40) cross trend, 2.5xATR(14w) stop, pooled BTC+ETH verdict', horizon: 'long', bhFamily: 'LONG-1', gateClass: 'gann_swing', symbols: ['BTCUSDT', 'ETHUSDT'], tf: '1w', minBars: 300, pooled: true },
  { series: 'HL2_WeeklyDonchianTrend_POOLED_1w', spec: 'HL2', name: 'Weekly Donchian(26/13) trend, 2xATR(14w) stop, pooled BTC+ETH verdict', horizon: 'long', bhFamily: 'LONG-1', gateClass: 'gann_swing', symbols: ['BTCUSDT', 'ETHUSDT'], tf: '1w', minBars: 300, pooled: true },
];

// Rule contract (same as ta_strategy_backtest): entryAt(i) -> side; the position
// opens at the open of i+1. exitAt(i, pos) exits at the open of i+1. atrAt(i) is
// captured at the entry signal bar; stopAt(i, pos) is an intrabar stop filled at
// min(open, stop). Every rule carries a strategy-built ATR stop from entry.
export function buildHorizonRule(spec, bars) {
  const close = bars.map((b) => b.c);
  const a = atr(bars, 14);
  const stopFromEntry = (mult) => (i, pos) => (pos.atr != null ? bars[pos.entryIdx].o - mult * pos.atr : null);
  const crossUp = (x, y, i) => i > 0 && x[i] != null && y[i] != null && x[i - 1] != null && y[i - 1] != null && x[i - 1] <= y[i - 1] && x[i] > y[i];
  const crossDn = (x, y, i) => i > 0 && x[i] != null && y[i] != null && x[i - 1] != null && y[i - 1] != null && x[i - 1] >= y[i - 1] && x[i] < y[i];
  if (spec === 'HS1') {
    const e9 = ema(close, 9), e21 = ema(close, 21), e200 = ema(close, 200), r = rsi(close, 14);
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (crossUp(e9, e21, i) && e200[i] != null && close[i] > e200[i] && r[i] != null && r[i] < 70 ? 1 : 0),
      exitAt: (i) => crossDn(e9, e21, i),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(1.5),
    };
  }
  if (spec === 'HS2') {
    const bb = bollinger(close, 20, 2);
    const width = close.map((_, i) => (bb.upper[i] != null && bb.mid[i] ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : null));
    const squeezed = (i) => {
      if (width[i] == null || i < 100) return false;
      const prev = [];
      for (let j = i - 100; j < i; j++) if (width[j] != null) prev.push(width[j]);
      if (prev.length < 100) return false;
      const sorted = [...prev].sort((x, y) => x - y);
      return width[i] <= sorted[Math.floor(0.2 * sorted.length)];
    };
    return {
      regimeAt: () => true,
      entryAt: (i) => (i > 0 && squeezed(i) && bb.upper[i] != null && close[i] > bb.upper[i] && !(close[i - 1] > bb.upper[i - 1]) ? 1 : 0),
      exitAt: (i) => bb.mid[i] != null && close[i] < bb.mid[i],
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(1.5),
    };
  }
  if (spec === 'HS3') {
    const e200 = ema(close, 200), e5 = ema(close, 5), r2 = rsi(close, 2);
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (r2[i] != null && r2[i] < 10 && e200[i] != null && close[i] > e200[i] ? 1 : 0),
      exitAt: (i) => (e5[i] != null && close[i] > e5[i]) || (r2[i] != null && r2[i] > 70),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (spec === 'HS4') {
    const hi = donchian(bars, 20).upper, lo = donchian(bars, 10).lower;
    return {
      regimeAt: () => true,
      entryAt: (i) => (hi[i] != null && close[i] > hi[i] ? 1 : 0),
      exitAt: (i) => lo[i] != null && close[i] < lo[i],
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (spec === 'HM1') {
    const e200 = ema(close, 200), e5 = ema(close, 5), r2 = rsi(close, 2);
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (r2[i] != null && r2[i] < 10 && e200[i] != null && close[i] > e200[i] ? 1 : 0),
      exitAt: (i, pos) => (e5[i] != null && close[i] > e5[i]) || (i - pos.entryIdx >= 10),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (spec === 'HM2') {
    const bb = bollinger(close, 20, 2);
    return {
      regimeAt: () => true,
      entryAt: (i) => (bb.lower[i] != null && close[i] < bb.lower[i] ? 1 : 0),
      exitAt: (i, pos) => (bb.mid[i] != null && close[i] >= bb.mid[i]) || (i - pos.entryIdx >= 10),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(1.5),
    };
  }
  if (spec === 'HL1') {
    const e10 = ema(close, 10), e40 = ema(close, 40);
    return {
      regimeAt: () => true,
      entryAt: (i) => (crossUp(e10, e40, i) ? 1 : 0),
      exitAt: (i) => crossDn(e10, e40, i),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.5),
    };
  }
  if (spec === 'HL2') {
    const hi = donchian(bars, 26).upper, lo = donchian(bars, 13).lower;
    return {
      regimeAt: () => true,
      entryAt: (i) => (hi[i] != null && close[i] > hi[i] ? 1 : 0),
      exitAt: (i) => lo[i] != null && close[i] < lo[i],
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  throw new Error(`unknown horizon spec ${spec}`);
}

// ---------------------------------------------------------------------------
// Gates — verbatim from the registry gatePolicy. Do not edit here; the policy
// lives in the registry and the charter. BH q is supplied by the caller.
// ---------------------------------------------------------------------------
export function evaluateGate(gateClass, m) {
  const fail = [];
  if (gateClass === 'short_term') {
    if (!(m.netPnl > 0)) fail.push('total net <= 0 after friction');
    if (!(m.expectancy > 0)) fail.push('expectancy <= 0');
    if (!(m.p <= 0.05)) fail.push(`placebo p ${m.p} > 0.05`);
    if (!(m.q <= 0.05)) fail.push(`BH q ${m.q} > 0.05`);
    if (!(m.trades >= 30)) fail.push(`trades ${m.trades} < 30`);
  } else if (gateClass === 'gann_swing') {
    if (!(m.hitRate != null && m.hitRate >= 0.70)) fail.push(`hit ${m.hitRate} < 0.70`);
    if (!(m.netPnl > 0)) fail.push('total net <= 0 after friction');
    if (!(m.p <= 0.05)) fail.push(`placebo p ${m.p} > 0.05`);
    if (!(m.q <= 0.05)) fail.push(`BH q ${m.q} > 0.05`);
    if (!(m.trades >= 30)) fail.push(`trades ${m.trades} < 30`);
  } else {
    throw new Error(`unknown gateClass ${gateClass}`);
  }
  return { pass: fail.length === 0, failReasons: fail };
}

// Data sufficiency (frozen thresholds): every symbol must meet minBars.
// coverage = { SYMBOL: closedBarCount }.
export function dataSufficient(spec, coverage) {
  const shortfalls = [];
  for (const sym of spec.symbols) {
    const have = coverage[sym] ?? 0;
    if (have < spec.minBars) shortfalls.push({ symbol: sym, have, need: spec.minBars });
  }
  return { sufficient: shortfalls.length === 0, shortfalls };
}

// A BH family is due when ALL its series are untested and data-sufficient.
// Tested series are never re-run (one-shot verdicts, charter).
export function selectDueFamilies(state, coverageBySeries) {
  const byFamily = new Map();
  for (const s of SPECS) {
    if (!byFamily.has(s.bhFamily)) byFamily.set(s.bhFamily, []);
    byFamily.get(s.bhFamily).push(s);
  }
  const due = [];
  for (const [family, seriesList] of byFamily) {
    const allUntested = seriesList.every((s) => (state.series[s.series]?.status || 'untested') !== 'tested');
    const allSufficient = seriesList.every((s) => dataSufficient(s, coverageBySeries[s.series] || {}).sufficient);
    if (allUntested && allSufficient) due.push({ family, series: seriesList });
  }
  return due;
}

// Placebo (identical to the TA proof engine / indicator-combos runner): same
// side and hold length; entry shifted by 3..6 bars either way, kept inside the
// same fold when possible. Friction and notional are unchanged.
function placeboTotal(bars, tfMs, trades, folds, rng) {
  const n = bars.length;
  const foldOf = (idx) => folds.findIndex((f) => idx >= f.testStart && idx <= f.testEnd);
  let total = 0;
  for (const t of trades) {
    const hold = Math.max(1, t.barsHeld);
    const f = foldOf(t.entryIdx);
    const minShift = PROOF_DEFAULTS.minShiftBars, maxShift = PROOF_DEFAULTS.maxShiftBars;
    let start = t.entryIdx;
    for (let tries = 0; tries < 20; tries++) {
      const mag = minShift + Math.floor(rng() * (maxShift - minShift + 1));
      const cand = t.entryIdx + (rng() < 0.5 ? -mag : mag);
      if (cand < 1 || cand + hold >= n) continue;
      start = cand;
      if (f < 0 || (cand >= folds[f].testStart && cand <= folds[f].testEnd)) break;
    }
    const end = Math.min(n - 1, start + hold);
    total += makeTrade(bars, tfMs, start, end, t.side, bars[end].o).net;
  }
  return total;
}

function runOneSymbol(spec, symbol, cutoffMs) {
  const { bars, tfMs } = loadBarsGeneral(symbol, spec.tf, cutoffMs);
  const rule = buildHorizonRule(spec.spec, bars);
  const trades = simulate(bars, tfMs, rule);
  const plan = splitWalkForward(bars.length, { folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare });
  return { bars, tfMs, trades, plan };
}

function summarizeAll(spec, perSymbol, cutoffMs) {
  // perSymbol: [{ symbol, bars, tfMs, trades, plan }]
  const allTrades = perSymbol.flatMap((p) => p.trades.map((t) => ({ ...t, symbol: p.symbol })));
  const total = summarize(allTrades);
  const expectancy = total.trades ? +(total.netPnl / total.trades).toFixed(2) : null;
  const foldCount = Math.max(...perSymbol.map((p) => p.plan.length), 0);
  const folds = [];
  for (let k = 0; k < foldCount; k++) {
    const fTrades = perSymbol.flatMap((p) => (p.plan[k] ? p.trades.filter((t) => t.entryIdx >= p.plan[k].testStart && t.entryIdx <= p.plan[k].testEnd) : []));
    const ref = perSymbol.find((p) => p.plan[k]);
    folds.push({
      fold: k + 1,
      testStart: ref ? new Date(ref.bars[ref.plan[k].testStart].ts).toISOString().slice(0, 10) : null,
      testEnd: ref ? new Date(ref.bars[ref.plan[k].testEnd].ts).toISOString().slice(0, 10) : null,
      ...summarize(fTrades),
    });
  }
  const oosNet = folds.slice(1).reduce((acc, f) => acc + f.netPnl, 0);
  const seed = (PROOF_DEFAULTS.seed ^ hashSeed(`${spec.series}`)) >>> 0;
  const rng = makeRng(seed);
  const nets = [];
  for (let r = 0; r < PLACEBO_RUNS; r++) {
    let tot = 0;
    for (const p of perSymbol) tot += placeboTotal(p.bars, p.tfMs, p.trades, p.plan, rng);
    nets.push(tot);
  }
  const ge = nets.filter((v) => v >= total.netPnl).length;
  const p = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
  const fromTs = Math.min(...perSymbol.map((x) => x.bars[0].ts));
  const toTs = Math.max(...perSymbol.map((x) => x.bars[x.bars.length - 1].ts));
  return {
    series: spec.series, spec: spec.spec, horizon: spec.horizon, bhFamily: spec.bhFamily, gateClass: spec.gateClass,
    name: spec.name, symbol: spec.symbols.join('+'), symbols: spec.symbols, tf: spec.tf, pooled: spec.pooled,
    window: { from: new Date(fromTs).toISOString(), to: new Date(toTs).toISOString(), bars: perSymbol.map((x) => ({ symbol: x.symbol, bars: x.bars.length })) },
    seed, folds, total: { ...total, expectancy }, oosNet: +oosNet.toFixed(2),
    placebo: { runs: PLACEBO_RUNS, meanNet: +(nets.reduce((acc, v) => acc + v, 0) / PLACEBO_RUNS).toFixed(2), p },
    bySymbol: perSymbol.map((x) => ({ symbol: x.symbol, bars: x.bars.length, ...summarize(x.trades) })),
    trades: allTrades.map((t) => ({
      symbol: t.symbol,
      entry: new Date(perSymbol.find((x) => x.symbol === t.symbol).bars[t.entryIdx].ts).toISOString().slice(0, 10),
      exit: new Date(perSymbol.find((x) => x.symbol === t.symbol).bars[t.exitIdx].ts).toISOString().slice(0, 10),
      side: t.side, net: +t.net.toFixed(2),
    })),
  };
}

// Run one whole BH family group: BH is computed across the group's series,
// then verdicts are assigned. LONG series with pooled trades < 30 are
// OBSERVATION (gate not run) per the charter.
export function runFamilyGroup(group, cutoffMs) {
  const results = group.series.map((spec) => {
    const perSymbol = spec.symbols.map((sym) => ({ symbol: sym, ...runOneSymbol(spec, sym, cutoffMs) }));
    return summarizeAll(spec, perSymbol, cutoffMs);
  });
  const bh = benjaminiHochberg(results.map((r) => r.placebo.p), 0.05);
  results.forEach((r, i) => {
    r.q = bh.q[i];
    if (r.horizon === 'long' && r.total.trades < 30) {
      r.verdict = 'OBSERVATION';
      r.failReasons = [`pooled trades ${r.total.trades} < 30 — kept in backtest observation per charter (gate not run)`];
      return;
    }
    const g = evaluateGate(r.gateClass, { trades: r.total.trades, netPnl: r.total.netPnl, expectancy: r.total.expectancy, hitRate: r.total.hitRate, p: r.placebo.p, q: r.q });
    r.verdict = g.pass ? 'PASS' : 'FAIL';
    r.failReasons = g.failReasons;
  });
  return results;
}

export function coverageFor(spec, cutoffMs) {
  const cov = {};
  for (const sym of spec.symbols) {
    cov[sym] = spec.tf === '1w'
      ? loadWeekly(sym, cutoffMs).bars.length
      : loadBarsGeneral(sym, spec.tf, cutoffMs).bars.length;
  }
  return cov;
}
