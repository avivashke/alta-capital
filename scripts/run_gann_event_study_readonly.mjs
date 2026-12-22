// Read-only empirical FOMC Event-Study run across major assets in data/alta.db (zero DB writes).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runGannEventStudy, runBatchEventStudies, LOCAL_FOMC_EVENT_DATES } from '../src/gann/index.js';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const symbols = ['BTCUSDT', 'ETHUSDT', 'SPY', 'QQQ', 'GC=F', '^GSPC', 'AAPL', 'NVDA'];
const raw = [];

for (const sym of symbols) {
  const candles = db.prepare(`SELECT t, o, h, l, c, v FROM candles_cache WHERE symbol = ? AND tf = '1d' ORDER BY t ASC`).all(sym);
  if (candles.length < 400) continue;
  const res = runGannEventStudy(candles, {
    id: `fomc_gann_cycles_${sym}_1d`,
    eventDates: LOCAL_FOMC_EVENT_DATES,
    trials: 300,
    seed: 20261222,
  });
  raw.push({ symbol: sym, tf: '1d', bars: candles.length, ...res });
}
db.close();

const results = runBatchEventStudies(raw, 0.05);
const out = {
  generatedAt: new Date().toISOString(),
  protocol: 'Causal pre-event confirmed pivots -> Gann cycle multiples [30,45,60,90,144,180] within +-2 bars of 2024-2026 FOMC dates vs 300 matched non-event placebo date sets + joint BH FDR q<=0.05',
  fdrPassCount: results.filter((r) => r.passWithFdr).length,
  totalAssetsTested: results.length,
  results,
};

fs.writeFileSync('reports/gann-event-study-fomc-2026-12-22.json', JSON.stringify(out, null, 2));
console.table(results.map((r) => ({
  symbol: r.symbol,
  events: r.samples,
  hits: r.hits,
  hitRate: r.hitRate,
  placeboMean: r.placeboMean,
  lift: r.lift,
  pValue: r.pValue,
  qValue: r.qValue,
  passWithFdr: r.passWithFdr,
})));
