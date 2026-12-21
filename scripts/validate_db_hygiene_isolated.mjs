import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';

const SRC = path.resolve('data/alta.db');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-hygiene-'));
const ISO_DB = path.join(TMP_DIR, 'alta_isolated.db');

const badWhere = `o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 OR h < l OR h < MAX(o,c) OR l > MIN(o,c)`;
const metrics = (db) => ({
  candlesTotal: db.prepare(`SELECT COUNT(*) AS n FROM candles_cache`).get().n,
  candlesBad: db.prepare(`SELECT COUNT(*) AS n FROM candles_cache WHERE ${badWhere}`).get().n,
  lessonsTotal: db.prepare(`SELECT COUNT(*) AS n FROM ai_lessons_db`).get().n,
  lessonsDupGroups: db.prepare(`
    SELECT COUNT(*) AS n FROM (
      SELECT 1 FROM ai_lessons_db
      GROUP BY desk_id, strategy_id, substr(lesson_text, 1, 80)
      HAVING COUNT(*) > 1
    )
  `).get().n,
  lessonsExcess: db.prepare(`
    SELECT COALESCE(SUM(c - 1), 0) AS n FROM (
      SELECT COUNT(*) AS c FROM ai_lessons_db
      GROUP BY desk_id, strategy_id, substr(lesson_text, 1, 80)
      HAVING COUNT(*) > 1
    )
  `).get().n,
  lessonsProven: db.prepare(`SELECT COUNT(*) AS n FROM ai_lessons_db WHERE improved = 1`).get().n,
  lessonsMeasured: db.prepare(`SELECT COUNT(*) AS n FROM ai_lessons_db WHERE oos_before IS NOT NULL AND oos_after IS NOT NULL`).get().n,
});

const srcDb = new DatabaseSync(SRC, { readOnly: true });
const liveBefore = metrics(srcDb);
await backup(srcDb, ISO_DB);
srcDb.close();

const db = new DatabaseSync(ISO_DB);
const isoBefore = metrics(db);

const applySql = `
CREATE TABLE IF NOT EXISTS quarantined_candles (
  symbol TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,
  o REAL, h REAL, l REAL, c REAL, v REAL, provider TEXT,
  reason TEXT NOT NULL, quarantined_at TEXT NOT NULL,
  PRIMARY KEY (symbol, tf, t)
);

INSERT OR IGNORE INTO quarantined_candles (symbol, tf, t, o, h, l, c, v, provider, reason, quarantined_at)
SELECT symbol, tf, t, o, h, l, c, v, provider,
  CASE WHEN o<=0 OR h<=0 OR l<=0 OR c<=0 THEN 'non_positive' ELSE 'severe_ohlc_gt_2pct' END,
  datetime('now')
FROM candles_cache
WHERE o <= 0 OR h <= 0 OR l <= 0 OR c <= 0
   OR ((h < MAX(o,c) OR l > MIN(o,c) OR h < l)
       AND ((MAX(o,h,l,c) - MIN(o,h,l,c)) / MAX(o,h,l,c)) > 0.02);

DELETE FROM candles_cache
WHERE (symbol, tf, t) IN (SELECT symbol, tf, t FROM quarantined_candles);

UPDATE candles_cache
SET h = MAX(o, h, l, c),
    l = MIN(o, h, l, c)
WHERE o > 0 AND h > 0 AND l > 0 AND c > 0
  AND (h < MAX(o,c) OR l > MIN(o,c) OR h < l)
  AND ((MAX(o,h,l,c) - MIN(o,h,l,c)) / MAX(o,h,l,c)) <= 0.02;

CREATE TABLE IF NOT EXISTS ai_lessons_archive AS SELECT * FROM ai_lessons_db WHERE 0;

WITH ranked AS (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY desk_id, strategy_id, substr(lesson_text, 1, 80)
      ORDER BY
        COALESCE(improved, 0) DESC,
        CASE WHEN oos_before IS NOT NULL AND oos_after IS NOT NULL THEN 1 ELSE 0 END DESC,
        created_at DESC,
        id DESC
    ) AS rn,
    COALESCE(improved, 0) AS is_proven,
    CASE WHEN oos_before IS NOT NULL AND oos_after IS NOT NULL THEN 1 ELSE 0 END AS is_measured
  FROM ai_lessons_db
)
INSERT OR IGNORE INTO ai_lessons_archive
SELECT a.* FROM ai_lessons_db a JOIN ranked r ON r.id = a.id
WHERE r.rn > 1 AND r.is_proven = 0 AND r.is_measured = 0;

DELETE FROM ai_lessons_db WHERE id IN (SELECT id FROM ai_lessons_archive);
`;

// 1. Rollback proof
db.exec('BEGIN IMMEDIATE;');
db.exec(applySql);
const midTxn = metrics(db);
db.exec('ROLLBACK;');
const afterRollback = metrics(db);
assert.deepEqual(afterRollback, isoBefore, 'ROLLBACK must restore exact pre-transaction counts');

// 2. Commit on isolated copy
db.exec('BEGIN IMMEDIATE;');
db.exec(applySql);
db.exec('COMMIT;');
const isoAfter = metrics(db);
assert.equal(isoAfter.candlesBad, 0, 'All bad OHLC rows must be quarantined or repaired');
assert.equal(isoAfter.lessonsMeasured, isoBefore.lessonsMeasured, 'No measured lessons lost');
assert.equal(isoAfter.lessonsProven, isoBefore.lessonsProven, 'No proven lessons lost');
const remainingUnmeasuredExcess = db.prepare(`
  SELECT COALESCE(SUM(c - 1), 0) AS n FROM (
    SELECT COUNT(*) AS c FROM ai_lessons_db
    WHERE COALESCE(improved, 0) = 0 AND (oos_before IS NULL OR oos_after IS NULL)
    GROUP BY desk_id, strategy_id, substr(lesson_text, 1, 80)
    HAVING COUNT(*) > 1
  )
`).get().n;
assert.equal(remainingUnmeasuredExcess, 0, 'Zero unmeasured/unproven excess duplicates remaining');

const quarantinedCount = db.prepare(`SELECT COUNT(*) AS n FROM quarantined_candles`).get().n;
const archivedLessonsCount = db.prepare(`SELECT COUNT(*) AS n FROM ai_lessons_archive`).get().n;
const repairedCount = isoBefore.candlesBad - quarantinedCount;
const quarantineSamples = db.prepare(`SELECT symbol, tf, t, o, h, l, c, reason FROM quarantined_candles LIMIT 5`).all();
const archiveSamples = db.prepare(`SELECT id, desk_id, strategy_id, substr(lesson_text,1,70) AS prefix, created_at FROM ai_lessons_archive LIMIT 5`).all();
db.close();

// 3. Verify live DB untouched
const srcDbCheck = new DatabaseSync(SRC, { readOnly: true });
const liveAfter = metrics(srcDbCheck);
srcDbCheck.close();
assert.deepEqual(liveAfter, liveBefore, 'Live data/alta.db must remain 100% untouched');

// 4. Clean up isolated temp DB
fs.rmSync(TMP_DIR, { recursive: true, force: true });

const report = {
  generatedAt: new Date().toISOString(),
  isolatedCopyPath: ISO_DB,
  isolatedCleanedUp: !fs.existsSync(TMP_DIR),
  liveBefore,
  liveAfterUntouched: true,
  rollbackProof: {
    midTxnCandlesBad: midTxn.candlesBad,
    midTxnLessonsExcess: midTxn.lessonsExcess,
    afterRollbackMatchesBefore: true,
  },
  isolatedBefore: isoBefore,
  isolatedAfter: isoAfter,
  quarantinedCount,
  repairedMinorCount: repairedCount,
  archivedLessonsCount,
  quarantineSamples,
  archiveSamples,
};
fs.writeFileSync('reports/db-hygiene-dryrun-2026-12-21.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
