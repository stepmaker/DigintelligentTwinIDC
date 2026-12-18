-- ============================================================================
-- 智慧运维模块初始化（schema itop_ops）
-- 版本：001_init
-- 约定：
--   1. 所有 DDL 使用 IF NOT EXISTS，可重复执行；
--   2. 唯一键严格按方案 5.2.1 自然键矩阵定义；
--   3. 指标快照主键必须包含 collect_time，供 0.7a 分区使用；
--   4. 业务时间统一 DATETIME，由应用写入 'YYYY-MM-DD HH:mm:ss'。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 采集与指标
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_collect_source (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_code VARCHAR(64) NOT NULL COMMENT '数据源编码',
  source_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL COMMENT 'device/donghuan/storage/network/security/compute',
  protocol VARCHAR(16) NOT NULL COMMENT 'http/snmp/modbus/ssh',
  asset_id VARCHAR(128) NULL COMMENT 'iTop 资产 ID/SN',
  host VARCHAR(128) NULL,
  port INT NULL,
  config_json JSON NULL COMMENT '协议参数（OID、点位、超时、凭据引用等）',
  credential_ref VARCHAR(128) NULL COMMENT '凭据引用键，密文不入本表',
  status TINYINT NOT NULL DEFAULT 1,
  last_test_time DATETIME NULL,
  last_test_result VARCHAR(32) NULL COMMENT 'ok/fail',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_code (source_code, deleted),
  KEY idx_domain (domain_code),
  KEY idx_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集数据源';

CREATE TABLE IF NOT EXISTS ops_collect_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_code VARCHAR(64) NOT NULL,
  task_name VARCHAR(128) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  adapter VARCHAR(16) NOT NULL,
  interval_min INT NOT NULL DEFAULT 5,
  metric_codes JSON NULL COMMENT '为空表示按模板全采',
  timeout_ms INT NOT NULL DEFAULT 10000,
  retry_times INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  last_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL COMMENT 'success/failed/running',
  last_error VARCHAR(512) NULL,
  next_run_at DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_task_code (task_code, deleted),
  KEY idx_due (status, next_run_at),
  KEY idx_source (source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集任务';

CREATE TABLE IF NOT EXISTS ops_metric_template (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(64) NOT NULL,
  metric_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL,
  data_type VARCHAR(16) NOT NULL COMMENT 'number/string/boolean',
  unit VARCHAR(32) NULL COMMENT '引用 dg_data_dict 的指标单位项',
  value_range_code VARCHAR(64) NULL COMMENT '引用 dg_value_range.range_code',
  oid VARCHAR(255) NULL,
  point_addr VARCHAR(128) NULL,
  scale DECIMAL(10,4) NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_metric_code (metric_code, deleted),
  KEY idx_domain (domain_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标模板';

CREATE TABLE IF NOT EXISTS ops_collect_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_id BIGINT UNSIGNED NULL,
  source_id BIGINT UNSIGNED NULL,
  batch_no VARCHAR(64) NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  cost_ms INT NULL,
  success_count INT NOT NULL DEFAULT 0,
  fail_count INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'success' COMMENT 'success/failed/partial',
  error_summary VARCHAR(1024) NULL,
  detail_json JSON NULL,
  create_time DATETIME NOT NULL,
  KEY idx_task_time (task_id, start_time),
  KEY idx_source_time (source_id, start_time),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集批次日志';

CREATE TABLE IF NOT EXISTS ops_metric_snapshot (
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  collect_time DATETIME NOT NULL,
  value_num DECIMAL(20,4) NULL,
  value_text VARCHAR(255) NULL,
  quality TINYINT NOT NULL DEFAULT 1 COMMENT '1 正常 0 异常',
  source_id BIGINT UNSIGNED NULL,
  task_id BIGINT UNSIGNED NULL,
  create_time DATETIME NOT NULL,
  PRIMARY KEY (asset_id, metric_code, collect_time),
  KEY idx_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标快照（0.7a 按天分区）';

CREATE TABLE IF NOT EXISTS ops_metric_latest (
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  collect_time DATETIME NOT NULL,
  value_num DECIMAL(20,4) NULL,
  value_text VARCHAR(255) NULL,
  quality TINYINT NOT NULL DEFAULT 1,
  source_id BIGINT UNSIGNED NULL,
  task_id BIGINT UNSIGNED NULL,
  update_time DATETIME NOT NULL,
  PRIMARY KEY (asset_id, metric_code),
  KEY idx_collect_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标最新值';

CREATE TABLE IF NOT EXISTS ops_metric_rollup (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  bucket_time DATETIME NOT NULL,
  bucket_size INT NOT NULL DEFAULT 300 COMMENT '秒',
  min_value DECIMAL(20,4) NULL,
  max_value DECIMAL(20,4) NULL,
  avg_value DECIMAL(20,4) NULL,
  `last_value` DECIMAL(20,4) NULL,
  sample_count INT NOT NULL DEFAULT 0,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_bucket (asset_id, metric_code, bucket_time, bucket_size),
  KEY idx_time (bucket_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标聚合';

CREATE TABLE IF NOT EXISTS ops_metric_binding (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(64) NOT NULL,
  vendor VARCHAR(64) NOT NULL DEFAULT '*' COMMENT '厂商，* 表示通配',
  model VARCHAR(64) NOT NULL DEFAULT '*' COMMENT '型号，* 表示通配',
  oid VARCHAR(255) NULL,
  point_addr VARCHAR(128) NULL,
  scale DECIMAL(10,4) NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_binding (metric_code, vendor, model, deleted),
  KEY idx_metric (metric_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标厂商绑定';

-- ---------------------------------------------------------------------------
-- 设备
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_device_snapshot (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(255) NULL,
  power_status VARCHAR(16) NULL COMMENT 'on/off/unknown',
  cpu_usage DECIMAL(10,4) NULL,
  memory_usage DECIMAL(10,4) NULL,
  disk_usage DECIMAL(10,4) NULL,
  power_supply VARCHAR(64) NULL,
  fan_status VARCHAR(64) NULL,
  temperature DECIMAL(10,4) NULL,
  firmware VARCHAR(128) NULL,
  model VARCHAR(128) NULL,
  vendor VARCHAR(64) NULL,
  collect_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_asset (asset_id),
  KEY idx_collect_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='设备状态快照';

CREATE TABLE IF NOT EXISTS ops_device_fault (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fault_no VARCHAR(64) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(255) NULL,
  domain_code VARCHAR(32) NULL,
  fault_type VARCHAR(32) NOT NULL COMMENT 'hardware/software/network/power/other',
  level VARCHAR(16) NOT NULL DEFAULT 'warning',
  description VARCHAR(1024) NOT NULL,
  discover_time DATETIME NOT NULL,
  repair_time DATETIME NULL,
  repair_operator VARCHAR(64) NULL,
  spare_parts VARCHAR(512) NULL,
  ticket_id VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/repairing/closed',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_fault_no (fault_no),
  KEY idx_asset (asset_id),
  KEY idx_status (status),
  KEY idx_discover (discover_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='设备故障台账';

-- ---------------------------------------------------------------------------
-- 动环
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_donghuan_point (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  point_code VARCHAR(64) NOT NULL,
  point_name VARCHAR(128) NOT NULL,
  point_type VARCHAR(32) NOT NULL COMMENT 'temperature/humidity/voltage/current/power/water/smoke/door',
  unit VARCHAR(32) NULL,
  value_num DECIMAL(20,4) NULL,
  value_text VARCHAR(255) NULL,
  collect_time DATETIME NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_point (asset_id, point_code),
  KEY idx_type (point_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='动环点位';

CREATE TABLE IF NOT EXISTS ops_donghuan_power (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  circuit_code VARCHAR(64) NOT NULL,
  circuit_name VARCHAR(128) NULL,
  parent_circuit VARCHAR(64) NULL,
  voltage DECIMAL(10,4) NULL,
  current_value DECIMAL(10,4) NULL,
  load_rate DECIMAL(10,4) NULL,
  battery_count INT NULL,
  battery_health DECIMAL(10,4) NULL,
  inspect_time DATETIME NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_circuit (asset_id, circuit_code),
  KEY idx_parent (parent_circuit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='配电链路与电池巡检';

-- ---------------------------------------------------------------------------
-- 存储
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_storage_pool (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  pool_id VARCHAR(64) NOT NULL,
  pool_name VARCHAR(128) NULL,
  total_gb DECIMAL(20,4) NULL,
  used_gb DECIMAL(20,4) NULL,
  used_rate DECIMAL(10,4) NULL,
  status VARCHAR(16) NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_pool (asset_id, pool_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='存储池';

CREATE TABLE IF NOT EXISTS ops_storage_disk (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  slot VARCHAR(64) NOT NULL,
  disk_type VARCHAR(32) NULL,
  capacity_gb DECIMAL(20,4) NULL,
  health_status VARCHAR(16) NULL COMMENT 'ok/warning/failed',
  serial_number VARCHAR(128) NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_disk (asset_id, slot)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='存储磁盘';

CREATE TABLE IF NOT EXISTS ops_storage_io (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  disk_key VARCHAR(128) NOT NULL COMMENT '盘符/SAN LUN/池标识',
  read_iops DECIMAL(20,4) NULL,
  write_iops DECIMAL(20,4) NULL,
  read_mbps DECIMAL(20,4) NULL,
  write_mbps DECIMAL(20,4) NULL,
  latency_ms DECIMAL(20,4) NULL,
  collect_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_io (asset_id, disk_key, collect_time),
  KEY idx_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='存储 IO';

-- ---------------------------------------------------------------------------
-- 网络
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_network_node (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(255) NULL,
  node_type VARCHAR(32) NULL COMMENT 'switch/router/firewall',
  management_ip VARCHAR(64) NULL,
  vendor VARCHAR(64) NULL,
  model VARCHAR(128) NULL,
  firmware VARCHAR(128) NULL,
  status VARCHAR(16) NULL COMMENT 'up/down/unknown',
  uptime_sec BIGINT NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_node (asset_id),
  KEY idx_ip (management_ip)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='网络节点';

CREATE TABLE IF NOT EXISTS ops_network_port (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  if_index INT NOT NULL,
  port_name VARCHAR(64) NULL,
  port_type VARCHAR(32) NULL,
  admin_status VARCHAR(16) NULL,
  oper_status VARCHAR(16) NULL,
  speed_mbps BIGINT NULL,
  in_octets BIGINT NULL,
  out_octets BIGINT NULL,
  in_errors BIGINT NULL,
  out_errors BIGINT NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_port (asset_id, if_index),
  KEY idx_name (port_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='网络端口（禁止用端口名做键）';

CREATE TABLE IF NOT EXISTS ops_network_link (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  link_key CHAR(64) NOT NULL COMMENT 'SHA256(排序后的 A端:端口 + B端:端口)',
  a_asset_id VARCHAR(128) NOT NULL,
  a_port VARCHAR(64) NULL,
  b_asset_id VARCHAR(128) NOT NULL,
  b_port VARCHAR(64) NULL,
  link_type VARCHAR(32) NULL COMMENT 'lldp/manual',
  bandwidth_mbps BIGINT NULL,
  status VARCHAR(16) NULL,
  discover_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_link_key (link_key),
  KEY idx_a (a_asset_id),
  KEY idx_b (b_asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='网络链路';

CREATE TABLE IF NOT EXISTS ops_network_backup (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  backup_time DATETIME NOT NULL,
  version VARCHAR(64) NOT NULL,
  content_md5 CHAR(32) NULL,
  file_path VARCHAR(512) NULL,
  size_bytes BIGINT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'success',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_backup (asset_id, backup_time, version),
  KEY idx_time (backup_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='网络配置备份';

-- ---------------------------------------------------------------------------
-- 安全
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_security_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  external_id VARCHAR(128) NOT NULL COMMENT '源系统事件 ID',
  source_type VARCHAR(32) NOT NULL COMMENT 'waf/ids/ips/bastion/firewall',
  asset_id VARCHAR(128) NULL,
  event_type VARCHAR(64) NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'warning',
  src_ip VARCHAR(64) NULL,
  dst_ip VARCHAR(64) NULL,
  description VARCHAR(1024) NULL,
  event_time DATETIME NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/ignored/closed',
  raw_json JSON NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_external (external_id),
  KEY idx_time (event_time),
  KEY idx_level (level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='安全事件';

CREATE TABLE IF NOT EXISTS ops_security_baseline (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  baseline_code VARCHAR(64) NOT NULL,
  baseline_name VARCHAR(128) NULL,
  check_result VARCHAR(16) NOT NULL DEFAULT 'unknown' COMMENT 'pass/fail/unknown',
  risk_level VARCHAR(16) NULL,
  detail VARCHAR(1024) NULL,
  check_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_baseline (asset_id, baseline_code),
  KEY idx_result (check_result)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='安全基线';

-- ---------------------------------------------------------------------------
-- 算力
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_compute_node (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(255) NULL,
  node_type VARCHAR(32) NULL COMMENT 'baremetal/vm-host/container-host',
  cpu_cores INT NULL,
  cpu_usage DECIMAL(10,4) NULL,
  memory_total_gb DECIMAL(20,4) NULL,
  memory_usage DECIMAL(10,4) NULL,
  disk_total_gb DECIMAL(20,4) NULL,
  disk_usage DECIMAL(10,4) NULL,
  gpu_count INT NULL,
  status VARCHAR(16) NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_node (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算力节点';

CREATE TABLE IF NOT EXISTS ops_compute_vm (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vm_uuid VARCHAR(128) NOT NULL,
  vm_name VARCHAR(128) NULL,
  host_asset_id VARCHAR(128) NULL,
  vm_type VARCHAR(16) NOT NULL DEFAULT 'vm' COMMENT 'vm/container',
  cpu_cores INT NULL,
  memory_gb DECIMAL(20,4) NULL,
  cpu_usage DECIMAL(10,4) NULL,
  status VARCHAR(16) NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_vm_uuid (vm_uuid),
  KEY idx_host (host_asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='虚机与容器';

CREATE TABLE IF NOT EXISTS ops_compute_quota (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  quota_code VARCHAR(64) NOT NULL,
  quota_value DECIMAL(20,4) NULL,
  used_value DECIMAL(20,4) NULL,
  unit VARCHAR(32) NULL,
  collect_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_quota (asset_id, quota_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算力配额';

-- ---------------------------------------------------------------------------
-- 告警
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_alert_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(64) NOT NULL,
  rule_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  operator VARCHAR(8) NOT NULL COMMENT 'gt/gte/lt/lte/eq/ne/absence',
  threshold DECIMAL(20,4) NULL,
  duration_sec INT NOT NULL DEFAULT 0,
  level VARCHAR(16) NOT NULL COMMENT 'critical/major/warning/info',
  silence_sec INT NOT NULL DEFAULT 300,
  notify_channels JSON NULL COMMENT '["dingtalk","email"]',
  auto_ticket TINYINT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rule_code (rule_code, deleted),
  KEY idx_domain_metric (domain_code, metric_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警规则';

CREATE TABLE IF NOT EXISTS ops_alert_rule_scope (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_id BIGINT UNSIGNED NOT NULL,
  scope_type VARCHAR(16) NOT NULL COMMENT 'all/asset/cabinet/domain/tag',
  scope_value VARCHAR(128) NOT NULL DEFAULT '',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_scope (rule_id, scope_type, scope_value, deleted),
  KEY idx_rule (rule_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警规则作用域';

CREATE TABLE IF NOT EXISTS ops_rule_state (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_id BIGINT UNSIGNED NOT NULL,
  asset_id VARCHAR(64) NOT NULL COMMENT '资产主键，必须参与唯一键，否则多设备串台',
  object_type VARCHAR(32) NOT NULL,
  object_key VARCHAR(128) NOT NULL,
  first_match_time DATETIME NOT NULL,
  last_eval_time DATETIME NOT NULL,
  match_count INT NOT NULL DEFAULT 1,
  state VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/firing/recovered',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_state (rule_id, asset_id, object_type, object_key),
  KEY idx_last_eval (last_eval_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='规则匹配状态';

CREATE TABLE IF NOT EXISTS ops_alert (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_no VARCHAR(32) NOT NULL,
  fingerprint CHAR(64) NOT NULL COMMENT 'SHA-256(asset_id|rule_code|object_type|object_key) 十六进制',
  asset_id VARCHAR(64) NOT NULL,
  asset_name VARCHAR(128) NULL,
  object_type VARCHAR(32) NOT NULL DEFAULT 'device' COMMENT 'device/port/disk/battery/...',
  object_key VARCHAR(128) NOT NULL DEFAULT '' COMMENT '对象内唯一键，如 eth0、disk0',
  domain_code VARCHAR(32) NOT NULL,
  rule_id BIGINT UNSIGNED NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  level VARCHAR(16) NOT NULL,
  alert_value VARCHAR(64) NULL,
  threshold VARCHAR(64) NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0 未确认 1 已确认 2 已清除 3 已关闭',
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  ack_time DATETIME NULL,
  clear_time DATETIME NULL,
  close_time DATETIME NULL,
  ack_by VARCHAR(64) NULL,
  ticket_id VARCHAR(64) NULL,
  group_key VARCHAR(64) NULL COMMENT '收敛分组键，如机柜编码',
  parent_alert_id BIGINT UNSIGNED NULL COMMENT '父告警，存在时子告警只计数不通知',
  auto_clear TINYINT NOT NULL DEFAULT 1 COMMENT '1 条件恢复自动清除 0 仅标记待人工清除',
  active_key CHAR(64) GENERATED ALWAYS AS (
    IF(status IN (0,1), fingerprint, NULL)
  ) STORED COMMENT '活跃告警唯一键',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0 COMMENT '仅用于误建数据软删；业务关闭请走 status=3',
  UNIQUE KEY uk_alert_no (alert_no, deleted),
  UNIQUE KEY uk_active (active_key, deleted),
  KEY idx_asset (asset_id),
  KEY idx_group (group_key),
  KEY idx_parent (parent_alert_id),
  KEY idx_status_time (status, last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='当前告警';

CREATE TABLE IF NOT EXISTS ops_alert_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(16) NOT NULL COMMENT 'create/ack/clear/close/upgrade/notify',
  from_status TINYINT NULL,
  to_status TINYINT NULL,
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  detail VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_alert (alert_id, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警事件';

CREATE TABLE IF NOT EXISTS ops_alert_group (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  group_key VARCHAR(64) NOT NULL COMMENT '机柜/机房/链路等收敛键',
  group_type VARCHAR(32) NOT NULL COMMENT 'cabinet/datacenter/link',
  root_alert_id BIGINT UNSIGNED NOT NULL COMMENT '根告警（如机柜掉电）',
  member_count INT NOT NULL DEFAULT 0,
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0 活跃 1 已恢复',
  active_key VARCHAR(128) GENERATED ALWAYS AS (
    IF(status = 0, CONCAT(group_type, ':', group_key), NULL)
  ) STORED,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_group_active (active_key),
  KEY idx_root (root_alert_id),
  KEY idx_last_time (last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警收敛分组';

CREATE TABLE IF NOT EXISTS ops_alert_notify_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_id BIGINT UNSIGNED NOT NULL,
  channel_code VARCHAR(64) NOT NULL,
  channel_type VARCHAR(16) NULL,
  target VARCHAR(255) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/success/failed',
  retry_count INT NOT NULL DEFAULT 0,
  error_message VARCHAR(1024) NULL,
  send_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  KEY idx_alert (alert_id),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警通知记录';

CREATE TABLE IF NOT EXISTS ops_notify_channel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel_code VARCHAR(64) NOT NULL,
  channel_name VARCHAR(128) NOT NULL,
  channel_type VARCHAR(16) NOT NULL COMMENT 'dingtalk/email/webhook',
  config_json JSON NULL COMMENT 'webhook、SMTP 主机等非敏感配置',
  credential_ref VARCHAR(128) NULL COMMENT '引用 ops_credential',
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_channel (channel_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='通知渠道';

-- ---------------------------------------------------------------------------
-- 资产投影与凭据
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_asset_ref (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '取 dg_asset.external_id，缺失时回退 asset_code',
  asset_code VARCHAR(128) NULL,
  asset_name VARCHAR(128) NULL,
  asset_type VARCHAR(32) NULL COMMENT 'datacenter/cabinet/device',
  itop_class VARCHAR(64) NULL,
  domain_code VARCHAR(32) NULL,
  datacenter_code VARCHAR(64) NULL,
  cabinet_code VARCHAR(64) NULL,
  status VARCHAR(32) NULL,
  sync_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_asset (asset_id, deleted),
  KEY idx_code (asset_code),
  KEY idx_domain (domain_code),
  KEY idx_cabinet (cabinet_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资产只读投影';

CREATE TABLE IF NOT EXISTS ops_credential (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  credential_ref VARCHAR(128) NOT NULL,
  credential_type VARCHAR(16) NOT NULL COMMENT 'snmp/modbus/http/ssh',
  cipher_text TEXT NOT NULL COMMENT 'AES-256-GCM 密文（base64）',
  iv VARCHAR(64) NOT NULL,
  key_version INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_credential (credential_ref, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='协议凭据';

-- ---------------------------------------------------------------------------
-- 拓扑与联动
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_topology_rel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  src_type VARCHAR(32) NOT NULL COMMENT 'device/port/asset/cabinet',
  src_id VARCHAR(128) NOT NULL,
  dst_type VARCHAR(32) NOT NULL,
  dst_id VARCHAR(128) NOT NULL,
  rel_type VARCHAR(32) NOT NULL COMMENT 'connect/contain/depend',
  source VARCHAR(16) NOT NULL DEFAULT 'manual' COMMENT 'manual/lldp/itop',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rel (src_type, src_id, dst_type, dst_id, rel_type, deleted),
  KEY idx_src (src_type, src_id),
  KEY idx_dst (dst_type, dst_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='拓扑关系';

CREATE TABLE IF NOT EXISTS ops_itop_ticket_rel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_id BIGINT UNSIGNED NOT NULL,
  ticket_id VARCHAR(64) NOT NULL,
  ticket_class VARCHAR(64) NULL,
  sync_status VARCHAR(16) NOT NULL DEFAULT 'created',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_alert (alert_id),
  KEY idx_ticket (ticket_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='iTop 工单关联';

CREATE TABLE IF NOT EXISTS ops_twin_sync_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  datacenter_code VARCHAR(64) NULL,
  request_ids INT NOT NULL DEFAULT 0,
  result_count INT NOT NULL DEFAULT 0,
  cost_ms INT NULL,
  operator VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_time (create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='3D 孪生状态同步日志';

-- ---------------------------------------------------------------------------
-- 管控
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_oper_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(64) NOT NULL,
  role_code VARCHAR(32) NULL,
  action VARCHAR(64) NOT NULL,
  resource VARCHAR(64) NULL,
  method VARCHAR(16) NULL,
  path VARCHAR(512) NULL,
  result VARCHAR(16) NOT NULL DEFAULT 'success',
  error_code VARCHAR(32) NULL,
  ip VARCHAR(64) NULL,
  cost_ms INT NULL,
  request_id VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_operator_time (operator, create_time),
  KEY idx_time (create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='运维操作日志';
