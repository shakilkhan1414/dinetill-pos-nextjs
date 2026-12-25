<#
  Shared helpers for scripts\deploy\*.ps1 (dot-sourced, not run directly).
  Windows PowerShell 5.1 compatible: no &&, no ternary, no ??.
#>

$script:MomobucksTaskName = 'Momobucks POS Server'
$script:BridgeTaskName = 'Momobucks Print Bridge'
$script:BackupTaskName = 'Momobucks POS Backup'

function Resolve-RepoRoot([string]$Given) {
  if ($Given) { return (Resolve-Path -LiteralPath $Given).Path.TrimEnd('\') }
  # common.ps1 lives in <repo>\scripts\deploy
  return (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent).TrimEnd('\')
}

function Write-Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "  [OK]   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "  [INFO] $Text" }
function Write-Warn([string]$Text) { Write-Host "  [WARN] $Text" -ForegroundColor Yellow }
function Write-Bad([string]$Text) { Write-Host "  [FAIL] $Text" -ForegroundColor Red }
function Write-Dry([string]$Text) { Write-Host "  [DRY RUN] would $Text" -ForegroundColor Magenta }

<# Reads KEY=VALUE lines from a .env file into an ordered hashtable.
   Handles comments, blank lines, `export KEY=...`, and "double" or 'single' quotes. #>
function Read-DotEnv([string]$Path) {
  $result = [ordered]@{}
  if (-not (Test-Path -LiteralPath $Path)) { return $result }
  foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    if ($t -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $key = $Matches[1]
      $val = $Matches[2].Trim()
      if ($val.Length -ge 2 -and (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'")))) {
        $val = $val.Substring(1, $val.Length - 2)
      } else {
        # Unquoted: strip a trailing " # comment".
        $hash = $val.IndexOf(' #')
        if ($hash -ge 0) { $val = $val.Substring(0, $hash).TrimEnd() }
      }
      $result[$key] = $val
    }
  }
  return $result
}

<# Splits a mysql:// URL. Never returns the password itself, only whether there is one. #>
function Get-DbInfo([string]$Url) {
  if (-not $Url) { throw 'DATABASE_URL is empty' }
  $uri = $null
  if (-not [System.Uri]::TryCreate($Url, [System.UriKind]::Absolute, [ref]$uri)) { throw 'DATABASE_URL is not a valid URL' }
  if ($uri.Scheme -ne 'mysql' -and $uri.Scheme -ne 'mariadb') { throw 'DATABASE_URL must start with mysql://' }
  $userInfo = $uri.UserInfo.Split(':', 2)
  $user = [System.Uri]::UnescapeDataString($userInfo[0])
  $hasPassword = ($userInfo.Count -gt 1 -and $userInfo[1].Length -gt 0)
  $port = 3306
  if ($uri.Port -gt 0) { $port = $uri.Port }
  return [pscustomobject]@{
    Host        = $uri.Host
    Port        = $port
    User        = $user
    HasPassword = $hasPassword
    Database    = [System.Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  }
}

<# Same URL with the password replaced by **** (safe to print). #>
function Hide-DbPassword([string]$Url) {
  return ($Url -replace '^(mysql|mariadb)://([^:@/]+):[^@]*@', '$1://$2:****@')
}

function Test-TcpPort([string]$TargetHost, [int]$Port, [int]$TimeoutMs = 2000) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $ar = $client.BeginConnect($TargetHost, $Port, $null, $null)
    if (-not $ar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) { return $false }
    $client.EndConnect($ar)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

<# Process ids listening on a TCP port (empty when free). #>
function Get-ListeningPids([int]$Port) {
  $pids = @()
  try {
    $pids = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
  } catch {
    foreach ($l in (netstat -ano -p tcp | Select-String 'LISTENING')) {
      $parts = ($l.ToString().Trim() -split '\s+')
      if ($parts.Count -ge 5 -and $parts[1] -match (':' + $Port + '$')) { $pids += [int]$parts[4] }
    }
    $pids = @($pids | Select-Object -Unique)
  }
  return $pids
}

<# 32 random bytes, base64: a strong AUTH_SECRET. #>
function New-Secret([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
  return [Convert]::ToBase64String($buf)
}

<# Writes apps\web\.env from the production template: DATABASE_URL, a new
   AUTH_SECRET and PORT filled in, every other line kept. Refuses to overwrite. #>
function Write-ProductionEnv([string]$Template, [string]$Target, [string]$DatabaseUrl, [int]$Port) {
  if (Test-Path -LiteralPath $Target) { throw "$Target already exists (not overwritten)" }
  $null = Get-DbInfo $DatabaseUrl
  if ($DatabaseUrl -match '["\s]') { throw 'DATABASE_URL must not contain quotes or spaces (URL-encode the password)' }
  $out = foreach ($l in (Get-Content -LiteralPath $Template -Encoding UTF8)) {
    if ($l -match '^\s*DATABASE_URL\s*=') { 'DATABASE_URL="' + $DatabaseUrl + '"' }
    elseif ($l -match '^\s*AUTH_SECRET\s*=') { 'AUTH_SECRET="' + (New-Secret 32) + '"' }
    elseif ($l -match '^\s*PORT\s*=') { 'PORT="' + $Port + '"' }
    else { $l }
  }
  # Create it empty and lock it down BEFORE the secrets go in, so there is no
  # moment where other Windows accounts could read them.
  [IO.File]::WriteAllText($Target, '', (New-Object Text.UTF8Encoding($false)))
  Protect-SecretFile $Target
  # UTF-8 WITHOUT a byte-order mark: a BOM would hide the first key from dotenv.
  [IO.File]::WriteAllText($Target, (($out -join "`r`n") + "`r`n"), (New-Object Text.UTF8Encoding($false)))
}

<# Same rules as the app's validatePassword (apps/web/src/server/employees/passwords.ts)
   with the default minimum of 8: not blank, at least 8 characters, at most 72 UTF-8 bytes.
   Returns a message, or '' when acceptable. #>
function Test-OwnerPassword([string]$Password, [int]$MinLength = 8) {
  if ($Password.Trim() -eq '') { return 'Password cannot be blank.' }
  $chars = @($Password.ToCharArray() | Where-Object { -not [char]::IsLowSurrogate($_) }).Count
  if ($chars -lt $MinLength) { return "Password must be at least $MinLength characters." }
  if ([Text.Encoding]::UTF8.GetByteCount($Password) -gt 72) { return 'Password is too long (at most 72 bytes).' }
  return ''
}

<# Like Invoke-Checked but returns @{ Code; Output } instead of throwing (output is captured, not shown). #>
function Invoke-Captured {
  param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [hashtable]$Env = @{}
  )
  $saved = @{}
  foreach ($k in $Env.Keys) {
    $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
    [Environment]::SetEnvironmentVariable($k, [string]$Env[$k], 'Process')
  }
  $oldEap = $ErrorActionPreference
  Push-Location -LiteralPath $WorkingDirectory
  try {
    $ErrorActionPreference = 'Continue'
    $output = @(& $Exe @Arguments 2>&1 | ForEach-Object { "$_" })
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $oldEap
    Pop-Location
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
  }
  return [pscustomobject]@{ Code = $code; Output = $output }
}

function Get-CurrentUserSid { return [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }

<# icacls arguments that leave only SYSTEM, Administrators and the current user on a file. #>
function Get-SecretFileAclArgs([string]$Path) {
  return @($Path, '/inheritance:r', '/grant:r', '*S-1-5-18:F', '/grant:r', '*S-1-5-32-544:F', '/grant:r', ('*' + (Get-CurrentUserSid) + ':F'))
}

<# Removes inherited permissions from a secrets file (.env): only SYSTEM,
   Administrators and the current user (who runs the app) may read it. #>
function Protect-SecretFile([string]$Path, [switch]$DryRun) {
  $icaclsArgs = Get-SecretFileAclArgs $Path
  if ($DryRun) { Write-Dry ("run icacls {0}" -f ($icaclsArgs -join ' ')); return }
  $out = & icacls.exe @icaclsArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "icacls failed on ${Path}: $out" }
}

<# Broad groups (Everyone, Users, Authenticated Users) allowed to read a file. Empty = private. #>
function Get-SecretFileExposure([string]$Path) {
  $broad = @{ 'S-1-1-0' = 'Everyone'; 'S-1-5-32-545' = 'BUILTIN\Users'; 'S-1-5-11' = 'Authenticated Users' }
  $found = @()
  $acl = Get-Acl -LiteralPath $Path
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    $sid = $null
    try { $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { continue }
    if ($broad.ContainsKey($sid) -and ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadData)) {
      $found += $broad[$sid]
    }
  }
  return @($found | Select-Object -Unique)
}

<# Server version from the MySQL/MariaDB greeting packet (no login needed), or $null. #>
function Get-DbServerVersion([string]$TargetHost, [int]$Port, [int]$TimeoutMs = 2000) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $ar = $client.BeginConnect($TargetHost, $Port, $null, $null)
    if (-not $ar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) { return $null }
    $client.EndConnect($ar)
    $stream = $client.GetStream()
    $stream.ReadTimeout = $TimeoutMs
    $buf = New-Object byte[] 256
    $n = $stream.Read($buf, 0, $buf.Length)
    # 4-byte packet header, protocol version 10, then the NUL-terminated version string.
    if ($n -lt 6 -or $buf[4] -ne 10) { return $null }
    $end = [Array]::IndexOf($buf, [byte]0, 5)
    if ($end -lt 0) { return $null }
    return [Text.Encoding]::ASCII.GetString($buf, 5, $end - 5)
  } catch {
    return $null
  } finally {
    $client.Close()
  }
}

<# mysql.exe / mariadb.exe client: -MysqlBin first, then the usual install folders. #>
function Find-MysqlClient([string]$MysqlBin = '') {
  $dirs = @()
  if ($MysqlBin) { $dirs += $MysqlBin }
  foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if (-not $base) { continue }
    $dirs += @(Get-ChildItem -LiteralPath $base -Directory -Filter 'MariaDB*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
    $mysqlBase = Join-Path $base 'MySQL'
    if (Test-Path -LiteralPath $mysqlBase) {
      $dirs += @(Get-ChildItem -LiteralPath $mysqlBase -Directory -Filter 'MySQL Server*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
    }
  }
  $dirs += 'C:\xampp\mysql\bin'
  foreach ($d in $dirs) {
    foreach ($exe in @('mariadb.exe', 'mysql.exe')) {
      $p = Join-Path $d $exe
      if (Test-Path -LiteralPath $p) { return $p }
    }
  }
  return $null
}

<# True when the server accepts this login (runs SELECT 1). The password goes
   through MYSQL_PWD, never the command line. #>
function Test-DbLogin([string]$Client, [string]$TargetHost, [int]$Port, [string]$User, [string]$Password) {
  $hadPwd = Test-Path Env:MYSQL_PWD
  $oldPwd = $env:MYSQL_PWD
  $oldEap = $ErrorActionPreference
  try {
    $env:MYSQL_PWD = $Password
    $ErrorActionPreference = 'Continue'
    $null = & $Client "--host=$TargetHost" "--port=$Port" "--user=$User" '--connect-timeout=3' '--batch' '--skip-column-names' '-e' 'SELECT 1' 2>&1
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  } finally {
    $ErrorActionPreference = $oldEap
    if ($hadPwd) { $env:MYSQL_PWD = $oldPwd } else { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
  }
}

<# Upload folder as the app resolves it: UPLOAD_DIR (relative to apps\web), default apps\web\storage\uploads. #>
function Get-UploadsDir([string]$Root) {
  $webDir = Join-Path $Root 'apps\web'
  $envVals = Read-DotEnv (Join-Path $webDir '.env')
  $dir = [string]$envVals['UPLOAD_DIR']
  if (-not $dir) { $dir = 'storage\uploads' }
  $dir = $dir.Replace('/', '\')
  if (-not [IO.Path]::IsPathRooted($dir)) { $dir = Join-Path $webDir $dir }
  return [IO.Path]::GetFullPath($dir)
}

<# Returns the node.exe path and major version, or $null when Node is missing. #>
function Get-NodeInfo([string]$NodePath = '') {
  $exe = $NodePath
  if (-not $exe) {
    $cmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { return $null }
    $exe = $cmd.Source
  }
  if (-not (Test-Path -LiteralPath $exe)) { return $null }
  $v = (& $exe -v) 2>$null
  if ($v -notmatch '^v(\d+)\.') { return $null }
  return [pscustomobject]@{ Path = $exe; Version = "$v".Trim(); Major = [int]$Matches[1] }
}

<# Runs a program in a folder; throws when it exits non-zero. -Env sets variables for this call only. #>
function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$Exe,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [hashtable]$Env = @{},
    [switch]$DryRun
  )
  $shown = "$Exe $($Arguments -join ' ')"
  if ($DryRun) { Write-Dry "run '$shown' in $WorkingDirectory"; return }
  $saved = @{}
  foreach ($k in $Env.Keys) {
    $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
    [Environment]::SetEnvironmentVariable($k, [string]$Env[$k], 'Process')
  }
  $oldEap = $ErrorActionPreference
  Push-Location -LiteralPath $WorkingDirectory
  try {
    # Native stderr must not become a terminating error; the exit code decides.
    $ErrorActionPreference = 'Continue'
    & $Exe @Arguments
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $oldEap
    Pop-Location
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
  }
  if ($code -ne 0) { throw "'$shown' failed with exit code $code" }
}

<# GET http://127.0.0.1:<port>/api/health. Returns the parsed body (or $null) and the HTTP status. #>
function Get-AppHealth([int]$Port, [int]$TimeoutSec = 5) {
  $url = "http://127.0.0.1:$Port/api/health"
  try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $TimeoutSec
    return [pscustomobject]@{ Status = [int]$r.StatusCode; Body = ($r.Content | ConvertFrom-Json) }
  } catch {
    $resp = $null
    if ($_.Exception.PSObject.Properties['Response']) { $resp = $_.Exception.Response }
    if ($resp) {
      $body = $null
      try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
        $body = $reader.ReadToEnd() | ConvertFrom-Json
      } catch { $body = $null }
      return [pscustomobject]@{ Status = [int]$resp.StatusCode; Body = $body }
    }
    return [pscustomobject]@{ Status = 0; Body = $null }
  }
}

function Get-MaintenanceLockPath([string]$Root) { return (Join-Path $Root 'logs\maintenance.lock') }

<# node.exe processes started by start.ps1 for this installation (serve.mjs in this repo). #>
function Get-ServerProcesses([string]$Root) {
  $serve = (Join-Path $Root 'scripts\deploy\serve.mjs')
  $all = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue)
  return @($all | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($serve, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
}

<# PORT / BIND_ADDRESS from apps\web\.env, with defaults. #>
function Get-ServerSettings([string]$Root) {
  $envVals = Read-DotEnv (Join-Path $Root 'apps\web\.env')
  $port = 3000
  if ($envVals.Contains('PORT') -and $envVals['PORT'] -match '^\d+$') { $port = [int]$envVals['PORT'] }
  $bind = '0.0.0.0'
  if ($envVals.Contains('BIND_ADDRESS') -and $envVals['BIND_ADDRESS']) { $bind = $envVals['BIND_ADDRESS'] }
  return [pscustomobject]@{ Port = $port; BindAddress = $bind }
}

# Code folders replaced from a release zip. Data (apps\web\.env, apps\web\storage,
# logs, backups) is never inside them.
$script:ReleaseZipFolders = @('apps\web\src', 'apps\web\prisma', 'apps\web\public', 'apps\print-bridge\src', 'apps\print-bridge\scripts', 'packages', 'scripts', 'docs')

<# Replaces the code folders and top-level files of <Root> with those of a release zip. Never touches .env, storage, logs. #>
function Copy-ReleaseZip([string]$Zip, [string]$Root) {
  $stage = Join-Path ([IO.Path]::GetTempPath()) ('momobucks-update-' + [Guid]::NewGuid().ToString('N'))
  try {
    Expand-Archive -LiteralPath $Zip -DestinationPath $stage -Force
    $src = $stage
    $top = @(Get-ChildItem -LiteralPath $stage)
    if ($top.Count -eq 1 -and $top[0].PSIsContainer) { $src = $top[0].FullName }
    $pkg = Join-Path $src 'package.json'
    if (-not (Test-Path -LiteralPath $pkg) -or -not (Test-Path -LiteralPath (Join-Path $src 'apps\web\package.json'))) {
      throw 'This zip is not a Momobucks release (package.json / apps\web\package.json missing).'
    }
    if ((Get-Content -LiteralPath $pkg -Raw | ConvertFrom-Json).name -ne 'momobucks-pos') { throw 'This zip is not a Momobucks release (wrong package name).' }
    foreach ($bad in @('apps\web\.env', 'apps\web\storage')) {
      if (Test-Path -LiteralPath (Join-Path $src $bad)) { throw "The zip contains $bad - refusing to overwrite your data. Use an official release zip." }
    }
    foreach ($f in $script:ReleaseZipFolders) {
      $from = Join-Path $src $f
      if (-not (Test-Path -LiteralPath $from)) { continue }
      $to = Join-Path $Root $f
      if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Recurse -Force }
      New-Item -ItemType Directory -Path (Split-Path $to -Parent) -Force | Out-Null
      Copy-Item -LiteralPath $from -Destination $to -Recurse -Force
    }
    # Top-level files of the repo and of each app (package.json, lock file, configs), never .env*.
    foreach ($dir in @('', 'apps\web', 'apps\print-bridge')) {
      $fromDir = $src
      if ($dir) { $fromDir = Join-Path $src $dir }
      if (-not (Test-Path -LiteralPath $fromDir)) { continue }
      foreach ($file in Get-ChildItem -LiteralPath $fromDir -File) {
        if ($file.Name -like '.env*' -and $file.Name -notlike '*.example') { continue }
        $toDir = $Root
        if ($dir) { $toDir = Join-Path $Root $dir }
        Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $toDir $file.Name) -Force
      }
    }
  } finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
  }
}
