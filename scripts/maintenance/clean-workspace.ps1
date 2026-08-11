[CmdletBinding(SupportsShouldProcess)]
param(
  [switch]$IncludeDependencies
)

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
$repoPrefix = "$repoRoot\"

function Get-TargetStats {
  param([Parameter(Mandatory)][string]$LiteralPath)

  if (Test-Path -LiteralPath $LiteralPath -PathType Leaf) {
    $file = Get-Item -LiteralPath $LiteralPath -Force
    return [pscustomobject]@{ Files = 1; Bytes = $file.Length }
  }

  $measure = Get-ChildItem -LiteralPath $LiteralPath -Force -Recurse -File -ErrorAction SilentlyContinue |
    Measure-Object -Property Length -Sum
  $bytes = if ($null -eq $measure.Sum) { 0L } else { [long]$measure.Sum }
  return [pscustomobject]@{ Files = $measure.Count; Bytes = $bytes }
}

$relativeTargets = @(
  '.playwright-mcp',
  'web\dist',
  'web\.preview.stderr.log',
  'web\.preview.stdout.log',
  'desktop\dist',
  'desktop\web',
  'desktop\.web-archive.tar',
  'scripts\out\chrome-profile-wiley-assisted',
  'scripts\out\conference-venues-smoke'
)

if ($IncludeDependencies) {
  $relativeTargets += @(
    'node_modules',
    'miniprogram_npm',
    'web\node_modules',
    'desktop\node_modules',
    'cloudfunctions\citationEngine\node_modules',
    'cloudfunctions\journalQuery\node_modules',
    'cloudfunctions\userData\node_modules'
  )
}

$removedFiles = 0L
$removedBytes = 0L
$removedTargets = 0

foreach ($relativePath in $relativeTargets) {
  $target = [IO.Path]::GetFullPath((Join-Path $repoRoot $relativePath))
  if (-not $target.StartsWith($repoPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to clean a path outside the repository: $target"
  }
  if (-not (Test-Path -LiteralPath $target)) {
    continue
  }

  $stats = Get-TargetStats -LiteralPath $target
  if ($PSCmdlet.ShouldProcess($target, 'Remove reproducible workspace artifact')) {
    Remove-Item -LiteralPath $target -Recurse -Force
    $removedTargets++
    $removedFiles += $stats.Files
    $removedBytes += $stats.Bytes
  }
}

[pscustomobject]@{
  RemovedTargets = $removedTargets
  RemovedFiles = $removedFiles
  ReclaimedMB = [math]::Round($removedBytes / 1MB, 2)
  DependenciesIncluded = [bool]$IncludeDependencies
} | Format-List

Write-Host 'Preserved: journal covers, import data, conference catalogs, and transformation snapshots under scripts/out.'
