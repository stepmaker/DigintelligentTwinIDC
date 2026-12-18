-- ---------------------------------------------------------------------------
-- 032 AI Agent Runtime: 会话 / 步骤 / 提示词 + ops_event.summary
-- 阶段 1：摘要 + 查询 + 实训最小闭环（P1）
--
-- 幂等策略：每张新表先 SHOW TABLES 守卫；ALTER COLUMN 用
-- information_schema.COLUMNS 守卫；索引用 STATISTICS 守卫。
-- ---------------------------------------------------------------------------

-- 1. agent_session：每次 Agent 被触发的一次端到端会话
CREATE TABLE IF NOT EXISTS agent_session (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  trace_id        VARCHAR(64) NOT NULL,
  event_no        VARCHAR(48) NOT NULL COMMENT '触发来源事件号',
  stage           VARCHAR(16) NOT NULL COMMENT 'detect / notify / user / drill',
  idempotency_key VARCHAR(128) NOT NULL COMMENT 'event_no+stage，同事件同阶段只触发一次',
  intent          VARCHAR(32) NOT NULL DEFAULT 'unknown' COMMENT 'A1 意图结果',
  intent_confidence DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  need_clarify    TINYINT NOT NULL DEFAULT 0,
  sandbox         TINYINT NOT NULL DEFAULT 0,
  model_version   VARCHAR(32) NOT NULL DEFAULT '',
  prompt_version  VARCHAR(32) NOT NULL DEFAULT '',
  status          VARCHAR(16) NOT NULL DEFAULT 'pending',
  latency_ms      INT NOT NULL DEFAULT 0,
  error_code      VARCHAR(16) NOT NULL DEFAULT '',
  error_message   VARCHAR(512) NOT NULL DEFAULT '',
  started_at      DATETIME NOT NULL,
  finished_at     DATETIME NULL,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent 会话';

-- 索引（幂等）
SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_session' AND index_name='idx_session_idem');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_session ADD UNIQUE INDEX idx_session_idem (idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_session' AND index_name='idx_session_trace');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_session ADD INDEX idx_session_trace (trace_id)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_session' AND index_name='idx_session_event');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_session ADD INDEX idx_session_event (event_no)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_session' AND index_name='idx_session_status');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_session ADD INDEX idx_session_status (status, create_time)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. agent_step：会话内步骤
CREATE TABLE IF NOT EXISTS agent_step (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_id      BIGINT UNSIGNED NOT NULL,
  step_no         TINYINT NOT NULL,
  skill_code      VARCHAR(16) NOT NULL COMMENT 'A1 / A2 / A3 / A4 / A7 / A8',
  skill_name      VARCHAR(64) NOT NULL,
  status          VARCHAR(16) NOT NULL DEFAULT 'running',
  latency_ms      INT NOT NULL DEFAULT 0,
  tokens_in       INT NOT NULL DEFAULT 0,
  tokens_out      INT NOT NULL DEFAULT 0,
  prompt_version  VARCHAR(32) NOT NULL DEFAULT '',
  model_version   VARCHAR(32) NOT NULL DEFAULT '',
  started_at      DATETIME NOT NULL,
  finished_at     DATETIME NULL,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent 会话步骤';

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_step' AND index_name='idx_step_session');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_step ADD INDEX idx_step_session (session_id)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. agent_prompt：提示词版本注册
CREATE TABLE IF NOT EXISTS agent_prompt (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  prompt_code     VARCHAR(16) NOT NULL,
  prompt_version  VARCHAR(32) NOT NULL,
  role            VARCHAR(16) NOT NULL DEFAULT 'system',
  template_json   JSON NOT NULL,
  tokens_est      INT NOT NULL DEFAULT 0,
  min_model_level VARCHAR(16) NOT NULL DEFAULT 'lite',
  active          TINYINT NOT NULL DEFAULT 1,
  published_at    DATETIME NULL,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent 提示词版本';

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND index_name='idx_prompt_code_version');
SET @ddl := IF(@i=0, 'ALTER TABLE agent_prompt ADD UNIQUE INDEX idx_prompt_code_version (prompt_code, prompt_version)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. ops_event.summary / agent_session_id / agent_digest
SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ops_event' AND column_name='summary');
SET @ddl := IF(@c=0, 'ALTER TABLE ops_event ADD COLUMN summary MEDIUMTEXT NULL AFTER confidence', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ops_event' AND column_name='agent_session_id');
SET @ddl := IF(@c=0, 'ALTER TABLE ops_event ADD COLUMN agent_session_id BIGINT UNSIGNED NULL AFTER summary', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ops_event' AND column_name='agent_digest');
SET @ddl := IF(@c=0, 'ALTER TABLE ops_event ADD COLUMN agent_digest CHAR(16) NULL AFTER agent_session_id', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @i := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='ops_event' AND index_name='idx_event_agent_digest');
SET @ddl := IF(@i=0, 'ALTER TABLE ops_event ADD INDEX idx_event_agent_digest (agent_digest)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. ops_alert_event.ai_summary
SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ops_alert_event' AND column_name='ai_summary');
SET @ddl := IF(@c=0, 'ALTER TABLE ops_alert_event ADD COLUMN ai_summary MEDIUMTEXT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. 预置 A1~A4 提示词 v1
INSERT INTO agent_prompt (prompt_code, prompt_version, role, template_json, tokens_est, min_model_level, active, published_at)
SELECT 'A1', 'A1-intent-v1', 'system',
  '{"name":"A1_intent_router","template":"Classify ops event context into ONE of: [summarize, query_asset, query_knowledge, unknown]. Return: intent=<intent> confidence=<0.000~1.000>","output_schema":{"intent":"enum(summarize,query_asset,query_knowledge,unknown)","confidence":"decimal"}}',
  120, 'lite', 1, NOW()
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE prompt_code='A1' AND prompt_version='A1-intent-v1');

INSERT INTO agent_prompt (prompt_code, prompt_version, role, template_json, tokens_est, min_model_level, active, published_at)
SELECT 'A2', 'A2-summarize-v1', 'system',
  '{"name":"A2_alert_summarize","template":"You are an AI ops alert summarizer. Produce Chinese summary covering: what happened / root symptom / affected scope / recommended action. Keep under 180 chars.","output_schema":{"summary":"string<=180","impact_scope":"string","recommendation":"string"}}',
  180, 'lite', 1, NOW()
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE prompt_code='A2' AND prompt_version='A2-summarize-v1');

INSERT INTO agent_prompt (prompt_code, prompt_version, role, template_json, tokens_est, min_model_level, active, published_at)
SELECT 'A3', 'A3-asset-query-v1', 'system',
  '{"name":"A3_asset_query","template":"Answer using ONLY provided structured context. If context insufficient reply INSUFFICIENT + missing dims.","output_schema":{"answer":"string","consistency_findings":"string[]","insufficient":"boolean","missing_dims":"string[]"}}',
  160, 'lite', 1, NOW()
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE prompt_code='A3' AND prompt_version='A3-asset-query-v1');

INSERT INTO agent_prompt (prompt_code, prompt_version, role, template_json, tokens_est, min_model_level, active, published_at)
SELECT 'A4', 'A4-knowledge-retrieval-v1', 'system',
  '{"name":"A4_knowledge_closure","template":"Score each knowledge candidate on 4 dims: coverage/authority/freshness/consistency 0~1 each. sufficiency=mean. If any <0.4 flag INSUFFICIENT.","output_schema":{"scores":{"coverage":"decimal","authority":"decimal","freshness":"decimal","consistency":"decimal"},"sufficiency":"decimal","insufficient":"boolean","gap_explanation":"string"}}',
  140, 'lite', 1, NOW()
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE prompt_code='A4' AND prompt_version='A4-knowledge-retrieval-v1');
