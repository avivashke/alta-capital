# `high_winrate_grind` — disposition pack (2026-12-22)

Mode: PAPER ONLY. Nothing in this pack was executed. No DB write, no state edit,
no restart, no deploy, no push. Read-only evidence only.

Branch: `fix/real-price-closes`. Base at time of writing: `4c8b161`.
Evidence time: `data/alta.db` read-only at 2026-12-22T05:15Z (Asia/Jerusalem 07:15).
`firm_state.updated_at` = `2026-12-22T03:40:16.901Z` (cycles 41536).

## 1. Read-only DB re-check (05:15Z) vs last known (04:31Z)

| Item | Last known (04:31Z) | Now (05:15Z) | Change |
|---|---:|---:|---|
| `firm_state.updated_at` | 2026-12-22T03:40:16.901Z | 2026-12-22T03:40:16.901Z | none |
| `raw_bars` rows / series | 143,537 / 32 | 143,537 / 32 | none |
| `raw_bars` fresh / stale | 0 / 32 | 0 / 32 | none |
| `raw_bars` last bar | 2026-12-20T19:45Z | 2026-12-20T19:45Z | none |
| Both ETH 4h desks equity / net | $9,759.24 / −$240.76 (−2.41%) | $9,759.24 / −$240.76 (−2.41%) | none |
| Both ETH 4h desks livePnl / liveTrades | 0 / 0 | 0 / 0 | none |
| Both ETH 4h desks DD / max DD / closed | 2.41% / 3.47% / 0 | 2.41% / 3.47% / 0 | none |
| `main_50k` equity / DD / max DD / closed | $49,562.88 / 3.06% / 4.69% / 106 | $49,562.88 / 3.06% / 4.69% / 106 | none |
| `main_50k` ETHUSDT short | qty 5.46619 @ 1314.595, mark 1487.46 | qty 5.46619 @ 1314.595, mark 1487.46 | none |
| Gann ledger closed count | 0 (no ledger tables) | 0 (no ledger tables) | none |

Gann tables: `gann_bots` 211, `gann_events` 400, `gann_proof_history` 10,800,
`gann_proofs` 12,100, `gann_research` 107. No `gann_forecast_ledger` or
`gann_forecast_scores` tables exist yet. So the forward-ledger closed count is 0.

Result: no change since 04:31Z. DB re-check only; no data was modified.

## 2. What `high_winrate_grind` is

`high_winrate_grind` came from Aviv's open blocker list ("location unknown").
It is a name only. It is not a strategy, desk, book, bot, table, ledger row or file
in the current repo, DB, state, backups, branches or stash. No code references it.
No DB row references it. No open item in this programme defines it.

If it was a planned strategy or research idea, it has no code and no data today.
If it was an old name, it is stale and no artefact with that name exists now.

## 3. Evidence that it is absent (phantom/stale)

Read-only checks at 05:15Z–05:20Z:

| Place checked | Method | Result |
|---|---|---|
| `data/alta.db`, all tables, all columns | `CAST(col AS TEXT) LIKE '%high_winrate_grind%'` | 0 rows |
| `data/alta.db`, all tables | `LIKE '%grind%'`, `LIKE '%high_win%'` | 0 rows |
| `firm_state` state JSON (latest row) | parse JSON, text search `high_winrate`, `winrate_grind`, `high_win` | 0 matches |
| Desks in state | 87 desks, 14 distinct strategy names: breakout, ema_trend, gann_swing_sq9, gann_time_cycle, ignition_continuation, macd_swing, mean_reversion_z, momentum, multi_ema_stack, regime_trend, rsi_reversion, structure_pullback, supertrend_adx, vol_breakout | no match |
| Books in state | 105 keys (`main_50k`, `desk_*`, research/mirror books) | no match |
| Bot entities in state | 52 entries, name/strategy/id fields | no match |
| `gann_bots` table | 211 rows; `strategy_id` only `gann_swing_sq9`; stages entity 26, queued 60, retired 5, trashed 120 | no match |
| `data/state.json` (17 Dec, 11.3 MB) | text search `high_winrate`, `grind` | 0 matches |
| `data/` tree incl. `data/backups/` | `grep -ril high_winrate\|winrate_grind data/` | 0 files |
| Repo source (`src/`, `scripts/`, `cloudflare/`) | `code_search` `high_winrate_grind\|high[ _-]?winrate\|winrate[ _-]?grind`, `grind\|high_win` | 0 code matches |
| `scripts/` names | name filter `grind\|winrate\|high` | none |
| Reports | 5 matches in 3 reports: `aviv-decision-pack-2026-12-22-eth-proposals.md:57`, `server-mjs-restart-separation-plan-2026-12-22.md:111`, `paper-desks-audit-2026-12-22.md:7,13,93` | all say "not found" |
| Git branches | `fix/real-price-closes`, `main`, remotes | no branch named for it |
| Git log, all refs | `--grep 'high_winrate\|winrate_grind\|grind'` | 0 commits |
| Git pickaxe, all refs | `-S 'high_winrate_grind'` | only `4c8b161` (the report that says it is missing) |
| Git stash `stash@{0}` ("old-local-backup", 8 files ui/portfolio/store) | `git grep -il` inside stash | 0 matches |
| Git tags | `git tag` | none |

Conclusion: `high_winrate_grind` is a phantom/stale blocker name. There is no
artefact to audit, demote or archive today. The only "record" of it is the
blocker line in reports.

## 4. Safe disposition steps (need Aviv approval; NOT executed)

**Decision 2026-12-22:** Aviv approved the recommended option **D2**. The blocker is closed
as "not present": checked 2026-12-22 05:15Z, 0 matches in DB, state, repo, git refs,
stash and backups. No code, no DB, no restart.

Pick one. Nothing below was run.

### Option D1 — Keep as an open question (no change)
- No DB, state, code or report change.
- Aviv later gives one of: file path, branch name, DB table/row, or chat message
  that defined it. Then make a read-only audit first.

### Option D2 — Close the blocker as "not present" (doc-only)
- One small edit to the blocker list in
  `reports/gann-programme-plan-2026-12-21.md` and the decision packs:
  change "location unknown" to "checked 2026-12-22 05:15Z: 0 matches in DB,
  state, repo, git refs, stash, backups; closed as not present".
- Commit only those report files. No code, no DB, no restart.
- Rollback: `git revert` that commit or restore the previous text.

### Option D3 — If Aviv says it is (or was) real
- Ask Aviv for the exact location (path/branch/DB/chat).
- Run the same read-only audit on it. Do not merge, import or run it first.
- If found in an old backup or branch: copy it read-only to a separate review
  folder, keep proofs paper-only, and treat any live/promotion claim as unproven
  until the fold gate + forward paper pass.
- If it was a desk: standard retire path needs Aviv approval, a DB backup, and a
  server stop/start (restart is currently NOT approved). Use the normal admin
  retire action; never hand-edit `firm_state`.

## 5. What was NOT done

- No DB write, no state edit, no trade, no close or cap of any position.
- No server restart, no stash, no deploy, no push.
- No archive/purge of anything. No untracked or old file was moved or deleted.
- No code change and no test run (no code was touched).

## 6. Blockers / decisions open for Aviv

1. Restart option A (all `server.mjs` hunks) or B (stash `server.mjs` first).
2. ETH proposal 1 (close/cap shared short) vs 2 (14-day review rule) or do nothing.
3. Hard stop: −10% / $12,500 or −$1,500 at ≥10 trades.
4. Cron for the forward-ledger wrapper (not installed).
5. `high_winrate_grind`: CLOSED as not present (Option D2 applied 2026-12-22 after Aviv approved the recommended option).
6. No Gann rule proven (0/391 pass engine + FDR).
