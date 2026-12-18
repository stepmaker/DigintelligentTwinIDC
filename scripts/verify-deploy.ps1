# ============================================================================
# 离线部署自检脚本（不依赖网络与 npm）
#
# 由 一键部署.cmd 在服务启动后调用，也可单独执行：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-deploy.ps1
#
# 检查范围：容器健康、治理服务健康、关键页面、关键接口、数据库结构、测试库与测试端口，
#           以及采集/清洗/质量/血缘等主要模块之间的跨模块数据一致性（引用完整性、结果归属、节点映射）。
# 退出码：0 全部通过；1 存在失败项。
# ============================================================================
param(
  [string]$BaseUrl = 'http://localhost:8000',
  [string]$DbContainer = 'itop-db',
  [string]$RootPassword = 'root_pass',
  [string]$DbName = 'itop_dg',
  [string]$TestDbName = 'itop_dg_test',
  [string]$OpsDbName = 'itop_ops',
  [string]$OpsTestDbName = 'itop_ops_test',
  [string]$OpsEnabled = 'true',
  [string]$PowerEnabled = 'true',
  [string]$AlgoEnabled = 'true',
  [string]$TechEnabled = 'true',
  [int]$TestDbPort = 13306,
  [switch]$SkipContainerHealth
)

$ErrorActionPreference = 'Continue'
$failures = @()

function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  if ($Ok) {
    Write-Host "[OK]   $Name"
  } else {
    Write-Host "[FAIL] $Name $Detail"
    $script:failures += $Name
  }
}

function Get-GovernanceApi([string]$Path) {
  $headers = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  return Invoke-RestMethod -Headers $headers -TimeoutSec 10 -Uri ($BaseUrl + '/api/governance/v1' + $Path)
}

function Get-AlgoApi([string]$Path) {
  $headers = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  return Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri ($BaseUrl + '/api/algo/v1' + $Path)
}

function Get-TechApi([string]$Path) {
  $headers = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  return Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri ($BaseUrl + '/api/tech/v1' + $Path)
}

# 通过 stdin 传入 SQL，避免引号在 PowerShell -> docker exec 之间被丢失；
# 必须显式指定 -D $DbName，否则 dg_* 表会因为「未选择数据库」而查询失败。
# 密码用 MYSQL_PWD 传入，避免 mysql 把「命令行密码不安全」警告写到 stderr 干扰解析。
function Get-SqlScalar([string]$Sql) {
  $dockerArgs = @(
    'exec', '-i', '-e', "MYSQL_PWD=$RootPassword", $DbContainer,
    'mysql', '-uroot', '--default-character-set=utf8mb4', '-D', $DbName, '-N', '-B'
  )
  $raw = @($Sql | & docker @dockerArgs 2>&1)
  $text = (($raw | ForEach-Object { $_.ToString() }) -join "`n").Trim()
  if ($LASTEXITCODE -ne 0) {
    throw $text
  }
  return $text
}

function Check-SqlZero([string]$Name, [string]$Sql) {
  try {
    $violations = Get-SqlScalar $Sql
    Check $Name ($violations -eq '0') "violations=$violations"
  } catch {
    Check $Name $false $_.Exception.Message
  }
}

# 运维库查询（电源模块数据一致性检查使用）
function Get-OpsSqlScalar([string]$Sql) {
  $dockerArgs = @(
    'exec', '-i', '-e', "MYSQL_PWD=$RootPassword", $DbContainer,
    'mysql', '-uroot', '--default-character-set=utf8mb4', '-D', $OpsDbName, '-N', '-B'
  )
  $raw = @($Sql | & docker @dockerArgs 2>&1)
  $text = (($raw | ForEach-Object { $_.ToString() }) -join "`n").Trim()
  if ($LASTEXITCODE -ne 0) {
    throw $text
  }
  return $text
}

function Check-OpsSqlZero([string]$Name, [string]$Sql) {
  try {
    $violations = Get-OpsSqlScalar $Sql
    Check $Name ($violations -eq '0') "violations=$violations"
  } catch {
    Check $Name $false $_.Exception.Message
  }
}

Write-Host '--- Container health ---'
if ($SkipContainerHealth) {
  Write-Host '[WARN] container health checks skipped (-SkipContainerHealth).'
} else {
  foreach ($container in @('itop-db', 'itop', '3d-datacenter')) {
    $status = ''
    try {
      $status = (docker inspect --format '{{.State.Health.Status}}' $container 2>$null | Out-String).Trim()
    } catch {
      $status = 'missing'
    }
    Check "container $container healthy" ($status -eq 'healthy') "status=$status"
  }
}

Write-Host '--- Governance service ---'
try {
  $health = Invoke-RestMethod -TimeoutSec 5 -Uri ($BaseUrl + '/api/governance/v1/health')
  Check 'governance health db=ok' ($health.data.db -eq 'ok') "db=$($health.data.db)"
} catch {
  Check 'governance health db=ok' $false $_.Exception.Message
}

Write-Host '--- Ops service (optional) ---'
try {
  $opsHealth = Invoke-RestMethod -TimeoutSec 5 -Uri ($BaseUrl + '/api/ops/v1/health')
  Check 'ops health db=ok' ($opsHealth.data.db -eq 'ok') "db=$($opsHealth.data.db)"
} catch {
  Write-Host '[WARN] 智慧运维模块未启用或未挂载（/api/ops/v1/health 不可用），跳过运维健康检查。'
}

if ($OpsEnabled -ne 'false') {
  Write-Host '--- Ops pages ---'
  foreach ($page in @('/ops/overview', '/ops/device', '/ops/security', '/ops/compute')) {
    $wc = New-Object System.Net.WebClient
    try {
      $wc.Proxy = $null
      $wc.Headers.Add('User-Agent', 'verify-deploy')
      $null = $wc.DownloadString($BaseUrl + $page)
      Check "page $page" $true 'status=200'
    } catch {
      Check "page $page" $false $_.Exception.Message
    } finally {
      $wc.Dispose()
    }
  }

  Write-Host '--- Ops APIs ---'
  $opsHeaders = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  foreach ($api in @('/overview/summary', '/donghuan/pue', '/security/baseline-defs', '/compute/quota-requests')) {
    try {
      $r = Invoke-RestMethod -Headers $opsHeaders -TimeoutSec 10 -Uri ($BaseUrl + '/api/ops/v1' + $api)
      Check "api $api" ($r.success -eq $true) "success=$($r.success)"
    } catch {
      Check "api $api" $false $_.Exception.Message
    }
  }
}

if ($OpsEnabled -ne 'false' -and $PowerEnabled -ne 'false') {
  Write-Host '--- Power service ---'
  $powerHeaders = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  try {
    $powerHealth = Invoke-RestMethod -Headers $powerHeaders -TimeoutSec 5 -Uri ($BaseUrl + '/api/power/v1/health')
    Check 'power health db=ok' (($powerHealth.data.status -eq 'ok') -and ($powerHealth.data.db -eq $true)) "status=$($powerHealth.data.status) db=$($powerHealth.data.db)"
    Write-Host "[INFO] power controlEnabled=$($powerHealth.data.controlEnabled)"
  } catch {
    Check 'power health db=ok' $false $_.Exception.Message
  }

  Write-Host '--- Power pages ---'
  foreach ($page in @('/power/overview', '/power/topology', '/power/analysis', '/power/control')) {
    $wc = New-Object System.Net.WebClient
    try {
      $wc.Proxy = $null
      $wc.Headers.Add('User-Agent', 'verify-deploy')
      $null = $wc.DownloadString($BaseUrl + $page)
      Check "page $page" $true 'status=200'
    } catch {
      Check "page $page" $false $_.Exception.Message
    } finally {
      $wc.Dispose()
    }
  }

  Write-Host '--- Power APIs ---'
  foreach ($api in @(
      '/overview',
      '/circuits?page=1&pageSize=1',
      '/events?page=1&pageSize=1',
      '/batteries?page=1&pageSize=1',
      '/topology',
      '/capacity',
      '/capacity/plan?horizonDays=90',
      '/analysis/health',
      '/analysis/energy',
      '/analysis/pue',
      '/control?page=1&pageSize=1',
      '/audit?page=1&pageSize=1'
    )) {
    try {
      $r = Invoke-RestMethod -Headers $powerHeaders -TimeoutSec 10 -Uri ($BaseUrl + '/api/power/v1' + $api)
      Check "api $api" ($r.success -eq $true) "success=$($r.success)"
    } catch {
      Check "api $api" $false $_.Exception.Message
    }
  }
} elseif ($PowerEnabled -ne 'false') {
  Write-Host '[WARN] OPS_ENABLED=false，跳过电源模块检查。'
}

Write-Host '--- Pages ---'
foreach ($page in @(
    '/governance/processing/collection',
    '/governance/processing/cleansing',
    '/governance/processing/quality',
    '/governance/processing/lineage'
  )) {
  $wc = New-Object System.Net.WebClient
  try {
    $wc.Proxy = $null
    $wc.Headers.Add('User-Agent', 'verify-deploy')
    $null = $wc.DownloadString($BaseUrl + $page)
    Check "page $page" $true 'status=200'
  } catch {
    Check "page $page" $false $_.Exception.Message
  } finally {
    $wc.Dispose()
  }
}

Write-Host '--- Governance APIs ---'
foreach ($api in @('/clean-jobs', '/quality-jobs', '/clean-results', '/lineage/nodes?limit=1')) {
  try {
    $result = Get-GovernanceApi $api
    Check "api $api" ($result.success -eq $true)
  } catch {
    Check "api $api" $false $_.Exception.Message
  }
}
try {
  $constants = Get-GovernanceApi '/lineage/constants'
  $types = @($constants.data.nodeTypes)
  $expectedTypes = @('source','metadata','asset','import','clean','quality','ledger','model','feature','dataset','release','component')
  $missingTypes = @($expectedTypes | Where-Object { $types -notcontains $_ })
  Check 'lineage node types cover 12 types' ($missingTypes.Count -eq 0) "types=$($types -join ',') missing=$($missingTypes -join ',')"
} catch {
  Check 'lineage node types cover 12 types' $false $_.Exception.Message
}

if ($AlgoEnabled -ne 'false') {
  Write-Host '--- Algorithm governance APIs ---'
  foreach ($api in @('/health', '/overview', '/evaluate/summary', '/audit/events?page=1&pageSize=1', '/lineage/node-types')) {
    try {
      $result = Get-AlgoApi $api
      Check "algo api $api" ($result.success -eq $true)
    } catch {
      Check "algo api $api" $false $_.Exception.Message
    }
  }
  try {
    $nodeTypes = @((Get-AlgoApi '/lineage/node-types').data.types)
    Check 'algo lineage node types = 12' ($nodeTypes.Count -eq 12) "types=$($nodeTypes -join ',')"
  } catch {
    Check 'algo lineage node types = 12' $false $_.Exception.Message
  }
  try {
    $consistency = Get-AlgoApi '/consistency/check'
    $summary = $consistency.data.summary
    $failedItems = @($consistency.data.items | Where-Object { $_.status -ne 'pass' } | ForEach-Object { "$($_.code):$($_.status)" })
    Check 'algo consistency C1-C10 all pass' (($summary.pass -eq 10) -and ($summary.fail -eq 0) -and ($summary.notReady -eq 0)) "pass=$($summary.pass) fail=$($summary.fail) notReady=$($summary.notReady)"
    Check 'algo consistency items pass' ($failedItems.Count -eq 0) "failed=$($failedItems -join ',')"
  } catch {
    Check 'algo consistency C1-C10 all pass' $false $_.Exception.Message
  }
}

if ($TechEnabled -ne 'false') {
  Write-Host '--- Technology governance APIs ---'
  foreach ($api in @('/health', '/overview', '/consistency/check', '/audit/events?page=1&pageSize=1', '/baselines/matrix', '/changes', '/xinchuang', '/debts', '/export/meta')) {
    try {
      $result = Get-TechApi $api
      Check "tech api $api" ($result.success -eq $true)
    } catch {
      Check "tech api $api" $false $_.Exception.Message
    }
  }
  try {
    $techHealth = Get-TechApi '/health'
    Check 'tech migration 026 applied' ($techHealth.data.migrations.'026_tech_governance' -eq 'success') "status=$($techHealth.data.migrations.'026_tech_governance')"
    Check 'tech tables >= 13' ($techHealth.data.tables.actual -ge 13) "actual=$($techHealth.data.tables.actual)"
  } catch {
    Check 'tech migration 026 applied' $false $_.Exception.Message
  }
  try {
    $techConsistency = Get-TechApi '/consistency/check'
    $techSummary = $techConsistency.data.summary
    $techItems = $techConsistency.data.items
    $techNonPass = @($techItems | Where-Object { $_.status -ne 'pass' } | ForEach-Object { "$($_.code)=$($_.status)" })
    Check 'tech consistency T1-T12 all pass' (($techSummary.total -eq 12) -and ($techSummary.pass -eq 12) -and ($techSummary.fail -eq 0) -and ($techSummary.notReady -eq 0)) "total=$($techSummary.total) pass=$($techSummary.pass) fail=$($techSummary.fail) notReady=$($techSummary.notReady) nonPass=$($techNonPass -join ',')"
  } catch {
    Check 'tech consistency T1-T12 all pass' $false $_.Exception.Message
  }
}

Write-Host '--- Database schema ---'
$schemaSql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DbName' AND table_name IN ('dg_lineage','dg_import_task','dg_asset_ledger','dg_clean_result');"
$tableCount = Get-SqlScalar $schemaSql
Check 'governance tables present (4)' ($tableCount -eq '4') "found=$tableCount"

$columnSql = "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='$DbName' AND table_name='dg_quality_result' AND column_name='rule_results_json';"
$columnCount = Get-SqlScalar $columnSql
Check 'dg_quality_result.rule_results_json present' ($columnCount -eq '1') "found=$columnCount"

$testDbSql = "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$TestDbName';"
$testDb = Get-SqlScalar $testDbSql
Check "test database $TestDbName exists" ($testDb -eq $TestDbName) "found=$testDb"

if ($OpsEnabled -ne 'false') {
  $opsDbSql = "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$OpsDbName';"
  $opsDb = Get-SqlScalar $opsDbSql
  Check "ops database $OpsDbName exists" ($opsDb -eq $OpsDbName) "found=$opsDb"

  $opsTableSql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$OpsDbName' AND table_name IN ('ops_device_spare_part','ops_donghuan_battery','ops_storage_disk_event','ops_network_config_change','ops_security_workorder','ops_security_baseline_def','ops_compute_quota_request');"
  try {
    $opsTables = (Get-SqlScalar $opsTableSql)
    Check 'ops P2 tables ready' ("$opsTables".Trim() -eq '7') "found=$opsTables/7"
  } catch {
    Write-Host "[WARN] Failed to check ops P2 tables: $($_.Exception.Message)"
  }

  try {
    $opsTestDbSql = "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$OpsTestDbName';"
    $opsTestDb = Get-SqlScalar $opsTestDbSql
    if ($opsTestDb -eq $OpsTestDbName) {
      Write-Host "[OK]   ops test database $OpsTestDbName exists"
    } else {
      Write-Host "[WARN] ops test database $OpsTestDbName missing; run 一键部署.cmd to create it before docker compose --profile test."
    }
  } catch {
    Write-Host "[WARN] Failed to check ops test database: $($_.Exception.Message)"
  }

  if ($PowerEnabled -ne 'false') {
    Write-Host '--- Power schema ---'
    $powerTableSql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$OpsDbName' AND table_name IN ('ops_power_event','ops_power_control','ops_donghuan_power','ops_donghuan_point','ops_donghuan_battery','ops_topology_rel');"
    try {
      $powerTables = Get-SqlScalar $powerTableSql
      Check 'power tables ready (6)' ($powerTables -eq '6') "found=$powerTables/6"
    } catch {
      Check 'power tables ready (6)' $false $_.Exception.Message
    }

    $powerColumnSql = "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='$OpsDbName' AND ((table_name='ops_donghuan_power' AND column_name IN ('circuit_type','rated_current','rated_power','redundancy_group','phase','parent_asset_id','location_cabinet')) OR (table_name='ops_donghuan_point' AND column_name IN ('meter_role','load_class','rated_value','dead_band','stale_sec')) OR (table_name='ops_donghuan_battery' AND column_name IN ('soh_version','soh_detail_json')));"
    try {
      $powerColumns = Get-SqlScalar $powerColumnSql
      Check 'power extension columns present (14)' ($powerColumns -eq '14') "found=$powerColumns/14"
    } catch {
      Check 'power extension columns present (14)' $false $_.Exception.Message
    }

    try {
      $pwTemplates = Get-OpsSqlScalar "SELECT COUNT(*) FROM ops_metric_template WHERE domain_code='power' AND deleted=0;"
      Check 'power metric templates seeded' ([int]$pwTemplates -ge 10) "found=$pwTemplates"
    } catch {
      Check 'power metric templates seeded' $false $_.Exception.Message
    }

    try {
      $pwRules = Get-OpsSqlScalar "SELECT COUNT(*) FROM ops_alert_rule WHERE rule_code LIKE 'PW-%' AND deleted=0;"
      Check 'power alert rules seeded' ([int]$pwRules -ge 10) "found=$pwRules"
    } catch {
      Check 'power alert rules seeded' $false $_.Exception.Message
    }

    try {
      $pwPerms = Get-SqlScalar "SELECT COUNT(*) FROM dg_sys_permission WHERE perm_code IN ('power:read','power:write','power:execute','power:export');"
      Check 'power permission points seeded (4)' ($pwPerms -eq '4') "found=$pwPerms/4"
    } catch {
      Check 'power permission points seeded (4)' $false $_.Exception.Message
    }

    try {
      $pwRolePerms = Get-SqlScalar "SELECT COUNT(*) FROM dg_sys_role_perm rp JOIN dg_sys_role r ON r.id = rp.role_id JOIN dg_sys_permission p ON p.id = rp.perm_id WHERE r.deleted = 0 AND p.perm_code LIKE 'power:%';"
      Check 'power role permissions mapped' ([int]$pwRolePerms -ge 8) "found=$pwRolePerms"
    } catch {
      Check 'power role permissions mapped' $false $_.Exception.Message
    }
  }
} else {
  Write-Host '[WARN] OPS_ENABLED=false，跳过运维库存在性检查。'
}

try {
  $listening = Get-NetTCPConnection -State Listen -LocalPort $TestDbPort -ErrorAction SilentlyContinue
  Check "test port $TestDbPort listening" ($null -ne $listening)
} catch {
  Check "test port $TestDbPort listening" $false $_.Exception.Message
}

Write-Host '--- IDC resource data consistency (mock API) ---'
try {
  $idcHeaders = @{ 'X-DG-User' = 'admin'; 'X-DG-Role' = 'admin' }
  $dcResponse = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/datacenters?current=1&pageSize=200')
  $cabinetResponse = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/cabinets?current=1&pageSize=5000')
  $deviceResponse = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/devices?current=1&pageSize=5000')
  $pduResponse = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/pdu/devices')
  $dashboardStats = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/dashboard/stats')
  $categoryResponse = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/dashboard/device-category')

  $dcList = @($dcResponse.data)
  $cabinetList = @($cabinetResponse.data)
  $deviceList = @($deviceResponse.data)
  $pduList = @($pduResponse.data)

  Check 'idc datacenters exist' ($dcList.Count -gt 0) "count=$($dcList.Count)"
  Check 'idc cabinets exist' ($cabinetList.Count -gt 0) "count=$($cabinetList.Count)"
  Check 'idc devices exist' ($deviceList.Count -gt 0) "count=$($deviceList.Count)"
  Check 'pdu devices exist in unified ledger' ($pduList.Count -gt 0) "count=$($pduList.Count)"

  $dcIds = @{}
  foreach ($dc in $dcList) { $dcIds[[string]$dc.id] = $dc }
  $cabinetMap = @{}
  foreach ($cabinet in $cabinetList) { $cabinetMap[[string]$cabinet.id] = $cabinet }
  $deviceIds = @{}
  foreach ($device in $deviceList) { $deviceIds[[string]$device.id] = $true }

  $orphanCabinets = @($cabinetList | Where-Object { -not $dcIds.ContainsKey([string]$_.datacenterId) })
  Check 'cabinets reference an existing datacenter' ($orphanCabinets.Count -eq 0) "orphans=$($orphanCabinets.Count)"

  $orphanDevices = @($deviceList | Where-Object { -not $cabinetMap.ContainsKey([string]$_.cabinetId) })
  Check 'devices reference an existing cabinet' ($orphanDevices.Count -eq 0) "orphans=$($orphanDevices.Count)"

  $orphanPdu = @($pduList | Where-Object { -not $deviceIds.ContainsKey([string]$_.id) })
  Check 'pdu devices map to the unified device ledger' ($orphanPdu.Count -eq 0) "orphans=$($orphanPdu.Count)"

  $occupied = @{}
  foreach ($cabinet in $cabinetList) { $occupied[[string]$cabinet.id] = New-Object 'System.Collections.Generic.HashSet[int]' }
  $badU = @()
  $badOverlap = @()
  foreach ($device in $deviceList) {
    $cabinetKey = [string]$device.cabinetId
    if (-not $cabinetMap.ContainsKey($cabinetKey)) { continue }
    $cabinet = $cabinetMap[$cabinetKey]
    $startU = [int]$device.startU
    $endU = [int]$device.endU
    if ($startU -lt 1 -or $endU -lt $startU -or $endU -gt [int]$cabinet.uHeight) {
      $badU += [string]$device.id
      continue
    }
    for ($u = $startU; $u -le $endU; $u += 1) {
      if (-not $occupied[$cabinetKey].Add($u)) { $badOverlap += "$($device.id)@U$u" }
    }
  }
  Check 'device U positions stay within cabinet height' ($badU.Count -eq 0) "invalid=$($badU.Count)"
  Check 'no overlapping device U positions in a cabinet' ($badOverlap.Count -eq 0) "overlaps=$($badOverlap.Count)"

  $badUsedU = @()
  foreach ($cabinet in $cabinetList) {
    $actualUsedU = $occupied[[string]$cabinet.id].Count
    if ([int]$cabinet.usedU -ne $actualUsedU) { $badUsedU += "$($cabinet.id):$($cabinet.usedU)!=$actualUsedU" }
  }
  Check 'cabinet usedU matches mounted devices' ($badUsedU.Count -eq 0) "mismatch=$($badUsedU.Count)"

  $badDcStats = @()
  foreach ($dc in $dcList) {
    $dcCabinetCount = @($cabinetList | Where-Object { [string]$_.datacenterId -eq [string]$dc.id }).Count
    $dcUsedCabinetCount = @($cabinetList | Where-Object { [string]$_.datacenterId -eq [string]$dc.id -and [int]$_.usedU -gt 0 }).Count
    if ([int]$dc.totalCabinets -ne $dcCabinetCount -or [int]$dc.usedCabinets -ne $dcUsedCabinetCount) {
      $badDcStats += "$($dc.id):$($dc.totalCabinets)/$($dc.usedCabinets)!=$dcCabinetCount/$dcUsedCabinetCount"
    }
  }
  Check 'datacenter cabinet counters match cabinet data' ($badDcStats.Count -eq 0) "mismatch=$($badDcStats.Count)"

  Check 'dashboard deviceCount matches device ledger' ([int]$dashboardStats.data.deviceCount -eq $deviceList.Count) "stat=$($dashboardStats.data.deviceCount) actual=$($deviceList.Count)"
  Check 'dashboard cabinetCount matches cabinet data' ([int]$dashboardStats.data.cabinetCount -eq $cabinetList.Count) "stat=$($dashboardStats.data.cabinetCount) actual=$($cabinetList.Count)"
  Check 'dashboard datacenterCount matches datacenters' ([int]$dashboardStats.data.datacenterCount -eq $dcList.Count) "stat=$($dashboardStats.data.datacenterCount) actual=$($dcList.Count)"

  $pduCategory = @($categoryResponse.data | Where-Object { [string]$_.category -eq 'pdu' })
  $pduCategoryCount = 0
  if ($pduCategory.Count -gt 0) { $pduCategoryCount = [int]$pduCategory[0].count }
  Check 'device category pdu count matches pdu ledger' ($pduCategoryCount -eq $pduList.Count) "category=$pduCategoryCount pdu=$($pduList.Count)"

  $topologyProblems = @()
  foreach ($dc in $dcList) {
    $topology = Invoke-RestMethod -Headers $idcHeaders -TimeoutSec 15 -Uri ($BaseUrl + '/api/idc/topology/' + [string]$dc.id)
    $nodes = @($topology.data.nodes)
    $edges = @($topology.data.edges)
    $nodeIds = @{}
    foreach ($node in $nodes) { $nodeIds[[string]$node.id] = $true }
    $expectedNodes = @($deviceList | Where-Object {
        [string]$_.cabinetId -ne '' -and
        $cabinetMap.ContainsKey([string]$_.cabinetId) -and
        [string]$cabinetMap[[string]$_.cabinetId].datacenterId -eq [string]$dc.id
      }).Count
    if ($nodes.Count -ne $expectedNodes) { $topologyProblems += "$($dc.id):nodes $($nodes.Count)!=$expectedNodes" }
    $badEdges = @($edges | Where-Object { -not $nodeIds.ContainsKey([string]$_.source) -or -not $nodeIds.ContainsKey([string]$_.target) })
    if ($badEdges.Count -gt 0) { $topologyProblems += "$($dc.id):dangling edges $($badEdges.Count)" }
  }
  Check 'datacenter topology nodes and edges are consistent' ($topologyProblems.Count -eq 0) ($topologyProblems -join '; ')
} catch {
  Check 'idc resource data consistency' $false $_.Exception.Message
}

Write-Host '--- Cross-module data consistency ---'
try {
  $assetInventory = Get-SqlScalar "SELECT CONCAT(COALESCE(SUM(entity_type = 'datacenter'), 0), '/', COALESCE(SUM(entity_type = 'cabinet'), 0), '/', COALESCE(SUM(entity_type = 'device'), 0)) FROM dg_asset WHERE deleted = 0;"
  Write-Host "[INFO] assets datacenter/cabinet/device = $assetInventory"
  if ($assetInventory -eq '0/0/0') {
    Write-Host '[WARN] No governance assets yet. Run a collection task to populate data.'
  }
} catch {
  Write-Host "[WARN] Failed to read asset inventory: $($_.Exception.Message)"
}

try {
  $moduleStats = Get-SqlScalar "SELECT CONCAT((SELECT COUNT(*) FROM dg_import_task), ' imports / ', (SELECT COUNT(*) FROM dg_clean_job WHERE deleted = 0), ' clean jobs / ', (SELECT COUNT(*) FROM dg_quality_job WHERE deleted = 0), ' quality jobs / ', (SELECT COUNT(*) FROM dg_lineage), ' lineage edges');"
  Write-Host "[INFO] $moduleStats"
} catch {
  Write-Host "[WARN] Failed to read module stats: $($_.Exception.Message)"
}

Check-SqlZero 'cabinet references an existing datacenter' "SELECT COUNT(*) FROM dg_asset c WHERE c.deleted = 0 AND c.entity_type = 'cabinet' AND c.datacenter_code IS NOT NULL AND c.datacenter_code <> '' AND NOT EXISTS (SELECT 1 FROM dg_asset d WHERE d.deleted = 0 AND d.entity_type = 'datacenter' AND d.asset_code = c.datacenter_code);"
Check-SqlZero 'device references an existing cabinet' "SELECT COUNT(*) FROM dg_asset v WHERE v.deleted = 0 AND v.entity_type = 'device' AND v.cabinet_code IS NOT NULL AND v.cabinet_code <> '' AND NOT EXISTS (SELECT 1 FROM dg_asset c WHERE c.deleted = 0 AND c.entity_type = 'cabinet' AND c.asset_code = v.cabinet_code);"
Check-SqlZero 'clean results link to clean jobs' "SELECT COUNT(*) FROM dg_clean_result r LEFT JOIN dg_clean_job j ON j.id = r.job_id WHERE j.id IS NULL;"
Check-SqlZero 'quality results link to quality jobs' "SELECT COUNT(*) FROM dg_quality_result r LEFT JOIN dg_quality_job j ON j.id = r.job_id WHERE j.id IS NULL;"
Check-SqlZero 'lineage node types are registered' "SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) NOT IN ('source','metadata','asset','import','clean','quality','ledger','model','feature','dataset','release','component') OR CAST(l.downstream_type AS CHAR) NOT IN ('source','metadata','asset','import','clean','quality','ledger','model','feature','dataset','release','component');"
Check-SqlZero 'lineage clean nodes map to clean jobs' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'clean' AND l.upstream_id NOT IN (SELECT id FROM dg_clean_job)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'clean' AND l.downstream_id NOT IN (SELECT id FROM dg_clean_job));"
Check-SqlZero 'lineage quality nodes map to quality jobs' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'quality' AND l.upstream_id NOT IN (SELECT id FROM dg_quality_job)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'quality' AND l.downstream_id NOT IN (SELECT id FROM dg_quality_job));"
Check-SqlZero 'lineage asset nodes map to assets' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'asset' AND l.upstream_id NOT IN (SELECT id FROM dg_asset)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'asset' AND l.downstream_id NOT IN (SELECT id FROM dg_asset));"
Check-SqlZero 'lineage source nodes map to metadata sources' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'source' AND l.upstream_id NOT IN (SELECT id FROM dg_metadata_source)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'source' AND l.downstream_id NOT IN (SELECT id FROM dg_metadata_source));"
Check-SqlZero 'lineage metadata nodes map to metadata' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'metadata' AND l.upstream_id NOT IN (SELECT id FROM dg_metadata)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'metadata' AND l.downstream_id NOT IN (SELECT id FROM dg_metadata));"
Check-SqlZero 'lineage import nodes map to import tasks' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'import' AND l.upstream_id NOT IN (SELECT id FROM dg_import_task)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'import' AND l.downstream_id NOT IN (SELECT id FROM dg_import_task));"
Check-SqlZero 'lineage ledger nodes map to asset ledger' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'ledger' AND l.upstream_id NOT IN (SELECT id FROM dg_asset_ledger)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'ledger' AND l.downstream_id NOT IN (SELECT id FROM dg_asset_ledger));"
Check-SqlZero 'lineage model nodes map to ops models' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'model' AND l.upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_model)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'model' AND l.downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_model));"
Check-SqlZero 'lineage feature nodes map to ops features' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'feature' AND l.upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_feature)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'feature' AND l.downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_feature));"
Check-SqlZero 'lineage dataset nodes map to scene datasets' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'dataset' AND l.upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_scene_dataset)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'dataset' AND l.downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.ops_scene_dataset));"
Check-SqlZero 'lineage release nodes map to algo releases' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'release' AND l.upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.algo_release)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'release' AND l.downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.algo_release));"
Check-SqlZero 'lineage component nodes map to tech asset versions' "SELECT (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.upstream_type AS CHAR) = 'component' AND l.upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.tech_asset_version)) + (SELECT COUNT(*) FROM dg_lineage l WHERE CAST(l.downstream_type AS CHAR) = 'component' AND l.downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM $OpsDbName.tech_asset_version));"

if ($OpsEnabled -ne 'false' -and $PowerEnabled -ne 'false') {
  Write-Host '--- Power data consistency ---'
  Check-OpsSqlZero 'power circuits reference existing assets' "SELECT COUNT(*) FROM ops_donghuan_power p WHERE p.deleted = 0 AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = p.asset_id AND a.deleted = 0);"
  Check-OpsSqlZero 'power points reference existing assets' "SELECT COUNT(*) FROM ops_donghuan_point pt WHERE pt.deleted = 0 AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = pt.asset_id AND a.deleted = 0);"
  Check-OpsSqlZero 'power batteries reference existing assets' "SELECT COUNT(*) FROM ops_donghuan_battery b WHERE b.deleted = 0 AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = b.asset_id AND a.deleted = 0);"
  Check-OpsSqlZero 'power events reference existing assets' "SELECT COUNT(*) FROM ops_power_event e WHERE e.deleted = 0 AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = e.asset_id AND a.deleted = 0);"
  Check-OpsSqlZero 'power controls reference existing assets' "SELECT COUNT(*) FROM ops_power_control c WHERE c.deleted = 0 AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = c.asset_id AND a.deleted = 0);"
  Check-OpsSqlZero 'power topology edges reference existing assets' "SELECT COUNT(*) FROM ops_topology_rel t WHERE t.deleted = 0 AND t.rel_type = 'power_feed' AND ((t.src_type = 'asset' AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = t.src_id AND a.deleted = 0)) OR (t.dst_type = 'asset' AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = t.dst_id AND a.deleted = 0)));"
  Check-OpsSqlZero 'power control approvals are complete' "SELECT COUNT(*) FROM ops_power_control c WHERE c.deleted = 0 AND c.approval_status = 'approved' AND (c.approver IS NULL OR c.approver = '');"
  Check-OpsSqlZero 'battery lifecycle status matches health score' "SELECT COUNT(*) FROM ops_donghuan_battery b WHERE b.deleted = 0 AND b.health_score IS NOT NULL AND ((b.health_score < 60 AND b.status <> 'critical') OR (b.health_score >= 60 AND b.health_score < 80 AND b.status <> 'warning') OR (b.health_score >= 80 AND b.status <> 'normal'));"
}

Write-Host ''
if ($failures.Count -gt 0) {
  Write-Host "[RESULT] $($failures.Count) check(s) failed: $($failures -join ', ')"
  exit 1
}
Write-Host '[RESULT] All deployment checks passed.'
exit 0
