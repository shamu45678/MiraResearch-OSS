param(
  [string] $EnvId = '',
  [string] $OutputDir = ''
)

$ErrorActionPreference = 'Stop'

if (-not $EnvId) {
  throw 'Pass your own CloudBase environment ID with -EnvId. Do not commit production identifiers.'
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ManifestPath = Join-Path $Root 'miniprogram\images\journals\manifest.json'
$OriginalDir = Join-Path $Root 'scripts\out\journal-covers'
$MiniDir = Join-Path $Root 'scripts\out\journal-covers-mini'
$OutputDir = if ($OutputDir) {
  [System.IO.Path]::GetFullPath((Join-Path $Root $OutputDir))
} else {
  Join-Path $Root 'scripts\out\journal-covers-cloud-recovery-20260710'
}
$ReportPath = Join-Path $Root 'scripts\out\cloud-cover-recovery-report-20260710.json'

if (-not $OutputDir.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Output directory escaped workspace: $OutputDir"
}

function Get-CoverKeys([string] $Directory) {
  $set = @{}
  if (Test-Path -LiteralPath $Directory) {
    Get-ChildItem -LiteralPath $Directory -File | ForEach-Object {
      if ($_.BaseName -match '^\d{4}-\d{3}[\dXx]$') {
        $set[$_.BaseName.ToUpperInvariant()] = $true
      }
    }
  }
  return $set
}

function Get-WorkspaceRelativePath([string] $Path) {
  $full = [System.IO.Path]::GetFullPath($Path)
  if (-not $full.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Path escaped workspace: $full"
  }
  return $full.Substring($Root.Length).TrimStart('\').Replace('\', '/')
}

$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $ManifestPath | ConvertFrom-Json
$original = Get-CoverKeys $OriginalDir
$mini = Get-CoverKeys $MiniDir
$targets = @()

foreach ($item in $manifest.journals) {
  $issn = [string] $item.issn
  if (-not $issn) { continue }
  $key = $issn.ToUpperInvariant()
  $localFile = [string] $item.local_file
  $recordedExists = $localFile -and (Test-Path -LiteralPath (Join-Path $Root $localFile))
  if ($recordedExists -or $original.ContainsKey($key) -or $mini.ContainsKey($key)) { continue }
  $targets += [pscustomobject]@{
    issn = $issn
    title = [string] $item.title
    cloud_path = "images/journals/$issn.jpg"
  }
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$npm = Get-Command npm.cmd -ErrorAction Stop
$results = @()

for ($index = 0; $index -lt $targets.Count; $index++) {
  $target = $targets[$index]
  $destination = Join-Path $OutputDir ($target.issn + '.jpg')
  Write-Host ("[{0}/{1}] {2} {3}" -f ($index + 1), $targets.Count, $target.issn, $target.title)

  if (-not (Test-Path -LiteralPath $destination)) {
    & $npm.Source exec --package '@cloudbase/cli@latest' -- tcb storage download $target.cloud_path $destination -e $EnvId
    $exitCode = $LASTEXITCODE
  } else {
    $exitCode = 0
  }

  $exists = Test-Path -LiteralPath $destination
  $bytes = if ($exists) { (Get-Item -LiteralPath $destination).Length } else { 0 }
  $dimensions = ''
  if ($exists) {
    try {
      $dimensions = (& magick identify -format '%wx%h' $destination 2>$null)
    } catch {
      $dimensions = ''
    }
  }
  $ok = $exitCode -eq 0 -and $exists -and $bytes -gt 0 -and $dimensions
  $results += [pscustomobject]@{
    issn = $target.issn
    title = $target.title
    cloud_path = $target.cloud_path
    local_file = if ($exists) { Get-WorkspaceRelativePath $destination } else { '' }
    ok = [bool] $ok
    exit_code = $exitCode
    bytes = $bytes
    dimensions = [string] $dimensions
  }
}

$report = [ordered]@{
  generated_at = (Get-Date).ToUniversalTime().ToString('o')
  env_id = $EnvId
  target_count = $targets.Count
  recovered = @($results | Where-Object { $_.ok }).Count
  failed = @($results | Where-Object { -not $_.ok }).Count
  output_dir = Get-WorkspaceRelativePath $OutputDir
  results = $results
}
$report | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 -LiteralPath $ReportPath
$report | ConvertTo-Json -Depth 4

if ($report.failed -gt 0) { exit 1 }
