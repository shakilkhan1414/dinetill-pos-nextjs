<#
.SYNOPSIS
  Installs the packaged Momobucks Print Bridge (from momobucks-print-bridge.zip)
  into an administrator-protected folder and registers its hidden,
  self-restarting scheduled task for the Windows account that uses the POS.

.DESCRIPTION
  Run from "Windows PowerShell (Admin)" inside the unzipped folder (the one
  that contains print-bridge\ and this script):
    1. Checks the package (dist\index.js, node_modules\serialport) and Node.js.
    2. Stops a running bridge (scheduled task and node.exe) so files can be replaced.
    3. Copies print-bridge\ to -Destination (default
       C:\ProgramData\Momobucks\print-bridge), replacing an older copy.
    4. Locks the folder down: Administrators and SYSTEM full control, Users
       read and run only - so nobody without admin rights can change the code
       the task runs.
    5. Registers the "Momobucks Print Bridge" task for -User (default: you)
       with scripts\install-task.ps1 from the installed copy: runs hidden at
       that user's logon and restarts within 5 minutes if it stops, with
       limited rights (never as administrator).
  The bridge config and token stay in that user's
  %APPDATA%\MomobucksPrintBridge (kept across reinstalls).
  -DryRun / -WhatIf print every step without changing anything.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install-bridge.ps1 -User SHOP-PC\Cashier
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Source = '',
  [string]$Destination = 'C:\ProgramData\Momobucks\print-bridge',
  # DOMAIN\user or PC-NAME\user of the account that runs the POS browser.
  [string]$User = '',
  [switch]$NoStart,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference
$TaskName = 'Momobucks Print Bridge'

function Say([string]$t) { Write-Host "  $t" }
function Dry([string]$t) { Write-Host "  [DRY RUN] would $t" -ForegroundColor Magenta }

try {
  if (-not $Source) { $Source = Join-Path $PSScriptRoot 'print-bridge' }
  $Source = $Source.TrimEnd('\')
  $Destination = $Destination.TrimEnd('\')
  if (-not $User) { $User = [Security.Principal.WindowsIdentity]::GetCurrent().Name }
  if ($dry) { Write-Host 'DRY RUN: nothing will be copied, changed or registered.' -ForegroundColor Magenta }

  Write-Host '==> 1/5 Check the package' -ForegroundColor Cyan
  foreach ($need in @('dist\index.js', 'package.json', 'node_modules\serialport\package.json', 'scripts\install-task.ps1', 'scripts\launch-hidden.vbs', 'scripts\raw-print.ps1')) {
    if (-not (Test-Path -LiteralPath (Join-Path $Source $need))) { throw "The package is incomplete: $Source\$need is missing. Unzip momobucks-print-bridge.zip again (or run scripts\bridge\package-bridge.ps1)." }
  }
  $version = (Get-Content -LiteralPath (Join-Path $Source 'package.json') -Raw | ConvertFrom-Json).version
  Say "Print bridge $version from $Source"
  $nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $nodeCmd) { throw 'Node.js was not found. Install Node.js 22 LTS from https://nodejs.org, open a new PowerShell (Admin) window and run this again.' }
  Say "Node.js: $($nodeCmd.Source)"
  $srcFull = [IO.Path]::GetFullPath($Source)
  $dstFull = [IO.Path]::GetFullPath($Destination)
  if ($dstFull.StartsWith($srcFull, [StringComparison]::OrdinalIgnoreCase) -or $srcFull.StartsWith($dstFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Source and destination overlap. Unzip the package somewhere else (e.g. Downloads).'
  }

  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    if ($dry) { Write-Warning 'Not running as administrator: a real install would stop here.' }
    else { throw 'Run this from "Windows PowerShell (Admin)": the bridge folder is protected so only administrators can change it.' }
  }

  Write-Host '==> 2/5 Stop a running bridge' -ForegroundColor Cyan
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  $procs = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'print-bridge\\dist\\index\.js' })
  # Also a bridge started by hand (npm start: 'node dist/index.js') that holds port 17777.
  foreach ($c in @(Get-NetTCPConnection -LocalPort 17777 -State Listen -ErrorAction SilentlyContinue)) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($owner -and $owner.Name -eq 'node.exe' -and -not ($procs | Where-Object { $_.ProcessId -eq $owner.ProcessId })) { $procs += $owner }
  }
  if ($dry) {
    if ($task) { Dry "stop the '$TaskName' task" }
    foreach ($p in $procs) { Dry "stop bridge process $($p.ProcessId)" }
    if (-not $task -and $procs.Count -eq 0) { Say 'No bridge running.' }
  } else {
    if ($task -and $task.State -eq 'Running') { Stop-ScheduledTask -TaskName $TaskName }
    foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -Confirm:$false -ErrorAction SilentlyContinue; Say "Stopped bridge process $($p.ProcessId)." }
    Start-Sleep -Milliseconds 500
  }

  Write-Host "==> 3/5 Copy to $Destination" -ForegroundColor Cyan
  if ($dry) {
    Dry "replace $Destination with a copy of $Source"
  } else {
    if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Recurse -Force }
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    Copy-Item -Path (Join-Path $Source '*') -Destination $Destination -Recurse -Force
    Say 'Copied.'
  }

  Write-Host '==> 4/5 Protect the folder (Administrators/SYSTEM: full, Users: read + run)' -ForegroundColor Cyan
  # Well-known SIDs, so this works on any Windows language.
  $aclArgs = @($Destination, '/inheritance:r', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', '*S-1-5-18:(OI)(CI)F', '/grant:r', '*S-1-5-32-545:(OI)(CI)RX')
  if ($dry) {
    Dry ("run icacls {0}" -f ($aclArgs -join ' '))
  } else {
    & icacls.exe @aclArgs | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls failed with exit code $LASTEXITCODE" }
    Say 'Folder protected.'
  }

  Write-Host "==> 5/5 Register the '$TaskName' task for $User" -ForegroundColor Cyan
  $installTask = Join-Path $Destination 'scripts\install-task.ps1'
  $taskArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installTask, '-User', $User)
  if (-not $NoStart) { $taskArgs += '-StartNow' }
  if ($dry) {
    Dry ("run powershell.exe {0}" -f ($taskArgs -join ' '))
    Write-Host ''
    Write-Host 'DRY RUN finished: nothing was changed.' -ForegroundColor Magenta
    exit 0
  }
  & powershell.exe @taskArgs
  if ($LASTEXITCODE -ne 0) { throw 'Registering the scheduled task failed (see the message above).' }

  Write-Host ''
  Write-Host "Print bridge $version installed in $Destination." -ForegroundColor Green
  Say "It starts hidden when $User signs in and restarts by itself within 5 minutes if it stops."
  Say 'Check: open http://127.0.0.1:17777/health in the browser.'
  Say "Token for Admin > Printers: shown in %APPDATA%\MomobucksPrintBridge\bridge.log of $User."
  exit 0
} catch {
  Write-Host "  [FAIL] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
