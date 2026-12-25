<#
.SYNOPSIS
  Registers the "Momobucks Print Bridge" scheduled task: starts the built bridge
  (dist/index.js) with the installed Node.js when the current user logs on, and
  starts it again within 5 minutes if it stops. No console window is shown.

.DESCRIPTION
  Run once from a normal (non-admin) PowerShell after `npm run build`:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-task.ps1
  Use -StartNow to start the bridge immediately as well.
  -User DOMAIN\name registers the task for another account (needs an
  administrator PowerShell; used by scripts\bridge\install-bridge.ps1).
  Re-running replaces the existing task. Compatible with Windows PowerShell 5.1.
#>
param(
  [switch]$StartNow,
  [string]$User = ""
)

$ErrorActionPreference = "Stop"
$TaskName = "Momobucks Print Bridge"

$appDir = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $appDir "dist\index.js"
if (-not (Test-Path -LiteralPath $entry)) {
  Write-Error "Build output not found: $entry. Run 'npm run build -w apps/print-bridge' first."
  exit 1
}

$nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCmd) {
  Write-Error "node.exe was not found on PATH. Install Node.js 22 LTS and open a new PowerShell window."
  exit 1
}
$node = $nodeCmd.Source

# PowerShell names are case-insensitive: $user below is this parameter.
$forOtherUser = [bool]$User -and ($User -ne "$env:USERDOMAIN\$env:USERNAME")
if (-not $User) { $User = "$env:USERDOMAIN\$env:USERNAME" }

# Hidden launch: wscript runs launch-hidden.vbs, which starts node with no
# window and waits for it (so the task shows "Running" while the bridge runs).
$wscript = Join-Path $env:SystemRoot "System32\wscript.exe"
$launcher = Join-Path $PSScriptRoot "launch-hidden.vbs"
$actionArgs = '//B //NoLogo "' + $launcher + '" "' + $node + '" "' + $entry + '"'
$action = New-ScheduledTaskAction -Execute $wscript -Argument $actionArgs -WorkingDirectory $appDir

# At logon, plus every 5 minutes forever: if the bridge has died the next tick
# starts it again; while it runs, MultipleInstances IgnoreNew skips the tick.
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$repeatTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
if ($repeatTrigger.Repetition.Duration) {
  # Some Windows 10 builds default to a finite duration; empty = indefinitely.
  $repeatTrigger.Repetition.Duration = ""
}
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1)

$task = New-ScheduledTask -Action $action -Trigger @($logonTrigger, $repeatTrigger) -Principal $principal -Settings $settings `
  -Description "Local print service for the Momobucks POS (http://127.0.0.1:17777). Sends receipts to USB, Bluetooth and LAN printers."

Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null
Write-Host "Registered scheduled task '$TaskName'"
Write-Host "  Node:  $node"
Write-Host "  Entry: $entry"
Write-Host "  Runs hidden at logon for $user; if it stops, it is started again within 5 minutes."
if ($forOtherUser) {
  # %APPDATA% of that account, not of the administrator running this script.
  Write-Host "  Log:   %APPDATA%\MomobucksPrintBridge\bridge.log of $User (normally C:\Users\$(($User -split '\\')[-1])\AppData\Roaming\MomobucksPrintBridge\bridge.log)"
} else {
  Write-Host "  Log:   $env:APPDATA\MomobucksPrintBridge\bridge.log"
}


if ($StartNow) {
  Start-ScheduledTask -TaskName $TaskName
  Write-Host "Started. Check http://127.0.0.1:17777/health"
}
