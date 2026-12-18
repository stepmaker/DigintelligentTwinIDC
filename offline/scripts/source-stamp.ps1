# 计算源码指纹（制作离线包.cmd / 一键部署.cmd 共用）。
# 用途：识别“镜像是否落后于源码”。构建时写入镜像 /app/.source-stamp，
#       打包前比对本地指纹与镜像指纹，不一致则自动重建，避免导出旧镜像。
# 范围：只覆盖真正进入镜像、影响运行时的文件。
# 刻意排除 scripts\ 下的运维/工具脚本（打包、部署、校验、演练等），
# 否则改一次打包脚本就会把镜像判为“过期”，触发无谓的全量重建。
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
# 兼容离线包内的副本（offline\scripts\xxx）：向上查找含 package.json 的项目根
while ($root -and -not (Test-Path (Join-Path $root 'package.json'))) {
  $parent = Split-Path -Parent $root
  if (-not $parent -or $parent -eq $root) { break }
  $root = $parent
}
Set-Location $root

$paths = @('src', 'server', 'config', 'mock', 'public', 'package.json', 'yarn.lock', 'Dockerfile', 'Dockerfile.fast')
$imageScripts = @(
  'scripts\mock-server.js',   # 容器 CMD 入口
  'scripts\sync-itop-ci.js',  # 随镜像分发的同步脚本
  'scripts\bundle-mock.mjs',  # 生成 mock-dist
  'scripts\audit-deps.js'     # 生成 data\dependency-audit.json
)

$items = foreach ($p in $paths) {
  if (Test-Path $p) {
    Get-ChildItem -LiteralPath $p -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -notmatch '[\\/]\.umi' }
  }
}
foreach ($s in $imageScripts) { if (Test-Path $s) { $items += Get-Item -LiteralPath $s } }
$items = $items | Sort-Object FullName

$sb = New-Object System.Text.StringBuilder
foreach ($f in $items) {
  $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
  [void]$sb.Append($f.FullName.Substring($root.Length)).Append('|').Append($h).Append(';')
}
$bytes = [System.Text.Encoding]::UTF8.GetBytes($sb.ToString())
$sha = [System.Security.Cryptography.SHA256]::Create()
($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join ''
