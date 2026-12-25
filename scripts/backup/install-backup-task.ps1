<#
.SYNOPSIS
  Registers a hidden daily Windows Task Scheduler job that runs backup.ps1 as
  the CURRENT Windows user with limited (non-elevated) rights. Run it once
  from Windows PowerShell 5.1, signed in as the account that should own the
  backups (no "Run as administrator" needed). Use the same folder / time /
  keep-days as Settings -> Backup in the app.
  -WhatIf shows what would be registered without changing anything.

  SECURITY: the task runs whatever backup.ps1 is in this folder, every day.
  The scripts must live in a folder only administrators can write (e.g. the
  app installed under a folder whose ACL grants Users read/execute only);
  otherwise anyone who can edit backup.ps1 runs code as this user. backup.ps1
  finds apps\web\.env and the uploads relative to the repository, so do not
  move it alone (installing the scripts into a separate admin-only folder is a
  planned follow-up).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\install-backup-task.ps1 -BackupFolder D:\Momobucks\Backups -Time 02:00 -KeepDays 30 -MysqlBin "C:\Program Files\MariaDB 11.4\bin"
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)][string]$BackupFolder,
  [ValidatePattern('^([01]\d|2[0-3]):[0-5]\d$')][string]$Time = '02:00',
  [ValidateRange(1, 365)][int]$KeepDays = 30,
  [string]$MysqlBin = 'C:\xampp\mysql\bin',
  [string]$TaskName = 'Momobucks POS Backup'
)

$ErrorActionPreference = 'Stop'

$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if (-not [System.IO.Path]::IsPathRooted($BackupFolder)) {
  Write-Error "BackupFolder must be a full path, like D:\Momobucks\Backups"
  exit 1
}

$script = (Resolve-Path (Join-Path $PSScriptRoot 'backup.ps1')).Path
$arguments = ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -BackupFolder "{1}" -KeepDays {2} -MysqlBin "{3}"' -f $script, $BackupFolder.TrimEnd('\'), $KeepDays, $MysqlBin)

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At ([DateTime]::ParseExact($Time, 'HH:mm', $null))
# StartWhenAvailable: if the PC was off at the backup time, run as soon as it is on again.
$settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
# The current user, limited rights (never SYSTEM / highest): S4U runs whether or
# not the user is signed in, without storing a password (local folders only:
# S4U has no network credentials, matching the app's local-drive-only rule).
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType S4U -RunLevel Limited

if ($PSCmdlet.ShouldProcess($TaskName, "Register daily backup at $Time into $BackupFolder (keep $KeepDays days) as $currentUser")) {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'Momobucks POS: daily database + uploads backup (scripts\backup\backup.ps1)' -Force | Out-Null
  Write-Host "Registered '$TaskName': daily at $Time -> $BackupFolder (keep $KeepDays days), running as $currentUser."
  Write-Host "Test it now with:  Start-ScheduledTask -TaskName '$TaskName'   then check $BackupFolder\backup.log"
}
