-- ---------------------------------------------------------------------------
-- 034 AI Agent Chat CRUD 支撑表
--   补齐 ChatDialog 控制台新增的模型/提示词库/会话 CRUD 所需 MySQL 表，
--   与 032_agent_runtime.sql 已建表并存（P2 提示词版本 vs P4 用户提示词库）。
--
--   幂等策略：CREATE TABLE IF NOT EXISTS；ALTER TABLE 用
--   information_schema.COLUMNS 守卫，避免重复执行报错。
-- ---------------------------------------------------------------------------

-- =====================================================================
-- 1. algo_model — ChatDialog 模型管理表（与 algo_asset 1:N 对应）
-- =====================================================================
CREATE TABLE IF NOT EXISTS algo_model (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name            VARCHAR(64)  NOT NULL COMMENT 'glm-4 / glm-4-air / bge-m3',
  display_name    VARCHAR(128) NOT NULL DEFAULT '',
  provider        VARCHAR(32)  NOT NULL DEFAULT 'builtin' COMMENT 'zhipu / local / builtin / mock',
  tier            VARCHAR(16)  NOT NULL DEFAULT 'main'     COMMENT 'main / light / embed / rules',
  model_type      VARCHAR(16)  NOT NULL DEFAULT 'chat'     COMMENT 'chat / embedding / fallback',
  enabled         TINYINT      NOT NULL DEFAULT 1,
  is_active       TINYINT      NOT NULL DEFAULT 0          COMMENT '当前激活模型（全局唯一）',
  latency_ms      INT          NOT NULL DEFAULT 0,
  note            VARCHAR(255) NOT NULL DEFAULT '',
  create_time     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_model_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent 模型清单';

-- 预置 4 条种子（与内存 Map 种子一致）
INSERT IGNORE INTO algo_model (id, name, display_name, provider, tier, model_type, enabled, is_active, latency_ms, note)
SELECT 1, 'glm-4',      'GLM-4 主模型',        'zhipu',  'main',   'chat',     1, 1, 3500, 'RCA 解释、预案文案、报告撰写'
UNION ALL SELECT 2, 'glm-4-air', 'GLM-4 Air 轻量',  'zhipu',  'light',  'chat',     1, 0, 1200, '意图识别、摘要、字段抽取、分类'
UNION ALL SELECT 3, 'bge-m3',    'BGE-M3 嵌入',      'local',  'embed',  'embedding',1, 0, 250,  '向量召回与重排'
UNION ALL SELECT 4, 'rules-engine','规则引擎',       'builtin','rules',  'fallback', 1, 0, 0,    '模型不可用时兜底';

-- =====================================================================
-- 2. agent_chat_session — ChatDialog 用户会话
-- =====================================================================
CREATE TABLE IF NOT EXISTS agent_chat_session (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title       VARCHAR(128) NOT NULL DEFAULT '',
  user_id     VARCHAR(64)  NOT NULL DEFAULT 'admin',
  sandbox     TINYINT      NOT NULL DEFAULT 0,
  status      VARCHAR(16)  NOT NULL DEFAULT 'active',
  create_time DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_session_user_status (user_id, status, id DESC),
  INDEX idx_session_title (title)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent ChatDialog 用户会话';

-- =====================================================================
-- 3. agent_chat_message — ChatDialog 会话消息流
-- =====================================================================
CREATE TABLE IF NOT EXISTS agent_chat_message (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_id  BIGINT UNSIGNED NOT NULL,
  role        VARCHAR(16)  NOT NULL COMMENT 'user / assistant',
  content     MEDIUMTEXT   NOT NULL,
  degraded    TINYINT      NOT NULL DEFAULT 0 COMMENT '模型降级（回规则模板）',
  latency_ms  INT          NOT NULL DEFAULT 0,
  trace_id    VARCHAR(64)  NOT NULL DEFAULT '',
  create_time DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_msg_session (session_id, id),
  INDEX idx_msg_role_time (role, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI Agent ChatDialog 会话消息';

-- =====================================================================
-- 4. agent_prompt — 给 P4 用户提示词库加新列（不影响 032 已建 P2 版本表）
--    032 建的是 prompt_code / template_json 风格（用于运行时版本管理）；
--    P4 ChatDialog 需要 title / tag / content / enabled 风格（给终端用户看）。
--    两者共存：032 字段保留，新增列给新 CRUD 使用。
--    先把 prompt_code 放宽为 NULL（P4 种子不要求）。
-- =====================================================================
SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='title');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN title VARCHAR(128) NOT NULL DEFAULT '''' AFTER id', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='tag');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN tag VARCHAR(32) NOT NULL DEFAULT '''' AFTER title', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='content');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN content MEDIUMTEXT NULL AFTER template_json', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='enabled');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1 AFTER active', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='use_count');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN use_count INT NOT NULL DEFAULT 0 AFTER enabled', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='update_time');
SET @ddl := IF(@c=0, 'ALTER TABLE agent_prompt ADD COLUMN update_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER create_time', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 放宽 prompt_code / prompt_version 允许 NULL（P4 用户提示词不要求运行时编码）
SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='prompt_code' AND is_nullable='NO');
SET @ddl := IF(@c>0, 'ALTER TABLE agent_prompt MODIFY COLUMN prompt_code VARCHAR(16) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='prompt_version' AND is_nullable='NO');
SET @ddl := IF(@c>0, 'ALTER TABLE agent_prompt MODIFY COLUMN prompt_version VARCHAR(32) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- template_json / tokens_est 给默认值，避免 realExec INSERT 缺少这些列时报 NOT NULL 错误
SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='agent_prompt' AND column_name='template_json' AND column_default IS NULL AND is_nullable='NO');
SET @ddl := IF(@c>0, 'ALTER TABLE agent_prompt MODIFY COLUMN template_json JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 预置 ChatDialog 提示词库 4 条种子（prompt_code 置空，title/tag/content 有值）
INSERT INTO agent_prompt (prompt_code, prompt_version, title, tag, content, enabled, use_count)
SELECT NULL, NULL, '告警快速摘要', '常用', '请用自然语言总结以下告警簇：\n告警：{{alert}}\n影响面：{{impact}}\n建议：', 1, 23
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE title='告警快速摘要');

INSERT INTO agent_prompt (prompt_code, prompt_version, title, tag, content, enabled, use_count)
SELECT NULL, NULL, 'RCA 深度追问', '诊断', '对事件 {{eventNo}} 做 RCA 解释，列出 Top-3 候选、排除项与证据来源。', 1, 11
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE title='RCA 深度追问');

INSERT INTO agent_prompt (prompt_code, prompt_version, title, tag, content, enabled, use_count)
SELECT NULL, NULL, '准入裁决', '处置', '告警等级 {{level}}，处置 {{action}}，请给出预案与 mode。', 1, 7
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE title='准入裁决');

INSERT INTO agent_prompt (prompt_code, prompt_version, title, tag, content, enabled, use_count)
SELECT NULL, NULL, '工单草稿', '报告', '基于事件 {{eventNo}} 生成 ops_case 草稿，包含 3 条证据引用与回滚方案。', 1, 5
WHERE NOT EXISTS (SELECT 1 FROM agent_prompt WHERE title='工单草稿');

-- =====================================================================
-- 5. algo_asset — 加 enabled 列（realExec UPDATE 需要）
-- =====================================================================
SET @c := (SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema=DATABASE() AND table_name='algo_asset' AND column_name='enabled');
SET @ddl := IF(@c=0, 'ALTER TABLE algo_asset ADD COLUMN enabled TINYINT NOT NULL DEFAULT 1 AFTER risk_level', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
