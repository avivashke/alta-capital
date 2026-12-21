// Read-only CLI: reports raw_bars freshness per symbol/timeframe from data/alta.db.
import { readRawBarsFreshness } from '../src/raw_freshness.js';

const rep = readRawBarsFreshness({ dbPath: 'data/alta.db' });
console.log(`raw_bars freshness @ ${rep.at} | verdict=${rep.verdict} | rows=${rep.totalRows} | series=${rep.seriesCount} (fresh=${rep.freshCount}, stale=${rep.staleCount})`);
if (rep.series.length) {
  console.table(rep.series.map((s) => ({
    symbol: s.symbol,
    tf: s.tf,
    bars: s.bars,
    lastBarIso: s.lastBarIso,
    lastIngestedIso: s.lastIngestedIso,
    barAgeH: s.barAgeHours,
    threshH: s.thresholdHours,
    status: s.status,
  })));
}
