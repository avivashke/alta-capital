// Controlled experiments on the untouched out-of-sample window.
//
// Reuses the parameters chosen in the baseline run (selection used in-sample bars
// only) and changes ONE thing at a time: trade management, long-only, cost model.
// Same data, same split — so the OOS deltas are comparable.
//
// Usage: node scripts/research/experiments.mjs [--tag=baseline]

import fs from 'node:fs/promises';
import { ensureData } from './fetch_data.mjs';
import { runBacktest } from '../../src/backtest.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const TAG = arg('tag', 'baseline');

const CORE = { trendGate: true, confirmBars: 2, minHoldBars: 6 };

const VARIANTS = {
  base: {},
  core: { ...CORE },
  coreEr40: { ...CORE, erGate: 0.4 },
};

function mean(list) {
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
}
function median(list) {
  const s = [...list].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function main() {
  const results = JSON.parse(await fs.readFile(`/tmp/alta-research/results-${TAG}.json`, 'utf8'));
  const datasets = await ensureData({});
  const byKey = new Map(datasets.map((d) => [`${d.symbol}-${d.tf}`, d]));
  const rows = results.rows.filter((r) => r.params);

  const out = {};
  for (const [name, cfg] of Object.entries(VARIANTS)) {
    const returns = [];
    const pf = [];
    const dd = [];
    const trades = [];
    const perTf = {};
    const perStrategy = {};
    let skipped = 0;

    for (const row of rows) {
      const ds = byKey.get(`${row.symbol}-${row.tf}`);
      if (!ds) { skipped++; continue; }
      const split = Math.floor(ds.candles.length * 0.7);
      const m = runBacktest(ds.candles, row.strategy, row.params, { startIdx: split, ...cfg }).metrics;
      if (m.trades < 3) { skipped++; continue; }
      returns.push(m.returnPct);
      pf.push(m.profitFactor);
      dd.push(m.maxDrawdownPct);
      trades.push(m.trades);
      const t = perTf[row.tf] || (perTf[row.tf] = []);
      t.push(m.returnPct);
      const s = perStrategy[row.strategy] || (perStrategy[row.strategy] = []);
      s.push(m.returnPct);
    }

    out[name] = {
      n: returns.length,
      skipped,
      meanRet: mean(returns),
      medianRet: median(returns),
      meanPf: mean(pf),
      meanDd: mean(dd),
      meanTrades: mean(trades),
      positiveShare: returns.length ? (100 * returns.filter((v) => v > 0).length / returns.length) : 0,
      perTf: Object.fromEntries(Object.entries(perTf).map(([tf, list]) => [tf, +mean(list).toFixed(2)])),
      perStrategy: Object.fromEntries(Object.entries(perStrategy).map(([id, list]) => [id, +mean(list).toFixed(2)])),
    };
  }

  console.log('\n=== OOS experiment matrix (same params, one change at a time) ===');
  for (const [name, r] of Object.entries(out)) {
    console.log(`${name.padEnd(20)} mean ${r.meanRet.toFixed(2).padStart(7)}%  median ${r.medianRet.toFixed(2).padStart(7)}%  PF ${r.meanPf.toFixed(2)}  DD ${r.meanDd.toFixed(1)}%  pos ${r.positiveShare.toFixed(0)}%  n=${r.n}`);
    console.log(`  per tf: ${JSON.stringify(r.perTf)}`);
    console.log(`  per strategy: ${JSON.stringify(r.perStrategy)}`);
  }
  await fs.writeFile(`/tmp/alta-research/experiments-${TAG}.json`, JSON.stringify(out, null, 1));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
