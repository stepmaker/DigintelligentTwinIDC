# ============================================================================
# P1-5 MySQL 每日全量备份 + binlog 位点记录
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-mysql.ps1
#   powershell ... -OutDir D:\backups -RetainDays 7
#
# 产物：<OutDir>\<yyyyMMdd-HHmmss>\{itop_dg.sql,itop_ops.sql,manifest.json}
# 说明：dump 使用 --source-data=2 记录 binlog 位点，配合 binlog 实现 RPO <= 5 分钟；
#       实际生产请把 OutDir 指向异地/对象存储挂载点，并由计划任务每日执行。
# ============================================================================
param(
  [string]$Container = 'itop-db',
  [string]$RootUser = 'root',
  [string]$RootPassword = $env:MYSQL_ROOT_PWD,
  [string]$OutDir = 'backups',
  [int]$RetainDays = 7
)

$ErrorActionPreference = 'Stop'
if (-not $RootPassword) { $RootPassword = 'root_pass' }

$databases = @('itop_dg', 'itop_ops')
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$targetDir = Join-Path $OutDir $stamp
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

Write-Host "[backup] 开始备份到 $targetDir"
$files = @()

foreach ($db in $databases) {
  $remote = "/tmp/$db.sql"
  Write-Host "[backup] 导出 $db ..."
  docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
    "mysqldump -u$RootUser --single-transaction --source-data=2 --routines --events --no-create-db --databases $db > $remote"
  if ($LASTEXITCODE -ne 0) { throw "导出 $db 失败" }

  $local = Join-Path $targetDir "$db.sql"
  docker cp "${Container}:$remote" $local | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "复制 $db 备份失败" }
  docker exec $Container sh -c "rm -f $remote" | Out-Null

  $hash = (Get-FileHash -Path $local -Algorithm SHA256).Hash
  $size = (Get-Item $local).Length
  $files += [ordered]@{ database = $db; file = "$db.sql"; sha256 = $hash; bytes = $size }
  Write-Host "[backup] $db 完成，$size 字节，SHA256=$hash"
}

# 记录 binlog 位点（与 dump 中的位点共同作为 PITR 起点）
$binlog = ''
try {
  $binlog = (docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
    "mysql -u$RootUser -N -e 'SHOW MASTER STATUS'") 2>$null
  docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
    "mysqladmin -u$RootUser flush-logs" | Out-Null
} catch {
  Write-Warning "[backup] 获取/切换 binlog 失败，请检查是否开启 log-bin: $_"
}

$manifest = [ordered]@{
  createdAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  container = $Container
  databases = $files
  binlogStatus = ($binlog -join "`n")
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $targetDir 'manifest.json') -Encoding UTF8
Write-Host "[backup] manifest 已生成"

# 清理过期备份
if ($RetainDays -gt 0 -and (Test-Path $OutDir)) {
  $deadline = (Get-Date).AddDays(-$RetainDays)
  Get-ChildItem -Path $OutDir -Directory | Where-Object { $_.LastWriteTime -lt $deadline } | ForEach-Object {
    Write-Host "[backup] 清理过期备份 $($_.FullName)"
    Remove-Item -Recurse -Force $_.FullName
  }
}

Write-Host "[backup] 完成"
exit 0
