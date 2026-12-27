// Indicator-combination setups — proof run for the batch pre-registered in
// reports/indicator-combos-preregistration-2026-12-27.md. Paper only.
// Read-only on alta.db. Reuses the TA proof machinery unchanged:
//   loadBars / simulate / makeTrade / summarize  (scripts/ta_strategy_backtest.mjs)
//   splitWalkForward / makeRng / hashSeed        (src/gann_proof_engine.js)
//   benjaminiHochberg                            (src/validation_stats.js)
// Gate (frozen in the preregistration, per series): total net > 0 after
// friction, OOS net (folds 2-5) > 0, trades >= 30, placebo p <= 0.05,
// BH q <= 0.05 across the 10-series family. Hit rate reported, not gated.
// Usage: node scripts/indicator_combos_proof.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROOF_DEFAULTS, splitWalkForward, makeRng, hashSeed } from '../src/gann_proof_engine.js';
import { benjaminiHochberg } from '../src/validation_stats.js';
import { loadBars, simulate, makeTrade, summarize } from './ta_strategy_backtest.mjs';
import { ema, rsi, macd, bollinger, adx, atr, stochastic, donchian } from '../src/indicators.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = path.join(ROOT, 'reports', 'indicator-combos-proof-2026-12-27.json');
const REPORT = path.join(ROOT, 'reports', 'indicator-combos-proof-2026-12-27.md');
const PREREG = 'reports/indicator-combos-preregistration-2026-12-27.md';
const PLACEBO_RUNS = 500;

// Rule contract (same as ta_strategy_backtest): entryAt(i) -> side; the
// position opens at the open of i+1. exitAt(i, pos) exits at the open of i+1.
// atrAt(i) is captured at the entry signal bar; stopAt(i, pos) is an intrabar
// stop filled at min(open, stop). Every setup below carries a strategy-built
// ATR stop from entry (owner SL/TP rule); the exit rule is its target logic.
function buildComboRule(id, bars) {
  const close = bars.map((b) => b.c);
  const a = atr(bars, 14);
  const stopFromEntry = (mult) => (i, pos) => (pos.atr != null ? bars[pos.entryIdx].o - mult * pos.atr : null);
  if (id === 'IC1') {
    const e50 = ema(close, 50), e200 = ema(close, 200), r = rsi(close, 14);
    const regime = (i) => e200[i] != null && e50[i] != null && close[i] > e200[i] && e50[i] > e200[i];
    return {
      regimeAt: regime,
      entryAt: (i) => (i > 0 && r[i] != null && r[i - 1] != null && r[i - 1] < 45 && r[i] >= 45 && regime(i) ? 1 : 0),
      exitAt: (i) => (r[i] != null && r[i] > 70) || (e50[i] != null && close[i] < e50[i]),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (id === 'IC2') {
    const m = macd(close, 12, 26, 9), x = adx(bars, 14);
    const crossUp = (i) => i > 0 && m.line[i] != null && m.signal[i] != null && m.line[i - 1] != null && m.signal[i - 1] != null
      && m.line[i - 1] <= m.signal[i - 1] && m.line[i] > m.signal[i];
    const crossDn = (i) => i > 0 && m.line[i] != null && m.signal[i] != null && m.line[i - 1] != null && m.signal[i - 1] != null
      && m.line[i - 1] >= m.signal[i - 1] && m.line[i] < m.signal[i];
    return {
      regimeAt: (i) => x[i] != null && x[i] > 25,
      entryAt: (i) => (crossUp(i) && x[i] != null && x[i] > 25 ? 1 : 0),
      exitAt: (i) => crossDn(i) || (x[i] != null && x[i] < 20),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (id === 'IC3') {
    const bb = bollinger(close, 20, 2), r = rsi(close, 14);
    return {
      regimeAt: () => true,
      entryAt: (i) => (i > 0 && bb.lower[i] != null && bb.lower[i - 1] != null && r[i] != null && r[i - 1] != null
        && close[i - 1] < bb.lower[i - 1] && close[i] >= bb.lower[i] && r[i] > r[i - 1] && r[i] < 45 ? 1 : 0),
      exitAt: (i) => (bb.mid[i] != null && close[i] >= bb.mid[i]) || (r[i] != null && r[i] > 65),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(1.5),
    };
  }
  if (id === 'IC4') {
    const e200 = ema(close, 200), st = stochastic(bars, 14, 3, 3);
    const regime = (i) => e200[i] != null && close[i] > e200[i];
    return {
      regimeAt: regime,
      entryAt: (i) => (i > 0 && st.k[i] != null && st.d[i] != null && st.k[i - 1] != null && st.d[i - 1] != null
        && st.k[i - 1] <= st.d[i - 1] && st.k[i] > st.d[i] && st.k[i] < 20 && regime(i) ? 1 : 0),
      exitAt: (i) => (i > 0 && st.k[i] != null && st.d[i] != null && st.k[i - 1] != null && st.d[i - 1] != null
        && st.k[i - 1] >= st.d[i - 1] && st.k[i] < st.d[i] && st.k[i] > 80)
        || (e200[i] != null && close[i] < e200[i]),
      atrAt: (i) => a[i],
      stopAt: stopFromEntry(2.0),
    };
  }
  if (id === 'IC5') {
    const hi = donchian(bars, 20).upper, lo = donchian(bars, 10).lower, x = adx(bars, 14);
    return {
      regimeAt: (i) => x[i] != null && x[i] > 25,
      entryAt: (i) => (hi[i] != null && x[i] != null && x[i] > 25 && close[i] > hi[i] ? 1 : 0),
      exitAt: (i) => lo[i] != null && close[i] < lo[i],
      atrAt: (i) => a[i],
      // Trailing stop: highest high since entry - 3.0 x entry ATR.
      stopAt: (i, pos) => {
        if (pos.atr == null) return null;
        let hh = -Infinity;
        for (let j = pos.entryIdx; j <= i; j++) hh = Math.max(hh, bars[j].h);
        return hh - 3.0 * pos.atr;
      },
    };
  }
  throw new Error(`unknown combo ${id}`);
}

const SERIES = [
  { id: 'IC1_TrendPullbackRSI', rule: 'IC1', name: 'Trend pullback: EMA50>EMA200 regime, RSI cross up through 45, exit RSI>70 or close<EMA50, 2xATR stop', symbol: 'BTCUSDT', tf: '1d' },
  { id: 'IC1_TrendPullbackRSI', rule: 'IC1', name: 'Trend pullback: EMA50>EMA200 regime, RSI cross up through 45, exit RSI>70 or close<EMA50, 2xATR stop', symbol: 'ETHUSDT', tf: '1d' },
  { id: 'IC2_MacdAdxRegime', rule: 'IC2', name: 'MACD line/signal cross with ADX>25 regime, exit cross down or ADX<20, 2xATR stop', symbol: 'BTCUSDT', tf: '4h' },
  { id: 'IC2_MacdAdxRegime', rule: 'IC2', name: 'MACD line/signal cross with ADX>25 regime, exit cross down or ADX<20, 2xATR stop', symbol: 'ETHUSDT', tf: '4h' },
  { id: 'IC3_BollingerRsiConfirm', rule: 'IC3', name: 'Bollinger lower-band re-entry with rising RSI<45 confirmation, exit mid band or RSI>65, 1.5xATR stop', symbol: 'BTCUSDT', tf: '4h' },
  { id: 'IC3_BollingerRsiConfirm', rule: 'IC3', name: 'Bollinger lower-band re-entry with rising RSI<45 confirmation, exit mid band or RSI>65, 1.5xATR stop', symbol: 'ETHUSDT', tf: '4h' },
  { id: 'IC4_StochTrendPullback', rule: 'IC4', name: 'Stochastic %K/%D oversold cross in EMA200 uptrend, exit overbought cross or close<EMA200, 2xATR stop', symbol: 'BTCUSDT', tf: '1d' },
  { id: 'IC4_StochTrendPullback', rule: 'IC4', name: 'Stochastic %K/%D oversold cross in EMA200 uptrend, exit overbought cross or close<EMA200, 2xATR stop', symbol: 'ETHUSDT', tf: '1d' },
  { id: 'IC5_AdxDonchianBreakout', rule: 'IC5', name: 'Donchian 20 breakout with ADX>25, exit Donchian 10 low, 3xATR trailing stop', symbol: 'BTCUSDT', tf: '1d' },
  { id: 'IC5_AdxDonchianBreakout', rule: 'IC5', name: 'Donchian 20 breakout with ADX>25, exit Donchian 10 low, 3xATR trailing stop', symbol: 'ETHUSDT', tf: '1d' },
];

// Placebo (identical to the TA proof engine, addendum A5): same side and hold
// length; entry shifted by 3..6 bars either way, kept inside the same fold
// when possible. Friction and notional are unchanged.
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

function run() {
  const cutoffMs = Date.now();
  const results = [];
  for (const s of SERIES) {
    const { bars, tfMs } = loadBars(s.symbol, s.tf, cutoffMs);
    const rule = buildComboRule(s.rule, bars);
    const trades = simulate(bars, tfMs, rule);
    const plan = splitWalkForward(bars.length, { folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare });
    const foldTrades = plan.map((f) => trades.filter((t) => t.entryIdx >= f.testStart && t.entryIdx <= f.testEnd));
    const folds = plan.map((f, k) => ({
      fold: f.fold,
      testStart: new Date(bars[f.testStart].ts).toISOString().slice(0, 10),
      testEnd: new Date(bars[f.testEnd].ts).toISOString().slice(0, 10),
      ...summarize(foldTrades[k]),
    }));
    const total = summarize(trades);
    const oosNet = folds.slice(1).reduce((acc, f) => acc + f.netPnl, 0);
    const seed = (PROOF_DEFAULTS.seed ^ hashSeed(`${s.id}:${s.symbol}:${s.tf}`)) >>> 0;
    const rng = makeRng(seed);
    const nets = [];
    for (let r = 0; r < PLACEBO_RUNS; r++) nets.push(placeboTotal(bars, tfMs, trades, plan, rng));
    const ge = nets.filter((v) => v >= total.netPnl).length;
    const p = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
    results.push({
      series: `${s.id}_${s.symbol.replace('USDT', '')}_${s.tf}`,
      setup: s.id, rule: s.rule, name: s.name, symbol: s.symbol, tf: s.tf,
      window: { from: new Date(bars[0].ts).toISOString(), to: new Date(bars[bars.length - 1].ts).toISOString(), bars: bars.length },
      seed, folds, total, oosNet: +oosNet.toFixed(2),
      placebo: { runs: PLACEBO_RUNS, meanNet: +(nets.reduce((acc, v) => acc + v, 0) / PLACEBO_RUNS).toFixed(2), p },
      trades: trades.map((t) => ({
        entry: new Date(bars[t.entryIdx].ts).toISOString().slice(0, 10),
        exit: new Date(bars[t.exitIdx].ts).toISOString().slice(0, 10),
        side: t.side, net: +t.net.toFixed(2),
      })),
    });
  }
  const bh = benjaminiHochberg(results.map((r) => r.placebo.p), 0.05);
  results.forEach((r, i) => {
    r.q = bh.q[i];
    const fail = [];
    if (!(r.placebo.p <= 0.05)) fail.push(`placebo p ${r.placebo.p} > 0.05`);
    if (!bh.pass[i]) fail.push(`BH q ${r.q.toFixed(4)} > 0.05`);
    if (!(r.total.netPnl > 0)) fail.push('total net <= 0 after friction');
    if (!(r.oosNet > 0)) fail.push('out-of-sample net (folds 2-5) <= 0');
    if (r.total.trades < 30) fail.push(`trades ${r.total.trades} < 30`);
    r.verdict = fail.length ? 'FAIL' : 'PASS';
    r.failReasons = fail;
  });
  const evidence = {
    programme: 'Indicator-combination setups, batch 1',
    date: '2026-12-27',
    preregistration: PREREG,
    engine: 'scripts/ta_strategy_backtest.mjs simulate + src/gann_proof_engine.js splitWalkForward + matched shift-placebo; src/validation_stats.js benjaminiHochberg',
    familySize: results.length, fdrAlpha: 0.05, placeboRuns: PLACEBO_RUNS,
    folds: PROOF_DEFAULTS.folds, notionalUsd: 10000,
    cutoffUtc: new Date(cutoffMs).toISOString(),
    results,
  };
  fs.writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
  const L = [];
  L.push('# Indicator-combination setups — proof results (2026-12-27)', '');
  L.push(`Pre-registration: \`${PREREG}\`. Family: ${results.length} series, BH alpha 0.05, placebo ${PLACEBO_RUNS} runs. Paper only.`, '');
  L.push('| Series | Trades | Net after friction | OOS net | Hit | PF | Placebo p | BH q | Verdict |');
  L.push('|---|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const r of results) {
    L.push(`| ${r.series} | ${r.total.trades} | ${r.total.netPnl} | ${r.oosNet} | ${r.total.hitRate} | ${r.total.profitFactor} | ${r.placebo.p} | ${r.q.toFixed(4)} | ${r.verdict} |`);
  }
  L.push('');
  for (const r of results) {
    L.push(`- **${r.series}** — ${r.verdict}${r.failReasons.length ? `: ${r.failReasons.join('; ')}` : ' — eligible for a forward paper ledger'}.`);
  }
  L.push('', 'Evidence: `reports/indicator-combos-proof-2026-12-27.json`.', '');
  fs.writeFileSync(REPORT, L.join('\n'));
  for (const r of results) console.log(`${r.series} trades=${r.total.trades} net=${r.total.netPnl} oos=${r.oosNet} p=${r.placebo.p} q=${r.q.toFixed(4)} ${r.verdict}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
