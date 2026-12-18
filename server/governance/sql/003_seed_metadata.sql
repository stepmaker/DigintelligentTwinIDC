-- ============================================================================
-- S2 元数据采集与注册 · 内置数据
-- 版本：003_seed_metadata
-- 说明：iTop 地址/账号从环境变量读取，base_url 留空时回退 ITOP_BASE_URL；
--       auth_secret_env 仅保存环境变量名，禁止落明文密钥。
-- ============================================================================

INSERT INTO dg_metadata_source
  (source_code, source_name, source_type, base_url, auth_user, auth_secret_env,
   status, create_time, update_time, create_by, update_by, deleted)
SELECT 'itop', 'iTop CMDB', 'itop', NULL, NULL, 'ITOP_API_KEY',
       1, NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (
   SELECT 1 FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0
 );

INSERT INTO dg_metadata_source
  (source_code, source_name, source_type, base_url, auth_user, auth_secret_env,
   status, create_time, update_time, create_by, update_by, deleted)
SELECT 'local_dc', '本地 3D 数据中心', 'local', NULL, NULL, NULL,
       1, NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (
   SELECT 1 FROM dg_metadata_source WHERE source_code = 'local_dc' AND deleted = 0
 );

INSERT INTO dg_collect_task
  (task_code, task_name, source_id, target_classes, collect_mode, interval_min,
   status, next_run_at, create_time, update_time, create_by, update_by, deleted)
SELECT 'itop_ci_collect', 'iTop CI 增量采集', s.id,
       'Rack,Server,NetworkDevice', 'incremental', 60,
       0, NULL, NOW(), NOW(), 'system', 'system', 0
  FROM dg_metadata_source s
 WHERE s.source_code = 'itop' AND s.deleted = 0
   AND NOT EXISTS (
     SELECT 1 FROM dg_collect_task WHERE task_code = 'itop_ci_collect' AND deleted = 0
   );

INSERT INTO dg_tag
  (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
SELECT 'core_business', '核心业务', 'business', 'red', NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM dg_tag WHERE tag_code = 'core_business' AND deleted = 0);

INSERT INTO dg_tag
  (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
SELECT 'pii', 'PII 数据', 'governance', 'volcano', NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM dg_tag WHERE tag_code = 'pii' AND deleted = 0);

INSERT INTO dg_tag
  (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
SELECT 'golden', '金标准', 'governance', 'gold', NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM dg_tag WHERE tag_code = 'golden' AND deleted = 0);

INSERT INTO dg_tag
  (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
SELECT 'to_govern', '待治理', 'governance', 'orange', NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM dg_tag WHERE tag_code = 'to_govern' AND deleted = 0);
