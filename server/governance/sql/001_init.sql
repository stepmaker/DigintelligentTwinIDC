-- ============================================================================
-- 数据治理库初始化（itop_dg）
-- 版本：001_init
-- 约定：所有表含 create_time / update_time / create_by / update_by / deleted
-- ============================================================================

-- 迁移版本
CREATE TABLE IF NOT EXISTS dg_schema_version (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(64) NOT NULL,
  script_name VARCHAR(255) NOT NULL,
  applied_time DATETIME NOT NULL,
  UNIQUE KEY uk_version (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='迁移版本';

-- ========== S1 数据标准 ==========
CREATE TABLE IF NOT EXISTS dg_data_dict (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  domain_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/device/network/power',
  dict_code VARCHAR(64) NOT NULL,
  dict_name VARCHAR(128) NOT NULL,
  status TINYINT NOT NULL DEFAULT 1,
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_domain_code (domain_code, dict_code, deleted),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据字典';

CREATE TABLE IF NOT EXISTS dg_dict_item (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dict_id BIGINT UNSIGNED NOT NULL,
  item_value VARCHAR(128) NOT NULL,
  item_label VARCHAR(128) NOT NULL,
  sort_no INT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_dict_value (dict_id, item_value, deleted),
  KEY idx_dict (dict_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字典项';

CREATE TABLE IF NOT EXISTS dg_code_spec (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  spec_code VARCHAR(64) NOT NULL,
  spec_name VARCHAR(128) NOT NULL,
  target_entity VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/device/ip/sn',
  target_field VARCHAR(64) NOT NULL,
  regex VARCHAR(512) NOT NULL,
  prefix VARCHAR(32) NULL,
  min_len INT NULL, max_len INT NULL,
  example VARCHAR(128) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_spec_code (spec_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='编码规范';

CREATE TABLE IF NOT EXISTS dg_value_range (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  range_code VARCHAR(64) NOT NULL,
  range_name VARCHAR(128) NOT NULL,
  target_entity VARCHAR(64) NOT NULL,
  target_field VARCHAR(64) NOT NULL,
  range_type VARCHAR(16) NOT NULL COMMENT 'enum/number/date',
  enum_values JSON NULL,
  min_value DECIMAL(20,4) NULL,
  max_value DECIMAL(20,4) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_range_code (range_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='值域标准';

CREATE TABLE IF NOT EXISTS dg_business_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(64) NOT NULL,
  rule_name VARCHAR(128) NOT NULL,
  rule_type VARCHAR(32) NOT NULL COMMENT 'required/unique/range/regex/cross_source',
  target_entity VARCHAR(64) NOT NULL,
  rule_config JSON NOT NULL COMMENT '类型参数',
  weight DECIMAL(5,2) NOT NULL DEFAULT 1.00,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rule_code (rule_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='业务规则库';

-- ========== S2 元数据 ==========
CREATE TABLE IF NOT EXISTS dg_metadata_source (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_code VARCHAR(64) NOT NULL,
  source_name VARCHAR(128) NOT NULL,
  source_type VARCHAR(32) NOT NULL COMMENT 'itop/local',
  base_url VARCHAR(512) NULL,
  auth_user VARCHAR(128) NULL,
  auth_secret_env VARCHAR(64) NULL COMMENT '密钥所在环境变量名，禁止存明文',
  status TINYINT NOT NULL DEFAULT 1,
  last_test_time DATETIME NULL,
  last_test_result VARCHAR(32) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_code (source_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据源配置';

CREATE TABLE IF NOT EXISTS dg_metadata (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_id BIGINT UNSIGNED NOT NULL,
  entity_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/server/network_device',
  entity_name VARCHAR(128) NOT NULL,
  itop_class VARCHAR(64) NULL COMMENT 'Rack/Server/NetworkDevice',
  owner VARCHAR(64) NULL,
  quality_score DECIMAL(5,2) NULL,
  last_sync_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_entity (source_id, entity_code, deleted),
  KEY idx_itop_class (itop_class)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='元数据主表';

CREATE TABLE IF NOT EXISTS dg_metadata_col (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metadata_id BIGINT UNSIGNED NOT NULL,
  col_code VARCHAR(64) NOT NULL,
  col_name VARCHAR(128) NOT NULL,
  data_type VARCHAR(32) NOT NULL,
  length INT NULL,
  nullable TINYINT NOT NULL DEFAULT 1,
  is_unique TINYINT NOT NULL DEFAULT 0,
  is_pk TINYINT NOT NULL DEFAULT 0,
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_meta_col (metadata_id, col_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='元数据字段';

CREATE TABLE IF NOT EXISTS dg_collect_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_code VARCHAR(64) NOT NULL,
  task_name VARCHAR(128) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  target_classes VARCHAR(255) NOT NULL COMMENT 'Rack,Server,NetworkDevice',
  collect_mode VARCHAR(16) NOT NULL DEFAULT 'incremental' COMMENT 'full/incremental',
  cron_expr VARCHAR(64) NULL COMMENT '预留，首期按 interval_min',
  interval_min INT NOT NULL DEFAULT 60,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0停用 1启用',
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL COMMENT 'pending/running/success/failed',
  last_error VARCHAR(1024) NULL,
  watermark_json JSON NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_task_code (task_code, deleted),
  KEY idx_schedule (status, next_run_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集任务';

CREATE TABLE IF NOT EXISTS dg_collect_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_id BIGINT UNSIGNED NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  trigger_type VARCHAR(16) NOT NULL COMMENT 'manual/schedule',
  run_status VARCHAR(16) NOT NULL COMMENT 'running/success/failed',
  total_count INT NOT NULL DEFAULT 0,
  success_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  cost_ms INT NULL,
  error_message VARCHAR(1024) NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_task_time (task_id, start_time),
  KEY idx_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集日志';

CREATE TABLE IF NOT EXISTS dg_tag (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tag_code VARCHAR(64) NOT NULL,
  tag_name VARCHAR(128) NOT NULL,
  tag_group VARCHAR(64) NULL,
  color VARCHAR(16) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_tag_code (tag_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='标签';

CREATE TABLE IF NOT EXISTS dg_tag_rel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tag_id BIGINT UNSIGNED NOT NULL,
  metadata_id BIGINT UNSIGNED NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_tag_meta (tag_id, metadata_id),
  KEY idx_meta (metadata_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='标签关联';

-- ========== S3 资产与审计 ==========
CREATE TABLE IF NOT EXISTS dg_asset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_type VARCHAR(32) NOT NULL COMMENT 'datacenter/cabinet/device',
  external_id VARCHAR(128) NOT NULL COMMENT '源系统主键',
  itop_class VARCHAR(64) NULL,
  asset_code VARCHAR(128) NULL,
  asset_name VARCHAR(255) NULL,
  serial_number VARCHAR(128) NULL,
  management_ip VARCHAR(64) NULL,
  datacenter_code VARCHAR(64) NULL,
  cabinet_code VARCHAR(64) NULL,
  u_start INT NULL,
  u_end INT NULL,
  status VARCHAR(32) NULL,
  owner VARCHAR(64) NULL,
  quality_status VARCHAR(16) NOT NULL DEFAULT 'unchecked' COMMENT 'unchecked/pass/warn/fail',
  raw_json JSON NULL COMMENT '采集原始快照，脏数据留痕',
  last_sync_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_entity_external (entity_type, external_id, deleted),
  KEY idx_ledger (entity_type, datacenter_code, cabinet_code),
  KEY idx_ip (management_ip),
  KEY idx_quality (quality_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资产归一化表';

CREATE TABLE IF NOT EXISTS dg_change_record (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  biz_type VARCHAR(32) NOT NULL COMMENT 'dict/code_spec/rule/mapping/clean_rule',
  biz_id BIGINT UNSIGNED NOT NULL,
  change_type VARCHAR(16) NOT NULL COMMENT 'create/update/delete/enable/disable',
  before_json JSON NULL,
  after_json JSON NULL,
  operator VARCHAR(64) NOT NULL,
  operate_time DATETIME NOT NULL,
  remark VARCHAR(512) NULL,
  KEY idx_biz (biz_type, biz_id),
  KEY idx_time (operate_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='变更审计';

CREATE TABLE IF NOT EXISTS dg_operation_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(64) NOT NULL,
  role_code VARCHAR(32) NULL,
  action VARCHAR(64) NOT NULL COMMENT 'view/export/collect/run/clean/quality',
  resource VARCHAR(128) NOT NULL,
  method VARCHAR(8) NOT NULL,
  path VARCHAR(512) NOT NULL,
  result VARCHAR(16) NOT NULL COMMENT 'success/fail',
  error_code VARCHAR(32) NULL,
  ip VARCHAR(64) NULL,
  cost_ms INT NULL,
  request_id VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_time (create_time),
  KEY idx_operator (operator),
  KEY idx_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='操作日志';

-- ========== S4 建模映射 ==========
CREATE TABLE IF NOT EXISTS dg_entity_model (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_code VARCHAR(64) NOT NULL,
  entity_name VARCHAR(128) NOT NULL,
  itop_class VARCHAR(64) NULL,
  description VARCHAR(512) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_entity_code (entity_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='实体模型';

CREATE TABLE IF NOT EXISTS dg_relation_model (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  relation_code VARCHAR(64) NOT NULL,
  relation_name VARCHAR(128) NOT NULL,
  parent_entity VARCHAR(64) NOT NULL,
  child_entity VARCHAR(64) NOT NULL,
  relation_type VARCHAR(16) NOT NULL DEFAULT 'contains',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_relation_code (relation_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='关系模型';

CREATE TABLE IF NOT EXISTS dg_model_mapping (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_code VARCHAR(64) NOT NULL,
  local_field VARCHAR(64) NOT NULL,
  itop_class VARCHAR(64) NOT NULL,
  itop_field VARCHAR(64) NOT NULL,
  data_type VARCHAR(32) NOT NULL,
  required TINYINT NOT NULL DEFAULT 0,
  transform VARCHAR(32) NULL COMMENT 'trim/upper/lower/none',
  version INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_mapping (entity_code, local_field, itop_class, itop_field, version, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字段映射';

-- ========== S5 加工治理 ==========
CREATE TABLE IF NOT EXISTS dg_clean_job (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_code VARCHAR(64) NOT NULL,
  job_name VARCHAR(128) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  status TINYINT NOT NULL DEFAULT 0,
  interval_min INT NOT NULL DEFAULT 0 COMMENT '0 表示仅手动',
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_job_code (job_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清洗任务';

CREATE TABLE IF NOT EXISTS dg_clean_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  rule_type VARCHAR(32) NOT NULL COMMENT 'trim/upper/lower/ip_normalize/default_value/regex_replace/enum_map',
  target_field VARCHAR(64) NOT NULL,
  params_json JSON NULL,
  sort_no INT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_job (job_id, sort_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清洗规则';

CREATE TABLE IF NOT EXISTS dg_quality_job (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_code VARCHAR(64) NOT NULL,
  job_name VARCHAR(128) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  rule_ids JSON NOT NULL COMMENT '引用的 dg_business_rule.id',
  status TINYINT NOT NULL DEFAULT 0,
  interval_min INT NOT NULL DEFAULT 0,
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL,
  last_score DECIMAL(5,2) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_qjob_code (job_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='质量任务';

CREATE TABLE IF NOT EXISTS dg_quality_result (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  total_count INT NOT NULL DEFAULT 0,
  pass_count INT NOT NULL DEFAULT 0,
  fail_count INT NOT NULL DEFAULT 0,
  score DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  issues_json JSON NULL COMMENT '违规明细，脏数据留痕',
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  KEY idx_job_time (job_id, start_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='质量结果';

CREATE TABLE IF NOT EXISTS dg_lineage (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id VARCHAR(64) NOT NULL,
  job_type VARCHAR(32) NOT NULL COMMENT 'collect/clean/quality/ledger',
  upstream_type VARCHAR(32) NOT NULL,
  upstream_id VARCHAR(128) NOT NULL,
  downstream_type VARCHAR(32) NOT NULL,
  downstream_id VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  KEY idx_batch (batch_id),
  KEY idx_up (upstream_type, upstream_id),
  KEY idx_down (downstream_type, downstream_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据血缘';

-- ========== S6 权限与视图 ==========
CREATE TABLE IF NOT EXISTS dg_sys_role (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_code VARCHAR(32) NOT NULL,
  role_name VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_role_code (role_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='治理角色';

CREATE TABLE IF NOT EXISTS dg_sys_permission (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  perm_code VARCHAR(64) NOT NULL,
  perm_name VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_perm_code (perm_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='治理权限点';

CREATE TABLE IF NOT EXISTS dg_sys_role_perm (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id BIGINT UNSIGNED NOT NULL,
  perm_id BIGINT UNSIGNED NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_role_perm (role_id, perm_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='角色权限';

CREATE TABLE IF NOT EXISTS dg_user_scope (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  scope_type VARCHAR(32) NOT NULL COMMENT 'datacenter/source',
  scope_value VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_user_scope (username, scope_type, scope_value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据范围';

CREATE TABLE IF NOT EXISTS dg_asset_ledger (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  snapshot_date DATE NOT NULL,
  entity_type VARCHAR(32) NOT NULL,
  external_id VARCHAR(128) NOT NULL,
  payload_json JSON NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_snapshot (snapshot_date, entity_type, external_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='台账快照（可选）';
