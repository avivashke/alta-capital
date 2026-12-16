# Alta Capital - Update Base Server from GitHub and restart (Pure ASCII for PowerShell 5.1)
# Run on the ASUS PC:  npm run base-server:update:win
# Pulls origin/main (fast-forward), resets generated data artifacts if needed, restarts 24/7 server.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Updating Alta Capital Base Server from origin/main..." -ForegroundColor Yellow
git fetch origin main
$local = (git rev-parse HEAD).Trim()
$remote = (git rev-parse origin/main).Trim()

if ($local -ne $remote) {
  $generated = @(
    "data/state.json",
    "data/context.json",
    "data/last-run.json",
    "data/research/brain-memory.json",
    "data/research/internal-brain-report.json",
    "data/research/deterministic-factory.json",
    "data/research/strict-qualification.json",
    "data/research/bot-connection-manifest.json"
  )
  foreach ($f in $generated) {
    git checkout -- $f 2>$null
  }
  git merge --ff-only origin/main
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Fast-forward failed. Resolve git state manually (git status), then rerun." -ForegroundColor Red
    exit 1
  }
  Write-Host "Updated: $($local.Substring(0,7)) -> $($remote.Substring(0,7))" -ForegroundColor Green
} else {
  Write-Host "Already on latest commit ($($local.Substring(0,7)))." -ForegroundColor Green
}

& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "restart-base-server-windows.ps1")
