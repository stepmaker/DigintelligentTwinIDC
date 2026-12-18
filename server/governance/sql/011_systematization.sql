-- §4.2.1 数据治理体系化补齐（GB/T 43208.2）
-- 版本：011_systematization
-- 仅新增表，不改动既有表结构；全部使用 IF NOT EXISTS，保证失败重跑安全。
-- 覆盖：资产化与服务供给（资产目录/服务目录/SLA/调用度量）、安全分类分级、
--       生命周期归档（退役保留审计索引）、质量责任人与月度整改闭环。

-- ========== 资产化：数据资产目录 ==========
CREATE TABLE IF NOT EXISTS dg_data_asset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_code VARCHAR(64) NOT NULL COMMENT '数据资产编码',
  asset_name VARCHAR(128) NOT NULL,
  entity_code VARCHAR(64) NULL COMMENT '对应治理实体（datacenter/cabinet/device/...）',
  data_domain VARCHAR(64) NULL COMMENT '数据域',
  owner VARCHAR(64) NOT NULL COMMENT '资产责任人',
  owner_dept VARCHAR(64) NULL COMMENT '归属部门',
  source_system VARCHAR(64) NULL COMMENT '来源系统',
  data_level VARCHAR(8) NOT NULL DEFAULT 'L2' COMMENT 'L1公开/L2内部/L3敏感/L4核心',
  share_type VARCHAR(16) NOT NULL DEFAULT 'internal' COMMENT 'public/internal/restricted/forbidden',
  value_method VARCHAR(16) NULL COMMENT 'cost/market/income',
  value_amount DECIMAL(18,2) NULL COMMENT '估值金额',
  value_unit VARCHAR(16) NULL COMMENT '估值单位',
  update_frequency VARCHAR(32) NULL COMMENT '更新频率',
  volume_rows BIGINT NULL COMMENT '数据量（行/条）',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0停用 1启用',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_data_asset_code (asset_code, deleted),
  KEY idx_owner (owner),
  KEY idx_level (data_level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据资产目录';

-- ========== 资产化：数据服务目录 ==========
CREATE TABLE IF NOT EXISTS dg_service_catalog (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  service_code VARCHAR(64) NOT NULL COMMENT '服务编码',
  service_name VARCHAR(128) NOT NULL,
  service_type VARCHAR(16) NOT NULL DEFAULT 'api' COMMENT 'api/query/file/subscription',
  asset_id BIGINT UNSIGNED NULL COMMENT '关联 dg_data_asset.id',
  asset_code VARCHAR(64) NULL COMMENT '关联数据资产编码',
  provider VARCHAR(64) NOT NULL COMMENT '服务提供方',
  consumer_scope VARCHAR(64) NULL COMMENT '可消费范围',
  description VARCHAR(512) NULL,
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0下线 1在线',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_service_code (service_code, deleted),
  KEY idx_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据服务目录';

CREATE TABLE IF NOT EXISTS dg_service_sla (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  service_id BIGINT UNSIGNED NOT NULL,
  availability_target DECIMAL(6,3) NOT NULL DEFAULT 99.900 COMMENT '可用性目标（%）',
  response_ms INT NOT NULL DEFAULT 500 COMMENT '响应时间目标（ms）',
  error_rate_target DECIMAL(6,3) NOT NULL DEFAULT 1.000 COMMENT '错误率目标（%）',
  support_window VARCHAR(64) NULL COMMENT '服务时间窗口',
  throttle_qps INT NOT NULL DEFAULT 0 COMMENT '限流 QPS，0 表示不限流',
  throttle_burst INT NOT NULL DEFAULT 0 COMMENT '限流突刺容量',
  degrade_strategy VARCHAR(64) NULL COMMENT '降级策略',
  degrade_threshold VARCHAR(128) NULL COMMENT '降级触发阈值',
  dr_level VARCHAR(16) NULL COMMENT '容灾等级',
  dr_strategy VARCHAR(128) NULL COMMENT '容灾策略',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0停用 1启用',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_service_sla (service_id, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据服务 SLA 与限流/降级/容灾';

CREATE TABLE IF NOT EXISTS dg_service_metric (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  service_id BIGINT UNSIGNED NOT NULL,
  stat_date DATE NOT NULL COMMENT '统计日期',
  call_count BIGINT NOT NULL DEFAULT 0,
  success_count BIGINT NOT NULL DEFAULT 0,
  fail_count BIGINT NOT NULL DEFAULT 0,
  avg_latency_ms INT NULL,
  p95_latency_ms INT NULL,
  throttled_count BIGINT NOT NULL DEFAULT 0 COMMENT '限流拒绝次数',
  degrade_count BIGINT NOT NULL DEFAULT 0 COMMENT '降级次数',
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_service_stat (service_id, stat_date),
  KEY idx_stat_date (stat_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据服务调用度量';

-- ========== 安全：数据分类分级 ==========
CREATE TABLE IF NOT EXISTS dg_data_class (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  class_code VARCHAR(64) NOT NULL COMMENT '分级条目编码',
  target_type VARCHAR(16) NOT NULL DEFAULT 'field' COMMENT 'entity/field/service',
  entity_code VARCHAR(64) NULL,
  field_code VARCHAR(64) NULL,
  data_level VARCHAR(8) NOT NULL DEFAULT 'L2' COMMENT 'L1公开/L2内部/L3敏感/L4核心',
  category VARCHAR(32) NULL COMMENT 'general/personal/important/core',
  sensitive_flag TINYINT NOT NULL DEFAULT 0 COMMENT '是否敏感字段',
  mask_policy VARCHAR(32) NOT NULL DEFAULT 'none' COMMENT 'none/mask/hash/tokenize/encrypt',
  monitor_enabled TINYINT NOT NULL DEFAULT 1 COMMENT '是否纳入风险监测',
  risk_level VARCHAR(16) NULL COMMENT 'low/medium/high',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_class_code (class_code, deleted),
  KEY idx_class_target (target_type, entity_code, field_code),
  KEY idx_class_level (data_level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据分类分级与脱敏策略';

-- ========== 生命周期：归档与退役审计索引 ==========
CREATE TABLE IF NOT EXISTS dg_lifecycle_archive (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  archive_no VARCHAR(64) NOT NULL COMMENT '归档单号',
  entity_type VARCHAR(32) NOT NULL COMMENT 'datacenter/cabinet/device',
  asset_id BIGINT UNSIGNED NULL,
  asset_code VARCHAR(128) NULL,
  asset_name VARCHAR(255) NULL,
  stage VARCHAR(16) NOT NULL COMMENT 'transfer/maintain/retire/archive/restore/sample_check',
  action VARCHAR(16) NOT NULL COMMENT 'create/update/retire/archive/restore/sample_verify',
  audit_index VARCHAR(255) NULL COMMENT '退役审计索引（可检索）',
  snapshot_json JSON NULL COMMENT '资产快照，退役后仍可追溯',
  archive_reason VARCHAR(512) NULL,
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  operate_time DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0作废 1有效',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_archive_no (archive_no, deleted),
  KEY idx_lifecycle_asset (entity_type, asset_code),
  KEY idx_lifecycle_stage (stage, operate_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据生命周期归档与退役审计索引';

-- ========== 质量六性：责任人与整改闭环 ==========
CREATE TABLE IF NOT EXISTS dg_quality_owner (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_code VARCHAR(64) NOT NULL,
  dimension VARCHAR(32) NOT NULL COMMENT 'completeness/uniqueness/accuracy/consistency/timeliness/accessibility',
  owner VARCHAR(64) NOT NULL,
  backup_owner VARCHAR(64) NULL,
  cycle VARCHAR(16) NOT NULL DEFAULT 'monthly',
  target_score DECIMAL(5,2) NOT NULL DEFAULT 95.00,
  status TINYINT NOT NULL DEFAULT 1,
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_quality_owner (entity_code, dimension, deleted),
  KEY idx_quality_owner_user (owner)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据质量责任人（六性）';

CREATE TABLE IF NOT EXISTS dg_quality_remediation (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT UNSIGNED NULL COMMENT '关联 dg_quality_owner.id',
  entity_code VARCHAR(64) NOT NULL,
  dimension VARCHAR(32) NOT NULL,
  period VARCHAR(16) NOT NULL COMMENT '整改周期 YYYY-MM',
  issue_count INT NOT NULL DEFAULT 0,
  fixed_count INT NOT NULL DEFAULT 0,
  remaining_count INT NOT NULL DEFAULT 0,
  score_before DECIMAL(5,2) NULL,
  score_after DECIMAL(5,2) NULL,
  action_plan VARCHAR(1024) NULL,
  assignee VARCHAR(64) NULL,
  due_date DATE NULL,
  finish_time DATETIME NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0待整改 1整改中 2已完成',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_remediation_owner (owner_id),
  KEY idx_remediation_period (period, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据质量月度整改记录';
