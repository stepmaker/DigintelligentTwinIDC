-- ============================================================================
-- §10.5 验收数据准备 —— 治理侧数据集（可重复导入）
--
-- 内容：
--   机房 3 / 机柜 每机房 12（共 36）/ 设备 60（每机房 20）
--   质量脏数据：required 2、unique 2、range 2、regex 2、cross_source 2
--   质量任务 2 个（设备 / 机柜），引用 002_seed_standard 中已存在的业务规则
--
-- 约定：
--   - 所有记录 external_id 以 ACC10- 前缀隔离，ON DUPLICATE KEY UPDATE 保证幂等；
--   - 基础数据保持干净，脏数据独立以 ACC10-*-DIRTY-* 命名，避免污染基础集；
--   - 依赖 server/governance/sql/001_init.sql、002_seed_standard.sql 已执行。
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- 1. 机房（3）
-- ---------------------------------------------------------------------------
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('datacenter', 'ACC10-DC-A', NULL, 'DC-ACCA', '验收机房 A', NULL, NULL,
   'DC-ACCA', NULL, NULL, NULL, 'active', 'acceptance', 'unchecked', NULL,
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('datacenter', 'ACC10-DC-B', NULL, 'DC-ACCB', '验收机房 B', NULL, NULL,
   'DC-ACCB', NULL, NULL, NULL, 'active', 'acceptance', 'unchecked', NULL,
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('datacenter', 'ACC10-DC-C', NULL, 'DC-ACCC', '验收机房 C', NULL, NULL,
   'DC-ACCC', NULL, NULL, NULL, 'active', 'acceptance', 'unchecked', NULL,
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code),
  asset_name = VALUES(asset_name),
  status = VALUES(status),
  datacenter_code = VALUES(datacenter_code),
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 2. 机柜（每机房 12，共 36）
-- ---------------------------------------------------------------------------
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
(SELECT
  'cabinet',
  CONCAT('ACC10-CAB-', d.code, '-', LPAD(n, 2, '0')),
  NULL,
  CONCAT('CAB-', d.code, LPAD(n, 2, '0')),
  CONCAT('验收机柜 ', d.code, '-', LPAD(n, 2, '0')),
  NULL,
  NULL,
  d.dc_code,
  CONCAT('CAB-', d.code, LPAD(n, 2, '0')),
  NULL,
  NULL,
  'normal',
  'acceptance',
  'unchecked',
  NULL,
  NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0
FROM
  (SELECT 'A' AS code, 'DC-ACCA' AS dc_code
   UNION ALL SELECT 'B', 'DC-ACCB'
   UNION ALL SELECT 'C', 'DC-ACCC') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
   UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12) nums)
ON DUPLICATE KEY UPDATE
  asset_name = VALUES(asset_name),
  asset_code = VALUES(asset_code),
  datacenter_code = VALUES(datacenter_code),
  cabinet_code = VALUES(cabinet_code),
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 3. 设备（每机房 20，共 60）
--    U 位 1–20；每 12 台一轮回填机柜；管理 IP 10.20.<机房>.1–20
-- ---------------------------------------------------------------------------
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
(SELECT
  'device',
  CONCAT('ACC10-DEV-', d.code, '-', LPAD(n, 2, '0')),
  'Server',
  CONCAT('SRV-', d.code, LPAD(n, 3, '0')),
  CONCAT('验收服务器 ', d.code, '-', LPAD(n, 2, '0')),
  CONCAT('ACC10SN', d.code, LPAD(n, 4, '0')),
  CONCAT('10.20.', d.idx, '.', n),
  d.dc_code,
  CONCAT('CAB-', d.code, LPAD(((n - 1) % 12) + 1, 2, '0')),
  n,
  n + 1,
  'in_use',
  'acceptance',
  'unchecked',
  NULL,
  NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0
FROM
  (SELECT 'A' AS code, 1 AS idx, 'DC-ACCA' AS dc_code
   UNION ALL SELECT 'B', 2, 'DC-ACCB'
   UNION ALL SELECT 'C', 3, 'DC-ACCC') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8
   UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12
   UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16
   UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20) nums)
ON DUPLICATE KEY UPDATE
  asset_name = VALUES(asset_name),
  asset_code = VALUES(asset_code),
  serial_number = VALUES(serial_number),
  management_ip = VALUES(management_ip),
  datacenter_code = VALUES(datacenter_code),
  cabinet_code = VALUES(cabinet_code),
  u_start = VALUES(u_start),
  u_end = VALUES(u_end),
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 4. 质量脏数据 —— 每类规则 ≥2 条
-- ---------------------------------------------------------------------------

-- 4.1 required：asset_code 为空
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device', 'ACC10-DEV-DIRTY-01', 'Server', NULL, '验收脏数据-必填01', 'ACC10SNDIRTY01',
   '10.20.9.1', 'DC-ACCA', 'CAB-ACA01', 41, 42, 'in_use', 'acceptance', 'unchecked',
   JSON_OBJECT('seed', 'acceptance-10', 'violation', 'required'), NOW(), NOW(), NOW(),
   'acceptance', 'acceptance', 0),
  ('device', 'ACC10-DEV-DIRTY-02', 'Server', NULL, '验收脏数据-必填02', 'ACC10SNDIRTY02',
   '10.20.9.2', 'DC-ACCA', 'CAB-ACA01', 43, 44, 'in_use', 'acceptance', 'unchecked',
   JSON_OBJECT('seed', 'acceptance-10', 'violation', 'required'), NOW(), NOW(), NOW(),
   'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), serial_number = VALUES(serial_number),
  management_ip = VALUES(management_ip), u_start = VALUES(u_start), u_end = VALUES(u_end),
  raw_json = VALUES(raw_json), quality_status = 'unchecked', deleted = 0, update_time = NOW();

-- 4.2 unique：两条设备共用同一 SN
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device', 'ACC10-DEV-DIRTY-03', 'Server', 'SRV-DIRTY03', '验收脏数据-唯一01',
   'ACC10SNDUP0001', '10.20.9.3', 'DC-ACCA', 'CAB-ACA02', 45, 46, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'unique'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('device', 'ACC10-DEV-DIRTY-04', 'Server', 'SRV-DIRTY04', '验收脏数据-唯一02',
   'ACC10SNDUP0001', '10.20.9.4', 'DC-ACCA', 'CAB-ACA02', 47, 48, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'unique'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), serial_number = VALUES(serial_number),
  management_ip = VALUES(management_ip), u_start = VALUES(u_start), u_end = VALUES(u_end),
  raw_json = VALUES(raw_json), quality_status = 'unchecked', deleted = 0, update_time = NOW();

-- 4.3 range：U 位超出 1–60
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device', 'ACC10-DEV-DIRTY-05', 'Server', 'SRV-DIRTY05', '验收脏数据-越界01',
   'ACC10SNDIRTY05', '10.20.9.5', 'DC-ACCA', 'CAB-ACA03', 61, 62, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'range'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('device', 'ACC10-DEV-DIRTY-06', 'Server', 'SRV-DIRTY06', '验收脏数据-越界02',
   'ACC10SNDIRTY06', '10.20.9.6', 'DC-ACCA', 'CAB-ACA03', 72, 73, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'range'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), serial_number = VALUES(serial_number),
  management_ip = VALUES(management_ip), u_start = VALUES(u_start), u_end = VALUES(u_end),
  raw_json = VALUES(raw_json), quality_status = 'unchecked', deleted = 0, update_time = NOW();

-- 4.4 regex：管理 IP 格式非法
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device', 'ACC10-DEV-DIRTY-07', 'Server', 'SRV-DIRTY07', '验收脏数据-格式01',
   'ACC10SNDIRTY07', '10.20.9', 'DC-ACCA', 'CAB-ACA04', 1, 2, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'regex'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('device', 'ACC10-DEV-DIRTY-08', 'Server', 'SRV-DIRTY08', '验收脏数据-格式02',
   'ACC10SNDIRTY08', 'invalid-ip', 'DC-ACCA', 'CAB-ACA04', 3, 4, 'in_use', 'acceptance',
   'unchecked', JSON_OBJECT('seed', 'acceptance-10', 'violation', 'regex'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), serial_number = VALUES(serial_number),
  management_ip = VALUES(management_ip), u_start = VALUES(u_start), u_end = VALUES(u_end),
  raw_json = VALUES(raw_json), quality_status = 'unchecked', deleted = 0, update_time = NOW();

-- 4.5 cross_source：机柜引用了不存在的机房编码
INSERT INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner, quality_status, raw_json,
   last_sync_time, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('cabinet', 'ACC10-CAB-DIRTY-01', NULL, 'CAB-XREF01', '验收脏数据-跨源01', NULL, NULL,
   'DC-XREF9', 'CAB-XREF01', NULL, NULL, 'normal', 'acceptance', 'unchecked',
   JSON_OBJECT('seed', 'acceptance-10', 'violation', 'cross_source'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0),
  ('cabinet', 'ACC10-CAB-DIRTY-02', NULL, 'CAB-XREF02', '验收脏数据-跨源02', NULL, NULL,
   'DC-XREF9', 'CAB-XREF02', NULL, NULL, 'normal', 'acceptance', 'unchecked',
   JSON_OBJECT('seed', 'acceptance-10', 'violation', 'cross_source'),
   NOW(), NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  asset_code = VALUES(asset_code), datacenter_code = VALUES(datacenter_code),
  cabinet_code = VALUES(cabinet_code), raw_json = VALUES(raw_json),
  quality_status = 'unchecked', deleted = 0, update_time = NOW();

-- ---------------------------------------------------------------------------
-- 5. 验收专用跨源规则：机柜 datacenter_code 必须存在于 datacenter.asset_code
--    （不改动 002_seed_standard 的共享规则，避免影响既有用例）
-- ---------------------------------------------------------------------------
INSERT INTO dg_business_rule
  (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('acc10_cabinet_dc_consistency', '验收-机柜机房引用一致', 'cross_source', 'cabinet',
   '{"field":"datacenter_code","sourceEntity":"datacenter","sourceField":"asset_code"}',
   1.00, 1, NOW(), NOW(), 'acceptance', 'acceptance', 0)
ON DUPLICATE KEY UPDATE
  rule_config = VALUES(rule_config),
  status = 1,
  deleted = 0,
  update_time = NOW();

-- ---------------------------------------------------------------------------
-- 6. 质量任务（设备 4 条规则 / 机柜跨源规则）
-- ---------------------------------------------------------------------------
INSERT INTO dg_quality_job
  (job_code, job_name, entity_code, rule_ids, status, interval_min,
   create_time, update_time, create_by, update_by, deleted)
(SELECT
  'ACC10_QJ_DEVICE', '验收-设备质量', 'device', JSON_ARRAYAGG(id), 1, 0,
  NOW(), NOW(), 'acceptance', 'acceptance', 0
FROM dg_business_rule
WHERE deleted = 0 AND status = 1
  AND rule_code IN ('device_asset_code_required', 'device_sn_unique', 'device_u_range', 'device_ip_regex'))
ON DUPLICATE KEY UPDATE
  rule_ids = VALUES(rule_ids),
  status = 1,
  deleted = 0,
  update_time = NOW();

INSERT INTO dg_quality_job
  (job_code, job_name, entity_code, rule_ids, status, interval_min,
   create_time, update_time, create_by, update_by, deleted)
(SELECT
  'ACC10_QJ_CABINET', '验收-机柜质量', 'cabinet', JSON_ARRAYAGG(id), 1, 0,
  NOW(), NOW(), 'acceptance', 'acceptance', 0
FROM dg_business_rule
WHERE deleted = 0 AND status = 1
  AND rule_code IN ('acc10_cabinet_dc_consistency'))
ON DUPLICATE KEY UPDATE
  rule_ids = VALUES(rule_ids),
  status = 1,
  deleted = 0,
  update_time = NOW();
