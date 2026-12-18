-- P2-4 平台自监控（调度延迟 / 慢查询 / 采集失败率 / 执行失败率）
-- 版本：015_self_monitor
-- 仅新增表，不改动既有结构；建表使用 IF NOT EXISTS，失败重跑安全。

-- 慢查询采样：由 ops/db.js 在查询耗时超过阈值时异步落库（尽力而为，不阻塞业务）
CREATE TABLE IF NOT EXISTS ops_db_slow_query (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sql_text VARCHAR(512) NOT NULL COMMENT 'SQL 摘要（已截断）',
  cost_ms INT UNSIGNED NOT NULL COMMENT '耗时（毫秒）',
  create_time DATETIME NOT NULL,
  KEY idx_slow_time (create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='自监控慢查询采样';

-- 自监控告警记录：同一指标活动期间只保留一条，恢复后置为 status=1
CREATE TABLE IF NOT EXISTS ops_self_monitor_alert (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(64) NOT NULL COMMENT 'scheduler_delay/slow_query/collect_failure_rate/execute_failure_rate',
  metric_value DECIMAL(18,4) NULL COMMENT '触发时的指标值',
  threshold_value DECIMAL(18,4) NULL COMMENT '阈值',
  level VARCHAR(16) NOT NULL DEFAULT 'warning' COMMENT 'warning/major/critical',
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0活动 1已恢复',
  hit_count INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '持续命中次数',
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  clear_time DATETIME NULL,
  detail VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  KEY idx_self_status (status, metric_code),
  KEY idx_self_time (last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='平台自监控告警记录';
