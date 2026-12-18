-- S5 数据加工结果留痕
-- 版本：010_processing
-- 可重复执行：建表使用 IF NOT EXISTS，补列通过 information_schema 判断。

CREATE TABLE IF NOT EXISTS dg_clean_result (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  total_count INT NOT NULL DEFAULT 0,
  changed_count INT NOT NULL DEFAULT 0 COMMENT '发生变更的资产数',
  changes_json JSON NULL COMMENT '逐资产字段级 before/after 明细',
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  cost_ms INT NULL,
  create_time DATETIME NOT NULL,
  KEY idx_job_time (job_id, start_time),
  KEY idx_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清洗结果';

SET @dg_rule_results_exists = (
  SELECT COUNT(*)
    FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'dg_quality_result'
     AND COLUMN_NAME = 'rule_results_json'
);
SET @dg_rule_results_ddl = IF(
  @dg_rule_results_exists = 0,
  'ALTER TABLE dg_quality_result ADD COLUMN rule_results_json JSON NULL COMMENT ''逐规则统计'' AFTER issues_json',
  'SELECT 1'
);
PREPARE dg_rule_results_stmt FROM @dg_rule_results_ddl;
EXECUTE dg_rule_results_stmt;
DEALLOCATE PREPARE dg_rule_results_stmt;
