# Runbook — Clear `liveTrades`/`livePnl` 0/0 on the two ETH 4h desks and `raw_bars` staleness

**Status:** PREPARED ONLY — DO NOT RUN without Aviv's approval.
**Mode:** PAPER ONLY. Local ASUS base + `data/alta.db` is truth. No live trading. No threshold changes. No position close/cap. No cron install. No push/deploy/merge.
**Date:** 2026-12-22
**Commit that needs the restart:** `9a66a76` (desk-display sync + proof_sweep candle fetch) and `8d772f0` (raw_bars ingest hook). Branch: `fix/real-price-closes`. Both are local commits only.

Why this is safe for desk state: the only new code that touches the desks is `syncDeskLiveFromBook(state, desk)` in `src/desk_display.js`. It writes only `desk.livePnl` and `desk.liveTrades` from the desk's own hub book. It does not open, close, cap or resize any position, and it does not change thresholds.

---

## 0. Pre-checks (read-only)

1. Confirm the active cycle is finished (do not stop mid-cycle):
   ```
   tail -n 15 data/server.log
   ```
   Last line must show `[Base Server] Cycle finished in ...ms · total cycles=...`.
2. Confirm health:
   ```
   curl -s http://127.0.0.1:8181/api/health
   ```
   Must show `"ok":true` and `"mode":"base-server"`.
3. Record the current DB values (read-only):
   ```
   DB_MODE=local node --no-warnings scripts/check_raw_bars_freshness.mjs
   DB_MODE=local node --no-warnings -e "
   const {DatabaseSync}=require('node:sqlite');
   const db=new DatabaseSync('data/alta.db',{readOnly:true});
   const r=db.prepare(\"select state, updated_at from firm_state where id='main'\").get();
   const st=JSON.parse(r.state);
   console.log('updated_at',r.updated_at);
   for(const id of ['nostro_live_nostro_clone_gann_pro_eth_4h','nostro_live_nostro_clone_desk_eth_4h']){
     const d=(st.desks||[]).find(x=>x.id===id);
     const b=st.portfolioHub?.books?.['desk_'+id];
     console.log(id,'livePnl',d?.livePnl,'liveTrades',(d?.liveTrades||[]).length,'equity',b?.stats?.equity,'initial',b?.initialBalance);
   }
   db.close();"
   ```
   Expected now (seen on 2026-12-22T02:15Z): both desks `livePnl 0`, `liveTrades 0`, `equity 9759.24`, `initial 10000`. `raw_bars` verdict `STALE`, 0 fresh, 32 stale, last bar 2026-12-20T19:45:00Z.
4. Confirm the two tests pass on the running code (read-only):
   ```
   node scripts/test_desk_display.mjs
   node scripts/test_risk_engine.mjs
   ```
   Expected: 9 checks passed, 13 checks passed.
5. Confirm no other process is mid-write. Check `firm_state.updated_at` twice 5 s apart when a cycle is NOT running.

## 1. Backup (before any restart or write)

```
cp data/alta.db "data/backups/alta-$(date +%Y%m%d-%H%M%S)-pre-live-sync.db"
ls -l data/backups/ | tail -n 3
```
Stop and report if the copy fails or is 0 bytes.

## 2. Stop the base server (between cycles only)

Use the existing scheduled task name `AltaCapitalBaseServer` (PowerShell):
```powershell
Stop-ScheduledTask -TaskName 'AltaCapitalBaseServer' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'server\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 2
if (Get-NetTCPConnection -LocalPort 8181 -State Listen -ErrorAction SilentlyContinue) {
  throw "ABORT: port 8181 still listening"
}
```

## 3. Start the base server

```powershell
Start-ScheduledTask -TaskName 'AltaCapitalBaseServer'
Start-Sleep -Seconds 5
```
Note: uncommitted `server.mjs` changes (mirror codec, Ollama model default, Muse endpoints) will also load on restart. Aviv must approve those together with the restart.

## 4. Wait for one full cycle to finish

```
tail -n 40 data/server.log
```
Look for:
- `[Base Server] Cycle finished in ...ms · total cycles=...`
- `[Base Server] raw_bars incremental ingest: datasets=16 bars=... errors=0`
  (or datasets > 0, errors=0)
No line with `raw_bars incremental ingest` → stop and report. Do not run manual writes.

What happens inside the cycle: `enforceLiveRiskControls()` (`src/firm.js:1717`) calls `syncDeskLiveFromBook(state, desk)` for each desk (`src/firm.js:1739`). The cycle then saves the state. `firm_state.updated_at` moves and the two desk objects carry book values. The Cloudflare mirror then gets the same pushed state.

## 5. Verify in DB (read-only)

```
DB_MODE=local node --no-warnings scripts/check_raw_bars_freshness.mjs
```
Expected: `verdict=FRESH` for BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT on all 4 timeframes (16 tracked series). Some other symbols (AVAX, DOGE, LINK, XRP) may stay stale until the scheduler ingests them; the hook uses the default 4 symbols. Note that in the report.

```
DB_MODE=local node --no-warnings -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('data/alta.db',{readOnly:true});
const r=db.prepare(\"select state, updated_at from firm_state where id='main'\").get();
const st=JSON.parse(r.state);
console.log('updated_at',r.updated_at);
for(const id of ['nostro_live_nostro_clone_gann_pro_eth_4h','nostro_live_nostro_clone_desk_eth_4h']){
  const d=(st.desks||[]).find(x=>x.id===id);
  const b=st.portfolioHub?.books?.['desk_'+id];
  console.log(id,'livePnl',d?.livePnl,'liveTrades',(d?.liveTrades||[]).length,'equity',b?.stats?.equity,'net',Math.round((b.stats.equity-b.initialBalance)*100)/100);
}
db.close();"
```
Expected after one cycle, both desks:
- `livePnl -2.408` (net −$240.76 / $10,000 × 100, rounded to 3 decimals)
- `liveTrades 0` (the book has 0 closed trades; the open ETHUSDT short is not a closed trade)
- `equity 9759.24`, `net -240.76`
- `updated_at` is newer than the pre-check value.

Also run the existing acceptance script (read-only):
```
node --no-warnings scripts/verify_post_restart_acceptance.mjs
```
Expected: `"ok": true`, `healthOk: true`, `hookActive: true`, `trackedFresh: true`, `forwardGuardOk: true`.

## 6. Rollback (only if something is wrong)

A. If the server does not start or `/api/health` is not ok:
```powershell
Stop-ScheduledTask -TaskName 'AltaCapitalBaseServer' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'server\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 2
```
Then `git checkout 9a66a76^ -- src/desk_display.js src/firm.js src/proof_sweep.js scripts/test_desk_display.mjs` (or `git revert --no-edit 9a66a76`), and start the task again. Report to Aviv.

B. If desk values look wrong but the server is healthy: stop the server, copy the backup back to `data/alta.db`, start the server, and verify the old `0/0` values return. Do not edit `firm_state` by hand.

C. If `raw_bars` ingest fails (errors>0): the hook is non-fatal. Record the log line. No rollback needed for the desk fix.

## 7. What must NOT happen

- Do not close or cap the shared ETHUSDT short on the two live 4h desks (proposal 1 — not approved).
- Do not apply the time-based demotion rule (proposal 2 — not approved).
- Do not install the forward-ledger cron line; do not commit or push.
- Do not change thresholds or settings.
