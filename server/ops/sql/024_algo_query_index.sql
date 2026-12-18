-- ============================================================================
-- A4 评估漂移聚合与审计回溯：只读视图 + 查询索引
--
-- 约束（方案 10.6 A4-D1/D2/D3）：
--   1. 只新增只读视图与索引，不修改任何 ops_* 表结构；
--   2. 视图列名使用完整 snake_case，禁止缩写，避免 UNION 列错位；
--   3. 索引用于 30 天窗口聚合与审计导出排序，目标 < 300ms；
--   4. 可重复执行：索引通过 information_schema 判断后再建。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 最新评估视图：每个模型取 create_time + id 最大的一条
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_algo_eval_latest AS
SELECT
  e.id                    AS eval_id,
  e.eval_no               AS eval_no,
  e.model_id              AS model_id,
  m.model_code            AS model_code,
  m.model_name            AS model_name,
  m.scene_code            AS scene_code,
  m.version               AS model_version,
  e.dataset_id            AS dataset_id,
  e.accuracy              AS accuracy_value,
  e.recall                AS recall_value,
  e.false_positive_rate   AS false_positive_rate_value,
  e.latency_ms            AS latency_ms_value,
  e.sample_count          AS sample_count,
  e.eval_checksum         AS eval_checksum,
  e.evaluated_by          AS evaluated_by,
  e.create_time           AS evaluated_at
FROM ops_model_eval e
JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
WHERE NOT EXISTS (
  SELECT 1
    FROM ops_model_eval newer
   WHERE newer.model_id = e.model_id
     AND (
       newer.create_time > e.create_time
       OR (newer.create_time = e.create_time AND newer.id > e.id)
     )
);

-- ---------------------------------------------------------------------------
-- 2. 最新漂移视图：按 model_code + model_version 取 computed_at + id 最大的一条
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_algo_drift_latest AS
SELECT
  d.id                    AS drift_id,
  d.drift_no              AS drift_no,
  d.model_code            AS model_code,
  d.model_version         AS model_version,
  d.scene_code            AS scene_code,
  d.baseline_accuracy     AS baseline_accuracy_value,
  d.current_accuracy      AS current_accuracy_value,
  d.drift_score           AS drift_score_value,
  d.threshold_value       AS threshold_value,
  d.status                AS drift_status,
  d.triggered             AS triggered_flag,
  d.action                AS action_code,
  d.sample_count          AS sample_count,
  d.window_start          AS window_start_time,
  d.window_end            AS window_end_time,
  d.computed_at           AS computed_at
FROM ops_model_drift d
WHERE d.deleted = 0
  AND NOT EXISTS (
    SELECT 1
      FROM ops_model_drift newer
     WHERE newer.deleted = 0
       AND newer.model_code = d.model_code
       AND newer.model_version = d.model_version
       AND (
         newer.computed_at > d.computed_at
         OR (newer.computed_at = d.computed_at AND newer.id > d.id)
       )
  );

-- ---------------------------------------------------------------------------
-- 3. 30 天窗口聚合索引
-- ---------------------------------------------------------------------------
SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'ops_model_eval'
     AND index_name = 'idx_eval_time'
);
SET @ddl := IF(@exists = 0, 'ALTER TABLE ops_model_eval ADD INDEX idx_eval_time (create_time)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'ops_model_drift'
     AND index_name = 'idx_drift_computed'
);
SET @ddl := IF(@exists = 0, 'ALTER TABLE ops_model_drift ADD INDEX idx_drift_computed (computed_at)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'ops_retrain_request'
     AND index_name = 'idx_retrain_create'
);
SET @ddl := IF(@exists = 0, 'ALTER TABLE ops_retrain_request ADD INDEX idx_retrain_create (create_time)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 4. 审计检索索引（结果 + 时间组合；操作人/时间已有 idx_operator_time）
-- ---------------------------------------------------------------------------
SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'ops_oper_log'
     AND index_name = 'idx_oper_result_time'
);
SET @ddl := IF(@exists = 0, 'ALTER TABLE ops_oper_log ADD INDEX idx_oper_result_time (result, create_time)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'ops_oper_log'
     AND index_name = 'idx_oper_resource_time'
);
SET @ddl := IF(@exists = 0, 'ALTER TABLE ops_oper_log ADD INDEX idx_oper_resource_time (resource, create_time)', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
