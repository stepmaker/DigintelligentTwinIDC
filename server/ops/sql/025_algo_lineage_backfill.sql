-- ============================================================================
-- A5 算法治理血缘回填（方案 10.7 A5-D1/D2）
--
-- 目标：为存量算法补齐四类血缘边
--   feature → model
--   dataset → model
--   model   → release
--   model   → asset（按 model_code 映射 dg_asset）
--
-- 约束：
--   1. 幂等：仅插入不存在四元组，可重复执行；
--   2. 只写 dg_lineage，不改任何表结构；
--   3. 治理库 schema 由迁移器注入的 @dg_schema 决定（默认 itop_dg）；
--   4. 回填后算法类型节点的孤儿边应为 0（由 verify-deploy.ps1 断言）。
-- ============================================================================

SET @dg := COALESCE(@dg_schema, 'itop_dg');
SET @lineage_table := CONCAT('`', @dg, '`.dg_lineage');
SET @asset_table := CONCAT('`', @dg, '`.dg_asset');

-- ---------------------------------------------------------------------------
-- 1. 特征 → 模型（按 feature_code 取最新版本对应节点）
-- ---------------------------------------------------------------------------
SET @sql := CONCAT(
  'INSERT INTO ', @lineage_table,
  ' (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time) ',
  'SELECT CONCAT(''algo-backfill-'', m.id), ''algo-feature'', ''feature'', CAST(f.id AS CHAR), ''model'', CAST(m.id AS CHAR), NOW() ',
  'FROM ops_model m ',
  'JOIN ops_feature f ON f.deleted = 0 AND JSON_CONTAINS(m.feature_codes, JSON_QUOTE(f.feature_code)) ',
  'WHERE m.deleted = 0 AND m.feature_codes IS NOT NULL ',
  'AND f.version = (SELECT MAX(f2.version) FROM ops_feature f2 WHERE f2.feature_code = f.feature_code AND f2.deleted = 0) ',
  'AND NOT EXISTS (SELECT 1 FROM ', @lineage_table, ' l ',
  'WHERE l.upstream_type = ''feature'' AND l.upstream_id = CAST(f.id AS CHAR) COLLATE utf8mb4_unicode_ci ',
  'AND l.downstream_type = ''model'' AND l.downstream_id = CAST(m.id AS CHAR) COLLATE utf8mb4_unicode_ci)'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 2. 数据集 → 模型
-- ---------------------------------------------------------------------------
SET @sql := CONCAT(
  'INSERT INTO ', @lineage_table,
  ' (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time) ',
  'SELECT CONCAT(''algo-backfill-'', m.id), ''algo-dataset'', ''dataset'', CAST(d.id AS CHAR), ''model'', CAST(m.id AS CHAR), NOW() ',
  'FROM ops_model m ',
  'JOIN ops_scene_dataset d ON d.id = m.dataset_id AND d.deleted = 0 ',
  'WHERE m.deleted = 0 ',
  'AND NOT EXISTS (SELECT 1 FROM ', @lineage_table, ' l ',
  'WHERE l.upstream_type = ''dataset'' AND l.upstream_id = CAST(d.id AS CHAR) COLLATE utf8mb4_unicode_ci ',
  'AND l.downstream_type = ''model'' AND l.downstream_id = CAST(m.id AS CHAR) COLLATE utf8mb4_unicode_ci)'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 3. 模型 → 发布
-- ---------------------------------------------------------------------------
SET @sql := CONCAT(
  'INSERT INTO ', @lineage_table,
  ' (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time) ',
  'SELECT CONCAT(''algo-backfill-'', r.id), ''algo-release'', ''model'', CAST(m.id AS CHAR), ''release'', CAST(r.id AS CHAR), NOW() ',
  'FROM algo_release r ',
  'JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0 ',
  'WHERE r.deleted = 0 ',
  'AND NOT EXISTS (SELECT 1 FROM ', @lineage_table, ' l ',
  'WHERE l.upstream_type = ''model'' AND l.upstream_id = CAST(m.id AS CHAR) COLLATE utf8mb4_unicode_ci ',
  'AND l.downstream_type = ''release'' AND l.downstream_id = CAST(r.id AS CHAR) COLLATE utf8mb4_unicode_ci)'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 4. 模型 → 数据治理资产（按 external_id 或 asset_code 匹配 model_code）
-- ---------------------------------------------------------------------------
SET @sql := CONCAT(
  'INSERT INTO ', @lineage_table,
  ' (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time) ',
  'SELECT CONCAT(''algo-backfill-asset-'', a.id), ''algo-asset'', ''model'', CAST(m.id AS CHAR), ''asset'', CAST(a.id AS CHAR), NOW() ',
  'FROM ops_model m ',
  'JOIN ', @asset_table, ' a ON (a.external_id = m.model_code COLLATE utf8mb4_unicode_ci OR a.asset_code = m.model_code COLLATE utf8mb4_unicode_ci) ',
  'WHERE m.deleted = 0 AND a.deleted = 0 ',
  'AND NOT EXISTS (SELECT 1 FROM ', @lineage_table, ' l ',
  'WHERE l.upstream_type = ''model'' AND l.upstream_id = CAST(m.id AS CHAR) COLLATE utf8mb4_unicode_ci ',
  'AND l.downstream_type = ''asset'' AND l.downstream_id = CAST(a.id AS CHAR) COLLATE utf8mb4_unicode_ci)'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 5. 回填结果诊断（不阻断迁移，供人工核对）
-- ---------------------------------------------------------------------------
SET @sql := CONCAT(
  'SELECT COUNT(*) AS algo_lineage_edges FROM ', @lineage_table,
  ' WHERE upstream_type IN (''model'', ''feature'', ''dataset'', ''release'', ''asset'') ',
  'OR downstream_type IN (''model'', ''feature'', ''dataset'', ''release'', ''asset'')'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
