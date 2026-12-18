-- ---------------------------------------------------------------------------
-- 035 AI Agent Training Admin 补齐 CRUD 支撑
--   补 agent_train_runbook（情景 runbook 真实文件）；
--   其他表（agent_train_course / scenario / question）已存在 033 脚本中。
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS agent_train_runbook (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scenario_id    BIGINT UNSIGNED NULL,
  title          VARCHAR(128) NOT NULL DEFAULT '',
  description    VARCHAR(512) NOT NULL DEFAULT '',
  file_name      VARCHAR(255) NOT NULL DEFAULT '' COMMENT '用户上传时的原文件名',
  stored_name    VARCHAR(255) NOT NULL DEFAULT '' COMMENT '磁盘安全名',
  file_size      INT NOT NULL DEFAULT 0,
  uploaded_by    VARCHAR(64) NOT NULL DEFAULT '',
  status         VARCHAR(16) NOT NULL DEFAULT 'active',
  create_time    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_runbook_scenario (scenario_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训情景 runbook 真实文件';
