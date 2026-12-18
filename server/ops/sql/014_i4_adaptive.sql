-- ============================================================================
-- I4 自适应与运营：模型漂移监控、再训练流程、知识沉淀闭环、运营复盘与
-- A4 例外处理。
-- 约束：
--   1. 漂移/复盘结论必须来自真实评估与执行数据，缺失时 status=insufficient；
--   2. 知识沉淀幂等：同一事件/工单只生成一个案例与一条知识；
--   3. 认证记录与例外记录保留历史，不覆盖既有结论。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_model_drift (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  drift_no VARCHAR(48) NOT NULL,
  model_code VARCHAR(64) NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  baseline_eval_id BIGINT UNSIGNED NULL,
  current_eval_id BIGINT UNSIGNED NULL,
  baseline_accuracy DECIMAL(8,6) NULL,
  current_accuracy DECIMAL(8,6) NULL,
  drift_score DECIMAL(8,6) NULL COMMENT '准确率相对下降比例，正数表示退化',
  threshold_value DECIMAL(8,6) NOT NULL DEFAULT 0.1,
  status VARCHAR(16) NOT NULL DEFAULT 'insufficient' COMMENT 'ok/watch/drift/insufficient',
  triggered TINYINT NOT NULL DEFAULT 0,
  action VARCHAR(24) NOT NULL DEFAULT 'none' COMMENT 'none/retrain/gray/replace',
  sample_count INT NOT NULL DEFAULT 0,
  window_start DATETIME NULL,
  window_end DATETIME NULL,
  evidence_json JSON NULL,
  computed_at DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_drift_no (drift_no, deleted),
  KEY idx_drift_model (model_code, computed_at),
  KEY idx_drift_status (status, computed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I4 模型漂移报告';

CREATE TABLE IF NOT EXISTS ops_retrain_request (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_no VARCHAR(48) NOT NULL,
  model_code VARCHAR(64) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  drift_id BIGINT UNSIGNED NULL,
  trigger_type VARCHAR(16) NOT NULL DEFAULT 'drift' COMMENT 'drift/schedule/manual',
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/approved/rejected/published/cancelled',
  dataset_id BIGINT UNSIGNED NULL,
  eval_no VARCHAR(64) NULL,
  reason VARCHAR(512) NULL,
  requested_by VARCHAR(64) NOT NULL DEFAULT 'system',
  approved_by VARCHAR(64) NULL,
  approved_at DATETIME NULL,
  published_version VARCHAR(32) NULL,
  published_model_id BIGINT UNSIGNED NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_retrain_no (request_no, deleted),
  KEY idx_retrain_model (model_code, status),
  KEY idx_retrain_scene (scene_code, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I4 模型再训练流程';

CREATE TABLE IF NOT EXISTS ops_case (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_no VARCHAR(48) NOT NULL,
  event_id BIGINT UNSIGNED NULL,
  execution_id BIGINT UNSIGNED NULL,
  ticket_id VARCHAR(64) NULL,
  scene_code VARCHAR(32) NULL,
  asset_id VARCHAR(128) NULL,
  symptom VARCHAR(128) NULL,
  root_cause VARCHAR(128) NULL,
  resolution VARCHAR(2048) NULL,
  verified TINYINT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/published/archived',
  knowledge_id BIGINT UNSIGNED NULL,
  evidence_json JSON NULL,
  close_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_case_no (case_no, deleted),
  KEY idx_case_event (event_id),
  KEY idx_case_scene (scene_code, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I4 工单/事件案例（知识沉淀来源）';

CREATE TABLE IF NOT EXISTS ops_review_report (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  review_no VARCHAR(48) NOT NULL,
  review_type VARCHAR(16) NOT NULL COMMENT 'monthly/quarterly/halfyear',
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/published/archived',
  metrics_json JSON NULL,
  findings_json JSON NULL,
  improvements_json JSON NULL,
  conclusion VARCHAR(1024) NULL,
  reviewer VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_review_no (review_no, deleted),
  KEY idx_review_type (review_type, period_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I4 运营复盘报告';

CREATE TABLE IF NOT EXISTS ops_a4_exception (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  exception_no VARCHAR(48) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  event_id BIGINT UNSIGNED NULL,
  execution_id BIGINT UNSIGNED NULL,
  category VARCHAR(24) NOT NULL DEFAULT 'manual_intervention'
    COMMENT 'manual_intervention/rollback/knowledge_miss/other',
  description VARCHAR(1024) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/handled/closed',
  handler VARCHAR(64) NULL,
  resolved_at DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_a4_exception_no (exception_no, deleted),
  KEY idx_a4_scene (scene_code, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I4 A4 无人值守例外处理';
