# Alta Capital — Between-Cycles `AltaCapitalBaseServer` Restart Checklist

**Purpose:** Safely restart `AltaCapitalBaseServer` between autonomous cycles to activate commit `8d772f0` (`rawIngestScheduler` hook in [server.mjs](file:///c:/Users/aviva/alta-capital/server.mjs)) so `raw_bars` refreshes automatically (currently `STALE` on `24/32` intraday series).
**Mode:** Paper only (`PAPER_ONLY`), local ASUS SQLite truth ([data/alta.db](file:///c:/Users/aviva/alta-capital/data/alta.db)). Do **not** execute without Aviv approval.

---

## 1. Pre-Checks (Wait for Cycle Boundary)

1. **Confirm the active cycle has finished** (do **not** stop mid-`Running autonomous 24/7 firm cycle` or mid-`tickLive`):
   ```powershell
   Get-Content data/server.log -Tail 15
   # Last cycle entry must show: [Base Server] Cycle finished in ...ms · total cycles=...
   ```
2. **Confirm `/api/health` answers `200`:**
   ```powershell
   Invoke-RestMethod -Uri 'http://127.0.0.1:8181/api/health' -TimeoutSec 10 | Select-Object ok,mode,uptimeSec
   ```
3. **Note what else uncommitted `server.mjs` (114 pre-existing lines) will load on restart:**
   - Chunked Cloudflare D1 mirror codec (`pushMirrorChunks` / `pullMirrorState` from [src/mirror_codec.js](file:///c:/Users/aviva/alta-capital/src/mirror_codec.js)).
   - `qwen3:4b-instruct-2507-q4_K_M` default Ollama warm/probe model preference (replacing `qwen2.5:3b`).
   - WhatsApp Muse HTTP endpoints (`/api/muse/status`, `/api/muse/config`, `/api/muse/query`).

---

## 2. Safe Stop & Start

```powershell
Stop-ScheduledTask -TaskName 'AltaCapitalBaseServer' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'server\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 2

# Verify stopped
if (Get-NetTCPConnection -LocalPort 8181 -State Listen -ErrorAction SilentlyContinue) {
  throw "ABORT: port 8181 still listening"
}

Start-ScheduledTask -TaskName 'AltaCapitalBaseServer'
Start-Sleep -Seconds 5
```

---

## 3. Post-Restart Verification (Health + `raw_bars` Freshness)

1. **Verify `/api/health` is `ok: true` and `mode: "base-server"`:**
   ```powershell
   $h = Invoke-RestMethod -Uri 'http://127.0.0.1:8181/api/health' -TimeoutSec 10
   [pscustomobject]@{ ok=$h.ok; mode=$h.mode; uptimeSec=$h.uptimeSec; lastTickAgeMin=$h.firm.lastTickAgeMin; cycles=$h.firm.cycles }
   ```
2. **Wait for the first post-restart cycle to log `raw_bars incremental ingest` in `data/server.log`:**
   ```powershell
   Select-String -Path data/server.log -Pattern 'raw_bars incremental ingest' | Select-Object -Last 3
   ```
3. **Verify `raw_bars` freshness flips to `FRESH` read-only (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT`):**
   ```powershell
   node --no-warnings scripts/check_raw_bars_freshness.mjs
   ```
