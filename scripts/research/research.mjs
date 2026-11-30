// Walk-forward research over real OHLCV.
//
// For every dataset (symbol + timeframe) and every strategy family:
//   1. sample parameters and select the best using IN-SAMPLE bars only (first 70%),
//   2. measure that winner on the untouched last 30% (out-of-sample).
// Nothing from the OOS window is used for selection, so the OOS numbers are honest.
//
// Usage: node scripts/research/research.mjs [--samples=24] [--tag=baseline]

import { ensureData } from './fetch_data.mjs';
import { STRATEGIES, STRATEGY_IDS } from '../../src/strategies.js';
import { runBacktest } from '../../src/backtest.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};

const SAMPLES = Number(arg('samples', 24));
const TAG = arg('tag', 'baseline');
// Extra filter overrides for ablation runs (e.g. --slopeGate=0.15).
const CONF = {};
for (const key of ['slopeGate', 'slopeLookback', 'erGate', 'confirmBars', 'minHoldBars', 'adxGate']) {
  const v = arg(key, null);
  if (v != null) CONF[key] = Number(v);
}

function mulberry32(seed) {
  return function rng() {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleParams(space, rng) {
  const out = {};
  for (const [key, spec] of Object.entries(space)) {
    if (spec.type === 'bool') out[key] = rng() > 0.45;
    else if (spec.type === 'int') out[key] = Math.floor(spec.min + rng() * (spec.max - spec.min + 1));
    else {
      const step = spec.step || 0.1;
      const v = spec.min + rng() * (spec.max - spec.min);
      out[key] = Math.round(v / step) * step;
    }
  }
  return out;
}

function repair(space, params) {
  const out = { ...params };
  for (const [key, spec] of Object.entries(space)) {
    if (spec.type === 'bool') out[key] = !!out[key];
    else if (spec.type === 'int') out[key] = Math.max(spec.min, Math.min(spec.max, Math.round(out[key])));
    else {
      const step = spec.step || 0.1;
      out[key] = +(Math.round(Math.max(spec.min, Math.min(spec.max, out[key])) / step) * step).toFixed(2);
    }
  }
  if ('fast' in out && 'slow' in out && space.slow && out.fast >= out.slow - 3) {
    out.slow = Math.min(space.slow.max, Math.max(space.slow.min, out.fast + 6));
  }
  if ('emaFast' in out && 'emaSlow' in out && space.emaSlow && out.emaFast >= out.emaSlow - 5) {
    out.emaSlow = Math.min(space.emaSlow.max, Math.max(space.emaSlow.min, out.emaFast + 9));
  }
  return out;
}

// Selection score: in-sample risk-adjusted, with a floor on trade count so a
// lucky two-trade curve cannot win.
function isScore(m) {
  if (!m || m.trades < 8) return -Infinity;
  const pf = Math.min(Math.max(m.profitFactor, 0), 3.5);
  return m.returnPct * 0.5 + pf * 12 - m.maxDrawdownPct * 0.8 + Math.min(m.trades, 25) * 0.3;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

async function main() {
  const datasets = await ensureData({});
  console.log(`datasets: ${datasets.length} · samples/strategy: ${SAMPLES} · tag: ${TAG}`);

  const rows = [];
  const rng = mulberry32(20261130);

  for (const { symbol, tf, candles } of datasets) {
    const split = Math.floor(candles.length * 0.7);
    const isCandles = candles.slice(0, split);

    for (const id of STRATEGY_IDS) {
      const strat = STRATEGIES[id];
      const baseParams = {};
      for (const [key, spec] of Object.entries(strat.space)) {
        if (spec.type === 'bool') baseParams[key] = true;
        else if (spec.type === 'int') baseParams[key] = Math.round((spec.min + spec.max) / 2);
        else baseParams[key] = +(((spec.min + spec.max) / 2)).toFixed(2);
      }

      const oosOf = (params) => runBacktest(candles, id, params, { startIdx: split, ...CONF }).metrics;

      const defaultIs = runBacktest(isCandles, id, baseParams, CONF).metrics;
      const defaultOos = oosOf(baseParams);

      let best = null;
      let bestScore = isScore(defaultIs);
      if (bestScore > -Infinity) best = baseParams;
      for (let i = 0; i < SAMPLES; i++) {
        const params = repair(strat.space, sampleParams(strat.space, rng));
        const m = runBacktest(isCandles, id, params, CONF).metrics;
        const s = isScore(m);
        if (s > bestScore) { bestScore = s; best = params; }
      }
      const tunedOos = best ? oosOf(best) : null;

      rows.push({
        symbol, tf, strategy: id,
        defaultIs: { returnPct: defaultIs.returnPct, pf: defaultIs.profitFactor, dd: defaultIs.maxDrawdownPct, trades: defaultIs.trades },
        defaultOos: { returnPct: defaultOos.returnPct, pf: defaultOos.profitFactor, dd: defaultOos.maxDrawdownPct, trades: defaultOos.trades, sharpe: defaultOos.sharpe },
        tunedOos: tunedOos ? { returnPct: tunedOos.returnPct, pf: tunedOos.profitFactor, dd: tunedOos.maxDrawdownPct, trades: tunedOos.trades, sharpe: tunedOos.sharpe } : null,
        params: best,
      });
    }
    console.log(`done ${symbol} ${tf}`);
  }

  const oosAll = rows.filter((r) => r.tunedOos && r.tunedOos.trades >= 3);
  const tunedReturns = oosAll.map((r) => r.tunedOos.returnPct);
  const defaultReturns = rows.map((r) => r.defaultOos.returnPct);

  const perStrategy = {};
  for (const r of rows) {
    const entry = perStrategy[r.strategy] || (perStrategy[r.strategy] = { tuned: [], defaults: [], positive: 0, n: 0 });
    entry.defaults.push(r.defaultOos.returnPct);
    if (r.tunedOos && r.tunedOos.trades >= 3) {
      entry.tuned.push(r.tunedOos.returnPct);
      entry.n += 1;
      if (r.tunedOos.returnPct > 0) entry.positive += 1;
    }
  }

  console.log('\n=== OOS summary (tuned, chosen on in-sample only) ===');
  console.log(`datasets with >=3 OOS trades: ${oosAll.length}/${rows.length}`);
  console.log(`mean OOS return: ${mean(tunedReturns).toFixed(2)}% · median: ${median(tunedReturns).toFixed(2)}%`);
  console.log(`mean default OOS return: ${mean(defaultReturns).toFixed(2)}%`);
  console.log(`positive OOS share: ${(100 * tunedReturns.filter((v) => v > 0).length / Math.max(1, tunedReturns.length)).toFixed(0)}%`);

  console.log('\nper strategy (mean OOS % / positive share / n):');
  for (const [id, s] of Object.entries(perStrategy)) {
    const pct = s.tuned.length ? (100 * s.positive / s.tuned.length).toFixed(0) : '-';
    console.log(`  ${id.padEnd(24)} tuned ${mean(s.tuned).toFixed(2).padStart(8)}%  default ${mean(s.defaults).toFixed(2).padStart(8)}%  pos ${pct}%  n=${s.tuned.length}`);
  }

  const fs = await import('node:fs/promises');
  await fs.writeFile(`/tmp/alta-research/results-${TAG}.json`, JSON.stringify({ rows, summary: { tunedMean: mean(tunedReturns), defaultMean: mean(defaultReturns) } }, null, 1));
  console.log(`\nwrote /tmp/alta-research/results-${TAG}.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
