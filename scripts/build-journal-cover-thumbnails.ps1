param(
  [string] $SourceDir = '',
  [string] $OutDir = '',
  [string] $Manifest = '',
  [int] $MaxWidth = 320,
  [int] $MaxHeight = 426,
  [int] $JpegQuality = 72,
  [switch] $Force,
  [switch] $DryRun
)

$ErrorActionPreference = 'Stop'

$Root = Resolve-Path (Join-Path $PSScriptRoot '..')
if (-not $SourceDir) {
  $SourceDir = Join-Path $Root 'scripts\out\journal-covers'
}
if (-not $OutDir) {
  $OutDir = Join-Path $Root 'scripts\out\journal-covers-mini'
}
if (-not $Manifest) {
  $Manifest = Join-Path $Root 'miniprogram\images\journals\manifest.json'
}

if (-not (Test-Path -LiteralPath $SourceDir)) {
  throw "Source cover directory not found: $SourceDir"
}

$magick = Get-Command magick -ErrorAction SilentlyContinue
if (-not $magick) {
  throw 'ImageMagick was not found. Install ImageMagick or add magick.exe to PATH.'
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

function Resolve-CoverFile {
  param([string] $PathText)
  if (-not $PathText) { return '' }
  $candidate = $PathText -replace '/', '\'
  if ([System.IO.Path]::IsPathRooted($candidate)) {
    return $candidate
  }
  return Join-Path $Root $candidate
}

function Get-CoverInputs {
  if (Test-Path -LiteralPath $Manifest) {
    $json = Get-Content -Raw -Encoding UTF8 -LiteralPath $Manifest | ConvertFrom-Json
    return @($json.journals | ForEach-Object {
      $source = Resolve-CoverFile $_.local_file
      if (-not $source -or -not (Test-Path -LiteralPath $source)) {
        $name = [System.IO.Path]::GetFileName([string] $_.image_path)
        if ($name) {
          $source = Join-Path $SourceDir $name
        }
      }
      if ($source -and (Test-Path -LiteralPath $source)) {
        [PSCustomObject]@{
          Source = $source
          Name = [System.IO.Path]::GetFileName($source)
        }
      }
    })
  }

  return @(Get-ChildItem -LiteralPath $SourceDir -File |
    Where-Object { $_.Extension -match '^\.(jpg|jpeg|png)$' } |
    ForEach-Object {
      [PSCustomObject]@{
        Source = $_.FullName
        Name = $_.Name
      }
    })
}

$inputs = Get-CoverInputs
if (-not $inputs.Count) {
  throw "No jpg/png covers found under $SourceDir"
}

$generated = 0
$skipped = 0
$failed = 0
$sourceBytes = 0L
$outputBytes = 0L
$failures = New-Object System.Collections.Generic.List[object]
$geometry = "${MaxWidth}x${MaxHeight}>"

foreach ($item in $inputs) {
  $src = $item.Source
  $dest = Join-Path $OutDir $item.Name
  $srcInfo = Get-Item -LiteralPath $src
  $sourceBytes += $srcInfo.Length

  if ((-not $Force) -and (Test-Path -LiteralPath $dest)) {
    $destInfo = Get-Item -LiteralPath $dest
    if ($destInfo.Length -gt 0 -and $destInfo.LastWriteTimeUtc -ge $srcInfo.LastWriteTimeUtc) {
      $skipped++
      $outputBytes += $destInfo.Length
      continue
    }
  }

  if ($DryRun) {
    $generated++
    continue
  }

  try {
    $args = @(
      $src,
      '-auto-orient',
      '-resize',
      $geometry,
      '-strip'
    )
    if ($srcInfo.Extension -match '^\.(jpg|jpeg)$') {
      $args += @('-quality', [string] $JpegQuality)
    } else {
      $args += @('-define', 'png:compression-level=9')
    }
    $args += $dest

    & $magick.Source @args
    if ($LASTEXITCODE -ne 0) {
      throw "magick exited with code $LASTEXITCODE"
    }

    $generated++
    $outputBytes += (Get-Item -LiteralPath $dest).Length
  } catch {
    $failed++
    if ($failures.Count -lt 50) {
      $failures.Add([PSCustomObject]@{
        file = $item.Name
        error = $_.Exception.Message
      })
    }
  }
}

if (-not $DryRun) {
  $existingOutputs = Get-ChildItem -LiteralPath $OutDir -File -ErrorAction SilentlyContinue
  $outputBytes = ($existingOutputs | Measure-Object -Property Length -Sum).Sum
}

$summary = [PSCustomObject]@{
  generated_at = (Get-Date).ToUniversalTime().ToString('o')
  source_dir = (Resolve-Path -LiteralPath $SourceDir).Path
  output_dir = (Resolve-Path -LiteralPath $OutDir).Path
  manifest = if (Test-Path -LiteralPath $Manifest) { (Resolve-Path -LiteralPath $Manifest).Path } else { '' }
  max_width = $MaxWidth
  max_height = $MaxHeight
  jpeg_quality = $JpegQuality
  input_count = $inputs.Count
  generated = $generated
  skipped = $skipped
  failed = $failed
  source_bytes = $sourceBytes
  output_bytes = [int64] $outputBytes
  failures = $failures
}

$summaryPath = Join-Path (Split-Path -Parent $OutDir) 'journal-covers-mini-summary.json'
if (-not $DryRun) {
  $summary | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 -LiteralPath $summaryPath
}

Write-Host "Input covers: $($inputs.Count)"
Write-Host "Generated: $generated"
Write-Host "Skipped: $skipped"
Write-Host "Failed: $failed"
Write-Host "Source bytes: $sourceBytes"
Write-Host "Output bytes: $([int64] $outputBytes)"
if (-not $DryRun) {
  Write-Host "Output dir: $OutDir"
  Write-Host "Summary: $summaryPath"
}

if ($failed -gt 0) {
  throw "$failed cover thumbnails failed; see summary for first failures."
}
