<#
.SYNOPSIS
  Registers the "Momobucks POS Server" scheduled task so the web app starts by
  itself: when Windows starts (within 5 minutes, even before anyone signs in)
  and at sign-in, and again within 5 minutes if it ever stops. Hidden: no
  window a cashier could close.

.DESCRIPTION
  Same pattern as the print bridge task: the task runs start.ps1 -FromTask for
  the CURRENT Windows user with limited (non-administrator) rights; a second
  trigger fires every 5 minutes, and because only one copy may run
  (MultipleInstances IgnoreNew) it only starts the app when it is not running.
  Logon type S4U ("run whether the user is signed in or not", no stored
  password), like the backup task: local folders and the local database only.

  Run once from a normal PowerShell window, signed in as the account that
  should run the app. If Windows answers "Access is denied", that account may
  not register "run whether signed in or not" tasks: run the same command once
  from "Windows PowerShell (Admin)" while signed in as that account.
  Re-running replaces the task (do this after moving the folder or upgrading
  Node.js). -DryRun / -WhatIf show what would be registered.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install-service-task.ps1 -StartNow
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$TaskName = 'Momobucks POS Server',
  [string]$RepoRoot = '',
  [switch]$StartNow,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

try {
  $root = Resolve-RepoRoot $RepoRoot
  $node = Get-NodeInfo
  if (-not $node) { throw 'node.exe was not found on PATH. Install Node.js 22 LTS and open a new PowerShell window.' }
  $buildId = Join-Path $root 'apps\web\.next\BUILD_ID'
  if (-not (Test-Path -LiteralPath $buildId)) {
    if ($dry) { Write-Warn 'No production build yet (a real run would stop here: run install.ps1 first).' }
    else { throw 'No production build found. Run scripts\deploy\install.ps1 first.' }
  }

  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $start = Join-Path $PSScriptRoot 'start.ps1'
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arguments = ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -FromTask -RepoRoot "{1}" -NodePath "{2}"' -f $start, $root, $node.Path)

  if ($dry -or -not $PSCmdlet.ShouldProcess($TaskName, "Register scheduled task running start.ps1 as $user")) {
    Write-Dry "register scheduled task '$TaskName' for $user (S4U, limited rights, hidden)"
    Write-Dry "  action:   $psExe $arguments"
    Write-Dry '  triggers: at logon of this user + every 5 minutes (starts the app only if it is not running)'
    Write-Dry '  settings: one instance only, no time limit, restart on failure every minute'
    if ($StartNow) { Write-Dry "start the task now" }
    exit 0
  }

  $action = New-ScheduledTaskAction -Execute $psExe -Argument $arguments -WorkingDirectory $root
  $logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $repeatTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
  if ($repeatTrigger.Repetition.Duration) {
    # Some Windows 10 builds default to a finite duration; empty = indefinitely.
    $repeatTrigger.Repetition.Duration = ''
  }
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
  # Not -Hidden: the task stays visible in Task Scheduler. S4U tasks never show a window anyway.
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1)
  $task = New-ScheduledTask -Action $action -Trigger @($logonTrigger, $repeatTrigger) -Principal $principal -Settings $settings `
    -Description "Momobucks POS web app (scripts\deploy\start.ps1). Log: $root\logs\web.log"
  Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null

  Write-Ok "Registered scheduled task '$TaskName' for $user."
  Write-Note "Runs hidden; if the app stops it is started again within 5 minutes. Log: $root\logs\web.log"
  Write-Note 'To stop the app and keep it stopped: scripts\deploy\stop.ps1 -KeepStopped'
  if ($StartNow) {
    Start-ScheduledTask -TaskName $TaskName
    Write-Ok "Started. Check: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1"
  }
  exit 0
} catch {
  Write-Bad $_.Exception.Message
  exit 1
}
