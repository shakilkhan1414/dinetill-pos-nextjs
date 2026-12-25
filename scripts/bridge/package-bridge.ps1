<#
.SYNOPSIS
  Builds the print bridge and packs it into dist-bridge\momobucks-print-bridge.zip:
  a self-contained folder (compiled bridge + production node_modules + the
  Windows helper scripts) plus install-bridge.ps1, ready to copy to a till PC.

.DESCRIPTION
  1. npm run build -w apps/print-bridge   (skip with -SkipBuild)
  2. node scripts\bridge\stage-bridge.mjs (copies dist, scripts, package.json,
     README and only the production dependencies - no network needed)
  3. Zip -> <OutDir>\momobucks-print-bridge.zip
       print-bridge\...          the bridge
       install-bridge.ps1        the installer (run it from the unzipped folder)
       INSTALL.txt               two-line instructions
  The target PC needs Node.js 22 LTS. Writes only inside -OutDir (default
  <repo>\dist-bridge, git-ignored). -DryRun / -WhatIf print the steps only.
  Windows PowerShell 5.1 compatible; no administrator rights needed.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bridge\package-bridge.ps1
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$OutDir = '',
  [string]$RepoRoot = '',
  [switch]$SkipBuild,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'deploy\common.ps1')
$dry = $DryRun.IsPresent -or [bool]$WhatIfPreference

try {
  $root = Resolve-RepoRoot $RepoRoot
  if (-not $OutDir) { $OutDir = Join-Path $root 'dist-bridge' }
  if (-not [IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path (Get-Location).Path $OutDir }
  $zip = Join-Path $OutDir 'momobucks-print-bridge.zip'
  $stage = Join-Path $OutDir 'stage'
  $bridgeStage = Join-Path $stage 'print-bridge'

  Write-Step 'Build the print bridge'
  if ($SkipBuild) { Write-Note 'Skipped (-SkipBuild).' }
  else { Invoke-Checked -Exe 'npm' -Arguments @('run', 'build', '-w', 'apps/print-bridge') -WorkingDirectory $root -DryRun:$dry }

  Write-Step "Stage files in $stage"
  if ($dry) {
    Write-Dry "empty $stage, run node scripts\bridge\stage-bridge.mjs --out $bridgeStage and add install-bridge.ps1"
    Write-Dry "write $zip"
    exit 0
  }
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
  New-Item -ItemType Directory -Path $stage -Force | Out-Null
  Invoke-Checked -Exe 'node' -Arguments @((Join-Path $PSScriptRoot 'stage-bridge.mjs'), '--root', $root, '--app', 'apps/print-bridge', '--out', $bridgeStage) -WorkingDirectory $root
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-bridge.ps1') -Destination (Join-Path $stage 'install-bridge.ps1')
  $version = (Get-Content -LiteralPath (Join-Path $bridgeStage 'package.json') -Raw | ConvertFrom-Json).version
  $readme = @(
    "Momobucks Print Bridge $version",
    '',
    '1. Install Node.js 22 LTS (https://nodejs.org) if this PC does not have it.',
    '2. Unzip this file, right-click Start > "Windows PowerShell (Admin)", go to the unzipped folder and run:',
    '     powershell -NoProfile -ExecutionPolicy Bypass -File .\install-bridge.ps1 -User <the Windows account that uses the POS>',
    '   (Full guide: docs/INSTALLATION.md, step 8.)'
  )
  Set-Content -LiteralPath (Join-Path $stage 'INSTALL.txt') -Value $readme -Encoding UTF8

  Write-Step "Write $zip"
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  # Entries are added one by one with forward slashes: PowerShell 5.1's
  # Compress-Archive and ZipFile.CreateFromDirectory write backslashes into
  # entry names, which some unzip tools reject.
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $stageFull = (Resolve-Path -LiteralPath $stage).Path.TrimEnd('\')
  $stream = [IO.File]::Open($zip, [IO.FileMode]::CreateNew)
  try {
    $archive = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
      foreach ($file in (Get-ChildItem -LiteralPath $stageFull -Recurse -File | Sort-Object FullName)) {
        $entryName = $file.FullName.Substring($stageFull.Length + 1).Replace('\', '/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $entryName, [IO.Compression.CompressionLevel]::Optimal)
      }
    } finally { $archive.Dispose() }
  } finally { $stream.Dispose() }
  Remove-Item -LiteralPath $stage -Recurse -Force
  Write-Ok ("Created {0} (print bridge {1}, {2:N1} MB)" -f $zip, $version, ((Get-Item -LiteralPath $zip).Length / 1MB))
  exit 0
} catch {
  Write-Bad $_.Exception.Message
  exit 1
}
