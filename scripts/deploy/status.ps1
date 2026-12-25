<#
.SYNOPSIS
  Shows whether Momobucks is healthy: web app and database (/api/health),
  print bridge, scheduled tasks, newest backup and the end of the log.
  Read-only: changes nothing. Exit code 0 = app and database up, 1 = not.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1 -BackupFolder D:\Momobucks\Backups
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [string]$BackupFolder = '',
  [ValidateRange(0, 200)][int]$LogLines = 15,
  [int]$BridgePort = 17777,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
# -DryRun is accepted for symmetry with the other scripts; this script is read-only anyway.

$root = Resolve-RepoRoot $RepoRoot
$port = (Get-ServerSettings $root).Port
$healthy = $false

Write-Step "Web app (port $port)"
$procs = @(Get-ServerProcesses $root)
if ($procs.Count -gt 0) { Write-Ok "Started by start.ps1 (process $($procs[0].ProcessId))." }
else { Write-Note 'No process started by start.ps1 found (it may be running another way).' }
$h = Get-AppHealth $port 5
if ($h.Status -eq 200) {
  $healthy = $true
  Write-Ok "Health OK: version $($h.Body.version), database $($h.Body.db), server time $($h.Body.time)."
} elseif ($h.Status -eq 503) {
  Write-Bad 'The app runs but cannot reach the DATABASE. Start the database service (see docs/TROUBLESHOOTING.md).'
} elseif ($h.Status -eq 0) {
  Write-Bad "The app does not answer on http://127.0.0.1:$port. Start it with scripts\deploy\start.ps1."
} else {
  Write-Bad "The app answered HTTP $($h.Status) on /api/health."
}
if (Test-Path -LiteralPath (Get-MaintenanceLockPath $root)) {
  Write-Warn 'Maintenance lock is set (logs\maintenance.lock): the scheduled task will not start the app. start.ps1 by hand clears it.'
}

Write-Step "Print bridge (port $BridgePort)"
try {
  $b = Invoke-RestMethod -Uri "http://127.0.0.1:$BridgePort/health" -UseBasicParsing -TimeoutSec 3
  Write-Ok "Bridge running (version $($b.version))."
} catch {
  Write-Warn 'Bridge not answering. Receipts fall back to browser printing. See docs/OPERATIONS.md (printer is down).'
}

Write-Step 'Scheduled tasks'
foreach ($name in @($script:MomobucksTaskName, $script:BridgeTaskName, $script:BackupTaskName)) {
  $t = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if (-not $t) { Write-Note "'$name': not installed"; continue }
  $info = Get-ScheduledTaskInfo -TaskName $name -ErrorAction SilentlyContinue
  $last = ''
  if ($info) { $last = " (last run $($info.LastRunTime), result $($info.LastTaskResult))" }
  Write-Note "'$name': $($t.State)$last"
}

if ($BackupFolder) {
  Write-Step "Backups in $BackupFolder"
  if (Test-Path -LiteralPath $BackupFolder) {
    $newest = Get-ChildItem -LiteralPath $BackupFolder -File -Filter 'momobucks-*.zip' |
      Where-Object { $_.Name -match '^momobucks-\d{8}-\d{4}\.zip$' } |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($newest) {
      $age = (Get-Date) - $newest.LastWriteTime
      $msg = "Newest: $($newest.Name), {0:N1} MB, {1:N0} hours old" -f ($newest.Length / 1MB), $age.TotalHours
      if ($age.TotalHours -gt 26) { Write-Warn "$msg - older than a day: check backup.log" } else { Write-Ok $msg }
    } else { Write-Warn 'No backup archive found.' }
  } else { Write-Warn 'Folder not found.' }
}

$log = Join-Path $root 'logs\web.log'
if ($LogLines -gt 0 -and (Test-Path -LiteralPath $log)) {
  Write-Step "Last $LogLines lines of $log"
  Get-Content -LiteralPath $log -Tail $LogLines | ForEach-Object { Write-Host "  $_" }
}

if ($healthy) { exit 0 } else { exit 1 }
