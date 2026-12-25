<#
.SYNOPSIS
  Stops the Momobucks POS web app that start.ps1 started (the whole process
  tree), for this installation only.

.DESCRIPTION
  If the "Momobucks POS Server" scheduled task is installed it would start
  the app again within 5 minutes. Use -KeepStopped to prevent that: it creates
  logs\maintenance.lock, which the task respects until you run start.ps1 by
  hand. -DryRun / -WhatIf only print what would happen.
  Windows PowerShell 5.1 compatible. Never needs administrator rights.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\stop.ps1 -KeepStopped
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$RepoRoot = '',
  [switch]$KeepStopped,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

try {
  $root = Resolve-RepoRoot $RepoRoot
  if ($KeepStopped) {
    $lock = Get-MaintenanceLockPath $root
    if ($dry) { Write-Dry "create $lock so the scheduled task does not restart the app" }
    else {
      New-Item -ItemType Directory -Path (Split-Path $lock -Parent) -Force | Out-Null
      Set-Content -LiteralPath $lock -Value ("stopped by stop.ps1 -KeepStopped at {0}" -f (Get-Date -Format s)) -Encoding UTF8
      Write-Note 'The app stays stopped until you run start.ps1.'
    }
  }

  $procs = @(Get-ServerProcesses $root)
  if ($procs.Count -eq 0) {
    Write-Ok 'Momobucks is not running (nothing to stop).'
    exit 0
  }
  foreach ($p in $procs) {
    if ($dry) { Write-Dry "stop process tree $($p.ProcessId) ($($p.CommandLine))"; continue }
    # /T also ends the next-server child; /F because it has no window to close.
    & taskkill.exe /PID $p.ProcessId /T /F | Out-Null
    Write-Ok "Stopped process tree $($p.ProcessId)."
  }

  if (-not $dry) {
    $port = (Get-ServerSettings $root).Port
    for ($i = 0; $i -lt 10; $i++) {
      if (@(Get-ListeningPids $port).Count -eq 0) { break }
      Start-Sleep -Milliseconds 500
    }
    if (@(Get-ListeningPids $port).Count -gt 0) { Write-Warn "Something is still listening on port $port. Check Task Manager." }
  }
  exit 0
} catch {
  Write-Bad $_.Exception.Message
  exit 1
}
