param(
  [switch]$NoLaunch,
  [switch]$Force,
  [Parameter(ValueFromRemainingArguments = $true)] $Extra
)

$ErrorActionPreference = 'Stop'

# Project folder (may be on a network/UNC path).
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
# Local copy of the app. Running from the local disk is much faster and more
# reliable than running directly from a network (UNC) path.
# IMPORTANT: avoid [ ] in the path — PowerShell treats them as wildcards.
$local = Join-Path $env:LOCALAPPDATA 'PQ-Agent\app'
$exe = Join-Path $local 'node_modules\electron\dist\electron.exe'
$srcExe = Join-Path $src 'node_modules\electron\dist\electron.exe'

function Sync-Dir($from, $to) {
  if (-not (Test-Path $from)) { return }
  robocopy $from $to /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "Failed to copy '$from' (robocopy code $LASTEXITCODE)."
  }
}

Write-Host ""
Write-Host " [PQ] Agent" -ForegroundColor Cyan
Write-Host " ------" -ForegroundColor DarkGray

if (-not (Test-Path $srcExe)) {
  Write-Host ""
  Write-Host " Dependencies are not installed: Electron was not found." -ForegroundColor Yellow
  Write-Host " Run install.cmd once first." -ForegroundColor Yellow
  Write-Host ""
  if (-not $NoLaunch) { Read-Host " Press Enter to exit" | Out-Null }
  exit 1
}

New-Item -ItemType Directory -Force -Path $local | Out-Null

# Copy the local Electron engine + dependencies once (slow, ~1 GB),
# or again when -Force is passed.
if ((-not (Test-Path $exe)) -or $Force) {
  Write-Host ""
  Write-Host " First launch: copying the app to the local disk." -ForegroundColor Gray
  Write-Host " This happens once and can take a couple of minutes..." -ForegroundColor Gray
  Write-Host ""
  $nodeSrc = Join-Path $src 'node_modules'
  $nodeDst = Join-Path $local 'node_modules'
  robocopy $nodeSrc $nodeDst /E /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
  if ($LASTEXITCODE -ge 8 -or -not (Test-Path $exe)) {
    throw "Failed to copy dependencies to '$nodeDst'."
  }
}

# On every launch quickly pull changed app files (these are small).
Sync-Dir (Join-Path $src 'electron') (Join-Path $local 'electron')
Sync-Dir (Join-Path $src 'src')      (Join-Path $local 'src')
Sync-Dir (Join-Path $src 'assets')   (Join-Path $local 'assets')
Sync-Dir (Join-Path $src 'scripts')  (Join-Path $local 'scripts')
Copy-Item (Join-Path $src 'package.json') (Join-Path $local 'package.json') -Force

if ($NoLaunch) {
  Write-Host ""
  Write-Host " Done. App installed to:" -ForegroundColor Green
  Write-Host "   $local" -ForegroundColor DarkGray
  Write-Host ""
  exit 0
}

Write-Host " Starting..." -ForegroundColor Green

$argList = @("`"$local`"", "--no-sandbox", "--in-process-gpu", "--disable-gpu-sandbox")
if ($Extra) { $argList += $Extra }

try {
  Start-Process -FilePath $exe -ArgumentList $argList | Out-Null
} catch {
  Write-Host ""
  Write-Host " Failed to start [PQ] Agent:" -ForegroundColor Red
  Write-Host " $($_.Exception.Message)" -ForegroundColor Red
  Write-Host ""
  Read-Host " Press Enter to exit" | Out-Null
  exit 1
}

exit 0
