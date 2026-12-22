# Aviv decision pack — 2026-12-22 — ETH proposals 1 vs 2 vs do-nothing + restart checklist

Mode: PAPER ONLY. No restart, deploy, live change or DB write was done for this pack.
Evidence: `data/alta.db` `firm_state` row `main`, read-only at 2026-12-22T03:00:41Z (`updated_at` 2026-12-22T01:15:07.025Z) and `raw_bars` freshness at 2026-12-22T03:00:40Z.

## 1. Current evidence (2 live desks, both ETHUSDT 4h breakout)

| Desk | Live since (UTC) | Days live | Closed | Book equity | Net | DD / max DD | Entry / mark | Open short |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `nostro_live_nostro_clone_gann_pro_eth_4h` | 2026-12-13T23:58Z | 8.13 | 0 | $9,759.24 | −$240.76 (−2.41%) | 2.41% / 3.47% | 1314.61 / 1487.46 | 1.3824 ETH |
| `nostro_live_nostro_clone_desk_eth_4h` | 2026-12-14T02:18Z | 8.03 | 0 | $9,759.24 | −$240.76 (−2.41%) | 2.41% / 3.47% | 1314.61 / 1487.46 | 1.3824 ETH |

- Open loss per desk = (1314.612365 − 1487.46) × 1.38236 = **−$238.94**; minus entry fee $1.82 = **−$240.76**. Slippage paid $0.91.
- `main_50k` holds the merged ETHUSDT short: qty 5.46619 at 1314.595, open P/L **−$944.91** at mark 1487.46. This is more than the whole book net (−$422.65 in the 00:50Z audit).
- Both desks still show `livePnl 0` / `liveTrades 0` in DB. `minTrades = 6`, so the loser rule cannot fire with 0 closes.
- `raw_bars` is STALE: 32/32 series stale, last bar 2026-12-20T19:45Z. Marks (1487.46) are stored marks, newer than raw bars. All numbers below use mark 1487.46 and are estimates, not live marks.

## 2. Options — expected P/L and equity effect

| Option | Now (at mark 1487.46) | When it acts | Equity effect | Risk / cost |
|---|---|---|---|---|
| **1. Close or cap the ETH short** | Realize ~−$240.76 per desk. Book equity stays $9,759.24 (loss is already marked). If exit fee + slip ≈ entry cost (~$2.7 per desk), equity ≈ **$9,757.43**, net ≈ **−$242.57 (−2.426%)**. `main_50k` ETH realized P/L ≈ −$944.91 (before exit cost). Closed count 0 → 1 per desk, win rate 0%. | On Aviv approval, at next real mark | Locks in the loss. No recovery if ETH falls back below 1314.61. | Stops further loss. Risk: closes before the 14-day review; may be premature if ETH reverses. |
| **2. Time-based review rule** (<6 closes and live ≥14 d, or book DD ≥3%) | **No action today.** 8.13 / 8.03 days live (<14), DD 2.41% (<3%). Loss stays open at −$240.76 per desk. | Trigger dates: gann_pro 2026-12-27T23:58Z; desk_eth 2026-12-28T02:18Z. DD ≥3% triggers sooner if mark ≥ **$1,530.32** (equity ≤ $9,700). | No immediate equity change. At trigger: pause/review, open loss then realized. | Keeps exposure open ~6 more days; no rule change until Aviv approves. |
| **3. Do nothing** | Loss stays open: −$240.76 per desk, −$944.91 on `main_50k`. DB fields stay 0/0 and the loser rule stays blind until the restart. | Never | No change at current mark. Each +$10 in ETH = **−$13.82 per desk** (−$27.65 both desks) and **−$54.66** on `main_50k`. Each −$10 = same gain. | Max loss not bounded. Depends on ETH direction. |

Sensitivity (same mark move applies to all three): ETH −$173 (back to 1314.61) → desk equity back to ~$10,000; ETH +$43 to $1,530.32 → book DD 3.00%.

Recommendation (for Aviv to decide): option 2 plus restart now (sync + raw bars); it costs no recovery chance and sets a fixed review date. Option 1 only if Aviv wants the shared short closed at once. Do not mix this with any bot promotion: no Gann rule is proven (0/391 pass engine + FDR).

## 3. Ordered restart checklist (do NOT run without Aviv approval)

Two things need one server restart: `9a66a76` (desk-display sync + proof_sweep candle fix) and `8d772f0` (raw_bars ingest hook). Full detail: `reports/runbook-clear-live-fields-and-raw-bars-2026-12-22.md`.

1. **Pre-check** (read-only): `tail -n 15 data/server.log` — last line must be `[Base Server] Cycle finished...`; `curl -s http://127.0.0.1:8181/api/health` must show `"ok":true, "mode":"base-server"`; run `node scripts/test_desk_display.mjs` (9/9) and `node scripts/test_risk_engine.mjs` (13/13); record `firm_state.updated_at` and both desks' `livePnl`/`liveTrades`.
2. **Backup**: `cp data/alta.db data/backups/alta-$(date +%Y%m%d-%H%M%S)-pre-live-sync.db`; check non-zero size.
3. **What uncommitted `server.mjs` will also go live** (114 insertions, 20 deletions; 9 hunks):
   - Chunked Cloudflare mirror push/pull via `src/mirror_codec.js` (`pushMirrorChunks`, `pullMirrorState`), replacing the old single push.
   - Ollama default warm/probe model `qwen3:4b-instruct-2507-q4_K_M` (env `OLLAMA_MODEL` overrides) and its sort priority.
   - WhatsApp Muse HTTP endpoints: `/api/muse/status`, `/api/muse/config`, `/api/muse/query` (config writes `museChatName`, `museWaitSeconds`; query sets `waAgentJob.mode = 'muse'`).
   - Uncommitted `src/mirror_codec.js` is required by this `server.mjs`; check it is present before restart.
   - Env names only (values never printed): `OLLAMA_MODEL`, `CLOUD_API_URL`, `CLOUD_API_TOKEN`.
4. **Stop** (between cycles, PowerShell): `Stop-ScheduledTask -TaskName 'AltaCapitalBaseServer'`; stop `node.exe` running `server.mjs`; wait 2 s; abort if port 8181 still listens.
5. **Start**: `Start-ScheduledTask -TaskName 'AltaCapitalBaseServer'`; wait 5 s.
6. **Wait for one cycle**: log must show `[Base Server] Cycle finished...` then `[Base Server] raw_bars incremental ingest: datasets=... bars=... errors=0`.
7. **Post-restart checks (read-only)**:
   - `DB_MODE=local node --no-warnings scripts/check_raw_bars_freshness.mjs` → expect `verdict=FRESH` for BTC/ETH/SOL/BNB on 15m/1h/4h/1d (16 series). Other 4 symbols may stay stale (hook default is 4 symbols).
   - DB query: `select state, updated_at from firm_state where id='main'` → parse JSON; for both ETH desks expect `livePnl -2.408`, `liveTrades 0`, `equity 9759.24`, `net -240.76`; `updated_at` must be newer.
   - `node --no-warnings scripts/verify_post_restart_acceptance.mjs` → expect `"ok": true`, `healthOk/hookActive/trackedFresh/forwardGuardOk` all true.
8. **Rollback**: stop server; `git revert --no-edit 9a66a76` (or restore the backup copy of `data/alta.db`); start server; re-check old values. No hand edits to `firm_state`.

## 4. Decisions (Aviv approved the recommended options on 2026-12-22)

1. Restart: **Option B done** (stashed uncommitted `server.mjs`, restarted; desk fix + `raw_bars` hook active).
2. ETH proposal: **Option 2 implemented** — time-based review rule (`applyTimeReviewRule`): pause a live desk when book DD ≥ 3%, or live ≥ 14 days with < 6 closed trades. No position closed.
3. Hard stop: **confirmed** — −10% / −$12,500 at ≥ 10 closed trades and −$1,500 at ≥ 10 closed trades (both forward ledgers already enforce it; tests pass).
4. Cron for the forward-ledger wrapper: still not installed (not part of this approval).
5. `high_winrate_grind`: **closed as not present** (Option D2, doc-only).
6. No Gann rule proven (0/391 pass engine + FDR).
