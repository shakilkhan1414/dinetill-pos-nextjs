<#
.SYNOPSIS
  Removes the daily backup job registered by install-backup-task.ps1.
  Existing backup archives are NOT deleted. Run as administrator.
  -WhatIf shows what would be removed.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param([string]$TaskName = 'Momobucks POS Backup')

$ErrorActionPreference = 'Stop'
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) {
  Write-Host "No scheduled task named '$TaskName' - nothing to remove."
  exit 0
}
if ($PSCmdlet.ShouldProcess($TaskName, 'Unregister scheduled backup task')) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed '$TaskName'. Backup files were left in place."
}
