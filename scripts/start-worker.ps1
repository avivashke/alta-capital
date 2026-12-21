$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "Starting AI Pool ASUS outbound worker..."
while ($true) {
  try {
    npm run worker
  } catch {
    Write-Warning "Worker exited; restarting in 5s..."
  }
  Start-Sleep -Seconds 5
}
