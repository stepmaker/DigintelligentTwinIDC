# ============================================================================
# P1-5 季度恢复演练：把最新全量备份恢复到独立 *_drill 库并记录 RTO
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-drill.ps1
#   powershell ... -BackupDir backups\20261127-020000 -KeepDrill
#
# 安全：只写入 itop_dg_drill / itop_ops_drill，不触碰生产库；
#       演练结束默认删除 drill 库，报告写入 testdata\acceptance-10\report。
# ============================================================================
param(
  [string]$Container = 'itop-db',
  [string]$RootUser = 'root',
  [string]$RootPassword = $env:MYSQL_ROOT_PWD,
  [string]$BackupDir,
  [string]$OutDir = 'backups',
  [switch]$KeepDrill
)

$ErrorActionPreference = 'Stop'
if (-not $RootPassword) { $RootPassword = 'root_pass' }

if (-not $BackupDir) {
  $latest = Get-ChildItem -Path $OutDir -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latest) { throw "未找到备份目录: $OutDir" }
  $BackupDir = $latest.FullName
}

$manifestPath = Join-Path $BackupDir 'manifest.json'
if (-not (Test-Path $manifestPath)) { throw "备份缺少 manifest.json: $BackupDir" }
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json

$mapping = @{ 'itop_dg' = 'itop_dg_drill'; 'itop_ops' = 'itop_ops_drill' }
$reportDir = 'testdata\acceptance-10\report'
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$reportPath = Join-Path $reportDir "restore-drill-$stamp.md"

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$verified = @()
$failed = $false

try {
  foreach ($db in $mapping.Keys) {
    $schema = $mapping[$db]
    Write-Host "[drill] 重建 $schema ..."
    docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
      "mysql -u$RootUser -e 'DROP DATABASE IF EXISTS $schema; CREATE DATABASE $schema CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'"
    if ($LASTEXITCODE -ne 0) { throw "创建 $schema 失败" }

    $source = Join-Path $BackupDir "$db.sql"
    if (-not (Test-Path $source)) { throw "备份文件不存在: $source" }
    docker cp $source "${Container}:/tmp/$schema.sql" | Out-Null
    Write-Host "[drill] 恢复 $source -> $schema ..."
    docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
      "mysql -u$RootUser -D $schema < /tmp/$schema.sql"
    if ($LASTEXITCODE -ne 0) { throw "恢复 $schema 失败" }

    $count = (docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
      "mysql -u$RootUser -N -e `"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$schema'`"")
    $verified += [ordered]@{ schema = $schema; tables = [int]$count; ok = ([int]$count -gt 0) }
    if ([int]$count -le 0) { $failed = $true }
    docker exec $Container sh -c "rm -f /tmp/$schema.sql" | Out-Null
  }
} catch {
  Write-Error "[drill] 恢复演练失败: $_"
  $failed = $true
} finally {
  $sw.Stop()
  if (-not $KeepDrill) {
    foreach ($schema in $mapping.Values) {
      docker exec -e "MYSQL_PWD=$RootPassword" $Container sh -c `
        "mysql -u$RootUser -e 'DROP DATABASE IF EXISTS $schema;'" | Out-Null
    }
  }
}

$rtoSeconds = [math]::Round($sw.Elapsed.TotalSeconds, 1)
$result = if ($failed) { 'FAIL' } else { 'PASS' }
$lines = @(
  '# P1-5 恢复演练报告',
  '',
  "- 执行时间：$((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))",
  "- 备份目录：$BackupDir",
  "- 备份时间：$($manifest.createdAt)",
  "- binlog 位点：$($manifest.binlogStatus)",
  "- 实测 RTO：$rtoSeconds 秒",
  "- RPO 参考：备份位点 + binlog（binlog 保留 7 天，目标 RPO <= 5 分钟）",
  "- 结论：$result",
  '',
  '| 演练库 | 表数量 | 结果 |',
  '|---|---|---|',
  ($verified | ForEach-Object { "| $($_.schema) | $($_.tables) | $($(if ($_.ok) { 'OK' } else { 'EMPTY' })) |" }) -join "`n"
)
$lines -join "`n" | Set-Content -Path $reportPath -Encoding UTF8
Write-Host "[drill] 报告: $reportPath"
if ($failed) { exit 1 } else { exit 0 }
