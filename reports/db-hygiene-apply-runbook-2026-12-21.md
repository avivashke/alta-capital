# Alta Capital — `data/alta.db` Hygiene Apply & Rollback Runbook

**Status:** DRAFT ONLY — **DO NOT EXECUTE** without explicit approval from Aviv.
**Scope:** Paper-trading local SQLite truth DB ([data/alta.db](file:///c:/Users/aviva/alta-capital/data/alta.db)) only. No live trading, no Cloudflare/remote writes, no secrets.
**Validated On:** Isolated `node:sqlite` backup copy in commit `6d4122f` ([scripts/validate_db_hygiene_isolated.mjs](file:///c:/Users/aviva/alta-capital/scripts/validate_db_hygiene_isolated.mjs), [reports/db-hygiene-dryrun-2026-12-21.json](file:///c:/Users/aviva/alta-capital/reports/db-hygiene-dryrun-2026-12-21.json)).
**Draft Timestamp (UTC):** `2026-12-21T03:45:56.235Z` (`05:45 Asia/Jerusalem`).

---

## 1. Preconditions (Must Pass Before Any Write)

1. **Stop `server.mjs` / `AltaCapitalBaseServer` cleanly** so no background tick, ingest, or lesson writer holds a write lock or mutates `data/alta.db` mid-run:
   ```powershell
   # Stop scheduled task / service if running
   Stop-ScheduledTask -TaskName "AltaCapitalBaseServer" -ErrorAction SilentlyContinue
   # Stop any stray node.exe running server.mjs
   Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
     Where-Object { $_.CommandLine -match 'server\.mjs' } |
     ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
   ```
2. **Verify `server.mjs` is completely stopped and port `8181` is closed:**
   ```powershell
   $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server\.mjs' }
   if ($procs) { throw "ABORT: server.mjs still running" }
   if (Get-NetTCPConnection -LocalPort 8181 -State Listen -ErrorAction SilentlyContinue) { throw "ABORT: port 8181 still listening" }
   ```
3. **Create a consistent pre-apply `node:sqlite` backup** (captures WAL state cleanly without copying raw `-wal`/`-shm` blindly):
   ```powershell
   $ts = Get-Date -Format "yyyyMMdd_HHmmss"
   New-Item -ItemType Directory -Force data/backups | Out-Null
   @"
   import { DatabaseSync, backup } from 'node:sqlite';
   const src = new DatabaseSync('data/alta.db', { readOnly: true });
   await backup(src, 'data/backups/alta.pre_hygiene_${ts}.db');
   src.close();
   "@ | node --input-type=module -
   ```
4. **Verify backup exists and is non-empty:**
   ```powershell
   Get-Item data/backups/alta.pre_hygiene_*.db | Sort-Object LastWriteTime -Descending | Select-Object -First 1 Name,Length,LastWriteTime
   ```

---

## 2. Re-Measure Live Counts Immediately Before Apply (Drift Warning)

Because `server.mjs` continuously appends candles and AI lessons while running, **these live counts drift** and **MUST be re-measured right after stopping `server.mjs`** and compared to the expectations below:
- `candles_cache.total` (drifted `2,387,996` at 05:05 → `2,387,997` at 05:45)
- `ai_lessons_db.total` (drifted `2,861` at 04:15 → `2,888` at 05:05 → `2,916` at 05:45)
- `ai_lessons_db.measured` (drifted `4` → `9` → `12`)
- `ai_lessons_db.proven` (`0` at 05:45)
- `dupAll.groups` / `dupAll.excess` and exact `willArchive` count (`744` at 05:45)

Run this read-only pre-flight check before applying:
```powershell
node --no-warnings scripts/audit_db_hygiene_readonly.mjs
```

---

## 3. Expected Before / After Row Counts

### A. `candles_cache` (Isolated Reference & Live Baseline)
- **Isolated validation baseline (`6d4122f`):** `2,387,996` → `2,386,382` (`1,614` quarantined into `quarantined_candles`, `4,074` minor `<= 2%` Yahoo envelope inversions repaired in-place, **`0` bad OHLC remaining**).
- **Live baseline at draft time (`05:45 Asia/Jerusalem`):** `2,387,997` total, `5,688` bad OHLC (`1,614` severe/non-positive + `4,074` minor `<= 2%`) → expected **`2,386,383`** total (`-1,614`), **`0`** bad OHLC remaining.

### B. `ai_lessons_db` (Re-measured Live at Draft Time: `2026-12-21T03:45:56Z`)
| Metric | Live Before (`05:45`) | Expected After Apply | Notes |
|---|---:|---:|---|
| `total` | `2,916` | **`2,172`** | `2,916 - 744` |
| `archived` (`ai_lessons_archive`) | `0` | **`744`** | Unmeasured, unproven duplicates only (`rn > 1 AND is_proven = 0 AND is_measured = 0`) |
| `measured` (`oos_before IS NOT NULL AND oos_after IS NOT NULL`) | `12` | **`12`** | **100% preserved (0 lost)** |
| `proven` (`improved = 1`) | `0` | **`0`** | **100% preserved (0 lost)** |
| Remaining duplicate excess | `749` (`169` groups) | **`5`** | Intentional excess across measured rows sharing a `substr(lesson_text,1,80)` prefix |
| Remaining unmeasured/unproven excess | `739` (`167` groups) | **`0`** | All unmeasured duplicates archived |

---

## 4. Exact Apply Sequence (In Order, Inside `BEGIN IMMEDIATE ... COMMIT`)

Run as one atomic transaction via Node `node:sqlite` on `data/alta.db` **only after Preconditions 1–4 pass**:

```sql
BEGIN IMMEDIATE;

-- Step 1: Create quarantine table for severe (>2% OHLC deviation) or non-positive bars
CREATE TABLE IF NOT EXISTS quarantined_candles (
  symbol TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,
  o REAL, h REAL, l REAL, c REAL, v REAL, provider TEXT,
  reason TEXT NOT NULL, quarantined_at TEXT NOT NULL,
  PRIMARY KEY (symbol, tf, t)
);

-- Step 2: Move severe / non-positive bars to quarantined_candles
INSERT OR IGNORE INTO quarantined_candles (symbol, tf, t, o, h, l, c, v, provider, reason, quarantined_at)
SELECT symbol, tf, t, o, h, l, c, v, provider,
  CASE WHEN o<=0 OR h<=0 OR l<=0 OR c<=0 THEN 'non_positive' ELSE 'severe_ohlc_gt_2pct' END,
  datetime('now')
FROM candles_cache
WHERE o <= 0 OR h <= 0 OR l <= 0 OR c <= 0
   OR ((h < MAX(o,c) OR l > MIN(o,c) OR h < l)
       AND ((MAX(o,h,l,c) - MIN(o,h,l,c)) / MAX(o,h,l,c)) > 0.02);

-- Step 3: Remove quarantined bars from candles_cache
DELETE FROM candles_cache
WHERE (symbol, tf, t) IN (SELECT symbol, tf, t FROM quarantined_candles);

-- Step 4: Repair minor (<=2%) Yahoo Finance envelope inversions in-place
UPDATE candles_cache
SET h = MAX(o, h, l, c),
    l = MIN(o, h, l, c)
WHERE o > 0 AND h > 0 AND l > 0 AND c > 0
  AND (h < MAX(o,c) OR l > MIN(o,c) OR h < l)
  AND ((MAX(o,h,l,c) - MIN(o,h,l,c)) / MAX(o,h,l,c)) <= 0.02;

-- Step 5: Create archive table for unmeasured/unproven duplicate lessons
CREATE TABLE IF NOT EXISTS ai_lessons_archive AS SELECT * FROM ai_lessons_db WHERE 0;

-- Step 6: Archive only unmeasured & unproven excess duplicates (never touch measured/proven rows)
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

-- Step 7: Delete archived duplicate IDs from ai_lessons_db
DELETE FROM ai_lessons_db WHERE id IN (SELECT id FROM ai_lessons_archive);

COMMIT;
```

---

## 5. Verification Queries & Pass Criteria

Run read-only immediately after `COMMIT` (before restarting `server.mjs`):

```sql
-- 1. Must return 0
SELECT COUNT(*) AS bad_ohlc_remaining FROM candles_cache
WHERE o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 OR h < l OR h < MAX(o,c) OR l > MIN(o,c);

-- 2. Must match pre-apply measured & proven counts (12 and 0 at 05:45)
SELECT COUNT(*) AS total,
  SUM(CASE WHEN oos_before IS NOT NULL AND oos_after IS NOT NULL THEN 1 ELSE 0 END) AS measured,
  SUM(CASE WHEN improved = 1 THEN 1 ELSE 0 END) AS proven
FROM ai_lessons_db;

-- 3. Must return 0 (zero unmeasured/unproven duplicate excess remaining)
SELECT COALESCE(SUM(c - 1), 0) AS unmeasured_excess FROM (
  SELECT COUNT(*) AS c FROM ai_lessons_db
  WHERE COALESCE(improved, 0) = 0 AND (oos_before IS NULL OR oos_after IS NULL)
  GROUP BY desk_id, strategy_id, substr(lesson_text, 1, 80) HAVING COUNT(*) > 1
);

-- 4. Must equal pre-apply quarantined/archived counts
SELECT (SELECT COUNT(*) FROM quarantined_candles) AS quarantined_rows,
       (SELECT COUNT(*) FROM ai_lessons_archive) AS archived_lessons;
```

**Pass Criteria:**
1. `bad_ohlc_remaining == 0`
2. `measured == pre_apply_measured` and `proven == pre_apply_proven`
3. `unmeasured_excess == 0`
4. `candles_cache.total == pre_apply_total - quarantined_rows` and `ai_lessons_db.total == pre_apply_total - archived_lessons`

---

## 6. Abort & Rollback Procedures

- **Mid-transaction failure:** `ROLLBACK;` restores 100% of pre-transaction state atomically (verified in `6d4122f`).
- **Post-commit logical rollback from archive tables** (restores quarantined candles & archived lessons, except `<= 2%` minor envelope rounding):
  ```sql
  BEGIN IMMEDIATE;
  INSERT OR IGNORE INTO candles_cache (symbol, tf, t, o, h, l, c, v, provider, updated_at)
    SELECT symbol, tf, t, o, h, l, c, v, provider, strftime('%s','now')*1000 FROM quarantined_candles;
  INSERT OR IGNORE INTO ai_lessons_db SELECT * FROM ai_lessons_archive;
  COMMIT;
  ```
- **Full byte-for-byte rollback from pre-apply backup** (`server.mjs` stopped):
  ```powershell
  Remove-Item data/alta.db-wal, data/alta.db-shm -ErrorAction SilentlyContinue
  Copy-Item data/backups/alta.pre_hygiene_<TS>.db data/alta.db -Force
  ```

---

## 7. Post-Apply Tests & Service Restart

Run before restarting `server.mjs`:
1. `node --no-warnings scripts/test_orphan_failsafe.mjs` (expect `16 passed, 0 failed`)
2. `node --no-warnings scripts/test_reconcile_prices.mjs` (expect `11 passed`)
3. `node --no-warnings scripts/test_risk_engine.mjs` (expect `12 checks passed`)
4. `node --no-warnings scripts/test_paper_book.mjs` (expect `8 checks passed`)
5. `node --no-warnings scripts/test_layers.mjs` (expect `24 passed, 0 failed`)
6. `node --no-warnings scripts/test_backtest_gate.mjs` (expect `18 passed, 0 failed`)
7. `node --no-warnings scripts/read_db_counts.mjs`
8. `node --no-warnings scripts/live_desk_risk_check.mjs`

Then restart `AltaCapitalBaseServer`:
```powershell
Start-ScheduledTask -TaskName "AltaCapitalBaseServer"
```
