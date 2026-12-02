import { readFileSync } from 'fs';
import { runBacktest } from './src/backtest.js';
import { defaultsFor } from './src/strategies.js';
import { walkForwardWindows } from './src/bot_profitability.js';

const cfg = { capital: 25000, riskPerTrade: 0.015, feeRate: 0.0004, minTrades: 10, barsPerYear: 252 };
const symbols = ['BTCUSDT', 'ETHUSDT', 'SPY', 'NVDA'];
const sid = 'ema_trend';
const params = defaultsFor(sid);

function runVariant(regimeGate) {
  const out = {};
  for (const sym of symbols) {
    const data = JSON.parse(readFileSync(`data/research/candles/${sym}_1d.json`, 'utf8'));
    const candles = data.candles;
    const windows = walkForwardWindows(candles, { folds: 3, warmup: 60, minTestBars: 60 });
    const trades = [];
    let folds = 0, posFolds = 0;
    for (const w of windows) {
      const r = runBacktest(candles, sid, params, { ...cfg, startIdx: w.testFrom, endIdx: w.testTo, regimeGate });
      trades.push(...(r.trades || []));
      folds++;
      if (r.metrics.profitFactor >= 1.0 && r.metrics.returnPct > 0) posFolds++;
    }
    // pool metrics
    let gw=0,gl=0,sumR=0,wins=0;
    let eq=100,peak=100,maxDD=0;
    for (const t of trades) {
      const r=Number(t.rMultiple)||0; sumR+=r;
      if (t.pnl>0){wins++;gw+=t.pnl;}else gl+=Math.abs(t.pnl);
    }
    for (const t of trades){ eq*=1+(Number(t.pnlPct)||0)/100; if(eq>peak)peak=eq; const dd=peak>0?((peak-eq)/peak)*100:0; if(dd>maxDD)maxDD=dd; }
    out[sym] = { trades: trades.length, WR: trades.length?+(wins/trades.length*100).toFixed(1):0, exp: trades.length?+(sumR/trades.length).toFixed(3):0, PF: +(gl>0?gw/gl:(gw>0?99:0)).toFixed(2), DD: +maxDD.toFixed(2), ret: +(eq-100).toFixed(2), posFolds, folds };
  }
  return out;
}

const before = runVariant(false);
const after = runVariant(true);

console.log('=== ema_trend OOS: regimeGate OFF vs ON ===');
console.log('symbol      trades  WR     expR   PF     DD     ret     posFolds');
for (const sym of symbols) {
  const b = before[sym], a = after[sym];
  console.log(`${sym.padEnd(11)} OFF ${String(b.trades).padStart(3)} ${String(b.WR).padStart(5)}% ${String(b.exp).padStart(6)} ${String(b.PF).padStart(5)} ${String(b.DD).padStart(5)}% ${String(b.ret).padStart(6)}%  ${b.posFolds}/${b.folds}`);
  console.log(`${' '.repeat(11)} ON  ${String(a.trades).padStart(3)} ${String(a.WR).padStart(5)}% ${String(a.exp).padStart(6)} ${String(a.PF).padStart(5)} ${String(a.DD).padStart(5)}% ${String(a.ret).padStart(6)}%  ${a.posFolds}/${a.folds}`);
}
// aggregate
function agg(v) {
  let trades=0,sumR=0,wins=0,gw=0,gl=0,eq=100,peak=100,maxDD=0,ret=0;
  for (const sym of symbols) {
    // recompute from per-symbol not possible for eq; just sum trades
  }
  // simpler: aggregate trades list by re-running pooled? Use sum of per-symbol trades counts and weighted exp
  let t=0, se=0;
  for (const sym of symbols){ t+=v[sym].trades; se+=v[sym].exp*v[sym].trades; }
  return { trades: t, aggExp: t>0?+(se/t).toFixed(3):0 };
}
console.log('\nAggregate trades/exp (OFF):', agg(before).trades, agg(before).aggExp);
console.log('Aggregate trades/exp (ON): ', agg(after).trades, agg(after).aggExp);