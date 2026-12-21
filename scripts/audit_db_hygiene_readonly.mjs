import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data/alta.db', { readOnly: true });

// 1. Profile bad OHLC rows in candles_cache
const badWhere = `o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 OR h < l OR h < MAX(o,c) OR l > MIN(o,c)`;
const badTotal = db.prepare(`SELECT COUNT(*) AS n FROM candles_cache WHERE ${badWhere}`).get().n;

const badByReason = db.prepare(`
  SELECT
    SUM(CASE WHEN o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 THEN 1 ELSE 0 END) AS non_positive,
    SUM(CASE WHEN h < l THEN 1 ELSE 0 END) AS high_lt_low,
    SUM(CASE WHEN h < MAX(o,c) AND h >= l AND o > 0 AND c > 0 THEN 1 ELSE 0 END) AS high_lt_max_oc,
    SUM(CASE WHEN l > MIN(o,c) AND h >= l AND o > 0 AND c > 0 THEN 1 ELSE 0 END) AS low_gt_min_oc
  FROM candles_cache
  WHERE ${badWhere}
`).get();

const badBySymbol = db.prepare(`
  SELECT
    symbol,
    tf,
    provider,
    COUNT(*) AS bad_rows,
    MIN(t) AS min_t,
    MAX(t) AS max_t,
    MAX(CASE
      WHEN o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 THEN 999.0
      ELSE MAX(
        CASE WHEN h < MAX(o,c) THEN (MAX(o,c) - h) / MAX(o,c) ELSE 0 END,
        CASE WHEN l > MIN(o,c) THEN (l - MIN(o,c)) / MIN(o,c) ELSE 0 END
      ) * 100.0
    END) AS max_dev_pct
  FROM candles_cache
  WHERE ${badWhere}
  GROUP BY symbol, tf, provider
  ORDER BY bad_rows DESC
`).all().map(r => ({
  symbol: r.symbol,
  tf: r.tf,
  provider: r.provider,
  bad_rows: r.bad_rows,
  from: new Date(r.min_t).toISOString().slice(0, 10),
  to: new Date(r.max_t).toISOString().slice(0, 10),
  max_dev_pct: +Number(r.max_dev_pct).toFixed(4),
}));

const badByProvider = db.prepare(`
  SELECT provider, COUNT(*) AS n, COUNT(DISTINCT symbol) AS symbols
  FROM candles_cache WHERE ${badWhere}
  GROUP BY provider ORDER BY n DESC
`).all();

const minorRepairable = db.prepare(`
  SELECT COUNT(*) AS n FROM candles_cache
  WHERE o > 0 AND h > 0 AND l > 0 AND c > 0
    AND (h < MAX(o,c) OR l > MIN(o,c) OR h < l)
    AND ((MAX(o,h,l,c) - MIN(o,h,l,c)) / MAX(o,h,l,c)) <= 0.02
`).get().n;

// 2. Profile duplicate ai_lessons_db groups
const lessonsTotal = db.prepare(`SELECT COUNT(*) AS n FROM ai_lessons_db`).get().n;
const dupGroups = db.prepare(`
  SELECT
    desk_id,
    strategy_id,
    substr(lesson_text, 1, 80) AS prefix,
    COUNT(*) AS cnt,
    SUM(CASE WHEN oos_before IS NOT NULL AND oos_after IS NOT NULL THEN 1 ELSE 0 END) AS measured_cnt,
    SUM(CASE WHEN improved = 1 THEN 1 ELSE 0 END) AS proven_cnt,
    MIN(created_at) AS first_at,
    MAX(created_at) AS last_at
  FROM ai_lessons_db
  GROUP BY desk_id, strategy_id, substr(lesson_text, 1, 80)
  HAVING COUNT(*) > 1
  ORDER BY cnt DESC
`).all();

const dupExcessRows = dupGroups.reduce((s, g) => s + (g.cnt - 1), 0);

const out = {
  generatedAt: new Date().toISOString(),
  candles_cache: {
    badTotal,
    minorRepairableLt2Pct: minorRepairable,
    severeOrNonPositive: badTotal - minorRepairable,
    badByReason,
    badByProvider,
    topSeries: badBySymbol.slice(0, 20),
    distinctSeriesCount: badBySymbol.length,
  },
  ai_lessons_db: {
    total: lessonsTotal,
    duplicateGroups: dupGroups.length,
    excessDuplicateRows: dupExcessRows,
    topDuplicateGroups: dupGroups.slice(0, 15),
  },
};

fs.writeFileSync('reports/db-hygiene-profile-2026-12-21.json', JSON.stringify(out, null, 2));
console.log('candles_cache badTotal:', badTotal, '| minorRepairable<=2%:', minorRepairable, '| severe:', badTotal - minorRepairable);
console.log('badByReason:', badByReason);
console.log('badByProvider:', badByProvider);
console.log('distinct bad series:', badBySymbol.length);
console.table(badBySymbol.slice(0, 12));
console.log('ai_lessons_db total:', lessonsTotal, '| dupGroups:', dupGroups.length, '| excessDuplicateRows:', dupExcessRows);
console.table(dupGroups.slice(0, 10));
