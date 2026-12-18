-- ============================================================================
-- I3 决策与执行：事件模型、诊断决策、Runbook DSL、受控执行、审计、灰度与
-- 自治等级认证。设计约束：
--   1. 全部 DDL IF NOT EXISTS，可幂等重试；
--   2. 执行默认 dry-run，仅白名单动作允许真实执行（由应用层控制，DDL 只落记录）；
--   3. 结论表保留历史，禁止用默认值伪造闭环；dry-run 执行 verify_status=dry_run，
--      不计入自动闭环率与成功率；
--   4. 一个事件同一时刻只允许一个执行实例（生成列 + 唯一键保证）；
--   5. 活跃事件按 dedup_key 唯一（生成列 active_dedup）。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_runbook (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  runbook_code VARCHAR(64) NOT NULL,
  runbook_name VARCHAR(128) NOT NULL,
  version INT NOT NULL DEFAULT 1,
  scene_code VARCHAR(32) NOT NULL,
  risk_level VARCHAR(16) NOT NULL DEFAULT 'medium' COMMENT 'low/medium/high/critical',
  modes JSON NULL COMMENT '允许的执行模式 suggest/confirm/auto',
  preconditions JSON NULL COMMENT '准入表达式列表',
  steps JSON NULL COMMENT '步骤 DSL 原文（check→execute→verify→rollback）',
  status VARCHAR(16) NOT NULL DEFAULT 'enabled' COMMENT 'enabled/disabled',
  description VARCHAR(1024) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_runbook_version (runbook_code, version, deleted),
  KEY idx_runbook_scene (scene_code, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 Runbook 定义';

CREATE TABLE IF NOT EXISTS ops_runbook_step (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  runbook_id BIGINT UNSIGNED NOT NULL,
  step_order INT NOT NULL DEFAULT 1,
  step_id VARCHAR(32) NOT NULL,
  step_name VARCHAR(128) NOT NULL,
  action VARCHAR(48) NOT NULL,
  params_json JSON NULL,
  timeout_sec INT NOT NULL DEFAULT 60,
  on_fail VARCHAR(16) NOT NULL DEFAULT 'abort' COMMENT 'abort/continue/rollback/takeover',
  idempotency VARCHAR(128) NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_runbook_step (runbook_id, step_id),
  KEY idx_step_order (runbook_id, step_order),
  CONSTRAINT fk_runbook_step FOREIGN KEY (runbook_id) REFERENCES ops_runbook (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 Runbook 步骤（规范化）';

CREATE TABLE IF NOT EXISTS ops_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_no VARCHAR(48) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  alert_id BIGINT UNSIGNED NULL,
  asset_id VARCHAR(128) NOT NULL,
  asset_name VARCHAR(128) NULL,
  event_type VARCHAR(32) NOT NULL,
  symptom VARCHAR(64) NOT NULL,
  severity TINYINT NOT NULL DEFAULT 3,
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    COMMENT 'open/describing/diagnosing/deciding/executing/verifying/closed/failed/escalated',
  topology_path JSON NULL,
  impact_json JSON NULL,
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0,
  first_seen DATETIME NOT NULL,
  last_seen DATETIME NOT NULL,
  verified_at DATETIME NULL,
  dedup_key CHAR(64) NOT NULL,
  knowledge_ref BIGINT UNSIGNED NULL,
  trace_id VARCHAR(64) NULL,
  active_dedup CHAR(64) GENERATED ALWAYS AS (IF(status <> 'closed', dedup_key, NULL)) STORED,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_event_no (event_no, deleted),
  UNIQUE KEY uk_event_active (active_dedup),
  KEY idx_event_scene (scene_code, first_seen),
  KEY idx_event_status (status, last_seen),
  KEY idx_event_asset (asset_id, first_seen)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 结构化运维事件';

CREATE TABLE IF NOT EXISTS ops_event_evidence (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  evidence_type VARCHAR(16) NOT NULL COMMENT 'metric/log/trace/change/ticket/event',
  ref_id VARCHAR(64) NULL,
  summary VARCHAR(255) NULL,
  payload JSON NULL,
  create_time DATETIME NOT NULL,
  KEY idx_evidence_event (event_id),
  CONSTRAINT fk_evidence_event FOREIGN KEY (event_id) REFERENCES ops_event (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 事件证据链';

CREATE TABLE IF NOT EXISTS ops_event_transition (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(16) NULL,
  to_status VARCHAR(16) NOT NULL,
  action VARCHAR(32) NOT NULL DEFAULT 'transition',
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  detail JSON NULL,
  create_time DATETIME NOT NULL,
  KEY idx_transition_event (event_id, create_time),
  CONSTRAINT fk_transition_event FOREIGN KEY (event_id) REFERENCES ops_event (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 事件状态流转审计';

CREATE TABLE IF NOT EXISTS ops_decision (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  plan_code VARCHAR(64) NOT NULL,
  candidates JSON NULL,
  selected_plan VARCHAR(64) NULL,
  root_cause VARCHAR(32) NULL,
  root_cause_label VARCHAR(128) NULL,
  risk_level VARCHAR(16) NOT NULL DEFAULT 'medium',
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0,
  score DECIMAL(5,4) NOT NULL DEFAULT 0,
  a3_eligible TINYINT NOT NULL DEFAULT 0,
  block_reasons JSON NULL,
  accepted TINYINT NOT NULL DEFAULT 0,
  decided_by VARCHAR(64) NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  KEY idx_decision_event (event_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 诊断决策与准入结论';

CREATE TABLE IF NOT EXISTS ops_execution (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  execution_no VARCHAR(48) NOT NULL,
  event_id BIGINT UNSIGNED NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  runbook_code VARCHAR(64) NOT NULL,
  runbook_version INT NOT NULL DEFAULT 1,
  mode VARCHAR(16) NOT NULL DEFAULT 'suggest' COMMENT 'suggest/confirm/auto',
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/running/success/failed/rolling_back/rolled_back/takeover/aborted',
  verify_status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/passed/failed/dry_run/skipped',
  operator_type VARCHAR(16) NOT NULL DEFAULT 'human' COMMENT 'human/system',
  operator_name VARCHAR(64) NULL,
  idempotency_key VARCHAR(128) NULL,
  dry_run TINYINT NOT NULL DEFAULT 1,
  risk_level VARCHAR(16) NOT NULL DEFAULT 'medium',
  rollback_status VARCHAR(16) NOT NULL DEFAULT 'none' COMMENT 'none/running/success/failed',
  approved_by VARCHAR(64) NULL,
  approved_at DATETIME NULL,
  manual_flag VARCHAR(16) NOT NULL DEFAULT 'none' COMMENT 'none/wrong/correct（人工复盘标记）',
  input_json JSON NULL,
  result_json JSON NULL,
  error_message VARCHAR(1024) NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  active_event BIGINT UNSIGNED GENERATED ALWAYS AS (
    IF(status IN ('pending', 'running'), event_id, NULL)
  ) STORED,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_execution_no (execution_no, deleted),
  UNIQUE KEY uk_execution_idem (idempotency_key),
  UNIQUE KEY uk_execution_active_event (active_event),
  KEY idx_execution_event (event_id),
  KEY idx_execution_scene (scene_code, started_at),
  KEY idx_execution_status (status, started_at),
  KEY idx_execution_asset (asset_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 受控执行单';

CREATE TABLE IF NOT EXISTS ops_execution_step (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  execution_id BIGINT UNSIGNED NOT NULL,
  step_order INT NOT NULL DEFAULT 1,
  step_id VARCHAR(32) NOT NULL,
  step_name VARCHAR(128) NOT NULL,
  action VARCHAR(48) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/running/success/failed/skipped/aborted/rolled_back',
  attempt INT NOT NULL DEFAULT 1,
  timeout_sec INT NOT NULL DEFAULT 60,
  output_json JSON NULL,
  error_message VARCHAR(1024) NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_exec_step (execution_id, step_id),
  KEY idx_exec_step_order (execution_id, step_order),
  CONSTRAINT fk_exec_step FOREIGN KEY (execution_id) REFERENCES ops_execution (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 执行步骤记录';

CREATE TABLE IF NOT EXISTS ops_execution_audit (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  execution_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(32) NOT NULL COMMENT 'start/step/step_result/finish/rollback/takeover/flag',
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  operator_type VARCHAR(16) NOT NULL DEFAULT 'system',
  detail_json JSON NULL COMMENT '输入/动作/输出/回退全过程',
  create_time DATETIME NOT NULL,
  KEY idx_audit_execution (execution_id, create_time),
  CONSTRAINT fk_audit_execution FOREIGN KEY (execution_id) REFERENCES ops_execution (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 执行审计（谁/何时/输入/动作/结果/回退）';

CREATE TABLE IF NOT EXISTS ops_gray_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scene_code VARCHAR(32) NOT NULL,
  datacenter_code VARCHAR(64) NOT NULL DEFAULT '*',
  mode VARCHAR(16) NOT NULL DEFAULT 'suggest' COMMENT 'suggest/confirm/auto',
  ratio DECIMAL(5,4) NOT NULL DEFAULT 1.0000 COMMENT '放量比例 0-1',
  status VARCHAR(16) NOT NULL DEFAULT 'enabled' COMMENT 'enabled/disabled/paused',
  note VARCHAR(255) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_gray_rule (scene_code, datacenter_code, deleted),
  KEY idx_gray_scene (scene_code, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3 场景灰度与放量规则';

CREATE TABLE IF NOT EXISTS ops_autonomy_cert (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cert_no VARCHAR(48) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  level VARCHAR(4) NOT NULL COMMENT 'A0/A1/A2/A3/A4',
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/approved/rejected/revoked',
  observation_start DATETIME NULL,
  observation_end DATETIME NULL,
  observation_days INT NOT NULL DEFAULT 0,
  event_count INT NOT NULL DEFAULT 0,
  success_rate DECIMAL(6,4) NOT NULL DEFAULT 0,
  rollback_success_rate DECIMAL(6,4) NOT NULL DEFAULT 0,
  impact_pass_rate DECIMAL(6,4) NOT NULL DEFAULT 0,
  false_action_count INT NOT NULL DEFAULT 0,
  audit_complete_rate DECIMAL(6,4) NOT NULL DEFAULT 0,
  night_hours DECIMAL(6,2) NOT NULL DEFAULT 0,
  evidence_json JSON NULL,
  reviewer VARCHAR(64) NULL,
  reviewed_at DATETIME NULL,
  revoke_reason VARCHAR(512) NULL,
  valid_from DATETIME NULL,
  valid_to DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_cert_no (cert_no, deleted),
  KEY idx_cert_scene (scene_code, level, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='I3/I4 自治等级认证记录';

-- ---------------------------------------------------------------------------
-- 种子：S-07 / S-08 / S-09 三个低风险场景的 Runbook（配置，不是执行结果）
-- ---------------------------------------------------------------------------
INSERT INTO ops_runbook
  (runbook_code, runbook_name, version, scene_code, risk_level, modes, preconditions,
   steps, status, description, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('RB-S09-RESTART-SERVICE', '服务重启自愈', 1, 'S-09', 'medium',
   JSON_ARRAY('suggest', 'confirm', 'auto'),
   JSON_ARRAY('asset.managed == true', 'service_map.complete == true',
              'cluster.replicas_healthy >= 2', 'change_window.active == false',
              'asset.auto_fail_7d == 0'),
   JSON_ARRAY(
     JSON_OBJECT('id', 'precheck', 'name', '影响面与准入校验', 'action', 'check_preconditions', 'timeout', 30, 'on_fail', 'abort'),
     JSON_OBJECT('id', 'snapshot', 'name', '采集诊断快照', 'action', 'collect_diagnostics', 'timeout', 60, 'on_fail', 'continue'),
     JSON_OBJECT('id', 'restart', 'name', '优雅重启', 'action', 'service_restart',
                 'params', JSON_OBJECT('method', 'systemd', 'graceful', true, 'drain', true, 'drain_timeout', 60),
                 'idempotency', '{{eventNo}}:restart', 'timeout', 180, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'verify', 'name', '执行后验证', 'action', 'verify_health',
                 'params', JSON_OBJECT('retries', 6, 'interval', 10, 'error_rate_max', 0.05),
                 'timeout', 120, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'rollback', 'name', '停止并升级', 'action', 'escalate_and_isolate',
                 'params', JSON_OBJECT('notify', JSON_ARRAY('owner', 'oncall'), 'isolate', true, 'ticket', true),
                 'timeout', 60, 'on_fail', 'takeover')
   ),
   'enabled', 'S-09 服务重启自愈样板 Runbook', NOW(), NOW(), 'system', 'system', 0),
  ('RB-S07-DISK-CLEAN', '磁盘/日志清理', 1, 'S-07', 'low',
   JSON_ARRAY('suggest', 'confirm', 'auto'),
   JSON_ARRAY('asset.managed == true', 'disk.used_pct >= 85',
              'change_window.active == false', 'asset.auto_fail_7d == 0'),
   JSON_ARRAY(
     JSON_OBJECT('id', 'precheck', 'name', '准入与磁盘校验', 'action', 'check_preconditions', 'timeout', 30, 'on_fail', 'abort'),
     JSON_OBJECT('id', 'snapshot', 'name', '采集磁盘快照', 'action', 'collect_diagnostics', 'timeout', 60, 'on_fail', 'continue'),
     JSON_OBJECT('id', 'cleanup', 'name', '清理过期日志', 'action', 'disk_cleanup',
                 'params', JSON_OBJECT('retain_days', 7), 'idempotency', '{{eventNo}}:cleanup',
                 'timeout', 180, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'verify', 'name', '清理后校验', 'action', 'verify_health',
                 'params', JSON_OBJECT('metric', 'disk_usage', 'max', 85), 'timeout', 120, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'rollback', 'name', '停止并升级', 'action', 'escalate_and_isolate',
                 'params', JSON_OBJECT('notify', JSON_ARRAY('owner'), 'ticket', true), 'timeout', 60, 'on_fail', 'takeover')
   ),
   'enabled', 'S-07 磁盘清理 Runbook', NOW(), NOW(), 'system', 'system', 0),
  ('RB-S08-PORT-ISOLATE', '单端口隔离', 1, 'S-08', 'low',
   JSON_ARRAY('suggest', 'confirm', 'auto'),
   JSON_ARRAY('asset.managed == true', 'port.isolate_scope == single_port',
              'change_window.active == false', 'asset.auto_fail_7d == 0'),
   JSON_ARRAY(
     JSON_OBJECT('id', 'precheck', 'name', '端口与影响校验', 'action', 'check_preconditions', 'timeout', 30, 'on_fail', 'abort'),
     JSON_OBJECT('id', 'snapshot', 'name', '采集端口快照', 'action', 'collect_diagnostics', 'timeout', 60, 'on_fail', 'continue'),
     JSON_OBJECT('id', 'isolate', 'name', '隔离异常端口', 'action', 'port_isolate',
                 'params', JSON_OBJECT('direction', 'both'), 'idempotency', '{{eventNo}}:isolate',
                 'timeout', 120, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'verify', 'name', '隔离后校验', 'action', 'verify_health',
                 'params', JSON_OBJECT('metric', 'port_error_rate', 'max', 0.01), 'timeout', 120, 'on_fail', 'rollback'),
     JSON_OBJECT('id', 'rollback', 'name', '恢复端口并升级', 'action', 'escalate_and_isolate',
                 'params', JSON_OBJECT('notify', JSON_ARRAY('owner'), 'restore_port', true, 'ticket', true),
                 'timeout', 60, 'on_fail', 'takeover')
   ),
   'enabled', 'S-08 单端口隔离 Runbook', NOW(), NOW(), 'system', 'system', 0)
ON DUPLICATE KEY UPDATE
  runbook_name = VALUES(runbook_name), scene_code = VALUES(scene_code),
  risk_level = VALUES(risk_level), modes = VALUES(modes), preconditions = VALUES(preconditions),
  steps = VALUES(steps), status = VALUES(status), description = VALUES(description),
  update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0;

INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 1, 'precheck', '影响面与准入校验', 'check_preconditions', NULL, 30, 'abort', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S09-RESTART-SERVICE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 2, 'snapshot', '采集诊断快照', 'collect_diagnostics', NULL, 60, 'continue', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S09-RESTART-SERVICE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 3, 'restart', '优雅重启', 'service_restart',
       JSON_OBJECT('method', 'systemd', 'graceful', true), 180, 'rollback', '{{eventNo}}:restart', NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S09-RESTART-SERVICE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 4, 'verify', '执行后验证', 'verify_health',
       JSON_OBJECT('retries', 6, 'interval', 10), 120, 'rollback', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S09-RESTART-SERVICE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 5, 'rollback', '停止并升级', 'escalate_and_isolate',
       JSON_OBJECT('notify', JSON_ARRAY('owner', 'oncall'), 'isolate', true, 'ticket', true),
       60, 'takeover', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S09-RESTART-SERVICE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);

INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 1, 'precheck', '准入与磁盘校验', 'check_preconditions', NULL, 30, 'abort', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S07-DISK-CLEAN' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), timeout_sec = VALUES(timeout_sec), on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 2, 'snapshot', '采集磁盘快照', 'collect_diagnostics', NULL, 60, 'continue', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S07-DISK-CLEAN' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), timeout_sec = VALUES(timeout_sec), on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 3, 'cleanup', '清理过期日志', 'disk_cleanup',
       JSON_OBJECT('retain_days', 7), 180, 'rollback', '{{eventNo}}:cleanup', NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S07-DISK-CLEAN' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 4, 'verify', '清理后校验', 'verify_health',
       JSON_OBJECT('metric', 'disk_usage', 'max', 85), 120, 'rollback', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S07-DISK-CLEAN' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 5, 'rollback', '停止并升级', 'escalate_and_isolate',
       JSON_OBJECT('notify', JSON_ARRAY('owner'), 'ticket', true), 60, 'takeover', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S07-DISK-CLEAN' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail);

INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 1, 'precheck', '端口与影响校验', 'check_preconditions', NULL, 30, 'abort', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S08-PORT-ISOLATE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), timeout_sec = VALUES(timeout_sec), on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 2, 'snapshot', '采集端口快照', 'collect_diagnostics', NULL, 60, 'continue', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S08-PORT-ISOLATE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), timeout_sec = VALUES(timeout_sec), on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 3, 'isolate', '隔离异常端口', 'port_isolate',
       JSON_OBJECT('direction', 'both'), 120, 'rollback', '{{eventNo}}:isolate', NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S08-PORT-ISOLATE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 4, 'verify', '隔离后校验', 'verify_health',
       JSON_OBJECT('metric', 'port_error_rate', 'max', 0.01), 120, 'rollback', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S08-PORT-ISOLATE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 5, 'rollback', '恢复端口并升级', 'escalate_and_isolate',
       JSON_OBJECT('notify', JSON_ARRAY('owner'), 'restore_port', true, 'ticket', true), 60, 'takeover', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S08-PORT-ISOLATE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail);

-- 灰度默认从 suggest 开始，未认证前不得 auto
INSERT IGNORE INTO ops_gray_rule
  (scene_code, datacenter_code, mode, ratio, status, note, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('S-09', '*', 'suggest', 1.0000, 'enabled', '初始只提示，通过认证后再放量', NOW(), NOW(), 'system', 'system', 0),
  ('S-07', '*', 'suggest', 1.0000, 'enabled', '初始只提示，通过认证后再放量', NOW(), NOW(), 'system', 'system', 0),
  ('S-08', '*', 'suggest', 1.0000, 'enabled', '初始只提示，通过认证后再放量', NOW(), NOW(), 'system', 'system', 0);
