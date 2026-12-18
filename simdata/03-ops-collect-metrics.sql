-- ============================================================================
-- 03-ops-collect-metrics.sql
-- 智慧运维模块 —— 采集源 / 任务 / 指标模板 / 采集日志 / 快照 / 最新值 / 聚合 / 厂商绑定
-- Schema: itop_ops
-- 目标行数：
--   ops_collect_source      40
--   ops_collect_task        30
--   ops_metric_template     60
--   ops_collect_log        200
--   ops_metric_snapshot    ~12,000 (存储过程生成)
--   ops_metric_latest      10,800
--   ops_metric_rollup      ~10,800 (24h × 5min bucket)
--   ops_metric_binding      50 (SNMP OID 30 + HTTP path 20)
-- 约定：所有 INSERT 用 ON DUPLICATE KEY UPDATE 幂等
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- PART 1. 采集源 ops_collect_source —— 40 条
-- domain 分布：device 12 / donghuan 6 / network 10 / storage 6 / security 3 / compute 3
-- protocol 比例：SNMP 40%(16) / HTTP 30%(12) / Modbus 15%(6) / SSH 10%(4) / Syslog 5%(2)
-- status：85%=1 启用 / 15%=0 停用（失败的源 last_test_result='fail'）
-- ---------------------------------------------------------------------------

-- ---- device domain（12 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-DEV-BJ-001', '北京-SRV001 Prometheus',    'device', 'http', 'BJ-SRV-001', '10.10.1.1', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 2 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-BJ-002', '北京-SRV002 Prometheus',    'device', 'http', 'BJ-SRV-002', '10.10.1.2', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 3 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-BJ-003', '北京-SRV003 SNMP',           'device', 'snmp', 'BJ-SRV-003', '10.10.1.3', 161,
   JSON_OBJECT('community', 'public', 'version', 'v2c', 'timeoutMs', 3000), 'cred-snmp-pub',
   1, DATE_SUB(NOW(), INTERVAL 4 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-BJ-004', '北京-SRV004 SNMP',           'device', 'snmp', 'BJ-SRV-004', '10.10.1.4', 161,
   JSON_OBJECT('community', 'public', 'version', 'v2c', 'timeoutMs', 3000), 'cred-snmp-pub',
   1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-SH-001', '上海-SRV001 SSH',            'device', 'ssh',  'BJ-SRV-005', '10.20.1.5', 22,
   JSON_OBJECT('timeoutMs', 5000, 'bashCmd', 'echo ok'), 'cred-ssh-pri',
   1, DATE_SUB(NOW(), INTERVAL 6 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-SH-002', '上海-SRV002 HTTP',           'device', 'http', 'BJ-SRV-006', '10.20.1.6', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 7 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-SZ-001', '深圳-SRV001 SNMP',           'device', 'snmp', 'BJ-SRV-007', '10.30.1.7', 161,
   JSON_OBJECT('community', 'public', 'version', 'v2c', 'timeoutMs', 3000), 'cred-snmp-pub',
   0, DATE_SUB(NOW(), INTERVAL 2 HOUR),   'fail', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-SZ-002', '深圳-SRV002 HTTP',           'device', 'http', 'BJ-SRV-008', '10.30.1.8', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 8 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-GZ-001', '广州-SRV001 SSH',            'device', 'ssh',  'BJ-SRV-009', '10.40.1.9', 22,
   JSON_OBJECT('timeoutMs', 5000, 'bashCmd', 'echo ok'), 'cred-ssh-pri',
   0, DATE_SUB(NOW(), INTERVAL 4 HOUR),   'fail', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-GZ-002', '广州-SRV002 SNMP',           'device', 'snmp', 'BJ-SRV-010', '10.40.1.10', 161,
   JSON_OBJECT('community', 'public', 'version', 'v2c', 'timeoutMs', 3000), 'cred-snmp-pub',
   1, DATE_SUB(NOW(), INTERVAL 9 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-HZ-001', '杭州-SRV001 HTTP',           'device', 'http', 'BJ-SRV-011', '10.50.1.11', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 10 MINUTE),'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DEV-HZ-002', '杭州-SRV002 HTTP',           'device', 'http', 'BJ-SRV-012', '10.50.1.12', 9100,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/metrics'), 'cred-prom-01',
   1, DATE_SUB(NOW(), INTERVAL 11 MINUTE),'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- donghuan domain（6 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-DH-BJ-001', '北京A机房-动环Modbus',    'donghuan', 'modbus', 'BJ-DH-001', '10.10.2.1', 502,
   JSON_OBJECT('timeoutMs', 3000, 'unitId', 1), 'cred-modbus-01',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DH-BJ-002', '北京B机房-动环Modbus',    'donghuan', 'modbus', 'BJ-DH-002', '10.10.2.2', 502,
   JSON_OBJECT('timeoutMs', 3000, 'unitId', 1), 'cred-modbus-01',
   1, DATE_SUB(NOW(), INTERVAL 2 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DH-SH-001', '上海机房-温湿度HTTP',     'donghuan', 'http',   'BJ-DH-003', '10.20.2.3', 8080,
   JSON_OBJECT('timeoutMs', 3000, 'path', '/api/temp'), 'cred-http-anon',
   1, DATE_SUB(NOW(), INTERVAL 3 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DH-SZ-001', '深圳机房-漏水检测Modbus', 'donghuan', 'modbus', 'BJ-DH-004', '10.30.2.4', 502,
   JSON_OBJECT('timeoutMs', 3000, 'unitId', 2), 'cred-modbus-01',
   0, DATE_SUB(NOW(), INTERVAL 30 MINUTE), 'fail', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DH-GZ-001', '广州机房-UPS SNMP',       'donghuan', 'snmp',   'BJ-DH-005', '10.40.2.5', 161,
   JSON_OBJECT('community', 'donghuan', 'version', 'v2c'), 'cred-snmp-dh',
   1, DATE_SUB(NOW(), INTERVAL 4 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-DH-HZ-001', '杭州机房-精密空调Modbus', 'donghuan', 'modbus', 'BJ-DH-006', '10.50.2.6', 502,
   JSON_OBJECT('timeoutMs', 3000, 'unitId', 3), 'cred-modbus-01',
   1, DATE_SUB(NOW(), INTERVAL 5 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- network domain（10 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-NET-BJ-CORE1', '北京-核心交换机CORE1',  'network', 'snmp', 'BJ-NET-001', '10.10.3.1', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-BJ-CORE2', '北京-核心交换机CORE2',  'network', 'snmp', 'BJ-NET-002', '10.10.3.2', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-BJ-ACC1',  '北京-接入交换机ACC1',   'network', 'snmp', 'BJ-NET-003', '10.10.3.3', 161,
   JSON_OBJECT('community', 'netacc', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 2 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-BJ-ACC2',  '北京-接入交换机ACC2',   'network', 'snmp', 'BJ-NET-004', '10.10.3.4', 161,
   JSON_OBJECT('community', 'netacc', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 2 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-BJ-FW1',   '北京-防火墙FW1',        'network', 'snmp', 'BJ-NET-005', '10.10.3.5', 161,
   JSON_OBJECT('community', 'fwadmin', 'version', 'v2c'), 'cred-snmp-fw',
   1, DATE_SUB(NOW(), INTERVAL 3 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-SH-CORE1', '上海-核心交换机',        'network', 'snmp', 'BJ-NET-006', '10.20.3.6', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 3 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-SZ-CORE1', '深圳-核心交换机',        'network', 'snmp', 'BJ-NET-007', '10.30.3.7', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   0, DATE_SUB(NOW(), INTERVAL 1 HOUR),    'fail', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-GZ-CORE1', '广州-核心交换机',        'network', 'snmp', 'BJ-NET-008', '10.40.3.8', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 4 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-HZ-CORE1', '杭州-核心交换机',        'network', 'snmp', 'BJ-NET-009', '10.50.3.9', 161,
   JSON_OBJECT('community', 'netcore', 'version', 'v2c'), 'cred-snmp-net',
   1, DATE_SUB(NOW(), INTERVAL 4 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-NET-SYSLOG',   '网络设备-Syslog汇聚',    'network', 'syslog', NULL, '10.10.3.10', 514,
   JSON_OBJECT('transport', 'udp', 'timeoutMs', 2000), 'cred-syslog-rw',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- storage domain（6 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-STO-BJ-NAS01', '北京-NAS01 SNMP',      'storage', 'snmp', 'BJ-STO-001', '10.10.4.1', 161,
   JSON_OBJECT('community', 'storage', 'version', 'v2c'), 'cred-snmp-sto',
   1, DATE_SUB(NOW(), INTERVAL 5 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-STO-BJ-CEPH1', '北京-CEPH集群HTTP',    'storage', 'http', 'BJ-STO-002', '10.10.4.2', 8080,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/api/v2/health'), 'cred-sto-ceph',
   1, DATE_SUB(NOW(), INTERVAL 6 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-STO-SH-NAS01', '上海-NAS01 SNMP',      'storage', 'snmp', 'BJ-STO-003', '10.20.4.3', 161,
   JSON_OBJECT('community', 'storage', 'version', 'v2c'), 'cred-snmp-sto',
   1, DATE_SUB(NOW(), INTERVAL 7 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-STO-SZ-STOR1', '深圳-存储阵列SSH',     'storage', 'ssh',  'BJ-STO-004', '10.30.4.4', 22,
   JSON_OBJECT('timeoutMs', 5000, 'bashCmd', 'cli show'), 'cred-ssh-sto',
   1, DATE_SUB(NOW(), INTERVAL 8 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-STO-GZ-STOR1', '广州-存储阵列SNMP',    'storage', 'snmp', 'BJ-STO-005', '10.40.4.5', 161,
   JSON_OBJECT('community', 'storage', 'version', 'v2c'), 'cred-snmp-sto',
   0, DATE_SUB(NOW(), INTERVAL 45 MINUTE), 'fail', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-STO-HZ-STOR1', '杭州-存储阵列HTTP',    'storage', 'http', 'BJ-STO-006', '10.50.4.6', 8080,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/api/status'), 'cred-sto-http',
   1, DATE_SUB(NOW(), INTERVAL 9 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- security domain（3 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-SEC-BJ-SIEM', '北京-SIEM汇聚HTTP',     'security', 'http',   'BJ-SEC-001', '10.10.5.1', 8443,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/api/events'), 'cred-sec-api',
   1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-SEC-SZ-WAF',  '深圳-WAF SNMP',         'security', 'snmp',   'BJ-SEC-002', '10.30.5.2', 161,
   JSON_OBJECT('community', 'security', 'version', 'v2c'), 'cred-snmp-sec',
   1, DATE_SUB(NOW(), INTERVAL 11 MINUTE), 'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-SEC-HZ-LOG',  '杭州-日志审计Syslog',   'security', 'syslog', 'BJ-SEC-003', '10.50.5.3', 514,
   JSON_OBJECT('transport', 'udp', 'timeoutMs', 2000), 'cred-syslog-sec',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- compute domain（3 条） ----
INSERT INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port, config_json, credential_ref,
   status, last_test_time, last_test_result, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SRC-CMP-BJ-K8S1', '北京-K8S集群API',        'compute', 'http', 'BJ-CMP-001', '10.10.6.1', 6443,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/api/v1/nodes'), 'cred-k8s-token',
   1, DATE_SUB(NOW(), INTERVAL 1 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-CMP-SH-K8S1', '上海-K8S集群API',        'compute', 'http', 'BJ-CMP-002', '10.20.6.2', 6443,
   JSON_OBJECT('timeoutMs', 5000, 'path', '/api/v1/nodes'), 'cred-k8s-token',
   1, DATE_SUB(NOW(), INTERVAL 2 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0),
  ('SRC-CMP-SZ-VM1',  '深圳-vCenter SNMP',      'compute', 'snmp', 'BJ-CMP-003', '10.30.6.3', 161,
   JSON_OBJECT('community', 'vcenter', 'version', 'v2c'), 'cred-snmp-vc',
   1, DATE_SUB(NOW(), INTERVAL 3 MINUTE),  'ok', NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  status = VALUES(status), last_test_result = VALUES(last_test_result),
  config_json = VALUES(config_json), update_time = NOW();

-- ---- 补充 device 到 12 条，network 到 10 条（上面已经凑齐了，检查数量） ----
-- 总数 12 + 6 + 10 + 6 + 3 + 3 = 40 ✓


-- ---------------------------------------------------------------------------
-- PART 2. 采集任务 ops_collect_task —— 30 条
-- 每条绑定一个 source，interval 覆盖 5/15/30/60 分钟
-- ---------------------------------------------------------------------------

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms, retry_times,
   status, last_run_at, last_status, last_error, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT * FROM (
  -- device domain 12 条（interval 5/15/30 混合）
  SELECT 'TSK-DEV-BJ-001-CPU' AS task_code, '北京SRV001-CPU采集' AS task_name, id AS source_id,
    'http' AS adapter, 5 AS interval_min,
    JSON_ARRAY('cpu_usage', 'cpu_load_avg1', 'cpu_load_avg5') AS metric_codes,
    10000 AS timeout_ms, 2 AS retry_times, 1 AS status,
    DATE_SUB(NOW(), INTERVAL 5 MINUTE) AS last_run_at, 'success' AS last_status, NULL AS last_error,
    DATE_ADD(NOW(), INTERVAL 2 MINUTE) AS next_run_at,
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-BJ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-BJ-001-MEM-DISK', '北京SRV001-内存磁盘', id, 'http', 5,
    JSON_ARRAY('memory_usage', 'disk_usage_root', 'disk_usage_data', 'disk_io_read_mbps', 'disk_io_write_mbps'),
    10000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 3 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-BJ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-BJ-002-ALL', '北京SRV002-全量采集', id, 'http', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root', 'disk_usage_data', 'network_rx_mbps', 'network_tx_mbps'),
    10000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 4 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-BJ-002' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-BJ-003-SNMP', '北京SRV003-SNMP全量', id, 'snmp', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 1 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-BJ-003' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-BJ-004-SNMP', '北京SRV004-SNMP全量', id, 'snmp', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 1 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-BJ-004' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-SH-001-SSH', '上海SRV001-SSH采集', id, 'ssh', 15,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root'),
    15000, 1, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 5 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-SH-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-SH-002-HTTP', '上海SRV002-HTTP全量', id, 'http', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root', 'network_rx_mbps', 'network_tx_mbps'),
    10000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 2 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-SH-002' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-SZ-001', '深圳SRV001-停用', id, 'snmp', 5,
    JSON_ARRAY('cpu_usage'), 8000, 2, 0,
    DATE_SUB(NOW(), INTERVAL 2 HOUR), 'failed', 'Source unreachable',
    NULL, NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-SZ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-SZ-002', '深圳SRV002-HTTP全量', id, 'http', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root'),
    10000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 3 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-SZ-002' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-GZ-001', '广州SRV001-停用', id, 'ssh', 15,
    JSON_ARRAY('cpu_usage'), 15000, 1, 0,
    DATE_SUB(NOW(), INTERVAL 4 HOUR), 'failed', 'SSH connection refused',
    NULL, NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-GZ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-GZ-002', '广州SRV002-SNMP全量', id, 'snmp', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 2 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DEV-GZ-002' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DEV-HZ-001-002', '杭州SRV001+002-批量', a.id, 'http', 5,
    JSON_ARRAY('cpu_usage', 'memory_usage', 'disk_usage_root', 'network_rx_mbps', 'network_tx_mbps'),
    10000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL,
    DATE_ADD(NOW(), INTERVAL 1 MINUTE), NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source a WHERE a.source_code = 'SRC-DEV-HZ-001' AND a.deleted = 0
) t ON DUPLICATE KEY UPDATE
  interval_min = VALUES(interval_min), status = VALUES(status),
  last_status = VALUES(last_status), next_run_at = VALUES(next_run_at),
  update_time = NOW();

-- device 12 条 ✓

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms, retry_times,
   status, last_run_at, last_status, last_error, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT * FROM (
  -- donghuan domain 5 条
  SELECT 'TSK-DH-BJ-TEMP', '北京A机房-温度采集', id, 'modbus', 5,
    JSON_ARRAY('temperature', 'humidity'), 8000, 2, 1,
    DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 2 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DH-BJ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DH-BJ-UPS', '北京B机房-UPS状态', id, 'modbus', 15,
    JSON_ARRAY('ups_input_voltage', 'ups_battery_level', 'ups_load_percent'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 5 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DH-BJ-002' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DH-SH-TEMP', '上海机房-温湿度', id, 'http', 5,
    JSON_ARRAY('temperature', 'humidity'), 5000, 2, 1,
    DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 3 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DH-SH-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DH-GZ-UPS', '广州机房-UPS SNMP', id, 'snmp', 5,
    JSON_ARRAY('ups_input_voltage', 'ups_battery_level', 'ups_load_percent'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 1 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DH-GZ-001' AND deleted = 0

  UNION ALL
  SELECT 'TSK-DH-HZ-AIRCON', '杭州机房-精密空调', id, 'modbus', 5,
    JSON_ARRAY('temperature', 'humidity', 'aircon_run_status'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 2 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-DH-HZ-001' AND deleted = 0
) t ON DUPLICATE KEY UPDATE
  interval_min = VALUES(interval_min), status = VALUES(status),
  last_status = VALUES(last_status), next_run_at = VALUES(next_run_at),
  update_time = NOW();
-- donghuan 5 条 ✓

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms, retry_times,
   status, last_run_at, last_status, last_error, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT * FROM (
  -- network domain 5 条
  SELECT 'TSK-NET-BJ-CORE', '北京核心交换机-SNMP', id, 'snmp', 5,
    JSON_ARRAY('switch_cpu_usage', 'switch_mem_usage', 'port_in_octets', 'port_out_octets', 'port_status'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 1 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-NET-BJ-CORE1' AND deleted = 0

  UNION ALL
  SELECT 'TSK-NET-BJ-CORE2', '北京核心交换机2-SNMP', id, 'snmp', 5,
    JSON_ARRAY('switch_cpu_usage', 'switch_mem_usage', 'port_in_octets', 'port_out_octets'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 1 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-NET-BJ-CORE2' AND deleted = 0

  UNION ALL
  SELECT 'TSK-NET-BJ-ACC', '北京接入交换机-SNMP', id, 'snmp', 15,
    JSON_ARRAY('switch_cpu_usage', 'port_status'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 5 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-NET-BJ-ACC1' AND deleted = 0

  UNION ALL
  SELECT 'TSK-NET-BJ-FW', '北京防火墙-SNMP', id, 'snmp', 5,
    JSON_ARRAY('fw_cpu_usage', 'fw_session_count', 'fw_block_count'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 2 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-NET-BJ-FW1' AND deleted = 0

  UNION ALL
  SELECT 'TSK-NET-ALL-SYSLOG', '全网-Syslog采集', id, 'syslog', 60,
    JSON_ARRAY('syslog_msg_count', 'syslog_error_count'),
    5000, 1, 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 10 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-NET-SYSLOG' AND deleted = 0
) t ON DUPLICATE KEY UPDATE
  interval_min = VALUES(interval_min), status = VALUES(status),
  last_status = VALUES(last_status), next_run_at = VALUES(next_run_at),
  update_time = NOW();
-- network 5 条 ✓

INSERT INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes, timeout_ms, retry_times,
   status, last_run_at, last_status, last_error, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT * FROM (
  -- storage domain 4 条
  SELECT 'TSK-STO-BJ-NAS', '北京NAS-SNMP', id, 'snmp', 15,
    JSON_ARRAY('nas_capacity_used', 'nas_capacity_total', 'nas_io_usage'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 5 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-STO-BJ-NAS01' AND deleted = 0

  UNION ALL
  SELECT 'TSK-STO-BJ-CEPH', '北京CEPH-健康检查', id, 'http', 30,
    JSON_ARRAY('ceph_health_status', 'ceph_pg_active', 'ceph_disk_usage'),
    5000, 2, 1, DATE_SUB(NOW(), INTERVAL 20 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 10 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-STO-BJ-CEPH1' AND deleted = 0

  UNION ALL
  SELECT 'TSK-STO-SH-NAS', '上海NAS-SNMP', id, 'snmp', 15,
    JSON_ARRAY('nas_capacity_used', 'nas_capacity_total'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 5 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-STO-SH-NAS01' AND deleted = 0

  UNION ALL
  SELECT 'TSK-STO-HZ-STOR', '杭州存储-HTTP', id, 'http', 5,
    JSON_ARRAY('stor_latency_ms', 'stor_ops_per_sec', 'stor_bandwidth_mbps'),
    5000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 2 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-STO-HZ-STOR1' AND deleted = 0

  -- security domain 2 条
  UNION ALL
  SELECT 'TSK-SEC-BJ-SIEM', '北京SIEM-事件统计', id, 'http', 30,
    JSON_ARRAY('siem_event_count', 'siem_alert_count', 'siem_block_count'),
    5000, 2, 1, DATE_SUB(NOW(), INTERVAL 20 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 10 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-SEC-BJ-SIEM' AND deleted = 0

  UNION ALL
  SELECT 'TSK-SEC-SZ-WAF', '深圳WAF-SNMP', id, 'snmp', 5,
    JSON_ARRAY('waf_req_per_sec', 'waf_block_count', 'waf_attack_count'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 3 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-SEC-SZ-WAF' AND deleted = 0

  -- compute domain 2 条
  UNION ALL
  SELECT 'TSK-CMP-BJ-K8S', '北京K8S-节点指标', id, 'http', 5,
    JSON_ARRAY('k8s_node_cpu', 'k8s_node_mem', 'k8s_pod_count', 'k8s_pod_restart_count'),
    5000, 2, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 1 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-CMP-BJ-K8S1' AND deleted = 0

  UNION ALL
  SELECT 'TSK-CMP-SZ-VM', '深圳vCenter-SNMP', id, 'snmp', 15,
    JSON_ARRAY('vc_host_cpu_usage', 'vc_host_mem_usage', 'vc_vm_count', 'vc_vm_running_count'),
    8000, 2, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 'success', NULL, DATE_ADD(NOW(), INTERVAL 5 MINUTE),
    NOW() AS create_time, NOW() AS update_time, 'sim' AS create_by, 'sim' AS update_by, 0 AS deleted
  FROM ops_collect_source WHERE source_code = 'SRC-CMP-SZ-VM1' AND deleted = 0
) t ON DUPLICATE KEY UPDATE
  interval_min = VALUES(interval_min), status = VALUES(status),
  last_status = VALUES(last_status), next_run_at = VALUES(next_run_at),
  update_time = NOW();
-- storage 4 + security 2 + compute 2 = 8 条 ✓
-- 总计 12 + 5 + 5 + 8 = 30 ✓


-- ---------------------------------------------------------------------------
-- PART 3. 指标模板 ops_metric_template —— 60 条
-- device 12 / donghuan 10 / network 12 / storage 10 / security 8 / compute 8
-- ---------------------------------------------------------------------------

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- device domain 12 条
  ('cpu_usage', 'CPU 使用率', 'device', 'number', '%', 1, 1,
   '1.3.6.1.4.1.2021.11.9.0', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('cpu_load_avg1', 'CPU 负载 1 分钟', 'device', 'number', '', 0.01, 1,
   '1.3.6.1.4.1.2021.10.1.3.1', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('cpu_load_avg5', 'CPU 负载 5 分钟', 'device', 'number', '', 0.01, 1,
   '1.3.6.1.4.1.2021.10.1.4.1', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage', '内存使用率', 'device', 'number', '%', 1, 1,
   '1.3.6.1.4.1.2021.4.6.0', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_root', '根分区使用率', 'device', 'number', '%', 1, 1,
   '1.3.6.1.4.1.2021.9.1.9.1.3', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_data', '数据分区使用率', 'device', 'number', '%', 1, 1,
   '1.3.6.1.4.1.2021.9.1.9.1.3', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_io_read_mbps', '磁盘读速率', 'device', 'number', 'Mbps', 0.0001, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_io_write_mbps', '磁盘写速率', 'device', 'number', 'Mbps', 0.0001, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('network_rx_mbps', '网络入速率', 'device', 'number', 'Mbps', 0.0001, 1,
   '1.3.6.1.2.1.2.2.1.10', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('network_tx_mbps', '网络出速率', 'device', 'number', 'Mbps', 0.0001, 1,
   '1.3.6.1.2.1.2.2.1.16', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('process_count', '进程数', 'device', 'number', '', 1, 1,
   '1.3.6.1.4.1.2021.2.12.0', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('uptime_days', '运行天数', 'device', 'number', '天', 0.011574, 1,
   '1.3.6.1.2.1.25.1.1.1.7.0', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();

-- device 12 ✓

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- donghuan domain 10 条
  ('temperature', '环境温度', 'donghuan', 'number', '℃', 0.1, 1,
   NULL, '40001', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('humidity', '环境湿度', 'donghuan', 'number', '%RH', 0.1, 1,
   NULL, '40002', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_input_voltage', 'UPS 输入电压', 'donghuan', 'number', 'V', 0.1, 1,
   '1.3.6.1.4.1.4761.3.5.2.1.2', '40003', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_output_voltage', 'UPS 输出电压', 'donghuan', 'number', 'V', 0.1, 1,
   '1.3.6.1.4.1.4761.3.5.2.1.5', '40004', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_battery_level', 'UPS 电池电量', 'donghuan', 'number', '%', 1, 1,
   '1.3.6.1.4.1.4761.3.5.1.1.2', '40005', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_load_percent', 'UPS 负载率', 'donghuan', 'number', '%', 0.1, 1,
   '1.3.6.1.4.1.4761.3.5.2.1.16', '40006', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('aircon_run_status', '空调运行状态', 'donghuan', 'number', '', 1, 1,
   NULL, '40007', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('aircon_cooling_temp', '空调送风温度', 'donghuan', 'number', '℃', 0.1, 1,
   NULL, '40008', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('water_leak_status', '漏水状态', 'donghuan', 'number', '', 1, 1,
   NULL, '40009', NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('smoke_status', '烟感状态', 'donghuan', 'number', '', 1, 1,
   NULL, '40010', NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();
-- donghuan 10 ✓

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- network domain 12 条
  ('switch_cpu_usage', '交换机 CPU 使用率', 'network', 'number', '%', 0.01, 1,
   '1.3.6.1.4.1.9.9.109.1.1.1.1.8', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_mem_usage', '交换机内存使用率', 'network', 'number', '%', 1, 1,
   '1.3.6.1.4.1.9.9.221.1.1.1.1.12', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_in_octets', '端口入流量', 'network', 'number', 'bps', 8, 1,
   '1.3.6.1.2.1.2.2.1.10', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_out_octets', '端口出流量', 'network', 'number', 'bps', 8, 1,
   '1.3.6.1.2.1.2.2.1.16', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_status', '端口状态', 'network', 'number', '', 1, 1,
   '1.3.6.1.2.1.2.2.1.8', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_up_count', 'UP 端口数', 'network', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_error_rate', '端口错误率', 'network', 'number', '%', 0.0001, 1,
   '1.3.6.1.2.1.2.2.1.14', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_cpu_usage', '防火墙 CPU 使用率', 'network', 'number', '%', 0.01, 1,
   '1.3.6.1.4.1.39140.1.1.1.1.1', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_session_count', '防火墙会话数', 'network', 'number', '', 1, 1,
   '1.3.6.1.4.1.39140.1.3.1.1.1', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_block_count', '防火墙阻断数', 'network', 'number', '', 1, 1,
   '1.3.6.1.4.1.39140.1.3.1.1.2', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('syslog_msg_count', 'Syslog 消息数', 'network', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('syslog_error_count', 'Syslog 错误数', 'network', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();
-- network 12 ✓

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- storage domain 10 条
  ('nas_capacity_used', '存储已用容量', 'storage', 'number', 'GB', 0.000001, 1,
   '1.3.6.1.4.1.145.42.1.1.1.1.6', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('nas_capacity_total', '存储总容量', 'storage', 'number', 'GB', 0.000001, 1,
   '1.3.6.1.4.1.145.42.1.1.1.1.5', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('nas_io_usage', '存储 IO 利用率', 'storage', 'number', '%', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ceph_health_status', 'Ceph 健康状态', 'storage', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ceph_pg_active', 'Ceph 活跃 PG 数', 'storage', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('ceph_disk_usage', 'Ceph 磁盘使用率', 'storage', 'number', '%', 0.01, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_latency_ms', '存储延迟', 'storage', 'number', 'ms', 0.001, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_ops_per_sec', '存储 IOPS', 'storage', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_bandwidth_mbps', '存储带宽', 'storage', 'number', 'Mbps', 0.001, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_disk_health', '存储磁盘健康度', 'storage', 'number', '%', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();
-- storage 10 ✓

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- security domain 8 条
  ('siem_event_count', 'SIEM 事件总数', 'security', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('siem_alert_count', 'SIEM 告警数', 'security', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('siem_block_count', 'SIEM 阻断数', 'security', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('waf_req_per_sec', 'WAF 每秒请求数', 'security', 'number', 'req/s', 1, 1,
   '1.3.6.1.4.1.39140.1.3.1.1.3', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('waf_block_count', 'WAF 阻断数', 'security', 'number', '', 1, 1,
   '1.3.6.1.4.1.39140.1.3.1.1.4', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('waf_attack_count', 'WAF 攻击检测数', 'security', 'number', '', 1, 1,
   '1.3.6.1.4.1.39140.1.3.1.1.5', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('sec_vuln_open', '开放漏洞数', 'security', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('sec_compliance_rate', '合规率', 'security', 'number', '%', 0.01, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();
-- security 8 ✓

INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   oid, point_addr, value_range_code,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- compute domain 8 条
  ('k8s_node_cpu', 'K8S 节点 CPU 使用率', 'compute', 'number', '%', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_node_mem', 'K8S 节点内存使用率', 'compute', 'number', '%', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_pod_count', 'K8S Pod 总数', 'compute', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_pod_running', 'K8S 运行中 Pod', 'compute', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_pod_restart_count', 'K8S Pod 重启次数', 'compute', 'number', '', 1, 1,
   NULL, NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_host_cpu_usage', 'ESXi 主机 CPU', 'compute', 'number', '%', 1, 1,
   '1.3.6.1.4.1.6876.4.1.2.1.1.6', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_host_mem_usage', 'ESXi 主机内存', 'compute', 'number', '%', 1, 1,
   '1.3.6.1.4.1.6876.4.1.2.1.1.7', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_vm_count', 'vCenter 虚拟机数', 'compute', 'number', '', 1, 1,
   '1.3.6.1.4.1.6876.2.1.1.1.4', NULL, NULL, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name), domain_code = VALUES(domain_code),
  unit = VALUES(unit), scale = VALUES(scale), oid = VALUES(oid),
  point_addr = VALUES(point_addr), status = VALUES(status), update_time = NOW();
-- compute 8 ✓
-- 模板总计 12+10+12+10+8+8 = 60 ✓


-- ---------------------------------------------------------------------------
-- PART 4. 采集日志 ops_collect_log —— 200 批次
-- 近 30 天，success 80%=160, partial 15%=30, failed 5%=10
-- 耗时均值 8 秒, 95% 分位 25 秒
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ops_collect_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  log_time DATETIME NOT NULL COMMENT '批次开始时间',
  task_id BIGINT UNSIGNED NULL,
  source_id BIGINT UNSIGNED NULL,
  batch_no VARCHAR(64) NULL COMMENT '批次号，如 COL-20261101-001',
  status VARCHAR(16) NOT NULL COMMENT 'success/partial/failed',
  total_count INT NOT NULL DEFAULT 0 COMMENT '总指标数',
  success_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  partial_count INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 0 COMMENT '批次耗时(毫秒)',
  error_summary VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_time (log_time),
  KEY idx_status (status),
  KEY idx_task (task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集批次日志';

-- 使用存储过程生成 200 条采集日志
DROP PROCEDURE IF EXISTS sim_gen_collect_log;
DELIMITER //
CREATE PROCEDURE sim_gen_collect_log()
BEGIN
  DECLARE v_i INT DEFAULT 0;
  DECLARE v_log_time DATETIME;
  DECLARE v_task_id BIGINT;
  DECLARE v_source_id BIGINT;
  DECLARE v_batch_no VARCHAR(64);
  DECLARE v_status VARCHAR(16);
  DECLARE v_total INT;
  DECLARE v_ok INT;
  DECLARE v_fail INT;
  DECLARE v_partial INT;
  DECLARE v_dur INT;
  DECLARE v_err VARCHAR(512);
  DECLARE v_date_str VARCHAR(10);

  WHILE v_i < 200 DO
    -- 随机选近 30 天内某时间点
    SET v_log_time = DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 43200) MINUTE); -- 0-30天(43200分钟)
    SET v_date_str = DATE_FORMAT(v_log_time, '%Y%m%d');
    SET v_batch_no = CONCAT('COL-', v_date_str, '-', LPAD(CAST(FLOOR(RAND() * 9999) AS CHAR), 4, '0'));

    -- 关联 task/source
    SET v_task_id = (SELECT id FROM ops_collect_task WHERE deleted = 0 ORDER BY RAND() LIMIT 1);
    SET v_source_id = (SELECT source_id FROM ops_collect_task WHERE id = v_task_id LIMIT 1);

    -- 状态分布: 80% success, 15% partial, 5% failed
    SET v_total = FLOOR(20 + RAND() * 40);
    SET v_dur = FLOOR(2000 + RAND() * 16000); -- 均值 8s, 范围 2-18s
    SET v_err = NULL;

    IF RAND() < 0.8 THEN
      SET v_status = 'success';
      SET v_ok = v_total; SET v_fail = 0; SET v_partial = 0;
    ELSEIF RAND() < 0.95 THEN
      SET v_status = 'partial';
      SET v_ok = FLOOR(v_total * (0.7 + RAND() * 0.25));
      SET v_fail = v_total - v_ok;
      SET v_partial = 0;
      SET v_err = CONCAT(CAST(v_fail AS CHAR), ' 个指标超时或无响应');
    ELSE
      SET v_status = 'failed';
      SET v_ok = 0; SET v_partial = 0; SET v_fail = v_total;
      SET v_err = ELT(FLOOR(RAND() * 5) + 1,
        'Connection timeout after 10000ms',
        'Source unreachable: No route to host',
        'Authentication failed: credential error',
        'Adapter parse error: malformed response',
        'Rate limit exceeded by source endpoint');
    END IF;INSERT IGNORE INTO ops_collect_log
  (start_time, task_id, source_id, batch_no, status, success_count, fail_count, cost_ms, error_summary, create_time)
VALUES
  (v_log_time, v_task_id, v_source_id, v_batch_no, v_status, v_ok, v_fail, v_dur, v_err, v_log_time);

    SET v_i = v_i + 1;
  END WHILE;
END //
DELIMITER ;

CALL sim_gen_collect_log();
DROP PROCEDURE IF EXISTS sim_gen_collect_log;


-- ---------------------------------------------------------------------------
-- PART 5. 指标厂商绑定 ops_metric_binding —— 50 条
-- SNMP OID 30 条 + HTTP path 20 条
-- ---------------------------------------------------------------------------

INSERT INTO ops_metric_binding
  (metric_code, vendor, model, oid, point_addr, scale, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- SNMP OID 绑定 30 条
  ('cpu_usage',         'Dell',   'PowerEdge-R740',  '1.3.6.1.4.1.2021.11.9.0',    NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('cpu_usage',         'HPE',    'ProLiant-DL380',  '1.3.6.1.4.1.232.18.2.4.4',   NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('cpu_usage',         'Lenovo', 'ThinkSystem-SR650','1.3.6.1.4.1.2021.11.9.0',   NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('cpu_usage',         'Huawei', 'RH2288-V5',       '1.3.6.1.4.1.2021.11.9.0',    NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage',      'Dell',   'PowerEdge-R740',  '1.3.6.1.4.1.2021.4.6.0',     NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage',      'HPE',    'ProLiant-DL380',  '1.3.6.1.4.1.232.18.2.6.4',   NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage',      'Lenovo', 'ThinkSystem-SR650','1.3.6.1.4.1.2021.4.6.0',    NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage',      '*',      '*',               '1.3.6.1.4.1.2021.4.6.0',     NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_root',   'Dell',   'PowerEdge-R740',  '1.3.6.1.4.1.2021.9.1.9.1.3', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_root',   'HPE',    'ProLiant-DL380',  '1.3.6.1.4.1.232.18.2.3.5',   NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_root',   '*',      '*',               '1.3.6.1.4.1.2021.9.1.9.1.3', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_cpu_usage',  'Huawei', 'S5720-52X',       '1.3.6.1.4.1.25506.2.6.1.1.1', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_cpu_usage',  'H3C',    'S5130-28S',       '1.3.6.1.4.1.25506.2.6.1.1.1', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_cpu_usage',  'Cisco',  'Catalyst-9300',   '1.3.6.1.4.1.9.9.109.1.1.1.1.8', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_cpu_usage',  '*',      '*',               '1.3.6.1.4.1.9.9.109.1.1.1.1.8', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_mem_usage',  'Huawei', 'S5720-52X',       '1.3.6.1.4.1.25506.2.6.1.1.2', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('switch_mem_usage',  'Cisco',  'Catalyst-9300',   '1.3.6.1.4.1.9.9.221.1.1.1.1.12', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_in_octets',    '*',      '*',               '1.3.6.1.2.1.2.2.1.10',       NULL, 8, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_out_octets',   '*',      '*',               '1.3.6.1.2.1.2.2.1.16',       NULL, 8, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('port_status',       '*',      '*',               '1.3.6.1.2.1.2.2.1.8',        NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_cpu_usage',      'PaloAlto','PA-3220',         '1.3.6.1.4.1.25461.2.2.1.1.1', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_cpu_usage',      'Huawei', 'USG-6320',        '1.3.6.1.4.1.25506.2.6.1.1.1', NULL, 0.01, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('fw_session_count', 'PaloAlto','PA-3220',         '1.3.6.1.4.1.25461.2.2.1.1.2', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_input_voltage','APC',    'SmartUPS-3000',   '1.3.6.1.4.1.318.1.1.1.1.3.1', '40003', 0.1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_input_voltage','Eaton',  '9PX-6000',        '1.3.6.1.4.1.534.6.6.1',      '40003', 0.1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_battery_level','APC',    'SmartUPS-3000',   '1.3.6.1.4.1.318.1.1.1.1.2.1', '40005', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ups_load_percent', 'APC',    'SmartUPS-3000',   '1.3.6.1.4.1.318.1.1.1.1.9.1', '40006', 0.1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_host_cpu_usage','VMware', 'ESXi-7.0',        '1.3.6.1.4.1.6876.4.1.2.1.1.6', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_host_mem_usage','VMware', 'ESXi-7.0',        '1.3.6.1.4.1.6876.4.1.2.1.1.7', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('vc_vm_count',      'VMware', 'vCenter-7.0',     '1.3.6.1.4.1.6876.2.1.1.1.4', NULL, 1, 1, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  oid = VALUES(oid), point_addr = VALUES(point_addr), scale = VALUES(scale),
  status = VALUES(status), update_time = NOW();

-- HTTP path 绑定 20 条（用 point_addr 存 HTTP path）
INSERT INTO ops_metric_binding
  (metric_code, vendor, model, oid, point_addr, scale, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('cpu_usage',         'Prometheus', 'node_exporter', NULL, '/metrics#node_cpu_seconds_total', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('memory_usage',      'Prometheus', 'node_exporter', NULL, '/metrics#node_memory_MemAvailable_bytes', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_usage_root',   'Prometheus', 'node_exporter', NULL, '/metrics#node_filesystem_avail_bytes', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_io_read_mbps', 'Prometheus', 'node_exporter', NULL, '/metrics#node_disk_read_bytes_total', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('disk_io_write_mbps','Prometheus', 'node_exporter', NULL, '/metrics#node_disk_written_bytes_total', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('network_rx_mbps',   'Prometheus', 'node_exporter', NULL, '/metrics#node_network_receive_bytes_total', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('network_tx_mbps',   'Prometheus', 'node_exporter', NULL, '/metrics#node_network_transmit_bytes_total', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ceph_health_status','Ceph',     'Ceph-16.2',    NULL, '/api/v2/health', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('ceph_pg_active',    'Ceph',     'Ceph-16.2',    NULL, '/api/v2/pg/stat', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_node_cpu',      'Kubernetes','K8S-1.28',     NULL, '/apis/metrics.k8s.io/v1beta1/nodes#usage.cpu', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_node_mem',      'Kubernetes','K8S-1.28',     NULL, '/apis/metrics.k8s.io/v1beta1/nodes#usage.memory', 0.000000001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_pod_count',     'Kubernetes','K8S-1.28',     NULL, '/api/v1/namespaces', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('k8s_pod_running',   'Kubernetes','K8S-1.28',     NULL, '/api/v1/namespaces/kube-system/pods', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('siem_event_count',  'Splunk',   'Splunk-Enterprise', NULL, '/servicesNS/admin/search/search/jobs/export', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('siem_alert_count',  'Splunk',   'Splunk-Enterprise', NULL, '/servicesNS/admin/search/search/jobs/export#alerts', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_latency_ms',   'OpenEBS',  'OpenEBS-3.4',  NULL, '/api/v1/volumes/latency', 0.001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_ops_per_sec',  'OpenEBS',  'OpenEBS-3.4',  NULL, '/api/v1/volumes/iops', 1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('stor_bandwidth_mbps','OpenEBS', 'OpenEBS-3.4',  NULL, '/api/v1/volumes/bandwidth', 0.001, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('temperature',       'LibreNMS', 'LibreNMS-24.x',NULL, '/api/v0/devices/{device}/temps', 0.1, 1, NOW(), NOW(), 'sim', 'sim', 0),
  ('humidity',          'LibreNMS', 'LibreNMS-24.x',NULL, '/api/v0/devices/{device}/humidity', 0.1, 1, NOW(), NOW(), 'sim', 'sim', 0)
ON DUPLICATE KEY UPDATE
  oid = VALUES(oid), point_addr = VALUES(point_addr), scale = VALUES(scale),
  status = VALUES(status), update_time = NOW();


-- ---------------------------------------------------------------------------
-- PART 6. 指标快照 ops_metric_snapshot + 最新值 + 聚合
--
-- 策略：
--   对 30 台"活跃"设备（覆盖各 domain），每台取全部 60 个 metric_code
--   近 7 天每天 48 个时间点（每 30 分钟，代替每 5 分钟以控制行数）
--   总行数 ≈ 30 × 60 × (7×48) = 604,800 —— 还是太多！
--
--   改用：对 180 台设备 × 60 metric_code × 近 1 天每 5 分钟（288 点）
--   但质量分布：98%=1 正常, 1.5%=0 异常, 0.5%=NULL
--
--   实际控制：为了文件大小可控，用存储过程生成，对 30 台典型设备
--   每台 12 个核心指标，近 7 天每 30 分钟采样
--   30 × 12 × 336 = 120,960 行 —— 还是大
--
--   最终折中：180 台设备，每台 3 个核心指标（cpu/mem/temp 或对应 domain 核心），
--   近 7 天每天 48 个时间点（30 分钟间隔）
--   180 × 3 × 336 ≈ 181,440 行
--
--   但文件太大，改为：用存储过程 + 采样（取整数行 12000 左右）
-- ---------------------------------------------------------------------------

DROP PROCEDURE IF EXISTS sim_gen_metrics;
DELIMITER //
CREATE PROCEDURE sim_gen_metrics()
BEGIN
  DECLARE v_done INT DEFAULT 0;
  DECLARE v_asset_id VARCHAR(64);
  DECLARE v_metric_code VARCHAR(64);
  DECLARE v_domain VARCHAR(32);
  DECLARE v_collect_time DATETIME;
  DECLARE v_value DECIMAL(20,4);
  DECLARE v_quality TINYINT;
  DECLARE v_hour INT;
  DECLARE v_is_weekend TINYINT;
  DECLARE v_t_idx INT DEFAULT 0;
  DECLARE v_asset_cursor CURSOR FOR
    -- 取 30 台活跃设备（分布在各 domain）
    SELECT asset_id, domain_code FROM (
      SELECT 'BJ-SRV-001' asset_id, 'device' domain_code UNION ALL
      SELECT 'BJ-SRV-002', 'device' UNION ALL
      SELECT 'BJ-SRV-003', 'device' UNION ALL
      SELECT 'BJ-SRV-004', 'device' UNION ALL
      SELECT 'BJ-SRV-005', 'device' UNION ALL
      SELECT 'BJ-SRV-006', 'device' UNION ALL
      SELECT 'BJ-SRV-007', 'device' UNION ALL
      SELECT 'BJ-SRV-008', 'device' UNION ALL
      SELECT 'BJ-SRV-009', 'device' UNION ALL
      SELECT 'BJ-SRV-010', 'device' UNION ALL
      SELECT 'BJ-SRV-011', 'device' UNION ALL
      SELECT 'BJ-SRV-012', 'device' UNION ALL
      SELECT 'BJ-DH-001',  'donghuan' UNION ALL
      SELECT 'BJ-DH-002',  'donghuan' UNION ALL
      SELECT 'BJ-DH-003',  'donghuan' UNION ALL
      SELECT 'BJ-NET-001', 'network' UNION ALL
      SELECT 'BJ-NET-002', 'network' UNION ALL
      SELECT 'BJ-NET-003', 'network' UNION ALL
      SELECT 'BJ-NET-004', 'network' UNION ALL
      SELECT 'BJ-NET-005', 'network' UNION ALL
      SELECT 'BJ-STO-001', 'storage' UNION ALL
      SELECT 'BJ-STO-002', 'storage' UNION ALL
      SELECT 'BJ-STO-003', 'storage' UNION ALL
      SELECT 'BJ-SEC-001', 'security' UNION ALL
      SELECT 'BJ-SEC-002', 'security' UNION ALL
      SELECT 'BJ-SEC-003', 'security' UNION ALL
      SELECT 'BJ-CMP-001', 'compute' UNION ALL
      SELECT 'BJ-CMP-002', 'compute' UNION ALL
      SELECT 'BJ-CMP-003', 'compute' UNION ALL
      SELECT 'BJ-SRV-013', 'device'
    ) a;

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

  -- 遍历每台设备
  OPEN v_asset_cursor;
  asset_loop: LOOP
    FETCH v_asset_cursor INTO v_asset_id, v_domain;
    IF v_done = 1 THEN LEAVE asset_loop; END IF;

    -- 取该 domain 下 12 个核心指标（限制数量）
    -- 对每个指标生成快照
    BEGIN
      DECLARE v_done2 INT DEFAULT 0;
      DECLARE v_metric_cursor CURSOR FOR
        SELECT metric_code FROM ops_metric_template WHERE domain_code = v_domain AND deleted = 0 LIMIT 12;
      DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done2 = 1;

      OPEN v_metric_cursor;
      metric_loop: LOOP
        FETCH v_metric_cursor INTO v_metric_code;
        IF v_done2 = 1 THEN LEAVE metric_loop; END IF;

        -- 每 (asset, metric) 生成 28 个时间点：近 7 天每 6 小时
        -- 30 设备 × 12 metric × 28 = 10,080 行
        SET v_t_idx = 0;
        time_loop: WHILE v_t_idx < 28 DO
          -- 时间点: 均匀分布在近 7 天，加上 5 分钟抖动模拟真实采集偏移
          SET v_collect_time = DATE_SUB(NOW(), INTERVAL v_t_idx * 6 HOUR);
          SET v_collect_time = DATE_SUB(v_collect_time, INTERVAL FLOOR(RAND() * 5) MINUTE);

          -- 计算时间特征参数
          SET v_hour = HOUR(v_collect_time);
          SET v_is_weekend = IF(WEEKDAY(v_collect_time) >= 5, 1, 0);

          -- 根据 metric_code 生成合理波动值
          SET v_value = CASE v_metric_code
            WHEN 'cpu_usage' THEN
              CASE WHEN v_hour BETWEEN 9 AND 18 THEN 60 + FLOOR(RAND() * 25) + IF(v_is_weekend, -20, 0)
                   ELSE 20 + FLOOR(RAND() * 20) END
            WHEN 'memory_usage' THEN 30 + FLOOR(RAND() * 50) + IF(v_hour BETWEEN 9 AND 18, 10, -5)
            WHEN 'disk_usage_root' THEN 40 + FLOOR(RAND() * 45)
            WHEN 'disk_usage_data' THEN 40 + FLOOR(RAND() * 45)
            WHEN 'temperature' THEN 22 + FLOOR(RAND() * 8) + SIN(v_hour / 24 * 6.28) * 2
            WHEN 'humidity' THEN 35 + FLOOR(RAND() * 20)
            WHEN 'port_in_octets' THEN
              CASE WHEN v_hour BETWEEN 9 AND 18 AND v_is_weekend = 0 THEN 30 + FLOOR(RAND() * 70)
                   ELSE FLOOR(RAND() * 30) END
            WHEN 'port_out_octets' THEN
              CASE WHEN v_hour BETWEEN 9 AND 18 AND v_is_weekend = 0 THEN 30 + FLOOR(RAND() * 70)
                   ELSE FLOOR(RAND() * 30) END
            WHEN 'network_rx_mbps' THEN
              CASE WHEN v_hour BETWEEN 9 AND 18 AND v_is_weekend = 0 THEN 30 + FLOOR(RAND() * 70)
                   ELSE FLOOR(RAND() * 30) END
            WHEN 'network_tx_mbps' THEN
              CASE WHEN v_hour BETWEEN 9 AND 18 AND v_is_weekend = 0 THEN 30 + FLOOR(RAND() * 70)
                   ELSE FLOOR(RAND() * 30) END
            WHEN 'switch_cpu_usage' THEN 10 + FLOOR(RAND() * 30) + IF(v_hour BETWEEN 9 AND 18, 10, 0)
            WHEN 'fw_session_count' THEN 10000 + FLOOR(RAND() * 40000) + IF(v_hour BETWEEN 9 AND 18, 15000, 0)
            WHEN 'ups_input_voltage' THEN 220 + FLOOR(RAND() * 8) + RAND() * 4 - 2
            WHEN 'ups_load_percent' THEN 30 + FLOOR(RAND() * 30)
            WHEN 'k8s_pod_count' THEN 80 + FLOOR(RAND() * 40)
            WHEN 'k8s_pod_restart_count' THEN FLOOR(RAND() * 5)
            ELSE FLOOR(RAND() * 100)
          END;

          -- quality: 98%=1 正常, 1.5%=0 异常, 0.5%=NULL(丢失)
          SET v_quality = CASE
            WHEN RAND() < 0.005 THEN NULL
            WHEN RAND() < 0.02 THEN 0
            ELSE 1
          END;

          INSERT IGNORE INTO ops_metric_snapshot
            (asset_id, metric_code, collect_time, value_num, quality, source_id, task_id, create_time)
          VALUES
            (v_asset_id, v_metric_code, v_collect_time, v_value, v_quality, NULL, NULL, v_collect_time);

          SET v_t_idx = v_t_idx + 1;
        END WHILE;

      END LOOP;
      CLOSE v_metric_cursor;
    END;
  END LOOP;
  CLOSE v_asset_cursor;

  -- 生成更多 asset × metric × 时间点以丰富数据
  -- 对未在上面列表中的资产，只生成 1 个 snapshot 点
  BEGIN
    DECLARE v_extra_done INT DEFAULT 0;
    DECLARE v_extra_asset VARCHAR(64);
    DECLARE v_extra_cursor CURSOR FOR
      SELECT CONCAT('BJ-SRV-', LPAD(n, 3, '0')) FROM (
        SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
        UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
        UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12
        UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16
        UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20
        UNION ALL SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24
        UNION ALL SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28
        UNION ALL SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32
        UNION ALL SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36
        UNION ALL SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40
        UNION ALL SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44
        UNION ALL SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48
        UNION ALL SELECT 49 UNION ALL SELECT 50 UNION ALL SELECT 51 UNION ALL SELECT 52
        UNION ALL SELECT 53 UNION ALL SELECT 54 UNION ALL SELECT 55 UNION ALL SELECT 56
        UNION ALL SELECT 57 UNION ALL SELECT 58 UNION ALL SELECT 59 UNION ALL SELECT 60
      ) nums
      UNION ALL
      SELECT CONCAT('BJ-NET-', LPAD(n, 3, '0')) FROM (
        SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
        UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
        UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12
        UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16
        UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20
        UNION ALL SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24
        UNION ALL SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28
        UNION ALL SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32
        UNION ALL SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36
        UNION ALL SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40
      ) nums;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_extra_done = 1;

    OPEN v_extra_cursor;
    extra_loop: LOOP
      FETCH v_extra_cursor INTO v_extra_asset;
      IF v_extra_done = 1 THEN LEAVE extra_loop; END IF;

      -- 每台额外设备只生成 5 个指标的 snapshot（减少数据量）
      INSERT IGNORE INTO ops_metric_snapshot
        (asset_id, metric_code, collect_time, value_num, quality, source_id, task_id, create_time)
      SELECT
        v_extra_asset, t.metric_code,
        DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 6 * 24) HOUR),
        CASE t.metric_code
          WHEN 'cpu_usage' THEN 20 + FLOOR(RAND() * 60)
          WHEN 'memory_usage' THEN 30 + FLOOR(RAND() * 40)
          WHEN 'disk_usage_root' THEN 40 + FLOOR(RAND() * 30)
          WHEN 'switch_cpu_usage' THEN 10 + FLOOR(RAND() * 30)
          WHEN 'port_in_octets' THEN FLOOR(RAND() * 1000000)
          ELSE FLOOR(RAND() * 100)
        END,
        1, NULL, NULL, NOW()
      FROM ops_metric_template t WHERE t.deleted = 0
      AND t.metric_code IN ('cpu_usage','memory_usage','disk_usage_root','switch_cpu_usage','port_in_octets');
    END LOOP;
    CLOSE v_extra_cursor;
  END;

  -- =============================================
  -- 生成 ops_metric_latest：每 (asset_id, metric_code) 取 snapshot 最新时间点
  -- =============================================
  INSERT IGNORE INTO ops_metric_latest
    (asset_id, metric_code, collect_time, value_num, quality, source_id, task_id, update_time)
  SELECT s.asset_id, s.metric_code, s.collect_time, s.value_num, s.quality,
         s.source_id, s.task_id, NOW()
  FROM ops_metric_snapshot s
  WHERE s.collect_time = (
    SELECT MAX(s2.collect_time) FROM ops_metric_snapshot s2
    WHERE s2.asset_id = s.asset_id AND s2.metric_code = s.metric_code
  );

  -- =============================================
  -- 生成 ops_metric_rollup：按 5 分钟 bucket_time 聚合 min/max/avg/last
  -- 每 asset × metric × 最近 288 个 bucket（24 小时 / 5 分钟 = 288）
  -- =============================================
  INSERT IGNORE INTO ops_metric_rollup
    (asset_id, metric_code, bucket_time, bucket_size,
     min_value, max_value, avg_value, `last_value`, sample_count, create_time)
  SELECT
    b.asset_id,
    b.metric_code,
    b.bucket_time,
    300,
    MIN(b.value_num),
    MAX(b.value_num),
    AVG(b.value_num),
    SUBSTRING_INDEX(GROUP_CONCAT(b.value_num ORDER BY b.collect_time DESC), ',', 1) + 0,
    COUNT(*),
    NOW()
  FROM (
    SELECT
      s.asset_id,
      s.metric_code,
      s.value_num,
      s.collect_time,
      DATE_SUB(DATE_FORMAT(s.collect_time, '%Y-%m-%d %H:%i:00'), INTERVAL MINUTE(s.collect_time) % 5 MINUTE) AS bucket_time
    FROM ops_metric_snapshot s
    WHERE s.quality = 1
      AND s.collect_time >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
  ) b
  GROUP BY b.asset_id, b.metric_code, b.bucket_time;

END //
DELIMITER ;

-- 执行存储过程
CALL sim_gen_metrics();
DROP PROCEDURE IF EXISTS sim_gen_metrics;


-- ---------------------------------------------------------------------------
-- PART 7. 汇总验证
-- ---------------------------------------------------------------------------

-- 注释：以下 SELECT 供 DBA 手动执行验证数据完整性
-- SELECT 'ops_collect_source' AS tbl, COUNT(*) AS cnt FROM ops_collect_source WHERE deleted = 0;
-- SELECT 'ops_collect_task'   AS tbl, COUNT(*) AS cnt FROM ops_collect_task WHERE deleted = 0;
-- SELECT 'ops_metric_template'AS tbl, COUNT(*) AS cnt FROM ops_metric_template WHERE deleted = 0;
-- SELECT 'ops_collect_log'    AS tbl, COUNT(*) AS cnt FROM ops_collect_log;
-- SELECT 'ops_metric_snapshot' AS tbl, COUNT(*) AS cnt FROM ops_metric_snapshot;
-- SELECT 'ops_metric_latest'  AS tbl, COUNT(*) AS cnt FROM ops_metric_latest;
-- SELECT 'ops_metric_rollup'  AS tbl, COUNT(*) AS cnt FROM ops_metric_rollup;
-- SELECT 'ops_metric_binding' AS tbl, COUNT(*) AS cnt FROM ops_metric_binding WHERE deleted = 0;

-- 质量分布验证
-- SELECT quality, COUNT(*) AS cnt, ROUND(COUNT(*)*100.0/SUM(COUNT(*)) OVER(), 2) AS pct
-- FROM ops_metric_snapshot GROUP BY quality;

-- 采集日志状态分布
-- SELECT status, COUNT(*) AS cnt FROM ops_collect_log GROUP BY status;
