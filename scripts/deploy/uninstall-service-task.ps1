<#
.SYNOPSIS
  Removes the "Momobucks POS Server" scheduled task and stops the app it
  started. Data, settings and logs are kept. -DryRun / -WhatIf show what would
  be removed. Run from the same Windows account that installed the task.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\uninstall-service-task.ps1
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$TaskName = 'Momobucks POS Server',
  [string]$RepoRoot = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

try {
  $root = Resolve-RepoRoot $RepoRoot
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) {
    Write-Note "No scheduled task named '$TaskName'."
  } elseif ($dry -or -not $PSCmdlet.ShouldProcess($TaskName, 'Stop and unregister scheduled task')) {
    Write-Dry "stop and remove scheduled task '$TaskName'"
  } else {
    if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $TaskName }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Ok "Removed scheduled task '$TaskName'."
  }

  # Stopping the task ends powershell.exe but not always the node.exe it started.
  $stopArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'stop.ps1'), '-RepoRoot', $root)
  if ($dry) { $stopArgs += '-DryRun' }
  & powershell.exe @stopArgs
  Write-Note 'Data, apps\web\.env and logs were kept.'
  exit 0
} catch {
  Write-Bad $_.Exception.Message
  exit 1
}
