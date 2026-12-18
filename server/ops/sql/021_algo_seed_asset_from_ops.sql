-- ============================================================================
-- A1-D1 存量模型回填算法治理扩展（可重复执行）
--
-- 口径（方案 10.3 / 3.3.1）：
--   1. 只回填 ops_model.deleted = 0 的有效版本，每个 model_code 取最新版本；
--   2. algo_asset.algo_code = ops_model.model_code（C2 一致性要求全等）；
--   3. 默认 risk_level=2（中）、exec_mode=assist（辅助建议），不默认自动执行；
--   4. kind 由 model_type 映射：rule→rule，external→external，其余→ml；
--   5. 已存在的治理扩展不覆盖（INSERT IGNORE + 唯一键 uk_algo_model / uk_algo_code）。
-- ============================================================================

INSERT IGNORE INTO algo_asset
  (model_id, algo_code, kind, risk_level, exec_mode, biz_scene, asset_scope,
   owner_name, owner_dept, repo_url, commit_sha, env_baseline, tags,
   lifecycle_status, create_time, update_time, create_by, update_by, deleted)
SELECT
  m.id,
  m.model_code,
  CASE m.model_type
    WHEN 'rule' THEN 'rule'
    WHEN 'external' THEN 'external'
    ELSE 'ml'
  END,
  2,
  'assist',
  s.scene_name,
  NULL,
  m.owner_name,
  NULL,
  NULL,
  NULL,
  NULL,
  JSON_OBJECT('source', 'ops_model_backfill'),
  'draft',
  NOW(),
  NOW(),
  'migration',
  'migration',
  0
FROM ops_model m
JOIN (
  SELECT model_code, MAX(id) AS latest_id
    FROM ops_model
   WHERE deleted = 0
   GROUP BY model_code
) latest ON latest.latest_id = m.id
LEFT JOIN ops_scene s ON s.scene_code = m.scene_code AND s.deleted = 0
WHERE m.deleted = 0;

-- ----------------------------------------------------------------------------
-- A1-D2 回填校验 SQL（只读，供离线自检/人工核对执行）
--
-- 期望结果：
--   1) asset_count = model_codes（存量模型编码覆盖率 100%）；
--   2) mismatch_count = 0（algo_code 与 model_code 全等）；
--   3) kind 分布与 ops_model.model_type 映射一致。
--
-- SELECT
--   (SELECT COUNT(*) FROM algo_asset WHERE deleted = 0) AS asset_count,
--   (SELECT COUNT(DISTINCT model_code) FROM ops_model WHERE deleted = 0) AS model_codes,
--   (SELECT COUNT(*)
--      FROM algo_asset a
--      JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
--     WHERE a.deleted = 0 AND a.algo_code <> m.model_code) AS mismatch_count;
-- ----------------------------------------------------------------------------
