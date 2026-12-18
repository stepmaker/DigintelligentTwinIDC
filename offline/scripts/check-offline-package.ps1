# 离线镜像包完整性检查（离线机可独立运行，仅依赖 PowerShell + Docker）
#
# 检查项：
#   1. offline\images 下必需的 tar 是否存在、大小是否合理
#   2. SHA256SUMS.txt 与实际文件哈希是否一致（防拷贝损坏/截断）
#   3. manifest.json 记录的 imageId / sha256 是否与实际一致
#   4. tar 是否是结构完整的 docker 镜像归档
#   5. 镜像内是否含治理/运维/电源/算法/技术治理/IDC/平台产物（决定能否部署）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-offline-package.ps1
#   powershell ... -File scripts\check-offline-package.ps1 -SkipDocker    # 只校验文件，不加载镜像
#   退出码 0=完整可部署，1=存在缺失或损坏
param(
  [string]$ImagesDir = '',
  [switch]$SkipDocker
)

$ErrorActionPreference = 'Continue'
$fail = 0
$warn = 0

function Write-Ok([string]$msg) { Write-Host "  [OK]   $msg" }
function Write-Bad([string]$msg) { Write-Host "  [FAIL] $msg" -ForegroundColor Red; $script:fail++ }
function Write-Warn2([string]$msg) { Write-Host "  [WARN] $msg" -ForegroundColor Yellow; $script:warn++ }

$root = Split-Path -Parent $PSScriptRoot
# 兼容离线包内的副本（offline\scripts\xxx）：向上查找含 package.json 的项目根
while ($root -and -not (Test-Path (Join-Path $root 'package.json'))) {
  $parent = Split-Path -Parent $root
  if (-not $parent -or $parent -eq $root) { break }
  $root = $parent
}
Set-Location $root

# 未显式指定目录时自动定位：优先 <root>\offline\images，其次 <root>\images
if ([string]::IsNullOrWhiteSpace($ImagesDir)) {
  if (Test-Path (Join-Path $root 'offline\images')) { $ImagesDir = Join-Path $root 'offline\images' }
  elseif (Test-Path (Join-Path $root 'images')) { $ImagesDir = Join-Path $root 'images' }
  else { $ImagesDir = Join-Path $root 'offline\images' }
}

Write-Host "============================================================"
Write-Host "  Offline package integrity check"
Write-Host "  dir: $ImagesDir"
Write-Host "============================================================"

# ---------- 1. 必需文件 ----------
Write-Host "`n[1/5] Required image archives"
$required = @(
  @{ file = '3d-datacenter.tar'; minMB = 20 },
  @{ file = 'itop-patched.tar'; minMB = 100 },
  @{ file = 'mysql-8.0.tar'; minMB = 100 }
)
foreach ($item in $required) {
  $path = Join-Path $ImagesDir $item.file
  if (-not (Test-Path $path)) { Write-Bad "$($item.file) missing"; continue }
  $mb = [math]::Round((Get-Item $path).Length / 1MB, 1)
  if ($mb -lt $item.minMB) { Write-Bad "$($item.file) too small: $mb MB (expect >= $($item.minMB) MB) - likely truncated" }
  else { Write-Ok "$($item.file)  $mb MB" }
}

# ---------- 2. SHA256SUMS ----------
Write-Host "`n[2/5] SHA256 checksums"
$sumsPath = Join-Path $ImagesDir 'SHA256SUMS.txt'
if (-not (Test-Path $sumsPath)) {
  Write-Warn2 "SHA256SUMS.txt missing - cannot detect copy corruption"
} else {
  $lines = Get-Content -LiteralPath $sumsPath | Where-Object { $_ -match '^([0-9a-fA-F]{64})\s+(.+)$' }
  if (-not $lines) { Write-Warn2 "SHA256SUMS.txt has no valid entries" }
  foreach ($line in $lines) {
    $null = $line -match '^([0-9a-fA-F]{64})\s+(.+)$'
    $expect = $Matches[1].ToUpper()
    $name = $Matches[2].Trim()
    $path = Join-Path $ImagesDir $name
    if (-not (Test-Path $path)) { Write-Bad "$name listed in SHA256SUMS but missing"; continue }
    $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToUpper()
    if ($actual -eq $expect) { Write-Ok "$name checksum matches" }
    else { Write-Bad "$name checksum mismatch (expect $expect, actual $actual)" }
  }
}

# ---------- 3. manifest ----------
Write-Host "`n[3/5] manifest.json"
$manifestPath = Join-Path $ImagesDir '..\manifest.json'
if (-not (Test-Path $manifestPath)) {
  Write-Warn2 "offline\manifest.json missing - skipping tag/imageId cross-check"
} else {
  try {
    $m = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    Write-Host "         builtAt: $($m.builtAt)   host: $($m.builtOn)"
    foreach ($img in $m.images) {
      $path = Join-Path $ImagesDir $img.file
      if (-not (Test-Path $path)) { Write-Bad "$($img.file) referenced by manifest but missing"; continue }
      if ($img.sha256) {
        $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToUpper()
        if ($actual -eq $img.sha256.ToUpper()) { Write-Ok "$($img.tag)  archive matches manifest" }
        else { Write-Bad "$($img.tag)  archive does not match manifest sha256" }
      }
    }
  } catch {
    Write-Warn2 "manifest.json unreadable: $($_.Exception.Message)"
  }
}

# ---------- 4. tar structure ----------
Write-Host "`n[4/5] Archive structure (docker image format)"
$webTar = Join-Path $ImagesDir '3d-datacenter.tar'
if (Test-Path $webTar) {
  $entries = & tar -tf $webTar 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $entries) {
    Write-Bad "3d-datacenter.tar is not a readable archive (truncated or not a tar)"
  } else {
    $hasManifest = @($entries | Where-Object { $_ -match '(^|/)manifest\.json$' }).Count -gt 0
    $hasIndex = @($entries | Where-Object { $_ -match '(^|/)index\.json$' }).Count -gt 0
    if ($hasManifest -or $hasIndex) { Write-Ok "archive readable ($($entries.Count) entries)" }
    else { Write-Bad "archive lacks manifest.json/index.json - not a docker save archive" }
  }
}

# ---------- 5. image contents ----------
Write-Host "`n[5/5] Image artifacts inside 3d-datacenter:local"
if ($SkipDocker) {
  Write-Warn2 "-SkipDocker set - image content check skipped"
} else {
  $dockerOk = $true
  & docker info *> $null
  if ($LASTEXITCODE -ne 0) { Write-Warn2 "Docker engine not running - image content check skipped"; $dockerOk = $false }

  if ($dockerOk) {
    & docker image inspect 3d-datacenter:local *> $null
    if ($LASTEXITCODE -ne 0) {
      if (Test-Path $webTar) {
        Write-Host "         loading $webTar ..."
        & docker load -i $webTar *> $null
      }
    }
    & docker image inspect 3d-datacenter:local *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Bad "image 3d-datacenter:local unavailable (load failed)"
    } else {
      $id = (& docker image inspect --format '{{.Id}}' 3d-datacenter:local) -join ''
      Write-Ok "image present: $id"
      $missing = & docker run --rm --entrypoint sh 3d-datacenter:local -c "for f in dist/index.html dist/dashboard/index.html dist/governance/processing/collection/index.html dist/ops/overview/index.html dist/power/overview/index.html dist/algorithm/overview/index.html dist/tech/overview/index.html dist/idc/datacenter/index.html dist/network/port/index.html mock-dist/mock-bundle.cjs server/logger.js server/diagnose.js server/create-app.js server/tech/index.js server/algo/index.js server/power/index.js; do [ -e /app/`$f ] || echo `$f; done" 2>$null
      if ($missing) {
        Write-Bad "image is missing artifacts:"
        $missing | ForEach-Object { Write-Host "           - /app/$_" }
      } else {
        Write-Ok "all module artifacts present (governance/ops/power/algorithm/tech/idc/network/platform)"
      }
      $stamp = (& docker run --rm --entrypoint cat 3d-datacenter:local /app/.source-stamp 2>$null) -join ''
      if ($stamp) { Write-Ok "image source stamp: $stamp" }
      else { Write-Warn2 "image has no source stamp (legacy package) - deploy falls back to artifact check" }
    }
  }
}

# ---------- summary ----------
Write-Host "`n============================================================"
if ($fail -eq 0) {
  Write-Host "  RESULT: package is COMPLETE and deployable" -ForegroundColor Green
  if ($warn -gt 0) { Write-Host "  ($warn warning(s) above - non-blocking)" }
  Write-Host "============================================================"
  exit 0
}
Write-Host "  RESULT: $fail problem(s) found - re-export the package on an online machine" -ForegroundColor Red
Write-Host "============================================================"
exit 1
