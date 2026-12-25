<#
.SYNOPSIS
  Checks that this PC is ready to run Momobucks safely, without changing
  anything: Node.js; apps\web\.env completeness and that only SYSTEM,
  Administrators and the owner can read it; the database account; live logins
  (root without a password and the app user with a wrong password must both be
  refused, which also detects skip-grant-tables); the server type and version;
  my.ini (skip-grant-tables, bind-address); ports; firewall advice.

.DESCRIPTION
  Prints one line per check: [OK], [WARN] (works, but should be fixed) or
  [FAIL] (must be fixed before going live). Exit code 1 when any check fails.
  Read-only; -DryRun / -WhatIf are accepted and change nothing either.
  Windows PowerShell 5.1 compatible; no administrator rights needed.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\preflight.ps1
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$RepoRoot = '',
  [string]$EnvFile = '',
  # MariaDB/MySQL option files to inspect. Default: the usual places of
  # MariaDB (C:\Program Files\MariaDB *\data\my.ini), XAMPP and MySQL.
  [string[]]$MyIni = @(),
  # Folder with mariadb.exe / mysql.exe for the live login checks. Default: searched.
  [string]$MysqlBin = '',
  [switch]$SkipLiveLogin,
  [switch]$SkipPortChecks,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$root = Resolve-RepoRoot $RepoRoot
if (-not $EnvFile) { $EnvFile = Join-Path $root 'apps\web\.env' }
if ($MyIni.Count -eq 0) {
  $MyIni = @()
  foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($base) { $MyIni += @(Get-ChildItem -LiteralPath $base -Directory -Filter 'MariaDB*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'data\my.ini' }) }
  }
  $MyIni += @('C:\xampp\mysql\bin\my.ini', 'C:\ProgramData\MySQL\MySQL Server 8.4\my.ini', 'C:\ProgramData\MySQL\MySQL Server 8.0\my.ini')
}
$fails = 0
$warns = 0
function Fail([string]$t) { $script:fails++; Write-Bad $t }
function Warn([string]$t) { $script:warns++; Write-Warn $t }

Write-Step 'Node.js'
$node = Get-NodeInfo
if (-not $node) { Fail 'Node.js not found. Install Node.js 22 LTS from https://nodejs.org and open a new PowerShell window.' }
elseif ($node.Major -lt 22) { Fail "Node.js $($node.Version) is too old. Install Node.js 22 LTS." }
elseif ($node.Major -gt 22) { Warn "Node.js $($node.Version): Momobucks is tested on Node.js 22 LTS." }
else { Write-Ok "Node.js $($node.Version) ($($node.Path))" }

Write-Step "Settings file ($EnvFile)"
$envVals = Read-DotEnv $EnvFile
$db = $null
$dbPassword = ''
if (-not (Test-Path -LiteralPath $EnvFile)) {
  Fail 'apps\web\.env is missing. Run scripts\deploy\install.ps1 (it creates it).'
} else {
  $exposed = @(Get-SecretFileExposure $EnvFile)
  if ($exposed.Count -gt 0) {
    Fail ("{0} can read .env (database password, AUTH_SECRET). Fix, as the owner: icacls ""{1}"" /inheritance:r /grant:r *S-1-5-18:F /grant:r *S-1-5-32-544:F /grant:r ""*{2}:F""" -f ($exposed -join ', '), $EnvFile, (Get-CurrentUserSid))
  } else { Write-Ok '.env is not readable by Users / Everyone / Authenticated Users.' }
  if (-not $envVals['DATABASE_URL']) { Fail 'DATABASE_URL is empty.' }
  else {
    try {
      $db = Get-DbInfo $envVals['DATABASE_URL']
      $ui = ([Uri]$envVals['DATABASE_URL']).UserInfo.Split(':', 2)
      if ($ui.Count -gt 1) { $dbPassword = [Uri]::UnescapeDataString($ui[1]) }
      Write-Ok ("DATABASE_URL: {0}" -f (Hide-DbPassword $envVals['DATABASE_URL']))
    } catch { Fail "DATABASE_URL: $($_.Exception.Message)" }
  }
  $secret = [string]$envVals['AUTH_SECRET']
  if (-not $secret) { Fail 'AUTH_SECRET is empty. Generate one: npx auth secret (in apps\web), or re-run install.ps1.' }
  elseif ($secret.Length -lt 32) { Fail 'AUTH_SECRET is too short (use 32+ random bytes).' }
  else { Write-Ok 'AUTH_SECRET is set.' }
  if ($envVals['AUTH_URL']) {
    if ($envVals['AUTH_URL'] -notmatch '^https://') { Warn "AUTH_URL is $($envVals['AUTH_URL']): set it only for an https address behind a reverse proxy." }
    else { Write-Ok "AUTH_URL: $($envVals['AUTH_URL']) (rebuild after changing it: the security headers are fixed at build time)" }
  }
  if ($envVals['TRUST_PROXY'] -eq 'true') { Warn 'TRUST_PROXY=true: correct ONLY behind one reverse proxy that overwrites X-Forwarded-For.' }
  $bindAddr = [string]$envVals['BIND_ADDRESS']
  if ($bindAddr -and $bindAddr -ne '0.0.0.0' -and $bindAddr -ne '127.0.0.1') { Fail "BIND_ADDRESS=$($bindAddr): only 0.0.0.0 (shop network) or 127.0.0.1 (this PC only) are supported." }
  foreach ($k in @('INITIAL_ADMIN_PASSWORD', 'INITIAL_ADMIN_USERNAME')) {
    if ($envVals[$k]) { Warn "$k is stored in .env. Remove it: it is only needed once, during install." }
  }
  if ($envVals['DATABASE_URL_TEST'] -or $envVals['SHADOW_DATABASE_URL']) { Warn 'DATABASE_URL_TEST / SHADOW_DATABASE_URL are development settings; remove them on the shop PC.' }
}

Write-Step 'Database account'
if ($db) {
  if ($db.User -eq 'root' -and -not $db.HasPassword) { Fail 'The app connects as root WITHOUT a password. Create the momobucks user (docs/DEPLOYMENT.md, "Secure database setup").' }
  elseif ($db.User -eq 'root') { Warn 'The app connects as root. Use a dedicated momobucks user with only the rights it needs.' }
  elseif (-not $db.HasPassword) { Fail "Database user '$($db.User)' has no password in DATABASE_URL." }
  else { Write-Ok "Dedicated user '$($db.User)' with a password, database '$($db.Database)'." }
  if ($db.Host -ne '127.0.0.1' -and $db.Host -ne 'localhost') { Warn "Database host is $($db.Host): make sure that connection is on a trusted network." }
  if (Test-TcpPort $db.Host $db.Port 2000) {
    Write-Ok "The database answers on $($db.Host):$($db.Port)."
    $version = Get-DbServerVersion $db.Host $db.Port
    if ($version -match 'MariaDB') { Write-Note "Server: MariaDB $($version -replace '-MariaDB.*$', '' -replace '^5\.5\.5-', '') (the tested database)." }
    elseif ($version) { Write-Note "Server: MySQL $version (untested alternative: see docs/DEPLOYMENT.md)." }
    if (-not $SkipLiveLogin) {
      $client = Find-MysqlClient $MysqlBin
      if (-not $client) {
        Warn 'No mariadb.exe / mysql.exe found: the live login checks were skipped (pass -MysqlBin <folder>).'
      } else {
        # A server with skip-grant-tables (or a root without password) accepts these logins.
        if (Test-DbLogin $client $db.Host $db.Port 'root' '') { Fail "The database accepts 'root' with NO password (or runs with skip-grant-tables). Set a root password and remove skip-grant-tables (docs/DEPLOYMENT.md, Secure database setup)." }
        else { Write-Ok "The database refuses 'root' without a password." }
        $wrong = 'wrong-' + [Guid]::NewGuid().ToString('N')
        if (Test-DbLogin $client $db.Host $db.Port $db.User $wrong) { Fail "The database accepts '$($db.User)' with a WRONG password: it runs with skip-grant-tables. Remove that line from my.ini and restart it." }
        else { Write-Ok "The database refuses '$($db.User)' with a wrong password." }
        if ($db.HasPassword -and $db.User -ne 'root') {
          if (Test-DbLogin $client $db.Host $db.Port $db.User $dbPassword) { Write-Ok "'$($db.User)' can sign in with the password from .env." }
          else { Fail "'$($db.User)' cannot sign in with the password in .env (wrong password, or the user was not created; docs/INSTALLATION.md step 3)." }
        }
      }
    }
  }
  else { Fail "Nothing answers on $($db.Host):$($db.Port). Start the database (Services: MariaDB, or the XAMPP Control Panel)." }
}

Write-Step 'MariaDB / MySQL settings (my.ini)'
$foundIni = $false
foreach ($ini in $MyIni) {
  if (-not (Test-Path -LiteralPath $ini)) { continue }
  $foundIni = $true
  $lines = @(Get-Content -LiteralPath $ini)
  $skip = @($lines | Where-Object { $_ -match '^\s*skip[-_]grant[-_]tables\b' })
  if ($skip.Count -gt 0) { Fail "$ini contains 'skip-grant-tables': ANYONE can read and change every database. Remove the line and restart the database." }
  else { Write-Ok "$ini has no skip-grant-tables." }
  $bind = @($lines | Where-Object { $_ -match '^\s*bind[-_]address\s*=\s*(\S+)' } | ForEach-Object { ($_ -split '=', 2)[1].Trim() })
  if ($bind.Count -eq 0) { Warn "$ini has no bind-address: the database listens on every network card. Add bind-address=127.0.0.1 under [mysqld] unless another PC needs it." }
  elseif ($bind[-1] -ne '127.0.0.1' -and $bind[-1] -ne 'localhost') { Warn "$ini binds the database to $($bind[-1]). Use 127.0.0.1 unless another PC needs it." }
  else { Write-Ok "$ini binds the database to $($bind[-1])." }
}
if (-not $foundIni) { Warn 'No my.ini found in the usual places, so skip-grant-tables and bind-address were not checked in the file (pass -MyIni <path>).' }

if (-not $SkipPortChecks) {
  Write-Step 'Ports'
  $port = (Get-ServerSettings $root).Port
  $appPids = @(Get-ListeningPids $port)
  if ($appPids.Count -eq 0) { Write-Ok "Port $port is free for the app." }
  else {
    $h = Get-AppHealth $port 3
    if ($h.Status -eq 200 -or $h.Status -eq 503) { Write-Ok "Port $($port): Momobucks is already running there." }
    else { Fail "Port $port is used by another program (process $($appPids -join ', ')). Close it or change PORT in apps\web\.env." }
  }
  $bridgePids = @(Get-ListeningPids 17777)
  if ($bridgePids.Count -eq 0) { Write-Note 'Port 17777 (print bridge) is free: the bridge is not running yet.' }
  else { Write-Ok 'Port 17777 is in use (normally the print bridge).' }
}

Write-Step 'Firewall (information only, nothing is changed)'
$bindAddr = (Get-ServerSettings $root).BindAddress
if ($bindAddr -eq '127.0.0.1') {
  Write-Note 'The app listens on this PC only (BIND_ADDRESS=127.0.0.1): no firewall rule needed.'
} else {
  Write-Note 'Tablets / other PCs need an inbound rule for the app port on the PRIVATE network profile only.'
  Write-Note 'An administrator can add it once (see docs/INSTALLATION.md, "Tablets and other PCs"):'
  Write-Note ("  New-NetFirewallRule -DisplayName 'Momobucks POS' -Direction Inbound -Protocol TCP -LocalPort {0} -Profile Private -Action Allow" -f (Get-ServerSettings $root).Port)
  Write-Note 'Never open 3306 (MySQL) or 17777 (print bridge) in the firewall.'
}

Write-Host ''
if ($fails -gt 0) { Write-Bad "$fails check(s) failed, $warns warning(s). Fix the [FAIL] lines before going live."; exit 1 }
Write-Ok "All checks passed ($warns warning(s))."
exit 0
