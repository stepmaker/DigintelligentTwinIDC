-- ============================================================================
-- I2 诊断与预测：拓扑质量、根因定位（RCA）、影响分析、容量与部件预测、
-- 证据链与 3D 呈现所需的空间聚合数据。
-- 设计约束：
--   1. 全部 DDL IF NOT EXISTS，可在既有环境幂等重试；
--   2. 运行记录保留历史，结论表按资产/指标保留最新快照，便于证据回看；
--   3. 不写入任何合成结论；无数据时以 status=insufficient 明确暴露。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_diagnosis_run (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_no VARCHAR(48) NOT NULL,
  run_type VARCHAR(24) NOT NULL COMMENT 'rca/impact/capacity/part/topology/evaluate',
  trigger_type VARCHAR(16) NOT NULL DEFAULT 'manual' COMMENT 'alert/anomaly/asset/manual/dataset',
  trigger_ref VARCHAR(128) NULL,
  asset_id VARCHAR(128) NULL,
  datacenter_code VARCHAR(64) NULL,
  scanned INT UNSIGNED NOT NULL DEFAULT 0,
  produced INT UNSIGNED NOT NULL DEFAULT 0,
  cost_ms INT UNSIGNED NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'success' COMMENT 'success/insufficient/failed',
  detail JSON NULL,
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_diag_run_no (run_no),
  KEY idx_diag_run_type (run_type, create_time),
  KEY idx_diag_run_asset (asset_id, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 诊断运行记录';

CREATE TABLE IF NOT EXISTS ops_rca_result (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT UNSIGNED NOT NULL,
  rank_no INT UNSIGNED NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(128) NULL,
  score DECIMAL(6,4) NOT NULL DEFAULT 0,
  confidence DECIMAL(6,4) NOT NULL DEFAULT 0,
  hops INT UNSIGNED NOT NULL DEFAULT 0,
  cause_type VARCHAR(16) NOT NULL DEFAULT 'self' COMMENT 'self/upstream/peer',
  reason VARCHAR(512) NULL,
  path_json JSON NULL COMMENT '从触发资产到候选根因的路径与关系',
  signals_json JSON NULL COMMENT '告警、异常、拓扑与日志信号',
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_rca_run_rank (run_id, rank_no),
  KEY idx_rca_asset (asset_id, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 根因候选与证据链';

CREATE TABLE IF NOT EXISTS ops_impact_run (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_no VARCHAR(48) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  datacenter_code VARCHAR(64) NULL,
  depth INT UNSIGNED NOT NULL DEFAULT 3,
  affected_count INT UNSIGNED NOT NULL DEFAULT 0,
  service_count INT UNSIGNED NOT NULL DEFAULT 0,
  tenant_count INT UNSIGNED NOT NULL DEFAULT 0,
  level VARCHAR(16) NOT NULL DEFAULT 'info' COMMENT 'info/warning/major/critical',
  affected_json JSON NULL,
  services_json JSON NULL,
  evidence_json JSON NULL,
  cost_ms INT UNSIGNED NOT NULL DEFAULT 0,
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_impact_run_no (run_no),
  KEY idx_impact_asset (asset_id, create_time),
  KEY idx_impact_level (level, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 影响分析结果';

CREATE TABLE IF NOT EXISTS ops_capacity_forecast (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  forecast_no VARCHAR(48) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  window_days INT UNSIGNED NOT NULL DEFAULT 90,
  sample_count INT UNSIGNED NOT NULL DEFAULT 0,
  current_value DECIMAL(20,4) NULL,
  threshold_value DECIMAL(20,4) NULL,
  algorithm VARCHAR(16) NOT NULL DEFAULT 'linear' COMMENT 'linear/exponential',
  slope DECIMAL(20,6) NULL COMMENT '每日变化量',
  intercept DECIMAL(20,6) NULL,
  r2 DECIMAL(6,4) NULL,
  cross_date DATE NULL COMMENT '预测穿越阈值日期',
  days_to_cross INT NULL,
  ci_low DECIMAL(20,4) NULL,
  ci_high DECIMAL(20,4) NULL,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'ok' COMMENT 'ok/degraded/insufficient',
  evidence_json JSON NULL,
  computed_at DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_capacity_series (asset_id, metric_code, deleted),
  KEY idx_capacity_cross (cross_date),
  KEY idx_capacity_status (status, computed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 容量预测（线性/指数外推 + 阈值日期 + 置信区间）';

CREATE TABLE IF NOT EXISTS ops_part_failure_forecast (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  forecast_no VARCHAR(48) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  part_type VARCHAR(16) NOT NULL COMMENT 'disk/psu/optical',
  metric_code VARCHAR(64) NOT NULL,
  sample_count INT UNSIGNED NOT NULL DEFAULT 0,
  current_value DECIMAL(20,4) NULL,
  threshold_value DECIMAL(20,4) NULL,
  direction VARCHAR(8) NOT NULL DEFAULT 'down' COMMENT 'up/down',
  slope DECIMAL(20,6) NULL,
  risk_score DECIMAL(4,3) NOT NULL DEFAULT 0,
  eta_days INT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'normal' COMMENT 'normal/watch/warning/critical/insufficient',
  evidence_json JSON NULL,
  computed_at DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_part_series (asset_id, part_type, metric_code, deleted),
  KEY idx_part_status (status, computed_at),
  KEY idx_part_risk (risk_score)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 部件劣化/故障预测';

CREATE TABLE IF NOT EXISTS ops_topology_quality (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  snapshot_time DATETIME NOT NULL,
  asset_count INT UNSIGNED NOT NULL DEFAULT 0,
  node_count INT UNSIGNED NOT NULL DEFAULT 0,
  edge_count INT UNSIGNED NOT NULL DEFAULT 0,
  contained_assets INT UNSIGNED NOT NULL DEFAULT 0,
  linked_assets INT UNSIGNED NOT NULL DEFAULT 0,
  orphan_count INT UNSIGNED NOT NULL DEFAULT 0,
  loop_count INT UNSIGNED NOT NULL DEFAULT 0,
  coverage DECIMAL(5,4) NOT NULL DEFAULT 0,
  score DECIMAL(5,4) NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'warning' COMMENT 'ok/warning/critical',
  orphan_json JSON NULL,
  loop_json JSON NULL,
  evidence_json JSON NULL,
  create_time DATETIME NOT NULL,
  KEY idx_topology_time (snapshot_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I2 拓扑质量报告';
