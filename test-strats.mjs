import { readFileSync } from 'fs';
import { evaluate } from './src/backtest.js';
import { defaultsFor } from './src/strategies.js';

const cfg = { capital: 25000, riskPerTrade: 0.015, feeRate: 0.0004, minTrades: 10, barsPerYear: 252 };

const symbols = ['BTCUSDT', 'ETHUSDT', 'SPY', 'NVDA'];
const strats = ['ema_trend', 'rsi_reversion', 'breakout', 'momentum', 'gann_swing_sq9', 'gann_time_cycle', 'supertrend_adx', 'mean_reversion_z', 'structure_pullback', 'squeeze_breakout', 'ignition_continuation', 'regime_trend', 'regime_reversion', 'horizon_alignment', 'quant_volatility_stack', 'multi_ema_stack', 'sr_level_bounce'];

for (const sym of symbols) {
  const data = JSON.parse(readFileSync(`data/research/candles/${sym}_1d.json`, 'utf8'));
  const candles = data.candles;
  console.log(`\n===== ${sym} 1d (${candles.length} bars) =====`);
  for (const sid of strats) {
    const params = defaultsFor(sid);
    try {
      const r = evaluate(candles, sid, params, cfg);
      console.log(`  ${sid}: OOS return ${r.oos.returnPct}% PF ${r.oos.profitFactor} WR ${r.oos.winRate}% trades ${r.oos.trades} DD ${r.oos.maxDrawdownPct}%`);
    } catch (e) {
      console.log(`  ${sid}: ERROR ${e.message}`);
    }
  }
}
