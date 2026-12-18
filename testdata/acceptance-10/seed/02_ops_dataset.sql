-- ============================================================================
-- §10.5 验收数据准备 —— 运维侧数据集（可重复导入）
--
-- 内容：
--   资产投影：机房 3 / 机柜 36 / 设备 60（与治理侧 ACC10 数据集一一对应）
--   告警规则：新增 3 条（含持续时长与作用域），与 002_seed_demo 的 2 条合计 ≥5
--   服务映射：1 条（支撑 I3 事件的影响面判定）
--
-- 约定：external_id 与治理侧一致，ON DUPLICATE KEY UPDATE 保证幂等。
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- 1. 资产投影：机房
-- ---------------------------------------------------------------------------
INSERT INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('ACC10-DC-A', 'DC-ACCA', '验收机房 A', 'datacenter', NULL, 'datacenter',
   'DC-ACCA', NULL, 'active', NOW(), NOW(), NOW(), 0),
  ('ACC10-DC-B', 'DC-ACCB', '验收机房 B', 'datacenter', NULL, 'datacenter',
   'DC-ACCB', NULL, 'active', NOW(), NOW(), NOW(), 0),
  ('ACC10-DC-C', 'DC-ACCC', '验收机房 C', 'datacenter', NULL, 'datacenter',
   'DC-ACCC', NULL, 'active', NOW(), NOW(), NOW(), 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), asset_name = VALUES(asset_name),
  datacenter_code = VALUES(datacenter_code), status = VALUES(status),
  deleted = 0, update_time = NOW();

-- ---------------------------------------------------------------------------
-- 2. 资产投影：机柜（每机房 12）
-- ---------------------------------------------------------------------------
INSERT INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('ACC10-CAB-', d.code, '-', LPAD(n, 2, '0')),
  CONCAT('CAB-', d.code, LPAD(n, 2, '0')),
  CONCAT('验收机柜 ', d.code, '-', LPAD(n, 2, '0')),
  'cabinet', NULL, 'cabinet', d.dc_code,
  CONCAT('CAB-', d.code, LPAD(n, 2, '0')),
  'normal', NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'A' AS code, 'DC-ACCA' AS dc_code
   UNION ALL SELECT 'B', 'DC-ACCB'
   UNION ALL SELECT 'C', 'DC-ACCC') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
   UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12) nums)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), asset_name = VALUES(asset_name),
  datacenter_code = VALUES(datacenter_code), cabinet_code = VALUES(cabinet_code),
  deleted = 0, update_time = NOW();

-- ---------------------------------------------------------------------------
-- 3. 资产投影：设备（每机房 20）
-- ---------------------------------------------------------------------------
INSERT INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('ACC10-DEV-', d.code, '-', LPAD(n, 2, '0')),
  CONCAT('SRV-', d.code, LPAD(n, 3, '0')),
  CONCAT('验收服务器 ', d.code, '-', LPAD(n, 2, '0')),
  'device', 'Server', 'device', d.dc_code,
  CONCAT('CAB-', d.code, LPAD(((n - 1) % 12) + 1, 2, '0')),
  'in_use', NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'A' AS code, 'DC-ACCA' AS dc_code
   UNION ALL SELECT 'B', 'DC-ACCB'
   UNION ALL SELECT 'C', 'DC-ACCC') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
   UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12
   UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16
   UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20) nums)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), asset_name = VALUES(asset_name),
  datacenter_code = VALUES(datacenter_code), cabinet_code = VALUES(cabinet_code),
  deleted = 0, update_time = NOW();

-- ---------------------------------------------------------------------------
-- 4. 指标模板（5 个，保证 ≥5 与既有数据无关）
-- ---------------------------------------------------------------------------
INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ACC10_CPU_USAGE', '验收-CPU 使用率', 'device', 'number', '%', 1, 1,
   NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_MEM_USAGE', '验收-内存使用率', 'device', 'number', '%', 1, 1,
   NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_DISK_USAGE', '验收-磁盘使用率', 'device', 'number', '%', 1, 1,
   NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_TEMPERATURE', '验收-机房温度', 'donghuan', 'number', '℃', 1, 1,
   NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_PORT_IN_OCTETS', '验收-端口入流量', 'network', 'number', 'bps', 1, 1,
   NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  status = 1,
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 4.1 采集源（device / donghuan / network 各 1）
-- ---------------------------------------------------------------------------
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, host, port, config_json, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ACC10_SRC_DEVICE', '验收-设备采集源', 'device', 'http', '127.0.0.1', 9100,
   JSON_OBJECT('timeoutMs', 5000), 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_SRC_DONGHUAN', '验收-动环采集源', 'donghuan', 'modbus', '127.0.0.1', 502,
   JSON_OBJECT('timeoutMs', 5000), 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('ACC10_SRC_NETWORK', '验收-网络采集源', 'network', 'snmp', '127.0.0.1', 161,
   JSON_OBJECT('community', 'acceptance'), 1, NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  status = 1,
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 4.2 采集任务（每个采集源 1 个）
-- ---------------------------------------------------------------------------
INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms,
   retry_times, status, create_time, update_time, create_by, update_by, deleted)
(SELECT 'ACC10_TSK_DEVICE', '验收-设备采集任务', id, 'http', 5,
        JSON_ARRAY('ACC10_CPU_USAGE', 'ACC10_MEM_USAGE', 'ACC10_DISK_USAGE'),
        10000, 1, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0
   FROM ops_collect_source WHERE source_code = 'ACC10_SRC_DEVICE' AND deleted = 0)
ON DUPLICATE KEY UPDATE status = 1, deleted = 0, update_time = NOW();

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms,
   retry_times, status, create_time, update_time, create_by, update_by, deleted)
(SELECT 'ACC10_TSK_DONGHUAN', '验收-动环采集任务', id, 'modbus', 5,
        JSON_ARRAY('ACC10_TEMPERATURE'), 10000, 1, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0
   FROM ops_collect_source WHERE source_code = 'ACC10_SRC_DONGHUAN' AND deleted = 0)
ON DUPLICATE KEY UPDATE status = 1, deleted = 0, update_time = NOW();

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms,
   retry_times, status, create_time, update_time, create_by, update_by, deleted)
(SELECT 'ACC10_TSK_NETWORK', '验收-网络采集任务', id, 'snmp', 5,
        JSON_ARRAY('ACC10_PORT_IN_OCTETS'), 10000, 1, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0
   FROM ops_collect_source WHERE source_code = 'ACC10_SRC_NETWORK' AND deleted = 0)
ON DUPLICATE KEY UPDATE status = 1, deleted = 0, update_time = NOW();

-- ---------------------------------------------------------------------------
-- 5. 告警规则（补充 5 条，累计 ≥5；均含持续时长与作用域）
-- ---------------------------------------------------------------------------
INSERT INTO ops_alert_rule
  (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
   level, silence_sec, notify_channels, auto_ticket, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('acc10_memory_high', '验收-内存使用率过高', 'device', 'memory_usage', 'gt', 80, 180,
   'major', 300, JSON_ARRAY('dingtalk'), 0, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('acc10_port_in_high', '验收-端口入流量过高', 'network', 'port_in_octets', 'gt', 2000000, 300,
   'warning', 600, JSON_ARRAY('email'), 0, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('acc10_temp_low', '验收-机房温度过低', 'donghuan', 'temperature', 'lt', 16, 120,
   'critical', 300, JSON_ARRAY('dingtalk', 'email'), 1, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('acc10_disk_high', '验收-磁盘使用率过高', 'device', 'disk_usage', 'gt', 85, 600,
   'major', 600, JSON_ARRAY('dingtalk'), 1, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('acc10_cpu_high', '验收-CPU 使用率过高', 'device', 'cpu_usage', 'gt', 90, 300,
   'warning', 300, JSON_ARRAY('email'), 0, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  threshold = VALUES(threshold),
  duration_sec = VALUES(duration_sec),
  level = VALUES(level),
  status = 1,
  deleted = 0,
  update_time = NOW();

INSERT INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
SELECT r.id, 'all', '', NOW(), NOW(), 'acceptance', 'acceptance', 0
FROM ops_alert_rule r
WHERE r.deleted = 0
  AND r.rule_code IN ('acc10_memory_high', 'acc10_port_in_high', 'acc10_temp_low',
                      'acc10_disk_high', 'acc10_cpu_high')
ON DUPLICATE KEY UPDATE
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 5. 服务映射（I3 影响面判定依赖）
-- ---------------------------------------------------------------------------
INSERT INTO ops_service_map
  (service_code, service_name, asset_id, tenant_code, criticality, status, owner_name,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SVC-ACC10-ORDER', '验收订单服务', 'ACC10-DEV-A-01', 'tenant-acc10', 'critical', 1,
   'acceptance', NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('SVC-ACC10-ORDER', '验收订单服务', 'ACC10-DEV-A-02', 'tenant-acc10', 'critical', 1,
   'acceptance', NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('SVC-ACC10-ORDER', '验收订单服务', 'ACC10-DEV-A-03', 'tenant-acc10', 'critical', 1,
   'acceptance', NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  criticality = 'critical',
  status = 1,
  deleted = 0,
  update_time = NOW();
