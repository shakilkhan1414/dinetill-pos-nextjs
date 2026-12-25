<#
.SYNOPSIS
  Updates Momobucks POS to a new version: backup -> stop -> new code (git pull
  or a release zip) -> npm ci -> prisma migrate deploy -> build -> start ->
  health check. Stops at the first failure and prints the backup to restore.

.DESCRIPTION
  1. Checks Node.js, and (git mode) that no files were changed by hand.
  2. Runs scripts\backup\backup.ps1 into -BackupFolder (database + uploads).
     No backup = no update.
  3. Creates logs\maintenance.lock (the scheduled task will not restart the
     app half-way) and stops the app (stop.ps1).
  4. Gets the new code: `git pull --ff-only` (default), or -ZipPath <release.zip>
     which replaces the code folders but never apps\web\.env, uploads, logs.
  5. npm ci, npm run db:deploy (migrate deploy - never reset), npm run build.
  6. Removes the lock, starts the app (scheduled task if installed, otherwise
     a hidden start.ps1) and waits for /api/health to say OK.

  If a step fails the app stays stopped with the lock set, and the script
  prints the backup archive and the previous version so you can roll back
  (docs/DEPLOYMENT.md, "Rollback"). If the failure happens before the code was
  changed, the old version is started again.

  -DryRun / -WhatIf: prints every step, runs backup.ps1 -DryRun (which writes
  only a momobucks-dryrun-*.zip into -BackupFolder) and changes nothing else.
  Run in a normal (not administrator) PowerShell window.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\update.ps1 -BackupFolder D:\Momobucks\Backups
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\update.ps1 -BackupFolder D:\Momobucks\Backups -ZipPath D:\Downloads\momobucks-pos-1.1.0.zip
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [Parameter(Mandatory = $true)][string]$BackupFolder,
  [string]$ZipPath = '',
  [string]$MysqlBin = 'C:\xampp\mysql\bin',
  [string]$RepoRoot = '',
  [ValidateRange(10, 900)][int]$HealthTimeoutSec = 120,
  [switch]$NoRestart,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

$step = ''
$backupZip = ''
$previous = ''
$codeChanged = $false
$root = ''
$stopped = $false

function Start-App([string]$Root) {
  $task = Get-ScheduledTask -TaskName $script:MomobucksTaskName -ErrorAction SilentlyContinue
  if ($task) {
    Start-ScheduledTask -TaskName $script:MomobucksTaskName
    Write-Ok "Started the '$($script:MomobucksTaskName)' scheduled task."
  } else {
    $start = Join-Path $PSScriptRoot 'start.ps1'
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$start`"", '-RepoRoot', "`"$Root`"") | Out-Null
    Write-Ok 'Started start.ps1 in a hidden window (no scheduled task installed).'
  }
}

try {
  $root = Resolve-RepoRoot $RepoRoot
  if ($dry) { Write-Host 'DRY RUN: only a dry-run backup archive is written; nothing else changes.' -ForegroundColor Magenta }
  Write-Host "Updating Momobucks POS in $root"

  # 1 ------------------------------------------------------------------
  $step = 'checks'
  Write-Step '1/7 Checks'
  $node = Get-NodeInfo
  if (-not $node -or $node.Major -lt 22) { throw 'Node.js 22 is required (https://nodejs.org).' }
  Write-Ok "Node.js $($node.Version)"
  if (-not [IO.Path]::IsPathRooted($BackupFolder)) { throw "BackupFolder must be a full path like D:\Momobucks\Backups" }
  $useGit = -not $ZipPath
  if ($useGit) {
    if (-not (Test-Path -LiteralPath (Join-Path $root '.git'))) { throw 'This folder is not a git checkout. Use -ZipPath <release.zip> instead.' }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'git is not installed. Install Git for Windows or use -ZipPath <release.zip>.' }
    $gitCheck = Invoke-Captured -Exe 'git' -Arguments @('-C', $root, 'status', '--porcelain', '--untracked-files=no') -WorkingDirectory $root
    $gitText = $gitCheck.Output -join "`n"
    if ($gitCheck.Code -ne 0 -and $gitText -match 'dubious ownership') {
      throw "git refuses this folder because another Windows account owns it ('dubious ownership'). If the folder is yours, run once: git config --global --add safe.directory $($root.Replace('\', '/'))"
    }
    if ($gitCheck.Code -ne 0) { throw "git status failed: $gitText" }
    $dirty = @($gitCheck.Output | Where-Object { $_ -and $_.Trim() })
    if ($dirty.Count -gt 0) { throw "Files were changed by hand in $root (git status shows changes). Ask your technician; the update would overwrite them." }
    $previous = (& git -C $root rev-parse --short HEAD).Trim()
    Write-Ok "Current version: commit $previous"
  } else {
    if (-not (Test-Path -LiteralPath $ZipPath)) { throw "Release zip not found: $ZipPath" }
    $previous = 'version before ' + (Split-Path $ZipPath -Leaf)
    Write-Ok "Release zip: $ZipPath"
  }

  # 2 ------------------------------------------------------------------
  $step = 'backup'
  Write-Step '2/7 Backup (database + uploaded images)'
  $backupScript = Join-Path $root 'scripts\backup\backup.ps1'
  if (-not (Test-Path -LiteralPath $backupScript)) { $backupScript = Join-Path (Split-Path $PSScriptRoot -Parent) 'backup\backup.ps1' }
  $before = @{}
  if (Test-Path -LiteralPath $BackupFolder) { foreach ($f in Get-ChildItem -LiteralPath $BackupFolder -File -Filter 'momobucks-*.zip') { $before[$f.Name] = $true } }
  $bArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $backupScript, '-BackupFolder', $BackupFolder, '-MysqlBin', $MysqlBin,
    '-EnvFile', (Join-Path $root 'apps\web\.env'), '-UploadsDir', (Get-UploadsDir $root))
  if ($dry) { $bArgs += '-DryRun' }
  & powershell.exe @bArgs
  if ($LASTEXITCODE -ne 0) { throw "The backup failed (see $BackupFolder\backup.log). Nothing was changed." }
  $new = @(Get-ChildItem -LiteralPath $BackupFolder -File -Filter 'momobucks-*.zip' | Where-Object { -not $before.ContainsKey($_.Name) } | Sort-Object LastWriteTime -Descending)
  if ($new.Count -gt 0) { $backupZip = $new[0].FullName } else { $backupZip = '(newest momobucks-*.zip in ' + $BackupFolder + ')' }
  Write-Ok "Backup: $backupZip"

  # 3 ------------------------------------------------------------------
  $step = 'stop'
  Write-Step '3/7 Stop the app'
  $lock = Get-MaintenanceLockPath $root
  if ($dry) {
    Write-Dry "create $lock and run stop.ps1"
  } else {
    New-Item -ItemType Directory -Path (Split-Path $lock -Parent) -Force | Out-Null
    Set-Content -LiteralPath $lock -Value ("update started {0}" -f (Get-Date -Format s)) -Encoding UTF8
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stop.ps1') -RepoRoot $root
    if ($LASTEXITCODE -ne 0) { throw 'Could not stop the app.' }
    $stopped = $true
  }

  # 4 ------------------------------------------------------------------
  $step = 'new code'
  Write-Step '4/7 Get the new version'
  if ($dry) {
    if ($useGit) { Write-Dry "run 'git pull --ff-only' in $root" } else { Write-Dry "replace $($script:ReleaseZipFolders -join ', ') and the top-level files from $ZipPath (never .env, storage, logs)" }
  } else {
    $codeChanged = $true
    if ($useGit) { Invoke-Checked -Exe 'git' -Arguments @('pull', '--ff-only') -WorkingDirectory $root }
    else { Copy-ReleaseZip $ZipPath $root }
    Write-Ok 'Code updated.'
  }

  # 5 ------------------------------------------------------------------
  $step = 'npm ci'
  Write-Step '5/7 Install packages (npm ci)'
  Invoke-Checked -Exe 'npm' -Arguments @('ci') -WorkingDirectory $root -DryRun:$dry

  # 6 ------------------------------------------------------------------
  $step = 'database migrations + build'
  Write-Step '6/7 Update the database tables and build'
  Invoke-Checked -Exe 'npm' -Arguments @('run', 'db:deploy') -WorkingDirectory $root -DryRun:$dry
  Invoke-Checked -Exe 'npm' -Arguments @('run', 'build') -WorkingDirectory $root -DryRun:$dry

  # 7 ------------------------------------------------------------------
  $step = 'start'
  Write-Step '7/7 Start and check'
  if ($dry) {
    Write-Dry "remove $lock, start the app and wait up to $HealthTimeoutSec s for /api/health"
    Write-Host ''
    Write-Host 'DRY RUN finished: nothing was changed (apart from the dry-run backup archive).' -ForegroundColor Magenta
    exit 0
  }
  Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue
  if ($NoRestart) { Write-Note 'Not started (-NoRestart). Start it with start.ps1.'; exit 0 }
  Start-App $root
  $port = (Get-ServerSettings $root).Port
  $deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
  $h = $null
  while ((Get-Date) -lt $deadline) {
    $h = Get-AppHealth $port 5
    if ($h.Status -eq 200) { break }
    Start-Sleep -Seconds 3
  }
  if (-not $h -or $h.Status -ne 200) { throw "The new version did not become healthy within $HealthTimeoutSec s (check logs\web.log)." }
  Write-Ok "Update finished: version $($h.Body.version) is running, database $($h.Body.db)."
  Write-Note "Backup taken before the update: $backupZip"
  exit 0
} catch {
  Write-Host ''
  Write-Bad "UPDATE FAILED at step: $step"
  Write-Bad $_.Exception.Message
  if ($backupZip) { Write-Host "  Backup taken before the update: $backupZip" -ForegroundColor Yellow }
  if ($previous) { Write-Host "  Previous version: $previous" -ForegroundColor Yellow }
  if ($codeChanged) {
    Write-Host '  The app is STOPPED (logs\maintenance.lock is set). Roll back: docs/DEPLOYMENT.md, section "Rollback".' -ForegroundColor Yellow
  } elseif ($stopped -and -not $dry) {
    Write-Host '  The code was not changed: starting the previous version again.'
    try {
      Remove-Item -LiteralPath (Get-MaintenanceLockPath $root) -Force -ErrorAction SilentlyContinue
      Start-App $root
    } catch { Write-Bad "Could not restart: $($_.Exception.Message). Run start.ps1." }
  }
  exit 1
}
