<#
.SYNOPSIS
  Stops and removes the "Momobucks Print Bridge" scheduled task, and stops the
  hidden bridge process it started.
  The config (token, allowed origins) in %APPDATA%\MomobucksPrintBridge is kept.

  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-task.ps1
#>
$ErrorActionPreference = "Stop"
$TaskName = "Momobucks Print Bridge"

$entry = Join-Path (Split-Path -Parent $PSScriptRoot) "dist\index.js"

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  if ($task.State -eq "Running") {
    Stop-ScheduledTask -TaskName $TaskName
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed scheduled task '$TaskName'."
} else {
  Write-Host "Scheduled task '$TaskName' is not installed."
}

# Stopping the task ends wscript.exe but not always the node.exe it launched.
$bridge = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0 }
foreach ($p in $bridge) {
  Stop-Process -Id $p.ProcessId -Force -Confirm:$false
  Write-Host "Stopped bridge process $($p.ProcessId)."
}
Write-Host "Config in $env:APPDATA\MomobucksPrintBridge was kept."
