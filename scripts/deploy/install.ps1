<#
.SYNOPSIS
  Guided first installation of Momobucks POS on the shop PC. Walks through a
  checklist and stops at the first problem with a plain-language message.

.DESCRIPTION
  Steps (each is printed as it runs):
    1. Node.js 22 is installed.
    2. apps\web\.env exists - if not, it is created from
       apps\web\.env.production.example with your database connection and a
       freshly generated AUTH_SECRET. An existing .env is never overwritten.
    3. The database account is not root-without-password and the database (MariaDB) answers.
    4. preflight.ps1 checks (warnings are shown, failures stop the install).
    5. npm ci                      (installs the exact package versions)
    6. npm run db:deploy           (prisma migrate deploy: creates/updates tables)
    7. npm run db:seed:prod        (roles, permissions, settings and your owner account)
    8. npm run build               (production build)
  The owner password you type is passed to step 7 only for that run; it is
  never written to disk. You must change it at the first sign-in.

  Safe to run again: every step is repeatable, and the seed never overwrites
  data you have changed. -DryRun / -WhatIf print every step without changing
  anything. Run in a normal (not administrator) PowerShell window.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install.ps1 -DryRun -DatabaseUrl "mysql://momobucks:<password>@127.0.0.1:3306/momobucks" -AdminUsername owner
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  # mysql://user:password@127.0.0.1:3306/momobucks - asked for when empty and .env does not exist yet.
  [string]$DatabaseUrl = '',
  # The first owner (Super Admin) account. Asked for when empty.
  [string]$AdminUsername = '',
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [string]$RepoRoot = '',
  [switch]$SkipNpmCi,
  [switch]$SkipBuild,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference
$step = ''

function Read-Plain([string]$Prompt, [string]$Default = '') {
  $label = $Prompt
  if ($Default) { $label = "$Prompt [$Default]" }
  $v = Read-Host $label
  if (-not $v) { return $Default }
  return $v.Trim()
}

function Read-Secret([string]$Prompt) {
  $s = Read-Host $Prompt -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

try {
  $root = Resolve-RepoRoot $RepoRoot
  $webDir = Join-Path $root 'apps\web'
  $envFile = Join-Path $webDir '.env'
  $template = Join-Path $webDir '.env.production.example'
  if ($dry) { Write-Host 'DRY RUN: nothing will be installed, created or changed.' -ForegroundColor Magenta }
  Write-Host "Momobucks POS installation in $root"

  # 1 ------------------------------------------------------------------
  $step = 'Node.js check'
  Write-Step '1/8 Node.js 22'
  $node = Get-NodeInfo
  if (-not $node) { throw 'Node.js was not found. Install Node.js 22 LTS from https://nodejs.org (tick "Add to PATH"), then open a NEW PowerShell window and run this again.' }
  if ($node.Major -lt 22) { throw "Node.js $($node.Version) is too old. Install Node.js 22 LTS from https://nodejs.org." }
  if ($node.Major -gt 22) { Write-Warn "Node.js $($node.Version): Momobucks is tested on Node.js 22 LTS." } else { Write-Ok "Node.js $($node.Version)" }
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'npm was not found. Reinstall Node.js 22 LTS (npm comes with it).' }
  if (-not (Test-Path -LiteralPath (Join-Path $root 'package.json'))) { throw "$root does not look like the Momobucks folder (package.json missing)." }

  # 2 ------------------------------------------------------------------
  $step = 'settings file'
  Write-Step '2/8 Settings file apps\web\.env'
  if (Test-Path -LiteralPath $envFile) {
    Write-Ok '.env already exists: keeping it unchanged.'
    $envVals = Read-DotEnv $envFile
    $DatabaseUrl = [string]$envVals['DATABASE_URL']
    if (-not $envVals['AUTH_SECRET']) { throw "AUTH_SECRET in $envFile is empty. Generate one (npx auth secret in apps\web) or delete .env and run install.ps1 again." }
    if (-not $DatabaseUrl) { throw "DATABASE_URL in $envFile is empty." }
    # Re-applied on every run: only SYSTEM, Administrators and this account may read it.
    Protect-SecretFile $envFile -DryRun:$dry
    if (-not $dry) { Write-Ok '.env is readable only by SYSTEM, Administrators and you.' }
  } else {
    if (-not (Test-Path -LiteralPath $template)) { throw "Template not found: $template" }
    if (-not $DatabaseUrl) {
      if ($dry) { throw 'DRY RUN needs -DatabaseUrl when apps\web\.env does not exist yet.' }
      Write-Host '  Enter the database account you created (docs/INSTALLATION.md, step 3).'
      $dbHost = Read-Plain '  Database server' '127.0.0.1'
      $dbPort = Read-Plain '  Port' '3306'
      $dbName = Read-Plain '  Database name' 'momobucks'
      $dbUser = Read-Plain '  Database user' 'momobucks'
      $dbPass = Read-Secret '  Database password (not shown)'
      $DatabaseUrl = 'mysql://{0}:{1}@{2}:{3}/{4}' -f [Uri]::EscapeDataString($dbUser), [Uri]::EscapeDataString($dbPass), $dbHost, $dbPort, [Uri]::EscapeDataString($dbName) # check-secrets: ignore-line (built at run time, never stored)
    }
    $null = Get-DbInfo $DatabaseUrl  # validates the format
    if ($dry) {
      Write-Dry ("create $envFile from the template with DATABASE_URL={0}, a new AUTH_SECRET and PORT={1}" -f (Hide-DbPassword $DatabaseUrl), $Port)
      Protect-SecretFile $envFile -DryRun
    } else {
      Write-ProductionEnv -Template $template -Target $envFile -DatabaseUrl $DatabaseUrl -Port $Port
      Write-Ok "Created $envFile, readable only by SYSTEM, Administrators and you (it holds the database password and AUTH_SECRET)."
    }
  }

  # 3 ------------------------------------------------------------------
  $step = 'database check'
  Write-Step '3/8 Database'
  $db = Get-DbInfo $DatabaseUrl
  if ($db.User -eq 'root' -and -not $db.HasPassword) {
    throw 'The database account is root WITHOUT a password. That lets anyone change your data. Create the momobucks user with a password (docs/INSTALLATION.md, step 3) and put it in apps\web\.env.'
  }
  if (-not $db.HasPassword) { throw "Database user '$($db.User)' has no password. Give it one (docs/INSTALLATION.md, step 3)." }
  if ($db.User -eq 'root') { Write-Warn 'Connecting as root. A dedicated momobucks user is safer (docs/DEPLOYMENT.md).' }
  if (Test-TcpPort $db.Host $db.Port 3000) { Write-Ok "The database answers on $($db.Host):$($db.Port)." }
  elseif ($dry) { Write-Warn "The database does not answer on $($db.Host):$($db.Port) (a real install would stop here)." }
  else { throw "The database does not answer on $($db.Host):$($db.Port). Start it (Services: MariaDB, or XAMPP Control Panel > MySQL > Start) and run install.ps1 again." }

  # 4 ------------------------------------------------------------------
  $step = 'preflight'
  Write-Step '4/8 Safety checks (preflight.ps1)'
  if ($dry) {
    Write-Dry "run $(Join-Path $PSScriptRoot 'preflight.ps1') -RepoRoot $root"
  } else {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'preflight.ps1') -RepoRoot $root -SkipPortChecks
    if ($LASTEXITCODE -ne 0) { throw 'Preflight found problems (the [FAIL] lines above). Fix them and run install.ps1 again.' }
  }

  # 5 ------------------------------------------------------------------
  $step = 'npm ci'
  Write-Step '5/8 Install packages (npm ci) - takes a few minutes'
  if ($SkipNpmCi) { Write-Note 'Skipped (-SkipNpmCi).' }
  else { Invoke-Checked -Exe 'npm' -Arguments @('ci') -WorkingDirectory $root -DryRun:$dry }

  # 6 ------------------------------------------------------------------
  $step = 'database migrations'
  Write-Step '6/8 Create / update the database tables (prisma migrate deploy)'
  Invoke-Checked -Exe 'npm' -Arguments @('run', 'db:deploy') -WorkingDirectory $root -DryRun:$dry

  # 7 ------------------------------------------------------------------
  $step = 'production seed'
  Write-Step '7/8 Roles, permissions, settings and the owner account (db:seed:prod)'
  if ($dry) {
    Write-Dry "run 'npm run db:seed:prod -w apps/web'; only if no owner account exists yet, ask for the owner username and password and run it again with INITIAL_ADMIN_USERNAME / INITIAL_ADMIN_PASSWORD (in memory only)"
  } else {
    # First without owner credentials: when an owner already exists (a re-run)
    # the seed finishes and nothing is asked.
    $first = Invoke-Captured -Exe 'npm' -Arguments @('run', 'db:seed:prod', '-w', 'apps/web') -WorkingDirectory $root -Env @{
      NODE_ENV = 'production'; INITIAL_ADMIN_USERNAME = ''; INITIAL_ADMIN_PASSWORD = ''
    }
    if ($first.Code -eq 0) {
      Write-Ok 'An owner account already exists: no new account was created.'
    } elseif (($first.Output -join "`n") -notmatch 'INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD must be set') {
      $first.Output | ForEach-Object { Write-Host "  $_" }
      throw 'db:seed:prod failed (see the lines above).'
    } else {
      if (-not $AdminUsername) { $AdminUsername = Read-Plain '  Owner username to create' 'owner' }
      $AdminUsername = $AdminUsername.Trim().ToLowerInvariant()
      if ($AdminUsername -notmatch '^[a-z0-9._-]{3,32}$') { throw "Username '$AdminUsername' is not allowed: use 3-32 characters a-z, 0-9, dot, dash or underscore." }
      Write-Host '  Choose a TEMPORARY owner password: at least 8 characters (at most 72 bytes).'
      Write-Host '  You will be asked to change it the first time you sign in.'
      $adminPassword = ''
      while ($true) {
        $p1 = Read-Secret '  Owner password (not shown)'
        $p2 = Read-Secret '  Type it again'
        if ($p1 -ne $p2) { Write-Warn 'The two passwords differ. Try again.'; continue }
        $problem = Test-OwnerPassword $p1
        if ($problem) { Write-Warn "$problem Try again."; continue }
        $adminPassword = $p1
        break
      }
      Invoke-Checked -Exe 'npm' -Arguments @('run', 'db:seed:prod', '-w', 'apps/web') -WorkingDirectory $root -Env @{
        NODE_ENV               = 'production'
        INITIAL_ADMIN_USERNAME = $AdminUsername
        INITIAL_ADMIN_PASSWORD = $adminPassword # check-secrets: ignore-line (built at run time, never stored)
      }
      $adminPassword = ''
      Write-Ok "Owner account '$AdminUsername' is ready."
    }
  }

  # 8 ------------------------------------------------------------------
  $step = 'build'
  Write-Step '8/8 Production build (npm run build) - takes a few minutes'
  if ($SkipBuild) { Write-Note 'Skipped (-SkipBuild).' }
  else { Invoke-Checked -Exe 'npm' -Arguments @('run', 'build') -WorkingDirectory $root -DryRun:$dry }

  Write-Host ''
  if ($dry) { Write-Host 'DRY RUN finished: nothing was changed.' -ForegroundColor Magenta; exit 0 }
  Write-Host 'Installation finished.' -ForegroundColor Green
  Write-Host 'Next steps (docs/INSTALLATION.md, from step 6):'
  Write-Host '  1. Start the app:            powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1'
  Write-Host "  2. Open http://localhost:$((Get-ServerSettings $root).Port) and sign in as '$AdminUsername'; choose your own password."
  Write-Host '  3. Start automatically:      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install-service-task.ps1'
  Write-Host '  4. Set up the printer bridge and the daily backup.'
  exit 0
} catch {
  Write-Host ''
  Write-Bad "Installation stopped at step: $step"
  Write-Bad $_.Exception.Message
  Write-Host '  Nothing after this step was done. Fix the problem and run install.ps1 again (it is safe to repeat).'
  Write-Host '  More help: docs/TROUBLESHOOTING.md'
  exit 1
}
