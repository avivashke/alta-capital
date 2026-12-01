import { readFileSync } from 'fs';
import { evaluate } from './src/backtest.js';

const cfg = { capital: 25000, riskPerTrade: 0.015, feeRate: 0.0004, minTrades: 10, barsPerYear: 252 };
const data = JSON.parse(readFileSync('data/research/candles/BTCUSDT_1d.json', 'utf8'));
const candles = data.candles;

// Test with ADX threshold 30 (more lenient)
const params = { period: 14, z: 1.0, atrStop: 1.5, rr: 2.0 };
const r = evaluate(candles, 'mean_reversion_z', params, cfg);
console.log('Current mean_reversion_z on BTC 1d: OOS return ' + r.oos.returnPct + '% PF ' + r.oos.profitFactor + ' WR ' + r.oos.winRate + '% trades ' + r.oos.trades);
