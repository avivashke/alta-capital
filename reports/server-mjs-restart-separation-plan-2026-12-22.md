# Restart-separation plan — uncommitted `server.mjs` (+114/−20, 10 hunks)

Mode: PAPER ONLY. No restart, DB write, trade, commit of `server.mjs`, push or deploy was done for this plan.
Date: 2026-12-22. Evidence: `data/alta.db` read-only at 2026-12-22T03:46Z (`firm_state.updated_at` 2026-12-22T03:40:16.901Z).
Branch: `fix/real-price-closes`. HEAD: `4c8b161`.

## 1. Fresh read-only snapshot at 03:46Z (compare with 03:00Z)

| Item | 03:00Z | 03:46Z (fresh) | Change |
|---|---:|---:|---|
| `firm_state.updated_at` | 2026-12-22T01:15:07.025Z | 2026-12-22T03:40:16.901Z | moved (other process writes state) |
| `gann_pro_eth_4h` desk livePnl / liveTrades | 0 / 0 | 0 / 0 | none |
| `desk_eth_4h` desk livePnl / liveTrades | 0 / 0 | 0 / 0 | none |
| Both ETH 4h book equity | $9,759.24 | $9,759.24 | none |
| Both ETH 4h net | −$240.76 (−2.41%) | −$240.76 (−2.41%) | none |
| Both ETH 4h DD / max DD | 2.41% / 3.47% | 2.41% / 3.47% | none |
| Both ETH 4h closed trades | 0 | 0 | none |
| `main_50k` equity / DD / max DD | not recorded | $49,562.88 / 3.06% / 4.69% | n/a |
| `main_50k` merged ETHUSDT short | qty 5.46619 @ 1314.595 | qty 5.46619 @ 1314.595 | none |
| `raw_bars` rows / series | 143,537 / 32 | 143,537 / 32 | none |
| `raw_bars` fresh / stale | 0 / 32 | 0 / 32 (`verdict=STALE`) | none |
| `raw_bars` last bar | 2026-12-20T19:45Z | 2026-12-20T19:45Z | none |

Result: the two ETH 4h desks still show `livePnl 0` / `liveTrades 0` in DB. `raw_bars` is still stale. The desk sync fix is not active yet. Only the state timestamp moved.
(Note: two other ETH desks exist in state: `desk_eth_4h` shows `liveTrades 100` with `livePnl 0`; `gann_pro_eth_4h` shows equity $9,786.52. Not part of this request.)

## 2. Hunk classification (new-file line numbers from `git diff -U2 -- server.mjs`)

| # | Lines (new) | Group | What it does | Activation of desk/raw-bars fix? |
|---:|---|---|---|---|
| 1 | 59 | (b) mirror codec | `import { pushMirrorChunks, pullMirrorState } from './src/mirror_codec.js'` | no |
| 2 | 105–106 | (d) WhatsApp Muse | import `getMuseStatus`, `runWhatsAppMuseQuery` from `scripts/whatsapp-browser-agent.mjs` | no |
| 3 | 119 | (d) WhatsApp Muse | comment: add `'muse'` to `waAgentJob.mode` | no |
| 4 | 448–452 | (b) mirror codec | Cloud pull: use `pullMirrorState(...)` when Worker reports `probe.mirrorChunks`; else old full GET | no |
| 5 | 490 | (b) mirror codec | comment only (push is raw D1, Worker does not merge) | no |
| 6 | 534–540 | (b) mirror codec | Cloud push: replace single POST `/api/mirror` with `pushMirrorChunks(CLOUD_API_URL, mirrorPayload, ...)` | no |
| 7 | 657–658 | (c) Ollama default | model rank: `qwen3*` = 100, `qwen2.5:3b` = 95 (was 100) | no |
| 8 | 748 | (c) Ollama default | `ollamaWatchdog.warmModel` default `qwen3:4b-instruct-2507-q4_K_M` (env `OLLAMA_MODEL` overrides) | no |
| 9 | 813 | (c) Ollama default | `warmOllamaModel` fallback model = same qwen3 string | no |
| 10 | 1787–1882 | (d) WhatsApp Muse | 3 HTTP routes: `GET /api/muse/status`, `POST /api/muse/config` (auth, writes `museChatName`, `museWaitSeconds`), `POST /api/muse/query` (auth, sets `waAgentJob.mode='muse'`, calls `runWhatsAppMuseQuery`) | no |

**(a) Live-fields / raw-bars fix activation: no hunk.** The desk-display sync is committed in `9a66a76` (`src/desk_display.js`, `src/firm.js`, `src/proof_sweep.js`, `scripts/test_desk_display.mjs`). The `raw_bars` ingest hook is committed in `8d772f0` (`server.mjs` already loads `rawIngestScheduler` at line ~579 in HEAD). Both activate on any restart, with or without the uncommitted `server.mjs` changes.

### Facts checked for the uncommitted groups

- Deployed Cloudflare Worker already supports chunks: read-only `GET <cloud endpoint>?meta=1` at 03:48Z returned status 200, `meta: true`, `mirrorChunks: true`. So group (b) matches the deployed Worker. Local uncommitted `cloudflare/*` files are not loaded by `server.mjs` and are not needed for this restart.
- `src/mirror_codec.js` is tracked (commit `2b29049`) and present (4,485 bytes). Env names used: `ALTA_CLOUD_URL` (or `CLOUD_API_URL`), `ALTA_CLOUD_INGEST_TOKEN` (or `CLOUD_API_TOKEN`). In `.env`, `CLOUD_API_URL` is empty and `ALTA_CLOUD_URL` is set.
- Mirror push runs inside a `try/catch` (`server.mjs` ~line 546). If the push fails, the error goes to `syncStatus.cloudApiError`; SQLite stays truth and desk/raw-bar writes continue.
- `server.mjs` also imports `getMuseStatus` and `runWhatsAppMuseQuery` from `scripts/whatsapp-browser-agent.mjs`. That file has uncommitted `+235` lines and holds these exports. If the server is restarted with the new `server.mjs`, that file must stay as is. Do not stash it.
- `saveWhatsAppConfig` is already imported in HEAD (`server.mjs` line 99). `isAuthorized` and `readBody` are already used by other routes.
- `OLLAMA_MODEL` is set in `.env` (name only). So the new default strings (hunks 8–9) do not apply unless the variable is empty; only the rank change (hunk 7) can act, and only if a `qwen3*` model is installed.
- `node --check server.mjs` → exit 0 (syntax OK).

## 3. Option A — restart with ALL uncommitted `server.mjs` changes (activates a+b+c+d)

Pre-conditions (read-only):
1. `tail -n 15 data/server.log` — last line `[Base Server] Cycle finished...` (no cycle running).
2. `curl -s http://127.0.0.1:8181/api/health` — `"ok":true`, `"mode":"base-server"`.
3. `node scripts/test_desk_display.mjs` → 9/9; `node scripts/test_risk_engine.mjs` → 13/13.
4. Record `firm_state.updated_at`, both desks `livePnl`/`liveTrades` (expect 0/0).
5. Confirm `src/mirror_codec.js` exists and `scripts/whatsapp-browser-agent.mjs` exports `getMuseStatus`, `runWhatsAppMuseQuery`, `saveWhatsAppConfig`.

Sequence:
1. Backup: `cp data/alta.db data/backups/alta-$(date +%Y%m%d-%H%M%S)-pre-restart.db`; check non-zero size.
2. Stop (PowerShell): `Stop-ScheduledTask -TaskName 'AltaCapitalBaseServer'`; stop `node.exe` whose command line matches `server.mjs`; wait 2 s; abort if port 8181 listens.
3. Start: `Start-ScheduledTask -TaskName 'AltaCapitalBaseServer'`; wait 5 s.
4. Wait for one cycle in `data/server.log`: `[Base Server] Cycle finished...` and `[Base Server] raw_bars incremental ingest: datasets=... errors=0`. If the `raw_bars` line is absent, stop and report.
5. Verify (read-only):
   - `DB_MODE=local node --no-warnings scripts/check_raw_bars_freshness.mjs` → expect `FRESH` for BTC/ETH/SOL/BNB × 15m/1h/4h/1d (16 series).
   - DB query `firm_state` id `main`: both ETH 4h desks `livePnl -2.408`, `liveTrades 0`, equity $9,759.24, net −$240.76, `updated_at` newer.
   - `node --no-warnings scripts/verify_post_restart_acceptance.mjs` → `ok: true`, `healthOk/hookActive/trackedFresh/forwardGuardOk` all true.
   - Sync: `curl -s http://127.0.0.1:8181/api/health` or `data/server.log` must show `Cloudflare D1 Mirror` in provider list and no `Cloudflare Mirror:` error in `syncStatus.cloudApiError`.
   - Muse routes: `GET http://127.0.0.1:8181/api/muse/status` returns 200 JSON. Do not call `/api/muse/query` (it sends a WhatsApp message).

Rollback A:
- Bad start or health not ok: stop, `git stash push -m "restart-rollback server.mjs" -- server.mjs` (or `git checkout -- server.mjs` only if Aviv agrees; stash is reversible), start, confirm old values. Then report.
- Wrong desk values but server healthy: stop, copy the backup back to `data/alta.db`, start, verify old `0/0`. Never edit `firm_state` by hand.
- `raw_bars` ingest error: hook is non-fatal; record log line; no rollback for the desk fix.
- Mirror error only: report `cloudApiError`; local DB is not affected; do not hand-edit state.

## 4. Option B — stash `server.mjs` first, restart with clean HEAD (activates a only)

This restores the exact code that runs today plus the committed fixes (`9a66a76`, `8d772f0`, guards). Groups b, c, d stay out of the restart.

Sequence:
1. Same pre-checks, backup, stop as Option A.
2. Before start: `git stash push -m "server.mjs pre-restart separation" -- server.mjs`; `git status --short -- server.mjs` must be empty; `git diff --stat -- server.mjs` must be empty. Keep `scripts/whatsapp-browser-agent.mjs` untouched.
3. Start task; wait for cycle and `raw_bars incremental ingest` line.
4. Verify same as Option A, except: sync uses old raw push (current behavior); Muse routes return 404; Ollama rank is old.

Rollback B:
- Stop; `git stash pop` (restores the 10 hunks, same file content as now); or `git stash list` → `git stash apply stash@{0}`; verify `git diff --stat -- server.mjs` shows `+114/−20`. Start task. Old DB values return only if the desk sync already ran; to undo that use the DB backup.
- If the server fails to start after the stash: check `git status --short`; the stash entry is safe; report.

## 5. Tests run for this plan (2026-12-22, read-only)

- `node --check server.mjs` → exit 0.
- `node scripts/test_desk_display.mjs` → 9 checks passed, exit 0 (includes both ETH 4h desks: livePnl 0 → −2.408, trades 0, equity 9759.24, net −240.76).
- `node scripts/test_risk_engine.mjs` → 13 checks passed, exit 0.

## 6. Recommendation (for Aviv)

Pick **Option B** for the next restart. It turns on only what Aviv already asked for: the desk display fix (`livePnl -2.408`) and `raw_bars` freshness (plus the committed guards). It keeps the mirror codec, Ollama change and Muse endpoints in a separate, reviewable step. If Aviv accepts groups b, c, d together, Option A is technically ready: the deployed Worker reports `mirrorChunks: true`, and the syntax check passes.

## 7. Still not done (needs Aviv)

- Restart approval (Option A or B).
- ETH proposal 1 vs 2 vs do-nothing.
- Hard stop (−10% / $12,500 or −$1,500 at ≥10 trades).
- Cron for the forward-ledger wrapper (not installed).
- `high_winrate_grind` location.
- No commit of `server.mjs`; no push; no deploy.
