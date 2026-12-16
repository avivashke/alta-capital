# Alta Capital - Clean Base Server Restart on Windows (Pure ASCII for PowerShell 5.1)
# Stops ALL Alta Capital Base Server processes for this repo (supervisor + server.mjs),
# waits for port 8181 to be free, then starts one fresh instance and waits for health.

$ErrorActionPreference = "SilentlyContinue"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $root

Write-Host "Stopping existing Alta Capital Base Server (supervisor + server.mjs)..." -ForegroundColor Yellow

$task = Get-ScheduledTask -TaskName "AltaCapitalBaseServer" -ErrorAction SilentlyContinue
if ($task -and $task.State -eq "Running") {
  Write-Host "  Stopping scheduled task AltaCapitalBaseServer..." -ForegroundColor Gray
  Stop-ScheduledTask -TaskName "AltaCapitalBaseServer" -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
}

$rootPattern = [regex]::Escape($root)
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine -match $rootPattern -and $_.CommandLine -match "(start-base-server\.mjs|server\.mjs)"
}
foreach ($p in $procs) {
  Write-Host "  Stopping node PID $($p.ProcessId)..." -ForegroundColor Gray
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}

# Also stop anything still listening on port 8181 (e.g. a node process started elsewhere).
$conns = Get-NetTCPConnection -LocalPort 8181 -State Listen -ErrorAction SilentlyContinue
foreach ($c in $conns) {
  if ($c.OwningProcess -gt 0) {
    Write-Host "  Stopping port 8181 PID $($c.OwningProcess)..." -ForegroundColor Gray
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}

for ($i = 0; $i -lt 30; $i++) {
  $busy = Get-NetTCPConnection -LocalPort 8181 -State Listen -ErrorAction SilentlyContinue
  if (-not $busy) { break }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 500

$task = Get-ScheduledTask -TaskName "AltaCapitalBaseServer" -ErrorAction SilentlyContinue
if ($task) {
  try {
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive
    Set-ScheduledTask -TaskName "AltaCapitalBaseServer" -Principal $principal -ErrorAction SilentlyContinue | Out-Null
  } catch {}
  Write-Host "Starting Alta Capital Base Server via scheduled task..." -ForegroundColor Yellow
  Start-ScheduledTask -TaskName "AltaCapitalBaseServer"
} else {
  Write-Host "Starting Alta Capital Base Server..." -ForegroundColor Yellow
  Start-Process -FilePath "node" -ArgumentList "scripts/start-base-server.mjs" -WorkingDirectory $root -WindowStyle Minimized
}

$health = $null
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 1
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8181/api/health" -TimeoutSec 2
    if ($health -and $health.ok) { break }
  } catch {}
}

if ($health -and $health.ok) {
  Write-Host "Base Server LIVE at http://localhost:$($health.port) (mode=$($health.mode), uptime $($health.uptimeSec)s)" -ForegroundColor Green
  # Wait for the first cloud sync round (push + probe) to finish, up to 30s.
  for ($j = 0; $j -lt 15; $j++) {
    if ($health.sync -and $health.sync.lastCloudSyncAt -and (-not $health.sync.cloudApiConfigured -or $health.sync.cloudApiConnected)) { break }
    Start-Sleep -Seconds 2
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:8181/api/health" -TimeoutSec 3 } catch {}
  }
  if ($health.sync) {
    Write-Host "Sync: cloudApiConfigured=$($health.sync.cloudApiConfigured) cloudApiConnected=$($health.sync.cloudApiConnected) provider=$($health.sync.lastCloudSyncProvider) error=$($health.sync.lastCloudSyncError)" -ForegroundColor Cyan
    if ($health.sync.cloudApiError) {
      Write-Host "Cloud error: $($health.sync.cloudApiError)" -ForegroundColor Yellow
    }
  }
} else {
  Write-Host "Base Server did not answer on http://127.0.0.1:8181 after 20s. Check data\server.log." -ForegroundColor Red
  exit 1
}
