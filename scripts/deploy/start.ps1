<#
.SYNOPSIS
  Starts the Momobucks POS web app (next start) on the configured port and
  keeps running while the app runs. Output goes to logs\web.log, which is
  rotated when it passes 10 MB (web.log.1 ... web.log.5 are kept).

.DESCRIPTION
  Port and listen address come from apps\web\.env (PORT, default 3000;
  BIND_ADDRESS, default 0.0.0.0 = reachable from the shop network). Needs a
  finished build (`npm run build`, done by install.ps1 / update.ps1).

  - If the app already answers on the port, nothing is started.
  - If logs\maintenance.lock exists (an update is running, or stop.ps1
    -KeepStopped was used), a start from the scheduled task (-FromTask) does
    nothing. A manual start removes the lock and starts.
  - -DryRun / -WhatIf only print what would happen.
  Windows PowerShell 5.1 compatible. Never needs administrator rights.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [int]$Port = 0,
  [string]$BindAddress = '',
  [string]$RepoRoot = '',
  [string]$NodePath = '',
  [ValidateRange(1048576, 1073741824)][long]$MaxLogBytes = 10485760,
  [ValidateRange(1, 50)][int]$KeepLogs = 5,
  [switch]$FromTask,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

try {
  $root = Resolve-RepoRoot $RepoRoot
  $settings = Get-ServerSettings $root
  if ($Port -le 0) { $Port = $settings.Port }
  if (-not $BindAddress) { $BindAddress = $settings.BindAddress }
  $logDir = Join-Path $root 'logs'
  $logFile = Join-Path $logDir 'web.log'
  $lock = Get-MaintenanceLockPath $root

  if (Test-Path -LiteralPath $lock) {
    if ($FromTask) {
      Write-Note "Maintenance lock present ($lock): not starting. Run start.ps1 by hand to start again."
      exit 0
    }
    if ($dry) { Write-Dry "remove the maintenance lock $lock" }
    else { Remove-Item -LiteralPath $lock -Force; Write-Note 'Maintenance lock removed.' }
  }

  $listening = @(Get-ListeningPids $Port)
  if ($listening.Count -gt 0) {
    $h = Get-AppHealth $Port 5
    if ($h.Status -eq 200 -or $h.Status -eq 503) {
      Write-Ok "Momobucks is already running on port $Port (health: HTTP $($h.Status))."
      exit 0
    }
    Write-Bad "Port $Port is used by another program (process id $($listening -join ', ')). Close it or set PORT in apps\web\.env."
    exit 1
  }

  $node = Get-NodeInfo $NodePath
  if (-not $node) { Write-Bad 'Node.js was not found. Install Node.js 22 LTS (see docs/INSTALLATION.md).'; exit 1 }

  $buildId = Join-Path $root 'apps\web\.next\BUILD_ID'
  if (-not (Test-Path -LiteralPath $buildId)) {
    if ($dry) { Write-Warn "No build found at $buildId (a real start would stop here: run 'npm run build')." }
    else { Write-Bad "No build found ($buildId). Run 'npm run build' in $root first."; exit 1 }
  }

  $serve = Join-Path $PSScriptRoot 'serve.mjs'
  $nodeArgs = @(
    $serve,
    '--cwd', (Join-Path $root 'apps\web'),
    '--log', $logFile,
    '--max-bytes', "$MaxLogBytes",
    '--keep', "$KeepLogs",
    '--', 'start', '-p', "$Port", '-H', $BindAddress
  )

  if ($dry) {
    Write-Dry "run: `"$($node.Path)`" $($nodeArgs -join ' ')"
    Write-Dry "log to $logFile (rotated above $MaxLogBytes bytes, $KeepLogs old files kept)"
    exit 0
  }

  Write-Host "Starting Momobucks on http://$($BindAddress):$Port (log: $logFile). Close this window or run stop.ps1 to stop."
  & $node.Path @nodeArgs
  exit $LASTEXITCODE
} catch {
  Write-Bad $_.Exception.Message
  exit 1
}
