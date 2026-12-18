-- ============================================================================
-- A0 算法治理：治理域 9 张表（itop_ops schema，与 ops_* 同库）
--
-- 设计约束（对应方案 3.3 / 9.5）：
--   1. 模型与版本以 ops_model 为唯一权威表，本脚本只新增 1:1 扩展与治理域表；
--   2. 不修改任何 ops_* 既有表结构，避免破坏 I0–I4 契约；
--   3. 全部 CREATE TABLE IF NOT EXISTS，可重复执行；
--   4. 唯一键一律包含 deleted（algo_dataset_split 为纯绑定表，物理删除，无 deleted）；
--   5. 时间列统一 DATETIME，读写格式 'YYYY-MM-DD HH:mm:ss'（TZ=Asia/Shanghai）。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 算法治理扩展（1:1 对应 ops_model）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_asset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  model_id BIGINT UNSIGNED NOT NULL COMMENT '关联 ops_model.id（唯一权威模型台账）',
  algo_code VARCHAR(64) NOT NULL COMMENT '与 ops_model.model_code 保持一致',
  kind VARCHAR(16) NOT NULL DEFAULT 'rule' COMMENT 'rule/ml/external',
  risk_level TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT '1 高 / 2 中 / 3 低',
  exec_mode VARCHAR(16) NOT NULL DEFAULT 'assist'
    COMMENT 'simulate 仿真推演 / assist 辅助建议 / shadow 影子 / auto 自动决策',
  biz_scene VARCHAR(64) NULL COMMENT '业务场景中文名（孪生展示用）',
  asset_scope JSON NULL COMMENT '关联资产/机房/设备类型，用于影响面说明',
  owner_name VARCHAR(64) NOT NULL,
  owner_dept VARCHAR(64) NULL,
  repo_url VARCHAR(512) NULL,
  commit_sha CHAR(40) NULL COMMENT '代码提交号（溯源四元组之一）',
  env_baseline VARCHAR(128) NULL COMMENT '环境基线标识，如 py311-offline-v3',
  tags JSON NULL COMMENT '信创/协议/风险等标签',
  lifecycle_status VARCHAR(16) NOT NULL DEFAULT 'draft'
    COMMENT 'draft/developing/gated/approved/published/deprecated/retired',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_algo_model (model_id, deleted),
  UNIQUE KEY uk_algo_code (algo_code, deleted),
  KEY idx_algo_risk (risk_level, lifecycle_status, deleted),
  KEY idx_algo_owner (owner_name),
  CONSTRAINT fk_algo_asset_model FOREIGN KEY (model_id) REFERENCES ops_model (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法治理扩展（1:1 ops_model）';

-- ---------------------------------------------------------------------------
-- 2. 算法包与环境基线（替代 MLflow/BentoML 的登记职责）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_package (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  package_no VARCHAR(64) NOT NULL COMMENT '如 PKG-S05-0007',
  model_id BIGINT UNSIGNED NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  package_uri VARCHAR(512) NULL COMMENT '包地址，仅登记不落盘模型文件',
  manifest_json JSON NOT NULL COMMENT '规范化 manifest（见方案附录 B）',
  runtime_type VARCHAR(16) NOT NULL DEFAULT 'external-http'
    COMMENT 'internal-http/external-http/builtin',
  entrypoint VARCHAR(128) NULL COMMENT '如 POST /predict',
  requirements_checksum CHAR(64) NULL COMMENT '依赖清单 SHA-256',
  sbom_json JSON NULL COMMENT 'SBOM 摘要（组件/版本/许可证）',
  signature VARCHAR(128) NULL COMMENT '可选签名',
  verify_status VARCHAR(16) NOT NULL DEFAULT 'unverified'
    COMMENT 'unverified/verified/failed',
  verify_detail JSON NULL COMMENT '逐项校验结果',
  verify_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_package_no (package_no, deleted),
  KEY idx_package_model (model_id, model_version),
  KEY idx_package_verify (verify_status, deleted),
  CONSTRAINT fk_package_model FOREIGN KEY (model_id) REFERENCES ops_model (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法包与环境基线登记';

-- ---------------------------------------------------------------------------
-- 3. 准入门禁规则（版本化、可配置）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_gate_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(48) NOT NULL COMMENT '如 G-ACC-80',
  rule_name VARCHAR(128) NOT NULL,
  gate_type VARCHAR(16) NOT NULL
    COMMENT 'unit/offline/robust/simulate/perf/compliance/explain',
  metric_code VARCHAR(64) NULL COMMENT '对应评估字段或自定义指标编码',
  compare_op VARCHAR(8) NOT NULL DEFAULT '>='
    COMMENT '>=/<=/==/exists（避免与保留字 operator 冲突）',
  threshold_value DECIMAL(20,6) NULL COMMENT 'compare_op=exists 时为 NULL',
  scope_type VARCHAR(16) NOT NULL DEFAULT 'global'
    COMMENT 'global/scene/algo/risk',
  scope_value VARCHAR(64) NULL,
  required_flag TINYINT NOT NULL DEFAULT 1 COMMENT '1 必需（不满足即阻断）/ 0 建议',
  version INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '规则版本，变更必须升版本',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 / 0 停用',
  note VARCHAR(255) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_gate_rule_version (rule_code, version, deleted),
  KEY idx_gate_rule_type (gate_type, status),
  KEY idx_gate_rule_scope (scope_type, scope_value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法准入门禁规则';

-- ---------------------------------------------------------------------------
-- 4. 门禁执行记录（含溯源四元组）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_gate_run (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gate_run_no VARCHAR(48) NOT NULL,
  model_id BIGINT UNSIGNED NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  dataset_id BIGINT UNSIGNED NULL COMMENT '引用 ops_scene_dataset',
  dataset_checksum CHAR(64) NULL COMMENT '必须等于数据集冻结 checksum',
  feature_version_set JSON NULL COMMENT '[{code, version}]（溯源四元组之一）',
  commit_sha CHAR(40) NULL COMMENT '溯源四元组之一',
  package_checksum CHAR(64) NULL COMMENT '算法包校验和',
  result VARCHAR(16) NOT NULL DEFAULT 'insufficient'
    COMMENT 'pass/blocked/insufficient',
  checks_json JSON NULL COMMENT '逐项明细：规则/实测值/阈值/结论/证据',
  blocked_reasons VARCHAR(1024) NULL,
  evidence_json JSON NULL COMMENT '数据集/特征/包/commmit 溯源证据快照',
  executed_by VARCHAR(64) NOT NULL,
  executed_at DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_gate_run_no (gate_run_no, deleted),
  KEY idx_gate_model (model_id, executed_at),
  KEY idx_gate_result (result, executed_at),
  CONSTRAINT fk_gate_model FOREIGN KEY (model_id) REFERENCES ops_model (id),
  CONSTRAINT fk_gate_dataset FOREIGN KEY (dataset_id) REFERENCES ops_scene_dataset (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法准入门禁执行记录';

-- ---------------------------------------------------------------------------
-- 5. 准入审批（双人复核）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_approval (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  approval_no VARCHAR(48) NOT NULL,
  gate_run_id BIGINT UNSIGNED NOT NULL COMMENT '必须为 pass 且未过期的门禁记录',
  model_id BIGINT UNSIGNED NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  risk_level TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT '审批时风险快照',
  reviewers_json JSON NULL COMMENT '[{user, role, conclusion, at, comment}]',
  itop_change_id VARCHAR(64) NULL COMMENT '一级风险必填，关联 iTop 变更单',
  conclusion VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/approved/rejected/expired',
  expire_at DATETIME NULL COMMENT '审批有效期，超期需重跑门禁',
  reason VARCHAR(1024) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_approval_no (approval_no, deleted),
  KEY idx_approval_gate (gate_run_id),
  KEY idx_approval_model (model_id, conclusion, deleted),
  CONSTRAINT fk_approval_gate FOREIGN KEY (gate_run_id) REFERENCES algo_gate_run (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法准入审批';

-- ---------------------------------------------------------------------------
-- 6. 发布轨迹（不存放量比例，比例唯一来源为 ops_gray_rule）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_release (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  release_no VARCHAR(48) NOT NULL,
  model_id BIGINT UNSIGNED NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  package_no VARCHAR(64) NULL,
  channel VARCHAR(16) NOT NULL DEFAULT 'shadow'
    COMMENT 'shadow/canary/active/rolled_back/retired',
  gray_rule_id BIGINT UNSIGNED NULL COMMENT '放量比例只读 ops_gray_rule，本表不冗余 ratio',
  approval_id BIGINT UNSIGNED NULL COMMENT 'canary 起必填',
  previous_release_id BIGINT UNSIGNED NULL COMMENT '回滚链',
  started_at DATETIME NOT NULL,
  ended_at DATETIME NULL,
  operator_name VARCHAR(64) NOT NULL,
  reason VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_release_no (release_no, deleted),
  KEY idx_release_model (model_id, channel, deleted),
  KEY idx_release_start (started_at),
  CONSTRAINT fk_release_model FOREIGN KEY (model_id) REFERENCES ops_model (id),
  CONSTRAINT fk_release_gray FOREIGN KEY (gray_rule_id) REFERENCES ops_gray_rule (id),
  CONSTRAINT fk_release_approval FOREIGN KEY (approval_id) REFERENCES algo_approval (id),
  CONSTRAINT fk_release_prev FOREIGN KEY (previous_release_id) REFERENCES algo_release (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法发布轨迹';

-- ---------------------------------------------------------------------------
-- 7. 影子对比（由调用方上报，平台只统计与判定）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_shadow_compare (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  release_id BIGINT UNSIGNED NOT NULL,
  window_start DATETIME NOT NULL,
  window_end DATETIME NOT NULL,
  prod_count INT UNSIGNED NOT NULL DEFAULT 0,
  shadow_count INT UNSIGNED NOT NULL DEFAULT 0,
  diff_count INT UNSIGNED NOT NULL DEFAULT 0,
  diff_rate DECIMAL(8,6) NULL COMMENT '差异样本数 / 有效样本数',
  decision_impact TINYINT NOT NULL DEFAULT 0 COMMENT '差异是否影响下发动作',
  status VARCHAR(16) NOT NULL DEFAULT 'insufficient'
    COMMENT 'ok/watch/drift/insufficient',
  detail_json JSON NULL,
  reported_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_shadow_window (release_id, window_start, window_end, deleted),
  KEY idx_shadow_release (release_id, window_start),
  CONSTRAINT fk_shadow_release FOREIGN KEY (release_id) REFERENCES algo_release (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法影子对比结果';

-- ---------------------------------------------------------------------------
-- 8. 可解释性留存（高风险算法每次决策需可追溯归因）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_explain (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  model_id BIGINT UNSIGNED NOT NULL,
  model_version VARCHAR(32) NOT NULL,
  method VARCHAR(24) NOT NULL DEFAULT 'feature_importance'
    COMMENT 'shap/feature_importance/rule_trace/external',
  sample_ref VARCHAR(128) NULL COMMENT 'dataset_id + sample_key 或线上请求 ID',
  topk_json JSON NOT NULL COMMENT '[{feature, contribution, direction}]',
  checksum CHAR(64) NOT NULL,
  explain_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_explain_model (model_id, model_version, explain_time),
  KEY idx_explain_sample (sample_ref),
  CONSTRAINT fk_explain_model FOREIGN KEY (model_id) REFERENCES ops_model (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法可解释性归因留存';

-- ---------------------------------------------------------------------------
-- 9. 数据集划分与泄漏防控（绑定表，物理删除，无 deleted 列）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS algo_dataset_split (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT UNSIGNED NOT NULL,
  sample_key VARCHAR(128) NOT NULL COMMENT '与 ops_scene_eval_sample.sample_key 对齐',
  split_role VARCHAR(8) NOT NULL COMMENT 'train/valid/test',
  assigned_at DATETIME NOT NULL,
  assigned_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_split_sample (dataset_id, sample_key),
  KEY idx_split_role (dataset_id, split_role),
  CONSTRAINT fk_split_dataset FOREIGN KEY (dataset_id) REFERENCES ops_scene_dataset (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='评估集训练/验证/测试划分';
