import { readFileSync, writeFileSync } from 'fs';
import { runBacktest } from './src/backtest.js';
import { defaultsFor } from './src/strategies.js';
import { walkForwardWindows } from './src/bot_profitability.js';

const cfg = { capital: 25000, riskPerTrade: 0.015, feeRate: 0.0004, minTrades: 10, barsPerYear: 252 };
const symbols = ['BTCUSDT', 'ETHUSDT', 'SPY', 'NVDA'];
const strats = ['ema_trend', 'rsi_reversion', 'breakout', 'momentum', 'gann_swing_sq9', 'gann_time_cycle', 'supertrend_adx', 'mean_reversion_z', 'structure_pullback', 'squeeze_breakout', 'ignition_continuation', 'regime_trend', 'regime_reversion', 'horizon_alignment', 'quant_volatility_stack', 'multi_ema_stack'];

function poolMetrics(trades) {
  if (!trades.length) return { trades: 0, winRate: 0, expectancyR: 0, profitFactor: 0, maxDrawdownPct: 0, totalReturnPct: 0 };
  let gw = 0, gl = 0, sumR = 0, wins = 0;
  for (const t of trades) {
    const r = Number(t.rMultiple) || 0;
    sumR += r;
    if (t.pnl > 0) { wins++; gw += t.pnl; } else gl += Math.abs(t.pnl);
  }
  // equity curve for DD
  let eq = 100, peak = 100, maxDD = 0;
  // approximate per-trade pct
  for (const t of trades) {
    eq *= 1 + (Number(t.pnlPct) || 0) / 100;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
  }
  return {
    trades: trades.length,
    winRate: +((wins / trades.length) * 100).toFixed(1),
    expectancyR: +(sumR / trades.length).toFixed(3),
    profitFactor: +(gl > 0 ? gw / gl : (gw > 0 ? 99 : 0)).toFixed(2),
    maxDrawdownPct: +maxDD.toFixed(2),
    totalReturnPct: +(eq - 100).toFixed(2),
  };
}

const results = {};
for (const sym of symbols) {
  const data = JSON.parse(readFileSync(`data/research/candles/${sym}_1d.json`, 'utf8'));
  const candles = data.candles;
  const windows = walkForwardWindows(candles, { folds: 3, warmup: 60, minTestBars: 60 });
  results[sym] = {};
  for (const sid of strats) {
    const params = defaultsFor(sid);
    const folds = [];
    const oosTrades = [];
    for (const w of windows) {
      try {
        const r = runBacktest(candles, sid, params, { ...cfg, startIdx: w.testFrom, endIdx: w.testTo });
        const m = r.metrics;
        const positive = (m.expectancy > 0 || m.returnPct > 0) && m.profitFactor >= 1.0;
        folds.push({ fold: w.fold, trades: m.trades, returnPct: m.returnPct, profitFactor: m.profitFactor, winRate: m.winRate, expectancy: m.avgR, positive });
        oosTrades.push(...(r.trades || []));
      } catch (e) {
        folds.push({ fold: w.fold, error: e.message });
      }
    }
    const pooled = poolMetrics(oosTrades);
    const positiveFolds = folds.filter((f) => f.positive).length;
    const majority = folds.length > 0 && positiveFolds >= Math.max(2, folds.length - 1);
    const enough = pooled.trades >= 12;
    const holds = enough && pooled.expectancyR > 0 && pooled.profitFactor >= 1.05 && majority;
    results[sym][sid] = { folds, pooled, positiveFolds, majority, enough, holds };
  }
}

// Print summary
console.log('=== WALK-FORWARD OOS HARNESS (expanding window, 3 folds, default params) ===');
for (const sym of symbols) {
  console.log(`\n--- ${sym} ---`);
  for (const sid of strats) {
    const r = results[sym][sid];
    const p = r.pooled;
    const tag = r.holds ? 'HOLDS' : (r.enough ? 'DEGRADES' : 'THIN');
    console.log(`  ${sid.padEnd(24)} ${tag.padEnd(9)} folds=${r.positiveFolds}/${r.folds.length} trades=${p.trades} WR=${p.winRate}% exp=${p.expectancyR}R PF=${p.profitFactor} DD=${p.maxDrawdownPct}% ret=${p.totalReturnPct}%`);
  }
}

// Aggregate per strategy across symbols
console.log('\n=== AGGREGATE (across 4 symbols) ===');
for (const sid of strats) {
  let trades = 0, sumExp = 0, holds = 0, thin = 0, degrades = 0;
  for (const sym of symbols) {
    const r = results[sym][sid];
    trades += r.pooled.trades;
    sumExp += r.pooled.expectancyR * r.pooled.trades;
    if (r.holds) holds++; else if (!r.enough) thin++; else degrades++;
  }
  const aggExp = trades > 0 ? (sumExp / trades).toFixed(3) : '0';
  console.log(`  ${sid.padEnd(24)} holds=${holds}/4 degrades=${degrades} thin=${thin} trades=${trades} aggExp=${aggExp}R`);
}

writeFileSync('data/research/walk_forward_oos.json', JSON.stringify({ generatedAt: new Date().toISOString(), symbols, strategies: strats, results }, null, 2));
console.log('\nSaved to data/research/walk_forward_oos.json');