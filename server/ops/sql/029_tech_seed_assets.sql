-- ============================================================================
-- T1 技术资产台账：CSV 导入模板口径 + 3 条 DEMO-TECH- 示例
--
-- 约束：
--   1. 只提供示例数据，用于验证列表、详情与导入链路，不预置“达标”数据：
--      生命周期一律 draft，无版本、无制品、无基线、无依赖边；
--   2. 依赖拓扑不在此回填，由 POST /assets/:code/dependencies/report 写入
--      dg_lineage（job_type='tech-dependency'，幂等）；
--   3. INSERT IGNORE 依赖 uk_asset_code(asset_code, deleted)，可重复执行。
--
-- CSV 导入模板（POST /api/tech/v1/assets/import，UTF-8/BOM）：
--   asset_code,asset_name,category,sub_type,provider_type,license_code,
--   current_version,criticality,xinchuang_flag,risk_level,owner,department,
--   dg_asset_id,ops_device_id,description
--   模板文件：testdata/tech/assets-import-template.csv
-- ============================================================================

INSERT IGNORE INTO tech_asset
  (asset_code, asset_name, category, sub_type, provider_type, license_code,
   current_version, criticality, lifecycle_status, xinchuang_flag, risk_level,
   owner, department, dg_asset_id, ops_device_id, description,
   deleted, create_by, create_time, update_by, update_time)
VALUES
  ('DEMO-TECH-DELIV-001', '3d-datacenter 运维平台交付包', 'delivery', 'web',
   'self_dev', NULL, NULL, 2, 'draft', 0, 2,
   'engineer', '运维研发部', NULL, NULL,
   '示例：交付资产，登记后需补版本与制品摘要', 0, 'seed', NOW(), 'seed', NOW()),
  ('DEMO-TECH-PLAT-001', '消息中间件集群组件', 'platform', 'mq',
   'commercial', NULL, NULL, 1, 'draft', 1, 1,
   'engineer', '平台架构部', NULL, NULL,
   '示例：平台组件，信创标记待适配矩阵补充证据', 0, 'seed', NOW(), 'seed', NOW()),
  ('DEMO-TECH-SOFT-001', '基础软件运行时', 'software', 'runtime',
   'open_source', NULL, NULL, 3, 'draft', 0, 3,
   'engineer', '基础平台部', NULL, NULL,
   '示例：基础软件，许可证与 EOL 在 T2/T3 阶段核验', 0, 'seed', NOW(), 'seed', NOW());
