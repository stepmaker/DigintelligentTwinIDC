-- ---------------------------------------------------------------------------
-- 033 AI Agent Training: 课程 / 情景 / 会话 / 步骤 / 评分 / 题库
-- 阶段 3：实训扩展与知识沉淀（P3）
--
-- 幂等策略：CREATE TABLE IF NOT EXISTS；索引用 STATISTICS 守卫；
-- 种子数据 INSERT IGNORE。所有新表均在 itop_ops 库（与 032 一致）。
-- 实训数据禁止出现在生产表（ops_model_eval 等）。
-- ---------------------------------------------------------------------------

-- 1. 课程（一门课程包含多情景）
CREATE TABLE IF NOT EXISTS agent_train_course (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  course_code     VARCHAR(32) NOT NULL COMMENT 'S-01 ... S-10 编码',
  title           VARCHAR(128) NOT NULL COMMENT '课程标题',
  description     TEXT NULL COMMENT '课程介绍',
  difficulty      TINYINT NOT NULL DEFAULT 3 COMMENT '1=入门 5=专家',
  scenario_count  INT NOT NULL DEFAULT 0 COMMENT '情景数量（冗余，由后链维护）',
  pass_score      INT NOT NULL DEFAULT 60 COMMENT '通过分数线',
  status          VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft / published / archived',
  created_by      VARCHAR(32) NOT NULL DEFAULT '',
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_course_code (course_code),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训课程';

-- 2. 情景（沙盘情景，包含多步骤/题目）
CREATE TABLE IF NOT EXISTS agent_train_scenario (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  course_id       BIGINT UNSIGNED NOT NULL,
  scenario_code   VARCHAR(32) NOT NULL COMMENT 'CS-001',
  title           VARCHAR(128) NOT NULL,
  description     TEXT NULL,
  setup_json      JSON NULL COMMENT '沙盘初始化（资产 mock / 告警预置）',
  expected_steps  INT NOT NULL DEFAULT 0,
  points_total    INT NOT NULL DEFAULT 100,
  status          VARCHAR(16) NOT NULL DEFAULT 'draft',
  created_by      VARCHAR(32) NOT NULL DEFAULT '',
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_scenario_code (scenario_code),
  KEY idx_course (course_id),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训沙盘情景';

-- 3. 题库（出题审核发布）
CREATE TABLE IF NOT EXISTS agent_train_question (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scenario_id     BIGINT UNSIGNED NULL COMMENT '关联情景',
  question_code   VARCHAR(32) NOT NULL COMMENT 'Q-000001',
  question_type   VARCHAR(16) NOT NULL DEFAULT 'mcq' COMMENT 'mcq=单选 multi=多选 text=简答',
  title           VARCHAR(512) NOT NULL COMMENT '题目（题干）',
  options_json    JSON NULL COMMENT '选项数组',
  answer          VARCHAR(1024) NOT NULL DEFAULT '' COMMENT '正确答案（字符串或 JSON）',
  answer_expose   TINYINT NOT NULL DEFAULT 0 COMMENT '审核发布后仍不下发 answer，内部用',
  point_value     INT NOT NULL DEFAULT 10,
  source_required VARCHAR(128) NOT NULL DEFAULT '' COMMENT '来源必填，如 "S-03 runbook ch.4"',
  difficulty      TINYINT NOT NULL DEFAULT 3,
  status          VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft / pending / published / rejected',
  review_by       VARCHAR(32) NULL,
  reviewed_at     DATETIME NULL,
  review_note     VARCHAR(512) NULL,
  created_by      VARCHAR(32) NOT NULL DEFAULT '',
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_question_code (question_code),
  KEY idx_scenario (scenario_id),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训题库';

-- 4. 实训会话（学员一次跑一个情景）
CREATE TABLE IF NOT EXISTS agent_train_session (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_no      VARCHAR(32) NOT NULL COMMENT '可追溯编号 TR-NNNNNNNN',
  user_id         VARCHAR(32) NOT NULL,
  user_name       VARCHAR(64) NOT NULL DEFAULT '',
  course_id       BIGINT UNSIGNED NULL,
  scenario_id     BIGINT UNSIGNED NOT NULL,
  mode            VARCHAR(16) NOT NULL DEFAULT 'play' COMMENT 'play=正常跑 exam=考试',
  status          VARCHAR(16) NOT NULL DEFAULT 'playing' COMMENT 'playing / completed / abandoned',
  score_total     INT NOT NULL DEFAULT 0,
  score_gained    INT NOT NULL DEFAULT 0,
  started_at      DATETIME NOT NULL,
  finished_at     DATETIME NULL,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_session_no (session_no),
  KEY idx_user (user_id),
  KEY idx_scenario (scenario_id),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训会话';

-- 5. 实训步骤（每次答题/交互）
CREATE TABLE IF NOT EXISTS agent_train_step (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  train_session_id BIGINT UNSIGNED NOT NULL,
  step_no         INT NOT NULL COMMENT '会话内第几步',
  question_id     BIGINT UNSIGNED NULL,
  user_action     VARCHAR(32) NOT NULL COMMENT 'answer / next / skip / hint',
  user_input      JSON NULL COMMENT '答题输入',
  score_gained    INT NOT NULL DEFAULT 0,
  ai_feedback     TEXT NULL COMMENT 'AI 评语文本',
  latency_ms      INT NOT NULL DEFAULT 0,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_session (train_session_id),
  UNIQUE KEY uk_session_step (train_session_id, step_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='实训步骤';

-- 6. 评分卡（最终评分 + 复评 + 申诉）
CREATE TABLE IF NOT EXISTS agent_train_score (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  train_session_id BIGINT UNSIGNED NOT NULL,
  score_total     INT NOT NULL DEFAULT 0 COMMENT '满分',
  score_gained    INT NOT NULL DEFAULT 0 COMMENT '得分',
  score_pct       DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  pass_flag       TINYINT NOT NULL DEFAULT 0 COMMENT '1=通过',
  dimensions_json JSON NULL COMMENT '五维弱项分布',
  review_status   VARCHAR(16) NOT NULL DEFAULT 'final' COMMENT 'final / pending / overridden / appealed',
  review_by       VARCHAR(32) NULL,
  review_note     VARCHAR(512) NULL,
  reviewed_at     DATETIME NULL,
  appeal_by       VARCHAR(32) NULL,
  appeal_at       DATETIME NULL,
  appeal_reason   VARCHAR(512) NULL,
  create_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_time     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_session (train_session_id),
  KEY idx_review_status (review_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='评分卡与复评';

-- ---------------------------------------------------------------------------
-- 种子：4 门课程 + 3 情景 + 10 题（最小可玩）
-- ---------------------------------------------------------------------------

INSERT IGNORE INTO agent_train_course (course_code, title, description, difficulty, scenario_count, pass_score, status, created_by) VALUES
('S-01', '告警响应基础', '从告警触发到确认流程，覆盖 S-01 runbook', 1, 2, 60, 'published', 'agent.seed'),
('S-02', 'RCA 根因定位', '常见 UPS/网络/存储告警根因分析', 3, 3, 65, 'published', 'agent.seed'),
('S-03', '影响面评估', '依赖关系 + 服务级影响面判断', 3, 2, 70, 'published', 'agent.seed'),
('S-04', '裁决与工单', 'A6 准入 + A7 工单草稿质量门', 4, 2, 70, 'published', 'agent.seed');

INSERT IGNORE INTO agent_train_scenario (course_id, scenario_code, title, description, points_total, status, created_by) VALUES
(1, 'CS-001', 'UPS-02 电池告警', 'IDC-01-UPS-02 电压过低 320V < 阈值 340V', 100, 'published', 'agent.seed'),
(1, 'CS-002', '交换机端口 DOWN', 'CORE-SW-01 Gi 1/0/24 DOWN 链路中断', 100, 'published', 'agent.seed'),
(2, 'CS-003', '存储盘阵 IO 瓶颈', 'STORAGE-01 IOPS 持续 > 800，业务 API 延迟上升', 120, 'published', 'agent.seed');

INSERT IGNORE INTO agent_train_question (scenario_id, question_code, question_type, title, options_json, answer, point_value, source_required, difficulty, status, created_by) VALUES
(1, 'Q-000001', 'mcq', 'IDC-01-UPS-02 电压过低 (320V < 340V)，首要动作是？',
 '["继续观察 30 分钟","立即切换备用 UPS","先确认告警真伪","启动应急广播"]',
 '先确认告警真伪', 20, 'S-01 runbook ch.2 告警确认', 1, 'published', 'agent.seed'),
(1, 'Q-000002', 'multi', 'UPS 电池告警可能影响哪些资产？（多选）',
 '["同一配电柜其他 UPS","UPS 下挂所有服务器","网络交换机","温湿度传感器"]',
 '["同一配电柜其他 UPS","UPS 下挂所有服务器"]', 25, 'S-01 runbook ch.3 影响面', 2, 'published', 'agent.seed'),
(2, 'Q-000003', 'mcq', '交换机端口 Gi 1/0/24 DOWN，正确 RCA 是？',
 '["直接换光模块","确认对端端口状态 + 排查物理链路","重启整机","禁用端口屏蔽告警"]',
 '确认对端端口状态 + 排查物理链路', 20, 'S-02 runbook ch.1 链路故障', 2, 'published', 'agent.seed'),
(2, 'Q-000004', 'mcq', '交换机故障期间业务 API 延迟上升，这是？',
 '["根因","影响面症状","次生告警","误报"]',
 '影响面症状', 15, 'S-02 runbook ch.2 RCA 区分', 3, 'published', 'agent.seed'),
(3, 'Q-000005', 'mcq', '存储盘阵 IOPS 800 持续，第一步应该？',
 '["立即扩容","查看 TOP IO 业务卷 + 阈值基线","重启盘阵","直接迁移数据"]',
 '查看 TOP IO 业务卷 + 阈值基线', 20, 'S-03 runbook ch.4 存储', 3, 'published', 'agent.seed');
