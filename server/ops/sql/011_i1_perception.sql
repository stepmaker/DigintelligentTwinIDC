-- ============================================================================
-- I1 感知增强：动态基线、异常检测、日志接入、灰度发布与运行记录。
-- 设计约束：
--   1. 全部 DDL IF NOT EXISTS、种子 INSERT IGNORE，可在既有环境幂等重试；
--   2. 默认 rollout=shadow：只产出异常不生成告警，off 即一键回退规则基线；
--   3. 异常按 asset+metric 维持一条活跃记录，恢复后关闭再开新记录；
--   4. 日志先做模板归并，再按模板+资产检索，避免逐行全文索引。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_ai_baseline (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  granularity VARCHAR(16) NOT NULL DEFAULT 'hour' COMMENT 'hour/day/all',
  bucket_key VARCHAR(32) NOT NULL COMMENT '如 wd2-h14；all 表示全时段回退基线',
  window_days INT UNSIGNED NOT NULL DEFAULT 30,
  sample_count INT UNSIGNED NOT NULL DEFAULT 0,
  median_value DECIMAL(20,4) NULL,
  ewma_value DECIMAL(20,4) NULL,
  mean_value DECIMAL(20,4) NULL,
  std_value DECIMAL(20,4) NULL,
  sigma DECIMAL(6,2) NOT NULL DEFAULT 3,
  upper_bound DECIMAL(20,4) NULL,
  lower_bound DECIMAL(20,4) NULL,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0,
  computed_at DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_baseline_bucket (asset_id, metric_code, granularity, bucket_key, deleted),
  KEY idx_baseline_metric (metric_code, computed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 动态基线（时段分桶 + EWMA + 3σ + 中位数）';

CREATE TABLE IF NOT EXISTS ops_anomaly (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  anomaly_no VARCHAR(40) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(128) NULL,
  datacenter_code VARCHAR(64) NULL,
  metric_code VARCHAR(64) NOT NULL,
  granularity VARCHAR(16) NOT NULL DEFAULT 'hour',
  bucket_key VARCHAR(32) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'warning' COMMENT 'info/warning/major/critical',
  observed_value DECIMAL(20,4) NOT NULL,
  baseline_value DECIMAL(20,4) NULL,
  upper_bound DECIMAL(20,4) NULL,
  lower_bound DECIMAL(20,4) NULL,
  z_score DECIMAL(12,4) NULL,
  deviation_ratio DECIMAL(12,4) NULL,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0,
  duration_sec INT UNSIGNED NOT NULL DEFAULT 0,
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  recover_time DATETIME NULL,
  detect_latency_ms INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '采集到识别的时延，验收要求 ≤60s',
  evidence_json JSON NULL COMMENT '峰值、命中样本、基线口径等可解释证据',
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/acknowledged/recovered/closed',
  alert_id BIGINT UNSIGNED NULL COMMENT 'on 模式下关联的告警',
  run_mode VARCHAR(16) NOT NULL DEFAULT 'shadow',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  active_key VARCHAR(200) GENERATED ALWAYS AS (
    IF(status IN ('open', 'acknowledged'), CONCAT(asset_id, ':', metric_code), NULL)
  ) STORED COMMENT '同一资产指标只保留一条活跃异常',
  UNIQUE KEY uk_anomaly_no (anomaly_no, deleted),
  UNIQUE KEY uk_anomaly_active (active_key),
  KEY idx_anomaly_status (status, last_time),
  KEY idx_anomaly_asset (asset_id, metric_code, last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 异常检测结果与证据';

CREATE TABLE IF NOT EXISTS ops_ai_rollout (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scope_type VARCHAR(16) NOT NULL DEFAULT 'global' COMMENT 'global/datacenter',
  scope_value VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'global 时为空；datacenter 时为机房编码',
  mode VARCHAR(16) NOT NULL DEFAULT 'shadow' COMMENT 'off/shadow/on',
  min_confidence DECIMAL(4,3) NOT NULL DEFAULT 0.600,
  description VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rollout_scope (scope_type, scope_value, deleted),
  KEY idx_rollout_scope (scope_type, scope_value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 按机房灰度开关';

CREATE TABLE IF NOT EXISTS ops_log_template (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  template_key CHAR(32) NOT NULL COMMENT '模板 SHA-256 前 32 位',
  template_text VARCHAR(512) NOT NULL,
  sample_text VARCHAR(1024) NOT NULL,
  category VARCHAR(16) NOT NULL DEFAULT 'syslog' COMMENT 'syslog/file/manual',
  keyword VARCHAR(128) NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'info',
  match_count INT UNSIGNED NOT NULL DEFAULT 0,
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_template_key (template_key, deleted),
  KEY idx_template_last (last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 日志模板归并';

CREATE TABLE IF NOT EXISTS ops_log_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_no VARCHAR(40) NOT NULL,
  source_type VARCHAR(16) NOT NULL DEFAULT 'manual' COMMENT 'syslog/file/manual',
  template_id BIGINT UNSIGNED NULL,
  asset_id VARCHAR(128) NULL,
  datacenter_code VARCHAR(64) NULL,
  host VARCHAR(128) NULL,
  app_name VARCHAR(128) NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'info',
  keyword VARCHAR(128) NULL,
  message VARCHAR(1024) NOT NULL,
  event_time DATETIME NOT NULL,
  collected_time DATETIME NOT NULL,
  raw_hash CHAR(64) NOT NULL,
  evidence_json JSON NULL,
  create_time DATETIME NOT NULL,
  KEY idx_log_asset (asset_id, event_time),
  KEY idx_log_template (template_id, event_time),
  KEY idx_log_hash (raw_hash, event_time),
  CONSTRAINT fk_log_template FOREIGN KEY (template_id) REFERENCES ops_log_template(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 日志事件与 CI 关联';

CREATE TABLE IF NOT EXISTS ops_perception_run (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_type VARCHAR(24) NOT NULL COMMENT 'baseline/anomaly/aggregate/log',
  scanned INT UNSIGNED NOT NULL DEFAULT 0,
  produced INT UNSIGNED NOT NULL DEFAULT 0,
  suppressed INT UNSIGNED NOT NULL DEFAULT 0,
  cost_ms INT UNSIGNED NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'success' COMMENT 'success/failed/skipped',
  detail VARCHAR(1024) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_run_type (run_type, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I1 感知运行记录';

-- 异常告警承接规则：status=0，不参与规则评估，仅作为 ops_alert.rule_id 的承接者。
INSERT IGNORE INTO ops_alert_rule
  (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
   level, silence_sec, notify_channels, auto_ticket, auto_clear, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('AI-BASELINE', '动态基线异常', 'device', '*', 'gt', 0, 0,
   'warning', 300, JSON_ARRAY('log'), 0, 0, 0,
   NOW(), NOW(), 'system', 'system', 0);

-- 默认 shadow：产出异常但不自动告警；off 即一键回退规则基线。
INSERT IGNORE INTO ops_ai_rollout
  (scope_type, scope_value, mode, min_confidence, description,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('global', '', 'shadow', 0.600, 'I1 默认影子模式：异常可观测，不自动生成告警', NOW(), NOW(), 'system', 'system', 0);
