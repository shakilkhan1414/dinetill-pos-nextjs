<#
.SYNOPSIS
  Momobucks POS backup: dumps the app database and the uploaded images into
  <BackupFolder>\momobucks-YYYYMMDD-HHMM.zip, then deletes archives older than
  -KeepDays. Windows PowerShell 5.1 compatible.

.DESCRIPTION
  - mariadb-dump or mysqldump (from -MysqlBin, default C:\xampp\mysql\bin) with
    --single-transaction --routines --default-character-set=utf8mb4, for the
    app database only (read from DATABASE_URL in apps\web\.env unless
    -DatabaseUrl is given). The password is passed via MYSQL_PWD, never on the
    command line or in the log.
  - The uploads folder (UPLOAD_DIR from .env, relative to apps\web; default
    apps\web\storage\uploads: product images, expense receipts) is copied
    into the archive under uploads\.
  - Archives named momobucks-*.zip older than -KeepDays days are deleted.
  - Every run appends to <BackupFolder>\backup.log. Exit code 0 = success,
    1 = failure (see the log).

  -DryRun skips mysqldump (writes a placeholder .sql instead) and only logs which
  old archives would be deleted; it still writes an archive, named
  momobucks-dryrun-YYYYMMDD-HHMM.zip so neither the app's Backup tab nor the
  retention step ever mistakes it for a real backup, so the folder and zip
  steps can be tested safely.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File backup.ps1 -BackupFolder D:\Momobucks\Backups -KeepDays 30
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$BackupFolder,
  [ValidateRange(1, 365)][int]$KeepDays = 30,
  [string]$MysqlBin = 'C:\xampp\mysql\bin',
  [string]$EnvFile = '',
  [string]$DatabaseUrl = '',
  [string]$UploadsDir = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not $EnvFile) { $EnvFile = Join-Path $repoRoot 'apps\web\.env' }
if (-not $UploadsDir) {
  # Same rule as the app (src/server/uploads.ts): UPLOAD_DIR from .env, relative to apps\web.
  $UploadsDir = 'storage\uploads'
  if (Test-Path -LiteralPath $EnvFile) {
    foreach ($l in Get-Content -LiteralPath $EnvFile) {
      if ($l -match '^\s*UPLOAD_DIR\s*=\s*["'']?([^"''#]*?)["'']?\s*$' -and $Matches[1]) { $UploadsDir = $Matches[1] }
    }
  }
  $UploadsDir = $UploadsDir.Replace('/', '\')
  if (-not [System.IO.Path]::IsPathRooted($UploadsDir)) { $UploadsDir = Join-Path (Join-Path $repoRoot 'apps\web') $UploadsDir }
}

$logFile = $null
function Write-Log([string]$message) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
  Write-Host $line
  if ($script:logFile) { Add-Content -LiteralPath $script:logFile -Value $line -Encoding UTF8 }
}

function Get-DatabaseUrl {
  if ($DatabaseUrl) { return $DatabaseUrl }
  if (-not (Test-Path -LiteralPath $EnvFile)) { throw "No -DatabaseUrl given and $EnvFile not found" }
  foreach ($l in Get-Content -LiteralPath $EnvFile) {
    if ($l -match '^\s*DATABASE_URL\s*=\s*["'']?([^"''\s]+)["'']?\s*(#.*)?$') { return $Matches[1] }
  }
  throw "DATABASE_URL not found in $EnvFile"
}

# Keeps backup.log from growing forever: past 1 MB it becomes backup.log.1 (older ones shift up, 3 are kept).
function Invoke-LogRotation([string]$path, [long]$maxBytes = 1MB, [int]$keep = 3) {
  if (-not (Test-Path -LiteralPath $path) -or (Get-Item -LiteralPath $path).Length -lt $maxBytes) { return }
  for ($i = $keep; $i -ge 1; $i--) {
    $from = if ($i -eq 1) { $path } else { "$path.$($i - 1)" }
    if (-not (Test-Path -LiteralPath $from)) { continue }
    $to = "$path.$i"
    if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Force }
    Move-Item -LiteralPath $from -Destination $to -Force
  }
}

$workDir = $null
try {
  if (-not [System.IO.Path]::IsPathRooted($BackupFolder)) { throw "BackupFolder must be a full path: $BackupFolder" }
  if (-not (Test-Path -LiteralPath $BackupFolder)) { New-Item -ItemType Directory -Path $BackupFolder -Force | Out-Null }
  $logFile = Join-Path $BackupFolder 'backup.log'
  Invoke-LogRotation $logFile

  $stamp = Get-Date -Format 'yyyyMMdd-HHmm'
  # A dry run's archive must never look like a real backup (Settings -> Backup lists momobucks-YYYYMMDD-HHMM.zip only).
  $base = if ($DryRun) { "momobucks-dryrun-$stamp" } else { "momobucks-$stamp" }
  $zip = Join-Path $BackupFolder "$base.zip"
  $workDir = Join-Path $BackupFolder "$base.tmp"
  Write-Log ("Backup started{0} -> {1}" -f $(if ($DryRun) { ' (DRY RUN)' } else { '' }), $zip)

  if (Test-Path -LiteralPath $workDir) { Remove-Item -LiteralPath $workDir -Recurse -Force }
  New-Item -ItemType Directory -Path $workDir -Force | Out-Null
  $sqlFile = Join-Path $workDir "$base.sql"

  # --- database ---------------------------------------------------------
  $uri = [System.Uri](Get-DatabaseUrl)
  $dbName = [System.Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  if (-not $dbName) { throw 'DATABASE_URL has no database name' }
  $userInfo = $uri.UserInfo.Split(':', 2)
  $dbUser = [System.Uri]::UnescapeDataString($userInfo[0])
  $dbPass = if ($userInfo.Count -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { '' }
  $dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 3306 }
  $dumpArgs = @(
    "--host=$($uri.Host)", "--port=$dbPort", "--user=$dbUser",
    '--single-transaction', '--routines', '--triggers', '--default-character-set=utf8mb4',
    # No tablespace info: MySQL 8.0.21+ would need the global PROCESS privilege for it,
    # which the least-privilege momobucks user does not have (docs/DEPLOYMENT.md).
    '--no-tablespaces',
    "--result-file=$sqlFile", $dbName
  )

  if ($DryRun) {
    Write-Log "DRY RUN: would run mysqldump for database '$dbName' on $($uri.Host):$dbPort as '$dbUser'"
    Set-Content -LiteralPath $sqlFile -Value "-- DRY RUN: mysqldump of '$dbName' skipped" -Encoding UTF8
  } else {
    # MariaDB 11 names it mariadb-dump.exe; older MariaDB, XAMPP and MySQL: mysqldump.exe.
    $exe = Join-Path $MysqlBin 'mariadb-dump.exe'
    if (-not (Test-Path -LiteralPath $exe)) { $exe = Join-Path $MysqlBin 'mysqldump.exe' }
    if (-not (Test-Path -LiteralPath $exe)) { throw "mysqldump / mariadb-dump not found in $MysqlBin (use -MysqlBin)" }
    $hadPwd = Test-Path Env:MYSQL_PWD
    $oldPwd = $env:MYSQL_PWD
    try {
      if ($dbPass) { $env:MYSQL_PWD = $dbPass } elseif ($hadPwd) { Remove-Item Env:MYSQL_PWD }
      # Native stderr must not become a terminating error; the exit code decides.
      $ErrorActionPreference = 'Continue'
      $output = & $exe @dumpArgs 2>&1
      $code = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = 'Stop'
      if ($hadPwd) { $env:MYSQL_PWD = $oldPwd } elseif (Test-Path Env:MYSQL_PWD) { Remove-Item Env:MYSQL_PWD }
    }
    foreach ($o in $output) { Write-Log "mysqldump: $o" }
    if ($code -ne 0) { throw "mysqldump failed with exit code $code" }
    if (-not (Test-Path -LiteralPath $sqlFile) -or (Get-Item -LiteralPath $sqlFile).Length -eq 0) { throw 'mysqldump produced no output' }
    Write-Log ("Database '{0}' dumped ({1:N0} bytes)" -f $dbName, (Get-Item -LiteralPath $sqlFile).Length)
  }

  # --- uploads ----------------------------------------------------------
  if (Test-Path -LiteralPath $UploadsDir) {
    Copy-Item -LiteralPath $UploadsDir -Destination (Join-Path $workDir 'uploads') -Recurse -Force
    $n = @(Get-ChildItem -LiteralPath (Join-Path $workDir 'uploads') -Recurse -File).Count
    Write-Log "Uploads copied ($n files) from $UploadsDir"
  } else {
    Write-Log "No uploads folder at $UploadsDir (skipped)"
  }

  # --- archive ----------------------------------------------------------
  Compress-Archive -Path (Join-Path $workDir '*') -DestinationPath $zip -CompressionLevel Optimal -Force
  Remove-Item -LiteralPath $workDir -Recurse -Force
  $workDir = $null
  Write-Log ("Archive written: {0} ({1:N0} bytes)" -f (Split-Path $zip -Leaf), (Get-Item -LiteralPath $zip).Length)

  # --- retention --------------------------------------------------------
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  $old = Get-ChildItem -LiteralPath $BackupFolder -File |
    Where-Object { $_.Name -match '^momobucks-\d{8}-\d{4}\.zip$' -and $_.LastWriteTime -lt $cutoff -and $_.FullName -ne $zip }
  foreach ($f in $old) {
    if ($DryRun) {
      Write-Log "DRY RUN: would delete $($f.Name)"
    } else {
      Remove-Item -LiteralPath $f.FullName -Force
      Write-Log "Deleted old backup $($f.Name)"
    }
  }

  Write-Log 'Backup finished OK'
  exit 0
} catch {
  Write-Log "BACKUP FAILED: $($_.Exception.Message)"
  if ($workDir -and (Test-Path -LiteralPath $workDir)) { Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue }
  exit 1
}
