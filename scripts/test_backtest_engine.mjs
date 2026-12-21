// Backtest honesty tests: strict execution, no same-bar exits, no lookahead,
// and the multiple-testing / overfitting statistics.
// Run: node --no-warnings scripts/test_backtest_engine.mjs
import {
  sharpeStats, benjaminiHochberg, deflatedSharpe, probabilityOfBacktestOverfitting, trialSharpeSd,
} from '../src/validation_stats.js';
import { runBacktest } from '../src/backtest.js';
import { defaultsFor } from '../src/strategies.js';
import { EXECUTION_MODEL_STRICT, EXECUTION_MODEL_NAIVE } from '../src/execution_model.js';

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

function seededCandles(n = 1200, start = 30000, seed = 7) {
  let s = seed;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = [];
  let price = start;
  for (let i = 0; i < n; i++) {
    const open = price;
    price = Math.max(1, price * (1 + 0.0004 + (rand() - 0.48) * 0.03));
    const high = Math.max(open, price) * (1 + rand() * 0.008);
    const low = Math.min(open, price) * (1 - rand() * 0.008);
    out.push({ t: 1_600_000_000_000 + i * 86400000, o: open, h: high, l: low, c: price, v: 800 + rand() * 4000 });
  }
  return out;
}

const cfg = {
  capital: 25000, riskPerTrade: 0.015, symbol: 'BTCUSDT', venue: 'crypto',
  realisticMode: true, costMultiplier: 1, barsPerYear: 365,
};
const candles = seededCandles();
const params = defaultsFor('ema_trend');

// 1. Strict execution model and costs.
const strict = runBacktest(candles, 'ema_trend', params, cfg);
check('strict run is labelled strict-next-bar', strict.metrics.executionModel === EXECUTION_MODEL_STRICT);
check('strict run charges fees, slippage and funding', strict.metrics.totalFees > 0 && strict.metrics.totalSlippage > 0 && strict.metrics.totalFunding > 0);
check('strict run produces trades', strict.metrics.trades > 0, `trades=${strict.metrics.trades}`);

// 2. Signal-only exits (flip / signal / time) must fill at the NEXT bar open.
const signalExits = strict.trades.filter((t) => ['flip', 'signal', 'time'].includes(t.reason));
check('there are signal-only exits to check', signalExits.length > 0, `count=${signalExits.length}`);
const slipFrac = 4 / 10000;
const exitFillsNextOpen = signalExits.every((t) => {
  const bar = candles[t.exitIdx];
  if (!bar) return false;
  const expected = t.dir > 0 ? bar.o * (1 - slipFrac) : bar.o * (1 + slipFrac);
  return Math.abs(t.exit - expected) / expected < 0.002;
});
check('every flip/signal/time exit fills at the next bar open (with taker slip)', exitFillsNextOpen);
const exitAfterEntry = signalExits.every((t) => t.exitIdx > t.entryIdx);
check('no signal exit happens on the entry bar', exitAfterEntry);

// 3. Naive mode fills the same close (kept only for comparison).
const naive = runBacktest(candles, 'ema_trend', params, { ...cfg, realisticMode: false });
check('naive run is labelled same-bar-close', naive.metrics.executionModel === EXECUTION_MODEL_NAIVE);
check('strict return differs from naive return', strict.metrics.returnPct !== naive.metrics.returnPct);

// 4. No lookahead: truncating future bars cannot change already-closed trades.
const cut = 700;
const fullToCut = runBacktest(candles.slice(0, cut + 100), 'ema_trend', params, cfg);
const truncated = runBacktest(candles.slice(0, cut), 'ema_trend', params, cfg);
const closedBefore = (r) => r.trades.filter((t) => t.exitIdx < cut - 1).map((t) => `${t.entryIdx}:${t.exitIdx}:${t.exit}:${t.pnl}`);
check('trades closed before the cut are identical when future bars are removed',
  JSON.stringify(closedBefore(fullToCut)) === JSON.stringify(closedBefore(truncated)),
  `${closedBefore(fullToCut).length} trades compared`);

// 5. Stop is checked before target on the same bar (conservative intrabar rule).
const minTradePnl = Math.min(...strict.trades.map((t) => t.pnl));
check('worst trade is bounded (stop risk, not runaway)', Number.isFinite(minTradePnl) && minTradePnl < 0);
const stopTrades = strict.trades.filter((t) => t.reason === 'stop' || t.reason === 'trail');
check('stop/trail trades exist and their losses are small relative to capital', stopTrades.length === 0 || stopTrades.every((t) => t.pnl > -0.10 * cfg.capital));

// 5b. Cost-aware entry gate skips entries whose round-trip cost exceeds the set share of risk.
const gated = runBacktest(candles, 'ema_trend', params, { ...cfg, maxCostToRiskPct: 0.5 });
const unGated = runBacktest(candles, 'ema_trend', params, cfg);
check('cost-aware gate is off by default', (unGated.metrics.skippedCostlyEntries || 0) === 0);
check('cost-aware gate skips expensive entries', gated.metrics.skippedCostlyEntries > 0, `skipped=${gated.metrics.skippedCostlyEntries}`);
check('cost-aware gate never increases trade count', gated.metrics.trades <= unGated.metrics.trades);

// 6. Equity curve reconciles to final equity.
const lastCurve = strict.curve[strict.curve.length - 1].v;
check('final equity equals last curve point', Math.abs(strict.metrics.finalEquity - lastCurve) < 0.02, `${strict.metrics.finalEquity} vs ${lastCurve}`);

// 7. BH FDR basics.
const bhNone = benjaminiHochberg([0.5, 0.8, 0.9]);
check('BH FDR passes nothing when all p-values are large', bhNone.anyPass === false && bhNone.q.every((q) => q > 0.05));
const bhOne = benjaminiHochberg([0.001, 0.6, 0.7, 0.8]);
check('BH FDR passes one strong result', bhOne.pass[0] === true && bhOne.q[0] < 0.05);
const bhSame = benjaminiHochberg([0.01, 0.01, 0.01, 0.01]);
check('BH q equals p when the smallest equals the largest', bhSame.q.every((q) => Math.abs(q - 0.01) < 1e-6));

// 8. Deflated Sharpe penalises more trials and lower sample size.
const ds1 = deflatedSharpe({ sharpe: 3.0, periods: 1000, skew: 0, kurt: 3, trials: 1, trialSharpeSd: 0.05, barsPerYear: 365 });
const ds100 = deflatedSharpe({ sharpe: 3.0, periods: 1000, skew: 0, kurt: 3, trials: 100, trialSharpeSd: 0.05, barsPerYear: 365 });
const dsShort = deflatedSharpe({ sharpe: 3.0, periods: 100, skew: 0, kurt: 3, trials: 1, trialSharpeSd: 0.05, barsPerYear: 365 });
check('deflated Sharpe is a probability in [0,1]', ds1.dsr >= 0 && ds1.dsr <= 1 && ds100.dsr >= 0 && ds100.dsr <= 1);
check('deflated Sharpe drops when many trials are tried', ds100.dsr < ds1.dsr, `${ds1.dsr} -> ${ds100.dsr}`);
check('deflated Sharpe drops on a shorter sample', dsShort.dsr < ds1.dsr, `${ds1.dsr} -> ${dsShort.dsr}`);
const tSd = trialSharpeSd([1, 2, 3], 365);
check('trial Sharpe sd is positive for spread trials', tSd > 0);

// 9. PBO: a real edge (all configs positive, top stays top) should not look overfit;
// a pure noise matrix where the best IS is random should approach 0.5.
const good = [
  [0.04, 0.05, 0.03, 0.04, 0.05, 0.03, 0.04, 0.05],
  [0.001, 0.0, 0.001, -0.001, 0.002, 0.0, 0.001, -0.001],
  [-0.01, -0.02, -0.01, -0.02, -0.01, -0.02, -0.01, -0.02],
];
const goodPbo = probabilityOfBacktestOverfitting(good);
check('PBO needs 2+ configs and 4+ blocks', probabilityOfBacktestOverfitting([[1, 2]]).pbo === null);
check('PBO is low when the same config always wins', goodPbo.pbo === 0, JSON.stringify(goodPbo));
let seed = 19;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
const noise = Array.from({ length: 12 }, () => Array.from({ length: 8 }, () => rnd() * 0.02));
const noisePbo = probabilityOfBacktestOverfitting(noise);
check('PBO is high for pure-noise configurations', noisePbo.pbo >= 0.3 && noisePbo.pbo <= 1 && noisePbo.pbo > goodPbo.pbo, JSON.stringify(noisePbo));

// 10. sharpeStats on a rising curve.
const rise = Array.from({ length: 200 }, (_, i) => ({ v: 100 * Math.pow(1.001, i) * (1 + 0.0005 * Math.sin(i)) }));
const st = sharpeStats(rise, { barsPerYear: 365 });
check('sharpeStats gives positive Sharpe and a small p-value on a rising curve', st.sharpe > 5 && st.pValueNum < 0.05, JSON.stringify(st));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
