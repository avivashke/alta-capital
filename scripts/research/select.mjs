// Does the system's selection mechanism pick winners?
//
// For each dataset we keep the parameters from the research run, grade every
// strategy on the IN-SAMPLE holdout (last 30% of the in-sample period — never the
// final OOS window), pick the best one, and then measure that pick on OOS.
// If selection is real, the picked subset's OOS must be better than the average.

import fs from 'node:fs/promises';
import { ensureData } from './fetch_data.mjs';
import { runBacktest } from '../../src/backtest.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const TAG = arg('tag', 'enhanced');

const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);

function scoreOf(m) {
  if (!m || m.trades < 3) return -Infinity;
  return m.returnPct * 0.5 + Math.min(Math.max(m.profitFactor, 0), 3.5) * 10 - m.maxDrawdownPct * 0.7;
}

async function main() {
  const results = JSON.parse(await fs.readFile(`/tmp/alta-research/results-${TAG}.json`, 'utf8'));
  const datasets = await ensureData({});
  const byKey = new Map(datasets.map((d) => [`${d.symbol}-${d.tf}`, d]));

  const graded = [];
  for (const row of results.rows) {
    const ds = byKey.get(`${row.symbol}-${row.tf}`);
    if (!ds || !row.params) continue;
    const split = Math.floor(ds.candles.length * 0.7);
    const isCandles = ds.candles.slice(0, split);
    const valStart = Math.floor(isCandles.length * 0.7);
    const val = runBacktest(isCandles, row.strategy, row.params, { startIdx: valStart }).metrics;
    const oos = runBacktest(ds.candles, row.strategy, row.params, { startIdx: split }).metrics;
    graded.push({ ...row, valScore: scoreOf(val), val, oosM: oos });
  }

  const pickPer = (keyFn) => {
    const groups = new Map();
    for (const g of graded) {
      const k = keyFn(g);
      const cur = groups.get(k);
      if (!cur || g.valScore > cur.valScore) groups.set(k, g);
    }
    return [...groups.values()];
  };

  const byTf = new Map();
  for (const g of graded) {
    const e = byTf.get(g.tf) || { val: [], oos: [], pos: 0 };
    e.val.push(g.val.returnPct);
    e.oos.push(g.oosM.returnPct);
    if (g.oosM.returnPct > 0) e.pos += 1;
    byTf.set(g.tf, e);
  }

  console.log('=== every (dataset, strategy) pair, OOS ===');
  for (const [tf, e] of byTf) {
    console.log(`${tf.padEnd(4)} n=${String(e.oos.length).padStart(3)}  mean OOS ${mean(e.oos).toFixed(2).padStart(6)}%  positive ${(100 * e.pos / e.oos.length).toFixed(0)}%`);
  }

  for (const [label, keyFn] of [
    ['best strategy per (symbol, tf)', (g) => `${g.symbol}-${g.tf}`],
    ['best strategy per symbol (tf free)', (g) => g.symbol],
  ]) {
    const picks = pickPer(keyFn);
    const oos = picks.map((p) => p.oosM.returnPct);
    console.log(`\n=== ${label} · n=${picks.length} ===`);
    console.log(`mean OOS ${mean(oos).toFixed(2)}%  positive ${(100 * oos.filter((v) => v > 0).length / oos.length).toFixed(0)}%`);
    const tfCount = {};
    for (const p of picks) tfCount[p.tf] = (tfCount[p.tf] || 0) + 1;
    console.log(`chosen timeframes: ${JSON.stringify(tfCount)}`);
    const stratCount = {};
    for (const p of picks) stratCount[p.strategy] = (stratCount[p.strategy] || 0) + 1;
    console.log(`chosen strategies: ${JSON.stringify(stratCount)}`);
    for (const p of picks.filter((x) => x.oosM.returnPct > 0).slice(0, 12)) {
      console.log(`  + ${p.symbol} ${p.tf} ${p.strategy}: OOS ${p.oosM.returnPct.toFixed(1)}% (PF ${p.oosM.profitFactor}, trades ${p.oosM.trades})`);
    }
  }

  const kept = graded.filter((g) => g.valScore > 0).sort((a, b) => b.valScore - a.valScore).slice(0, 40);
  console.log(`\n=== top 40 by holdout score · mean OOS ${mean(kept.map((k) => k.oosM.returnPct)).toFixed(2)}% ===`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
