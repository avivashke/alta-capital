# Alta Capital — `data/alta.db` Hygiene Apply & Rollback Runbook

**Status:** EXECUTED `2026-12-21T06:21:39Z` (08:21 Asia/Jerusalem) after explicit approval from Aviv. Pre-hygiene verified backup: `data/backups/alta.pre_hygiene_20261221_062139.db`. Evidence: `reports/db-hygiene-backup-verify-2026-12-21.json`, `reports/db-hygiene-apply-result-2026-12-21.json`.

**Execution Result:** Backup `quick_check=ok`/`integrity_check=ok`; `candles_cache` 2,388,007 → 2,386,393 (1,614 quarantined, 4,074 minor repaired, bad OHLC 0); `ai_lessons_db` 3,001 → 2,220 (781 archived, 20 measured preserved, 0 proven); `firm_state` unchanged. Post-apply tests passed; Base Server restarted via `npm run base-server:restart:win` and health/cron verified.
**Scope:** Paper-trading local SQLite truth DB ([data/alta.db](file:///c:/Users/aviva/alta-capital/data/alta.db)) only. No live trading, no Cloudflare/remote writes, no secrets.
**Validated On:** Isolated `node:sqlite` backup copy in commit `6d4122f` ([scripts/validate_db_hygiene_isolated.mjs](file:///c:/Users/aviva/alta-capital/scripts/validate_db_hygiene_isolated.mjs), [reports/db-hygiene-dryrun-2026-12-21.json](file:///c:/Users/aviva/alta-capital/reports/db-hygiene-dryrun-2026-12-21.json)).
**Draft Timestamp (UTC):** `2026-12-21T05:18:29.462Z` (`07:18 Asia/Jerusalem`; refreshed from `05:45` draft `870f808`).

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
3. **Verify free disk space (>= 600 MB for ~478 MB DB + ~36 MB WAL = ~515 MB) and create a consistent pre-apply `node:sqlite` backup** (captures WAL state cleanly without copying raw `-wal`/`-shm` blindly):
   ```powershell
   $drive = (Get-Item (Resolve-Path 'data')).PSDrive
   $freeMB = [math]::Round($drive.Free / 1MB, 1)
   if ($freeMB -lt 600) { throw "ABORT: insufficient free disk space ($freeMB MB < 600 MB)" }
   $ts = Get-Date -Format "yyyyMMdd_HHmmss"
   New-Item -ItemType Directory -Force data/backups | Out-Null
   @"
   import { DatabaseSync, backup } from 'node:sqlite';
   const src = new DatabaseSync('data/alta.db', { readOnly: true });
   await backup(src, 'data/backups/alta.pre_hygiene_${ts}.db');
   src.close();
   "@ | node --input-type=module -
   ```
4. **Verify backup exists, is non-empty, and passes `PRAGMA quick_check` + `PRAGMA integrity_check`:**
   ```powershell
   $bk = Get-Item data/backups/alta.pre_hygiene_*.db | Sort-Object LastWriteTime -Descending | Select-Object -First 1
   $bk | Select-Object Name,Length,LastWriteTime
   if (-not $bk -or $bk.Length -lt 100MB) { throw "ABORT: backup missing or truncated" }
   @"
   import { DatabaseSync } from 'node:sqlite';
   const b = new DatabaseSync('$($bk.FullName -replace '\\','/')', { readOnly: true });
   const qc = b.prepare('PRAGMA quick_check').get();
   const ic = b.prepare('PRAGMA integrity_check').get();
   console.log({ quick_check: qc, integrity_check: ic });
   if (Object.values(qc)[0] !== 'ok' || Object.values(ic)[0] !== 'ok') throw new Error('Backup integrity check failed');
   b.close();
   "@ | node --input-type=module -
   ```

---

## 2. Re-Measure Live Counts Immediately Before Apply (Drift Warning)

Because `server.mjs` continuously appends candles and AI lessons while running, **these live counts drift** and **MUST be re-measured right after stopping `server.mjs`** and compared to the expectations below:
- `candles_cache.total` (drifted `2,387,996` at 05:05 → `2,387,997` at 05:45 → `2,388,003` at 06:32 → `2,388,006` at 07:18)
- `ai_lessons_db.total` (drifted `2,861` at 04:15 → `2,888` at 05:05 → `2,916` at 05:45 → `2,942` at 06:32 → `2,967` at 07:18)
- `ai_lessons_db.measured` (drifted `4` → `9` → `12` → `15` → `17`)
- `ai_lessons_db.proven` (`0` at 07:18)
- `dupAll.groups` / `dupAll.excess` and exact `willArchive` count (`763` at 07:18)

Run this read-only pre-flight check before applying:
```powershell
node --no-warnings scripts/audit_db_hygiene_readonly.mjs
```

---

## 3. Expected Before / After Row Counts

### A. `candles_cache` (Isolated Reference & Live Baseline)
- **Isolated validation baseline (`6d4122f`):** `2,387,996` → `2,386,382` (`1,614` quarantined into `quarantined_candles`, `4,074` minor `<= 2%` Yahoo envelope inversions repaired in-place, **`0` bad OHLC remaining**).
- **Live baseline at patch time (`07:18 Asia/Jerusalem`, `2026-12-21T05:18:29Z`):** `2,388,006` total, `5,688` bad OHLC (`1,614` severe/non-positive + `4,074` minor `<= 2%`) → expected **`2,386,392`** total (`-1,614`), **`0`** bad OHLC remaining.

### B. `ai_lessons_db` (Re-measured Live at Patch Time: `2026-12-21T05:18:29.462Z`)
| Metric | Live Before (`07:18`) | Expected After Apply | Notes |
|---|---:|---:|---|
| `total` | `2,967` | **`2,204`** | `2,967 - 763` |
| `archived` (`ai_lessons_archive`) | `0` | **`763`** | Unmeasured, unproven duplicates only (`rn > 1 AND is_proven = 0 AND is_measured = 0`) |
| `measured` (`oos_before IS NOT NULL AND oos_after IS NOT NULL`) | `17` | **`17`** | **100% preserved (0 lost)** |
| `proven` (`improved = 1`) | `0` | **`0`** | **100% preserved (0 lost)** |
| Remaining duplicate excess | `768` (`172` groups) | **`5`** | Intentional excess across measured rows sharing a `substr(lesson_text,1,80)` prefix |
| Remaining unmeasured/unproven excess | `757` (`170` groups) | **`0`** | All unmeasured duplicates archived |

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

-- 2. Must match pre-apply measured & proven counts (17 and 0 at 07:18)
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

-- 4. Delta-safe archive counts (record pre_quarantined / pre_archived before COMMIT; on first run both pre_* = 0)
SELECT
  (SELECT COUNT(*) FROM quarantined_candles) AS total_quarantined_rows,
  (SELECT COUNT(*) FROM ai_lessons_archive) AS total_archived_lessons;
```

**Pass Criteria:**
1. `bad_ohlc_remaining == 0`
2. `measured == pre_apply_measured` and `proven == pre_apply_proven`
3. `unmeasured_excess == 0`
4. Delta check (safe across re-runs): `candles_cache.total == pre_apply_candles - (post_quarantined - pre_quarantined)` and `ai_lessons_db.total == pre_apply_lessons - (post_archived - pre_archived)` (with `post_quarantined - pre_quarantined == 1,614` and `post_archived - pre_archived == pre_apply_willArchive`).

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
- **Full byte-for-byte rollback from pre-apply backup** (`server.mjs` stopped), followed by mandatory integrity verification before restarting:
  ```powershell
  Remove-Item data/alta.db-wal, data/alta.db-shm -ErrorAction SilentlyContinue
  Copy-Item data/backups/alta.pre_hygiene_<TS>.db data/alta.db -Force
  @"
  import { DatabaseSync } from 'node:sqlite';
  const r = new DatabaseSync('data/alta.db', { readOnly: true });
  const qc = r.prepare('PRAGMA quick_check').get();
  const ic = r.prepare('PRAGMA integrity_check').get();
  console.log({ restored_quick_check: qc, restored_integrity_check: ic });
  if (Object.values(qc)[0] !== 'ok' || Object.values(ic)[0] !== 'ok') throw new Error('Restored DB integrity check failed');
  r.close();
  "@ | node --input-type=module -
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
