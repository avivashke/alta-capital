// Full proof-engine run for the daily trend family (addendum A of
// reports/ta-strategy-preregistration-2026-12-23.md). Paper only. Read-only on alta.db.
// Usage: node scripts/ta_proof_engine.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROOF_DEFAULTS, splitWalkForward, makeRng, hashSeed } from '../src/gann_proof_engine.js';
import { benjaminiHochberg } from '../src/validation_stats.js';
import { loadBars, buildRule, simulate, makeTrade, summarize } from './ta_strategy_backtest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = path.join(ROOT, 'reports', 'ta-proof-engine-2026-12-23.json');
const REPORT = path.join(ROOT, 'reports', 'ta-proof-engine-2026-12-23.md');
const PREREG = 'reports/ta-strategy-preregistration-2026-12-23.md (Addendum A)';
const PLACEBO_RUNS = 500;
const SERIES = [
  { id: 'S1_C2_donchian_1d', rule: 'C2', name: 'Donchian 20/10 + ATR14 2x stop' },
  { id: 'S2_C1_ema_cross_1d', rule: 'C1', name: 'EMA20/50 cross, EMA200 filter' },
  { id: 'S3_C5_macd_1d', rule: 'C5', name: 'MACD 12/26/9 hist flip, EMA200 filter' },
];
const SYMBOLS = ['BTCUSDT', 'ETHUSDT'];
const TF_MS = 24 * 3600e3;
const cutoffMs = Date.now();

// Placebo (addendum A5): same side and hold length; entry shifted by 3..6 bars either way,
// kept inside the same fold when possible. Friction and notional are unchanged.
function placeboTotal(bars, trades, folds, rng) {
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
    total += makeTrade(bars, TF_MS, start, end, t.side, bars[end].o).net;
  }
  return total;
}

function run() {
  const results = [];
  for (const s of SERIES) {
    for (const symbol of SYMBOLS) {
      const { bars } = loadBars(symbol, '1d', cutoffMs);
      const rule = buildRule(s.rule, bars);
      const trades = simulate(bars, TF_MS, rule);
      const plan = splitWalkForward(bars.length, { folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare });
      const foldTrades = plan.map((f) => trades.filter((t) => t.entryIdx >= f.testStart && t.entryIdx <= f.testEnd));
      const folds = plan.map((f, k) => ({ fold: f.fold, testStart: new Date(bars[f.testStart].ts).toISOString().slice(0, 10),
        testEnd: new Date(bars[f.testEnd].ts).toISOString().slice(0, 10), ...summarize(foldTrades[k]) }));
      const total = summarize(trades);
      const oosNet = folds.slice(1).reduce((a, f) => a + f.netPnl, 0);
      const seed = (PROOF_DEFAULTS.seed ^ hashSeed(`${s.id}:${symbol}`)) >>> 0;
      const rng = makeRng(seed);
      const nets = [];
      for (let r = 0; r < PLACEBO_RUNS; r++) nets.push(placeboTotal(bars, trades, plan, rng));
      const ge = nets.filter((v) => v >= total.netPnl).length;
      const p = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
      results.push({
        series: `${s.id}_${symbol.replace('USDT', '')}`, rule: s.rule, name: s.name, symbol, tf: '1d',
        window: { from: new Date(bars[0].ts).toISOString(), to: new Date(bars[bars.length - 1].ts).toISOString(), bars: bars.length },
        seed, folds, total, oosNet: +oosNet.toFixed(2),
        placebo: { runs: PLACEBO_RUNS, meanNet: +(nets.reduce((a, v) => a + v, 0) / PLACEBO_RUNS).toFixed(2), p },
        trades: trades.map((t) => ({ entry: new Date(bars[t.entryIdx].ts).toISOString().slice(0, 10), exit: new Date(bars[t.exitIdx].ts).toISOString().slice(0, 10), side: t.side, net: +t.net.toFixed(2) })),
      });
    }
  }
  const bh = benjaminiHochberg(results.map((r) => r.placebo.p), 0.05);
  results.forEach((r, i) => {
    r.q = bh.q[i];
    const fail = [];
    if (!bh.pass[i]) fail.push(`q ${r.q.toFixed(4)} > 0.05`);
    if (!(r.total.netPnl > 0)) fail.push('total net <= 0 after friction');
    if (!(r.oosNet > 0)) fail.push('out-of-sample net (folds 2-5) <= 0');
    if (r.total.trades < 30) fail.push(`trades ${r.total.trades} < 30`);
    r.verdict = fail.length ? 'FAIL' : 'PASS';
    r.failReasons = fail;
  });
  const evidence = {
    programme: 'TA proof engine, daily trend family', date: '2026-12-23', preregistration: PREREG,
    engine: 'src/gann_proof_engine.js splitWalkForward + matched placebo; src/validation_stats.js benjaminiHochberg',
    familySize: results.length, fdrAlpha: 0.05, placeboRuns: PLACEBO_RUNS, folds: PROOF_DEFAULTS.folds,
    shiftBars: [PROOF_DEFAULTS.minShiftBars, PROOF_DEFAULTS.maxShiftBars], notionalUsd: 10000,
    cutoffUtc: new Date(cutoffMs).toISOString(), results,
  };
  fs.writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
  for (const r of results) console.log(`${r.series} trades=${r.total.trades} net=${r.total.netPnl} oos=${r.oosNet} p=${r.placebo.p} q=${r.q.toFixed(4)} ${r.verdict}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
