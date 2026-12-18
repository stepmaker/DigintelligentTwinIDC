-- ============================================================================
-- 数据治理模块 · 仿真填充数据（itop_dg schema）
-- 版本：02-governance-foundation
-- 用途：为 3D 数据中心孪生与治理看板提供种子数据，支撑可视化演示
-- 依赖：001_init.sql（已建表）+ 002~007 可选（已有基础种子）
-- 约定：全部 INSERT IGNORE / NOT EXISTS 保护，幂等可重放
-- ============================================================================

-- ============================================================================
-- S1 数据标准 · 扩展仿真（5 组数据字典 + 编码规范 + 值域 + 业务规则）
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1.1 数据字典（补齐：厂商 / 数据中心等级 / 机柜等级 / 设备类型扩展）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_data_dict
  (domain_code, dict_code, dict_name, status, remark,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device',    'device_vendor',        '设备厂商',     1, '主流网络/服务器/存储厂商枚举',          NOW(), NOW(), 'system', 'system', 0),
  ('datacenter', 'datacenter_tier',       '数据中心等级', 1, 'ANSI/TIA-942 Tier 分级',               NOW(), NOW(), 'system', 'system', 0),
  ('cabinet',    'cabinet_tier',          '机柜等级',     1, '按供电/制冷冗余划分',                  NOW(), NOW(), 'system', 'system', 0),
  ('asset',      'asset_quality_status',  '资产质量状态', 1, '治理归一：pass/warn/fail 三级',         NOW(), NOW(), 'system', 'system', 0),
  ('asset',      'asset_grade',           '资产质量评分等级', 1, 'A/B/C 三级评分，对应 80-100/60-80/<60', NOW(), NOW(), 'system', 'system', 0);

-- 字典项：设备厂商
INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, v.item_value, v.item_label, v.sort_no, 1, NOW(), NOW(), 'system', 'system', 0
  FROM dg_data_dict d
  CROSS JOIN (
    SELECT 'Cisco'    AS item_value, '思科'    AS item_label, 10 AS sort_no
    UNION ALL SELECT 'H3C',     '华三',       20
    UNION ALL SELECT 'Huawei',  '华为',       30
    UNION ALL SELECT 'Dell',    '戴尔',       40
    UNION ALL SELECT 'HPE',     '慧与',       50
    UNION ALL SELECT 'Lenovo',  '联想',       60
    UNION ALL SELECT 'Inspur',  '浪潮',       70
    UNION ALL SELECT 'ZTE',     '中兴',       80
    UNION ALL SELECT 'Juniper', '瞻博',       90
    UNION ALL SELECT 'Other',   '其他',       99
  ) v
 WHERE d.domain_code = 'device' AND d.dict_code = 'device_vendor' AND d.deleted = 0;

-- 字典项：数据中心等级
INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, v.item_value, v.item_label, v.sort_no, 1, NOW(), NOW(), 'system', 'system', 0
  FROM dg_data_dict d
  CROSS JOIN (
    SELECT 'Tier1' AS item_value, 'Tier I 基础级' AS item_label, 10 AS sort_no
    UNION ALL SELECT 'Tier2',    'Tier II 裕量级',   20
    UNION ALL SELECT 'Tier3',    'Tier III 在线级',  30
    UNION ALL SELECT 'Tier4',    'Tier IV 容错级',   40
  ) v
 WHERE d.domain_code = 'datacenter' AND d.dict_code = 'datacenter_tier' AND d.deleted = 0;

-- 字典项：机柜等级
INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, v.item_value, v.item_label, v.sort_no, 1, NOW(), NOW(), 'system', 'system', 0
  FROM dg_data_dict d
  CROSS JOIN (
    SELECT 'standard' AS item_value, '标准机柜' AS item_label, 10 AS sort_no
    UNION ALL SELECT 'high_power',  '高功率机柜', 20
    UNION ALL SELECT 'cooled',      '制冷优化机柜', 30
  ) v
 WHERE d.domain_code = 'cabinet' AND d.dict_code = 'cabinet_tier' AND d.deleted = 0;

-- 字典项：资产质量状态
INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, v.item_value, v.item_label, v.sort_no, 1, NOW(), NOW(), 'system', 'system', 0
  FROM dg_data_dict d
  CROSS JOIN (
    SELECT 'pass'      AS item_value, '合格' AS item_label,  10 AS sort_no
    UNION ALL SELECT 'warn',        '警告',  20
    UNION ALL SELECT 'fail',        '不合格', 30
    UNION ALL SELECT 'unchecked',   '未检查', 99
  ) v
 WHERE d.domain_code = 'asset' AND d.dict_code = 'asset_quality_status' AND d.deleted = 0;

-- 字典项：资产质量评分等级
INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, v.item_value, v.item_label, v.sort_no, 1, NOW(), NOW(), 'system', 'system', 0
  FROM dg_data_dict d
  CROSS JOIN (
    SELECT 'A' AS item_value, 'A 级 (80-100)' AS item_label, 10 AS sort_no
    UNION ALL SELECT 'B',    'B 级 (60-80)',  20
    UNION ALL SELECT 'C',    'C 级 (<60)',    30
  ) v
 WHERE d.domain_code = 'asset' AND d.dict_code = 'asset_grade' AND d.deleted = 0;

-- ---------------------------------------------------------------------------
-- 1.2 编码规范扩展（数据中心 2 种 / 机柜 3 种 / 设备 4 种）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_code_spec
  (spec_code, spec_name, target_entity, target_field, regex, prefix, min_len, max_len, example,
   status, create_time, update_time, create_by, update_by, deleted)
VALUES
  -- 数据中心编码（2 种）
  ('dc_code_iop',   '数据中心编码-IOP 风格',    'datacenter', 'external_id',
   '^DC-[A-Z]{2}-\\d{3}$',     'DC-', 8, 8, 'DC-BJ-001', 1, NOW(), NOW(), 'system', 'system', 0),
  ('dc_code_cloud', '数据中心编码-云风格',       'datacenter', 'asset_code',
   '^DCLOUD-[a-z]{2,6}-\\d{2,4}$', 'DCLOUD-', 10, 20, 'DCLOUD-bj-core01', 1, NOW(), NOW(), 'system', 'system', 0),

  -- 机柜编码（3 种）
  ('rack_code_iop',     '机柜编码-iop 风格',     'cabinet', 'external_id',
   '^Rack-[A-Z]{2}-\\d{3}$',   'Rack-', 11, 11, 'Rack-BJ-001', 1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_code_row',     '机柜编码-行列风格',     'cabinet', 'asset_code',
   '^RK-[A-Z]-\\d{3}$',        'RK-',  8,  8, 'RK-A-001',    1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_code_datacenter_pref', '机柜编码-机房前缀风格', 'cabinet', 'asset_code',
   '^[A-Z]{2}-RACK-\\d{3}$',   NULL,   11, 11, 'BJ-RACK-001', 1, NOW(), NOW(), 'system', 'system', 0),

  -- 设备编码（4 种）
  ('device_code_iop',        '设备编码-iop 风格',         'device', 'external_id',
   '^[A-Z][a-z]+-[A-Z]{2}-\\d{3,4}$',    NULL,  9, 12, 'Server-BJ-001', 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_asset_code_bj',   '设备资产编码-北京风格',     'device', 'asset_code',
   '^BJ-[A-Z]{3}-\\d{3}$',    'BJ-',  9,  9, 'BJ-SRV-001',    1, NOW(), NOW(), 'system', 'system', 0),
  ('device_asset_code_sh',   '设备资产编码-上海风格',     'device', 'asset_code',
   '^SH-[A-Z]{3}-\\d{4}$',    'SH-', 10, 10, 'SH-SRV-0001',   1, NOW(), NOW(), 'system', 'system', 0),
  ('device_sn_regex',        '设备序列号-通用',           'device', 'serial_number',
   '^[A-Z0-9]{8,32}$',        NULL,  8, 32, 'SN20260101A',   1, NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 1.3 值域标准补充（机房等级 / 机柜等级 / 资产质量）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_value_range
  (range_code, range_name, target_entity, target_field, range_type, enum_values,
   min_value, max_value, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('datacenter_tier_enum',  '数据中心等级枚举', 'datacenter', 'tier', 'enum',
   '["Tier1","Tier2","Tier3","Tier4"]', NULL, NULL, 1, NOW(), NOW(), 'system', 'system', 0),
  ('cabinet_tier_enum',     '机柜等级枚举',     'cabinet',    'tier', 'enum',
   '["standard","high_power","cooled"]', NULL, NULL, 1, NOW(), NOW(), 'system', 'system', 0),
  ('asset_quality_status_enum', '资产质量状态枚举', 'device', 'quality_status', 'enum',
   '["pass","warn","fail","unchecked"]', NULL, NULL, 1, NOW(), NOW(), 'system', 'system', 0),
  ('asset_score_range',     '资产质量评分区间', 'device', 'quality_score', 'number',
   NULL, 0.00, 100.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('cabinet_u_range',       '机柜 U 位范围',     'cabinet',    'u_capacity', 'number',
   NULL, 1.00, 60.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_u_start_range',  '设备起始 U 位',     'device',     'u_start', 'number',
   NULL, 1.00, 60.00, 1, NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 1.4 业务规则扩展（5 类 × 3 实体 = 15 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_business_rule
  (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- === 数据中心 ===
  ('dc_code_required',        '机房编码必填',       'required', 'datacenter',
   '{"field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('dc_code_unique',          '机房编码唯一',       'unique',   'datacenter',
   '{"field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('dc_status_enum',          '机房状态值域',       'range',    'datacenter',
   '{"field":"status","enum":["active","maintenance","offline"]}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('dc_code_regex',           '机房编码格式校验',   'regex',    'datacenter',
   '{"field":"external_id","pattern":"^DC-[A-Z]{2}-\\\\d{3}$"}', 0.80, 1, NOW(), NOW(), 'system', 'system', 0),
  ('dc_name_unique',          '机房名称全局唯一',   'cross_source', 'datacenter',
   '{"field":"name","check_scope":"global"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),

  -- === 机柜 ===
  ('rack_code_required',      '机柜编码必填',       'required', 'cabinet',
   '{"field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_code_unique',        '机柜编码唯一',       'unique',   'cabinet',
   '{"field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_status_enum',        '机柜状态值域',       'range',    'cabinet',
   '{"field":"status","enum":["normal","warning","error","offline"]}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_u_capacity_range',   '机柜 U 容量 1-60',   'range',    'cabinet',
   '{"field":"u_capacity","min":1,"max":60}', 0.90, 1, NOW(), NOW(), 'system', 'system', 0),
  ('rack_dc_consistency',     '机柜归属机房必须存在', 'cross_source', 'cabinet',
   '{"field":"datacenter_code","ref_entity":"datacenter","ref_field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),

  -- === 设备 ===
  ('device_asset_code_required', '设备资产编码必填', 'required', 'device',
   '{"field":"asset_code"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_sn_unique',         '设备 SN 唯一',      'unique',   'device',
   '{"field":"serial_number"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_category_enum',     '设备类型值域',      'range',    'device',
   '{"field":"category","enum":["switch","router","server","storage","firewall","loadbalancer"]}', 0.90, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_ip_regex',          '管理 IP 格式',      'regex',    'device',
   '{"field":"management_ip","pattern":"^(\\\\d{1,3}\\\\.){3}\\\\d{1,3}$"}', 0.90, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_rack_consistency',  '设备归属机柜必须存在', 'cross_source', 'device',
   '{"field":"cabinet_code","ref_entity":"cabinet","ref_field":"external_id"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0);


-- ============================================================================
-- S2 元数据 · 仿真数据
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 2.1 数据源（补齐第二个 itop 实例 + 本地采集源）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_metadata_source
  (source_code, source_name, source_type, base_url, auth_user, auth_secret_env,
   status, last_test_time, last_test_result,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('itop_prod',    'iTop 生产 CMDB',     'itop', 'https://itop-prod.example.com', 'admin', 'ITOP_API_KEY_PROD',
   1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), 'ok', NOW(), NOW(), 'system', 'system', 0),
  ('itop_dr',      'iTop 灾备 CMDB',     'itop', 'https://itop-dr.example.com',   'admin', 'ITOP_API_KEY_DR',
   1, DATE_SUB(NOW(), INTERVAL 2 HOUR),    'ok', NOW(), NOW(), 'system', 'system', 0),
  ('local_3d_scan','本地 3D 扫描源',      'local', NULL, NULL, NULL,
   1, DATE_SUB(NOW(), INTERVAL 5 MINUTE),  'ok', NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 2.2 元数据主表
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_metadata
  (source_id, entity_code, entity_name, itop_class, owner, quality_score, last_sync_time,
   create_time, update_time, create_by, update_by, deleted)
SELECT s.id, v.entity_code, v.entity_name, v.itop_class, v.owner, v.quality_score,
       DATE_SUB(NOW(), INTERVAL v.lag_min MINUTE),
       NOW(), NOW(), 'system', 'system', 0
  FROM dg_metadata_source s
  CROSS JOIN (
    SELECT 'datacenter' AS entity_code, '数据中心' AS entity_name, 'Datacenter' AS itop_class,
           'ops_team' AS owner, 92.50 AS quality_score,  15 AS lag_min
    UNION ALL SELECT 'cabinet',          '机柜',           'Rack',           'ops_team', 88.00,  30
    UNION ALL SELECT 'server',           '服务器',         'Server',         'infra_team', 85.20, 45
    UNION ALL SELECT 'network_device',   '网络设备',       'NetworkDevice',  'net_team',  87.80, 45
    UNION ALL SELECT 'storage_device',   '存储设备',       'StorageSystem',   'storage_team', 82.00, 90
    UNION ALL SELECT 'power_device',     '电力设备',       'PowerDevice',    'power_team', 80.50, 120
  ) v
 WHERE s.source_code IN ('itop_prod', 'local_3d_scan') AND s.deleted = 0;

-- ---------------------------------------------------------------------------
-- 2.3 元数据字段（给每种实体补 5-8 个常用字段）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_metadata_col
  (metadata_id, col_code, col_name, data_type, length, nullable, is_unique, is_pk, remark,
   create_time, update_time, create_by, update_by, deleted)
SELECT m.id, v.col_code, v.col_name, v.dt, v.len, v.nullable, v.is_uq, v.is_pk, v.rm,
       NOW(), NOW(), 'system', 'system', 0
  FROM dg_metadata m
  JOIN dg_metadata_source s ON s.id = m.source_id AND s.deleted = 0
  CROSS JOIN (
    -- datacenter
    SELECT 'datacenter' AS ec, 'external_id' AS col_code, '外部 ID' AS col_name,
           'varchar' AS dt, 64 AS len, 0 AS nullable, 1 AS is_uq, 1 AS is_pk, 'iTop 主键' AS rm
    UNION ALL SELECT 'datacenter', 'name',       '机房名称',    'varchar', 128, 0, 1, 0, '显示名'
    UNION ALL SELECT 'datacenter', 'tier',       '机房等级',    'varchar', 16, 1, 0, 0, 'Tier1-Tier4'
    UNION ALL SELECT 'datacenter', 'status',     '运行状态',    'varchar', 16, 1, 0, 0, 'active/maintenance/offline'
    UNION ALL SELECT 'datacenter', 'location',   '地理位置',    'varchar', 128, 1, 0, 0, '城市/区域'
    -- cabinet
    UNION ALL SELECT 'cabinet', 'external_id', '机柜外部 ID', 'varchar', 64, 0, 1, 1, 'iTop 主键'
    UNION ALL SELECT 'cabinet', 'name',        '机柜名称',    'varchar', 128, 0, 0, 0, ''
    UNION ALL SELECT 'cabinet', 'dc_external_id', '所属机房', 'varchar', 64, 0, 0, 0, 'FK → datacenter'
    UNION ALL SELECT 'cabinet', 'u_capacity',  'U 容量',      'int',     4, 1, 0, 0, '通常 42'
    UNION ALL SELECT 'cabinet', 'status',      '状态',        'varchar', 16, 1, 0, 0, 'normal/warning/error'
    -- server
    UNION ALL SELECT 'server', 'external_id',  '服务器外部 ID', 'varchar', 64, 0, 1, 1, 'iTop 主键'
    UNION ALL SELECT 'server', 'name',         '服务器名称',    'varchar', 128, 0, 0, 0, 'hostname'
    UNION ALL SELECT 'server', 'serialnumber', '序列号',       'varchar', 64, 1, 1, 0, 'SN'
    UNION ALL SELECT 'server', 'cabinet_external_id', '所属机柜', 'varchar', 64, 0, 0, 0, 'FK → cabinet'
    UNION ALL SELECT 'server', 'managementip', '管理 IP',      'varchar', 64, 1, 0, 0, ''
    UNION ALL SELECT 'server', 'status',       '生命周期状态', 'varchar', 32, 1, 0, 0, 'stock/production/obsolete'
    -- network_device
    UNION ALL SELECT 'network_device', 'external_id', '网络设备外部 ID', 'varchar', 64, 0, 1, 1, ''
    UNION ALL SELECT 'network_device', 'name',        '设备名称',        'varchar', 128, 0, 0, 0, ''
    UNION ALL SELECT 'network_device', 'serialnumber','序列号',          'varchar', 64, 1, 1, 0, ''
    UNION ALL SELECT 'network_device', 'cabinet_external_id', '所属机柜', 'varchar', 64, 0, 0, 0, ''
    UNION ALL SELECT 'network_device', 'managementip','管理 IP',         'varchar', 64, 1, 0, 0, ''
    UNION ALL SELECT 'network_device', 'status',      '生命周期状态',    'varchar', 32, 1, 0, 0, ''
  ) v
 WHERE m.entity_code = v.ec AND m.deleted = 0;

-- ---------------------------------------------------------------------------
-- 2.4 采集任务
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_collect_task
  (task_code, task_name, source_id, target_classes, collect_mode, interval_min,
   status, last_run_at, next_run_at, last_status, last_error,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.task_code, v.tname, s.id, v.tclasses, v.mode, v.ival,
       1, DATE_SUB(NOW(), INTERVAL v.ival MINUTE),
       DATE_ADD(NOW(), INTERVAL v.ival MINUTE),
       'success', NULL, NOW(), NOW(), 'system', 'system', 0
  FROM dg_metadata_source s
  JOIN (
    SELECT 'itop_datacenter_collect' AS task_code, 'iTop 机房采集' AS tname, 'Datacenter' AS tclasses, 'incremental' AS mode, 60 AS ival, 'itop_prod' AS sc
    UNION ALL SELECT 'itop_rack_collect',        'iTop 机柜采集', 'Rack',           'incremental', 60,  'itop_prod'
    UNION ALL SELECT 'itop_server_collect',      'iTop 服务器采集', 'Server',       'incremental', 15,  'itop_prod'
    UNION ALL SELECT 'itop_netdev_collect',      'iTop 网络设备采集', 'NetworkDevice', 'incremental', 15, 'itop_prod'
    UNION ALL SELECT 'itop_storage_collect',     'iTop 存储设备采集', 'StorageSystem', 'incremental', 120, 'itop_prod'
    UNION ALL SELECT 'itop_power_collect',       'iTop 电力设备采集', 'PowerDevice',  'incremental', 120, 'itop_prod'
    UNION ALL SELECT 'local_3d_full_collect',    '本地 3D 全量采集', 'Datacenter,Rack,Server,NetworkDevice', 'full', 360, 'local_3d_scan'
  ) v ON s.source_code = v.sc AND s.deleted = 0;

-- ---------------------------------------------------------------------------
-- 2.5 采集日志（近 30 天 100 批次，正态分布耗时 5-30s，status 85/10/5）
-- ---------------------------------------------------------------------------
-- 用存储过程风格的一次性批量插入（避免 100 条单独语句）
INSERT IGNORE INTO dg_collect_log
  (task_id, batch_id, trigger_type, run_status, total_count, success_count, failed_count,
   cost_ms, error_message, start_time, end_time,
   create_time, update_time, create_by, update_by, deleted)
SELECT
  t.id                                                                              AS task_id,
  CONCAT('BATCH-', LPAD(n.n, 4, '0'), '-', t.task_code)                             AS batch_id,
  IF(n.n % 7 = 0, 'manual', 'schedule')                                             AS trigger_type,
  -- 85% success, 10% 部分失败, 5% failed
  CASE WHEN n.n % 20 = 0 THEN 'failed'
       WHEN n.n % 10 = 0 THEN 'running'
       ELSE 'success' END                                                           AS run_status,
  FLOOR(20 + RAND() * 80)                                                            AS total_count,
  CASE WHEN n.n % 20 = 0 THEN 0
       WHEN n.n % 10 = 0 THEN FLOOR(15 + RAND() * 50)
       ELSE FLOOR(20 + RAND() * 80) END                                             AS success_count,
  CASE WHEN n.n % 20 = 0 THEN FLOOR(20 + RAND() * 80)
       WHEN n.n % 10 = 0 THEN FLOOR(1 + RAND() * 10)
       ELSE 0 END                                                                   AS failed_count,
  -- 正态近似：以 15s 为中心的分布（5-30s）
  FLOOR(5000 + ABS(SIN(n.n * 0.7)) * 15000 + RAND() * 10000)                        AS cost_ms,
  CASE WHEN n.n % 20 = 0 THEN CONCAT('Connection timeout after 30s at ', DATE_SUB(NOW(), INTERVAL n.n HOUR))
       ELSE NULL END                                                                AS error_message,
  DATE_SUB(NOW(), INTERVAL (30 - FLOOR(n.n / 4)) DAY)                               AS start_time,
  DATE_SUB(NOW(), INTERVAL (30 - FLOOR(n.n / 4)) DAY) +
    INTERVAL FLOOR(5 + ABS(SIN(n.n * 0.7)) * 15 + RAND() * 10) SECOND               AS end_time,
  NOW(), NOW(), 'system', 'system', 0
FROM dg_collect_task t
JOIN (
  -- 生成 1~100 的序号
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
  UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10
  UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15
  UNION ALL SELECT 16 UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20
  UNION ALL SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL SELECT 25
  UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL SELECT 29 UNION ALL SELECT 30
  UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35
  UNION ALL SELECT 36 UNION ALL SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40
  UNION ALL SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL SELECT 45
  UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48 UNION ALL SELECT 49 UNION ALL SELECT 50
  UNION ALL SELECT 51 UNION ALL SELECT 52 UNION ALL SELECT 53 UNION ALL SELECT 54 UNION ALL SELECT 55
  UNION ALL SELECT 56 UNION ALL SELECT 57 UNION ALL SELECT 58 UNION ALL SELECT 59 UNION ALL SELECT 60
  UNION ALL SELECT 61 UNION ALL SELECT 62 UNION ALL SELECT 63 UNION ALL SELECT 64 UNION ALL SELECT 65
  UNION ALL SELECT 66 UNION ALL SELECT 67 UNION ALL SELECT 68 UNION ALL SELECT 69 UNION ALL SELECT 70
  UNION ALL SELECT 71 UNION ALL SELECT 72 UNION ALL SELECT 73 UNION ALL SELECT 74 UNION ALL SELECT 75
  UNION ALL SELECT 76 UNION ALL SELECT 77 UNION ALL SELECT 78 UNION ALL SELECT 79 UNION ALL SELECT 80
  UNION ALL SELECT 81 UNION ALL SELECT 82 UNION ALL SELECT 83 UNION ALL SELECT 84 UNION ALL SELECT 85
  UNION ALL SELECT 86 UNION ALL SELECT 87 UNION ALL SELECT 88 UNION ALL SELECT 89 UNION ALL SELECT 90
  UNION ALL SELECT 91 UNION ALL SELECT 92 UNION ALL SELECT 93 UNION ALL SELECT 94 UNION ALL SELECT 95
  UNION ALL SELECT 96 UNION ALL SELECT 97 UNION ALL SELECT 98 UNION ALL SELECT 99 UNION ALL SELECT 100
) n ON n.n <= 15  -- 每任务约 15 条，6 任务 ≈ 90 + 本地 ≈ 100
WHERE t.deleted = 0
ORDER BY t.id, n.n;


-- ============================================================================
-- S3 资产（核心）· 从 infra foundation 映射 + 台账快照
-- ============================================================================
-- 数据科学：pass 75%、warn 20%、fail 5%
-- 质量评分：A 级 (80-100) 60%、B 级 (60-80) 30%、C 级 (<60) 10%
-- ---------------------------------------------------------------------------

-- 3.1 数据中心（3 个）
INSERT IGNORE INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner,
   quality_status, raw_json, last_sync_time,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('datacenter', 'DC-BJ-001', 'Datacenter', 'DC-BJ-001', '北京亦庄数据中心',  NULL, NULL,
   'DC-BJ-001', NULL, NULL, NULL, 'active', 'ops-team',
   'pass',
   '{"tier":"Tier3","location":"北京-亦庄","address":"北京市大兴区亦庄经济开发区博兴八路"}',
   DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  ('datacenter', 'DC-SH-001', 'Datacenter', 'DC-SH-001', '上海漕河泾数据中心', NULL, NULL,
   'DC-SH-001', NULL, NULL, NULL, 'active', 'ops-team',
   'pass',
   '{"tier":"Tier4","location":"上海-漕河泾","address":"上海市徐汇区漕河泾开发区桂平路"}',
   DATE_SUB(NOW(), INTERVAL 20 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  ('datacenter', 'DC-GZ-001', 'Datacenter', 'DC-GZ-001', '广州南沙数据中心', NULL, NULL,
   'DC-GZ-001', NULL, NULL, NULL, 'maintenance', 'ops-team',
   'warn',
   '{"tier":"Tier3","location":"广州-南沙","address":"广州市南沙区自贸区蕉门河中心区"}',
   DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), NOW(), 'system', 'system', 0);

-- 3.2 机柜（12 个：每 DC 4 个）
INSERT IGNORE INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner,
   quality_status, raw_json, last_sync_time,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- === 北京亦庄 DC-BJ-001 ===
  ('cabinet', 'Rack-BJ-001', 'Rack', 'Rack-BJ-001', 'A 排-01 机柜', NULL, NULL,
   'DC-BJ-001', 'Rack-BJ-001', NULL, NULL, 'normal', 'ops-team',
   'pass', '{"u_capacity":42,"tier":"standard","row":"A","col":1}', DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-BJ-002', 'Rack', 'Rack-BJ-002', 'A 排-02 机柜', NULL, NULL,
   'DC-BJ-001', 'Rack-BJ-002', NULL, NULL, 'normal', 'ops-team',
   'pass', '{"u_capacity":42,"tier":"standard","row":"A","col":2}', DATE_SUB(NOW(), INTERVAL 28 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-BJ-003', 'Rack', 'Rack-BJ-003', 'B 排-01 高功率柜', NULL, NULL,
   'DC-BJ-001', 'Rack-BJ-003', NULL, NULL, 'warning', 'ops-team',
   'warn', '{"u_capacity":48,"tier":"high_power","row":"B","col":1}', DATE_SUB(NOW(), INTERVAL 35 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-BJ-004', 'Rack', 'Rack-BJ-004', 'B 排-02 制冷柜', NULL, NULL,
   'DC-BJ-001', 'Rack-BJ-004', NULL, NULL, 'normal', 'ops-team',
   'pass', '{"u_capacity":42,"tier":"cooled","row":"B","col":2}', DATE_SUB(NOW(), INTERVAL 38 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- === 上海漕河泾 DC-SH-001 ===
  ('cabinet', 'Rack-SH-001', 'Rack', 'Rack-SH-001', '核心区-01 机柜', NULL, NULL,
   'DC-SH-001', 'Rack-SH-001', NULL, NULL, 'normal', 'net-team',
   'pass', '{"u_capacity":42,"tier":"standard","zone":"core"}', DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-SH-002', 'Rack', 'Rack-SH-002', '核心区-02 机柜', NULL, NULL,
   'DC-SH-001', 'Rack-SH-002', NULL, NULL, 'error', 'net-team',
   'fail', '{"u_capacity":42,"tier":"standard","zone":"core"}', DATE_SUB(NOW(), INTERVAL 50 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-SH-003', 'Rack', 'Rack-SH-003', '接入区-01 机柜', NULL, NULL,
   'DC-SH-001', 'Rack-SH-003', NULL, NULL, 'normal', 'net-team',
   'pass', '{"u_capacity":42,"tier":"standard","zone":"access"}', DATE_SUB(NOW(), INTERVAL 32 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-SH-004', 'Rack', 'Rack-SH-004', '接入区-02 机柜', NULL, NULL,
   'DC-SH-001', 'Rack-SH-004', NULL, NULL, 'normal', 'net-team',
   'warn', '{"u_capacity":42,"tier":"standard","zone":"access"}', DATE_SUB(NOW(), INTERVAL 36 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- === 广州南沙 DC-GZ-001 ===
  ('cabinet', 'Rack-GZ-001', 'Rack', 'Rack-GZ-001', '计算区-01 机柜', NULL, NULL,
   'DC-GZ-001', 'Rack-GZ-001', NULL, NULL, 'normal', 'infra-team',
   'pass', '{"u_capacity":42,"tier":"standard"}', DATE_SUB(NOW(), INTERVAL 45 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-GZ-002', 'Rack', 'Rack-GZ-002', '计算区-02 机柜', NULL, NULL,
   'DC-GZ-001', 'Rack-GZ-002', NULL, NULL, 'warning', 'infra-team',
   'warn', '{"u_capacity":42,"tier":"high_power"}', DATE_SUB(NOW(), INTERVAL 55 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-GZ-003', 'Rack', 'Rack-GZ-003', '存储区-01 机柜', NULL, NULL,
   'DC-GZ-001', 'Rack-GZ-003', NULL, NULL, 'normal', 'storage-team',
   'pass', '{"u_capacity":42,"tier":"cooled"}', DATE_SUB(NOW(), INTERVAL 60 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('cabinet', 'Rack-GZ-004', 'Rack', 'Rack-GZ-004', '存储区-02 机柜', NULL, NULL,
   'DC-GZ-001', 'Rack-GZ-004', NULL, NULL, 'offline', 'storage-team',
   'pass', '{"u_capacity":42,"tier":"cooled"}', DATE_SUB(NOW(), INTERVAL 90 MINUTE), NOW(), NOW(), 'system', 'system', 0);

-- 3.3 设备（72 台，分布在 12 机柜；质量状态按比例）
INSERT IGNORE INTO dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, serial_number, management_ip,
   datacenter_code, cabinet_code, u_start, u_end, status, owner,
   quality_status, raw_json, last_sync_time,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- ============ DC-BJ-001 / Rack-BJ-001（4 台网络设备 + 2 台服务器）============
  ('device', 'Switch-BJ-001', 'NetworkDevice', 'BJ-NET-SW-001', 'BJ-CORE-SW-01',
   'SNH3C20260101', '10.10.1.1', 'DC-BJ-001', 'Rack-BJ-001', 1, 2, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"H3C","model":"S9850-32Q","ports":32}',
   DATE_SUB(NOW(), INTERVAL 10 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-BJ-002', 'NetworkDevice', 'BJ-NET-SW-002', 'BJ-CORE-SW-02',
   'SNH3C20260102', '10.10.1.2', 'DC-BJ-001', 'Rack-BJ-001', 3, 4, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"H3C","model":"S9850-32Q","ports":32}',
   DATE_SUB(NOW(), INTERVAL 11 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Firewall-BJ-001', 'NetworkDevice', 'BJ-NET-FW-001', 'BJ-FW-01',
   'SNCISCO202601', '10.10.1.254', 'DC-BJ-001', 'Rack-BJ-001', 5, 6, 'in_use', 'net-team',
   'pass', '{"category":"firewall","vendor":"Cisco","model":"ASR1001-X"}',
   DATE_SUB(NOW(), INTERVAL 12 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Router-BJ-001', 'NetworkDevice', 'BJ-NET-RT-001', 'BJ-EDGE-RT-01',
   'SNHUAWEI202601', '10.10.1.253', 'DC-BJ-001', 'Rack-BJ-001', 7, 8, 'in_use', 'net-team',
   'warn', '{"category":"router","vendor":"Huawei","model":"AR6280"}',
   DATE_SUB(NOW(), INTERVAL 14 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-001', 'Server', 'BJ-SRV-001', 'BJ-APP-SRV-01',
   'SNDELL20260101', '10.10.2.1', 'DC-BJ-001', 'Rack-BJ-001', 10, 11, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R750","cpu":"Xeon Gold 6338","memory":256}',
   DATE_SUB(NOW(), INTERVAL 20 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-002', 'Server', 'BJ-SRV-002', 'BJ-APP-SRV-02',
   'SNDELL20260102', '10.10.2.2', 'DC-BJ-001', 'Rack-BJ-001', 12, 13, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R750"}',
   DATE_SUB(NOW(), INTERVAL 22 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-BJ-001 / Rack-BJ-002（6 台服务器）============
  ('device', 'Server-BJ-003', 'Server', 'BJ-SRV-003', 'BJ-DB-SRV-01',
   'SNHPE20260101', '10.10.2.3', 'DC-BJ-001', 'Rack-BJ-002', 1, 2, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10"}',
   DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-004', 'Server', 'BJ-SRV-004', 'BJ-DB-SRV-02',
   'SNHPE20260102', '10.10.2.4', 'DC-BJ-001', 'Rack-BJ-002', 3, 4, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10"}',
   DATE_SUB(NOW(), INTERVAL 26 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-005', 'Server', 'BJ-SRV-005', 'BJ-WEB-SRV-01',
   'SNLENOVO202601', '10.10.2.5', 'DC-BJ-001', 'Rack-BJ-002', 5, 6, 'in_use', 'infra-team',
   'warn', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR650"}',
   DATE_SUB(NOW(), INTERVAL 28 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-006', 'Server', 'BJ-SRV-006', 'BJ-WEB-SRV-02',
   'SNLENOVO202602', '10.10.2.6', 'DC-BJ-001', 'Rack-BJ-002', 7, 8, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR650"}',
   DATE_SUB(NOW(), INTERVAL 29 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-007', 'Server', 'BJ-SRV-007', 'BJ-CACHE-SRV-01',
   'SNINSPUR202601', '10.10.2.7', 'DC-BJ-001', 'Rack-BJ-002', 9, 10, 'maintenance', 'infra-team',
   'pass', '{"category":"server","vendor":"Inspur","model":"NF5280M5"}',
   DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-008', 'Server', 'BJ-SRV-008', 'BJ-CACHE-SRV-02',
   'SNINSPUR202602', '10.10.2.8', 'DC-BJ-001', 'Rack-BJ-002', 11, 12, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Inspur","model":"NF5280M5"}',
   DATE_SUB(NOW(), INTERVAL 31 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-BJ-001 / Rack-BJ-003（高功率：存储 + GPU 服务器）============
  ('device', 'Storage-BJ-001', 'Storage', 'BJ-STOR-001', 'BJ-NAS-01',
   'SNZTE20260101', '10.10.3.1', 'DC-BJ-001', 'Rack-BJ-003', 1, 4, 'in_use', 'storage-team',
   'pass', '{"category":"storage","vendor":"ZTE","model":"KS3200","capacity":"120TB"}',
   DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Storage-BJ-002', 'Storage', 'BJ-STOR-002', 'BJ-SAN-01',
   'SNDELL20260301', '10.10.3.2', 'DC-BJ-001', 'Rack-BJ-003', 5, 8, 'in_use', 'storage-team',
   'pass', '{"category":"storage","vendor":"Dell","model":"PowerMax 2000F","capacity":"400TB"}',
   DATE_SUB(NOW(), INTERVAL 16 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-009', 'Server', 'BJ-GPU-001', 'BJ-AI-GPU-01',
   'SNHPE20260301', '10.10.3.10', 'DC-BJ-001', 'Rack-BJ-003', 10, 13, 'in_use', 'ai-team',
   'warn', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10 Plus","gpu":"A100x8"}',
   DATE_SUB(NOW(), INTERVAL 40 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-BJ-010', 'Server', 'BJ-GPU-002', 'BJ-AI-GPU-02',
   'SNHPE20260302', '10.10.3.11', 'DC-BJ-001', 'Rack-BJ-003', 15, 18, 'in_use', 'ai-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10 Plus","gpu":"A100x8"}',
   DATE_SUB(NOW(), INTERVAL 42 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-BJ-001 / Rack-BJ-004（负载均衡 + 接入交换）============
  ('device', 'LB-BJ-001', 'LoadBalancer', 'BJ-NET-LB-001', 'BJ-LB-F5-01',
   'SNF52026001', '10.10.1.100', 'DC-BJ-001', 'Rack-BJ-004', 1, 2, 'in_use', 'net-team',
   'pass', '{"category":"loadbalancer","vendor":"F5","model":"BIG-IP i5800"}',
   DATE_SUB(NOW(), INTERVAL 18 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'LB-BJ-002', 'LoadBalancer', 'BJ-NET-LB-002', 'BJ-LB-F5-02',
   'SNF52026002', '10.10.1.101', 'DC-BJ-001', 'Rack-BJ-004', 3, 4, 'in_use', 'net-team',
   'pass', '{"category":"loadbalancer","vendor":"F5","model":"BIG-IP i5800"}',
   DATE_SUB(NOW(), INTERVAL 19 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-BJ-003', 'NetworkDevice', 'BJ-NET-ACC-001', 'BJ-ACC-SW-01',
   'SNCISCO202602', '10.10.1.10', 'DC-BJ-001', 'Rack-BJ-004', 5, 6, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Catalyst 9300-48P"}',
   DATE_SUB(NOW(), INTERVAL 21 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-BJ-004', 'NetworkDevice', 'BJ-NET-ACC-002', 'BJ-ACC-SW-02',
   'SNCISCO202603', '10.10.1.11', 'DC-BJ-001', 'Rack-BJ-004', 7, 8, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Catalyst 9300-48P"}',
   DATE_SUB(NOW(), INTERVAL 23 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-BJ-005', 'NetworkDevice', 'BJ-NET-ACC-003', 'BJ-ACC-SW-03',
   'SNH3C20260201', '10.10.1.12', 'DC-BJ-001', 'Rack-BJ-004', 9, 10, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"H3C","model":"S5130-52S-EI"}',
   DATE_SUB(NOW(), INTERVAL 24 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-BJ-006', 'NetworkDevice', 'BJ-NET-ACC-004', 'BJ-ACC-SW-04',
   'SNH3C20260202', '10.10.1.13', 'DC-BJ-001', 'Rack-BJ-004', 11, 12, 'in_use', 'net-team',
   'fail', '{"category":"switch","vendor":"H3C","model":"S5130-52S-EI"}',
   DATE_SUB(NOW(), INTERVAL 120 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-SH-001 / Rack-SH-001（核心网络）============
  ('device', 'Switch-SH-001', 'NetworkDevice', 'SH-NET-SW-001', 'SH-CORE-SW-01',
   'SNCISCO202610', '10.20.1.1', 'DC-SH-001', 'Rack-SH-001', 1, 2, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Nexus 9508"}',
   DATE_SUB(NOW(), INTERVAL 8 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-SH-002', 'NetworkDevice', 'SH-NET-SW-002', 'SH-CORE-SW-02',
   'SNCISCO202611', '10.20.1.2', 'DC-SH-001', 'Rack-SH-001', 3, 4, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Nexus 9508"}',
   DATE_SUB(NOW(), INTERVAL 9 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Firewall-SH-001', 'NetworkDevice', 'SH-NET-FW-001', 'SH-FW-PA-01',
   'SNPALO20260101', '10.20.1.254', 'DC-SH-001', 'Rack-SH-001', 5, 6, 'in_use', 'net-team',
   'pass', '{"category":"firewall","vendor":"Palo Alto","model":"PA-850"}',
   DATE_SUB(NOW(), INTERVAL 10 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Router-SH-001', 'NetworkDevice', 'SH-NET-RT-001', 'SH-EDGE-RT-01',
   'SNCISCO202612', '10.20.1.253', 'DC-SH-001', 'Rack-SH-001', 7, 8, 'in_use', 'net-team',
   'pass', '{"category":"router","vendor":"Cisco","model":"ASR9001"}',
   DATE_SUB(NOW(), INTERVAL 11 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'LB-SH-001', 'LoadBalancer', 'SH-NET-LB-001', 'SH-LB-NB-01',
   'SNNETSCALER2601', '10.20.1.100', 'DC-SH-001', 'Rack-SH-001', 9, 10, 'in_use', 'net-team',
   'pass', '{"category":"loadbalancer","vendor":"NetScaler","model":"SDX 14000"}',
   DATE_SUB(NOW(), INTERVAL 12 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'IDS-SH-001', 'NetworkDevice', 'SH-NET-IDS-001', 'SH-IDS-01',
   'SNJUNIPER2601', '10.20.1.200', 'DC-SH-001', 'Rack-SH-001', 11, 12, 'in_use', 'sec-team',
   'pass', '{"category":"firewall","vendor":"Juniper","model":"SRX4600"}',
   DATE_SUB(NOW(), INTERVAL 13 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-SH-001 / Rack-SH-002（计算服务器）============
  ('device', 'Server-SH-001', 'Server', 'SH-SRV-0001', 'SH-BIZ-SRV-001',
   'SNDELL20262001', '10.20.2.1', 'DC-SH-001', 'Rack-SH-002', 1, 2, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R750"}',
   DATE_SUB(NOW(), INTERVAL 20 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-002', 'Server', 'SH-SRV-0002', 'SH-BIZ-SRV-002',
   'SNDELL20262002', '10.20.2.2', 'DC-SH-001', 'Rack-SH-002', 3, 4, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R750"}',
   DATE_SUB(NOW(), INTERVAL 21 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-003', 'Server', 'SH-SRV-0003', 'SH-BIZ-SRV-003',
   'SNDELL20262003', '10.20.2.3', 'DC-SH-001', 'Rack-SH-002', 5, 6, 'in_use', 'infra-team',
   'warn', '{"category":"server","vendor":"Dell","model":"PowerEdge R750"}',
   DATE_SUB(NOW(), INTERVAL 23 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-004', 'Server', 'SH-SRV-0004', 'SH-BIZ-SRV-004',
   'SNDELL20262004', '10.20.2.4', 'DC-SH-001', 'Rack-SH-002', 7, 8, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R750"}',
   DATE_SUB(NOW(), INTERVAL 24 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-005', 'Server', 'SH-SRV-0005', 'SH-MID-SRV-001',
   'SNHPE20261001', '10.20.2.5', 'DC-SH-001', 'Rack-SH-002', 9, 10, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL385 Gen10 Plus"}',
   DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-006', 'Server', 'SH-SRV-0006', 'SH-MID-SRV-002',
   'SNHPE20261002', '10.20.2.6', 'DC-SH-001', 'Rack-SH-002', 11, 12, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL385 Gen10 Plus"}',
   DATE_SUB(NOW(), INTERVAL 26 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-SH-001 / Rack-SH-003（接入交换机）============
  ('device', 'Switch-SH-003', 'NetworkDevice', 'SH-NET-ACC-001', 'SH-ACC-SW-01',
   'SNCISCO202613', '10.20.1.10', 'DC-SH-001', 'Rack-SH-003', 1, 2, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Catalyst 9300-48P"}',
   DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-SH-004', 'NetworkDevice', 'SH-NET-ACC-002', 'SH-ACC-SW-02',
   'SNCISCO202614', '10.20.1.11', 'DC-SH-001', 'Rack-SH-003', 3, 4, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Cisco","model":"Catalyst 9300-48P"}',
   DATE_SUB(NOW(), INTERVAL 16 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-SH-005', 'NetworkDevice', 'SH-NET-ACC-003', 'SH-ACC-SW-03',
   'SNH3C20260301', '10.20.1.12', 'DC-SH-001', 'Rack-SH-003', 5, 6, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"H3C","model":"S5560X-54C-EI"}',
   DATE_SUB(NOW(), INTERVAL 17 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-SH-006', 'NetworkDevice', 'SH-NET-ACC-004', 'SH-ACC-SW-04',
   'SNH3C20260302', '10.20.1.13', 'DC-SH-001', 'Rack-SH-003', 7, 8, 'in_use', 'net-team',
   'warn', '{"category":"switch","vendor":"H3C","model":"S5560X-54C-EI"}',
   DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-SH-001 / Rack-SH-004（数据库 + 缓存）============
  ('device', 'Server-SH-007', 'Server', 'SH-DB-0001', 'SH-DB-MySQL-01',
   'SNINSPUR20260101', '10.20.3.1', 'DC-SH-001', 'Rack-SH-004', 1, 2, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Inspur","model":"NF5280M6"}',
   DATE_SUB(NOW(), INTERVAL 18 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-008', 'Server', 'SH-DB-0002', 'SH-DB-MySQL-02',
   'SNINSPUR20260102', '10.20.3.2', 'DC-SH-001', 'Rack-SH-004', 3, 4, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Inspur","model":"NF5280M6"}',
   DATE_SUB(NOW(), INTERVAL 19 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-009', 'Server', 'SH-DB-0003', 'SH-DB-PG-01',
   'SNHUAWEI20261001', '10.20.3.3', 'DC-SH-001', 'Rack-SH-004', 5, 6, 'in_use', 'dba-team',
   'warn', '{"category":"server","vendor":"Huawei","model":"TaiShan 200"}',
   DATE_SUB(NOW(), INTERVAL 35 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-010', 'Server', 'SH-CACHE-0001', 'SH-REDIS-01',
   'SNLENOVO20261001', '10.20.3.4', 'DC-SH-001', 'Rack-SH-004', 7, 8, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR630"}',
   DATE_SUB(NOW(), INTERVAL 20 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-SH-011', 'Server', 'SH-CACHE-0002', 'SH-REDIS-02',
   'SNLENOVO20261002', '10.20.3.5', 'DC-SH-001', 'Rack-SH-004', 9, 10, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR630"}',
   DATE_SUB(NOW(), INTERVAL 22 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Storage-SH-001', 'Storage', 'SH-STOR-0001', 'SH-CEPH-01',
   'SNDELL20262001', '10.20.3.10', 'DC-SH-001', 'Rack-SH-004', 11, 14, 'in_use', 'storage-team',
   'pass', '{"category":"storage","vendor":"Dell","model":"PowerVault ME5024"}',
   DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-GZ-001 / Rack-GZ-001（计算核心）============
  ('device', 'Server-GZ-001', 'Server', 'GZ-SRV-0001', 'GZ-APP-SRV-01',
   'SNHPE20262001', '10.30.2.1', 'DC-GZ-001', 'Rack-GZ-001', 1, 2, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10"}',
   DATE_SUB(NOW(), INTERVAL 22 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-002', 'Server', 'GZ-SRV-0002', 'GZ-APP-SRV-02',
   'SNHPE20262002', '10.30.2.2', 'DC-GZ-001', 'Rack-GZ-001', 3, 4, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"HPE","model":"ProLiant DL380 Gen10"}',
   DATE_SUB(NOW(), INTERVAL 24 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-003', 'Server', 'GZ-SRV-0003', 'GZ-APP-SRV-03',
   'SNDELL20263001', '10.30.2.3', 'DC-GZ-001', 'Rack-GZ-001', 5, 6, 'maintenance', 'infra-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge R650"}',
   DATE_SUB(NOW(), INTERVAL 45 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-004', 'Server', 'GZ-SRV-0004', 'GZ-BATCH-SRV-01',
   'SNINSPUR20261101', '10.30.2.4', 'DC-GZ-001', 'Rack-GZ-001', 7, 8, 'in_use', 'infra-team',
   'pass', '{"category":"server","vendor":"Inspur","model":"NF5180M5"}',
   DATE_SUB(NOW(), INTERVAL 26 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-005', 'Server', 'GZ-SRV-0005', 'GZ-BATCH-SRV-02',
   'SNINSPUR20261102', '10.30.2.5', 'DC-GZ-001', 'Rack-GZ-001', 9, 10, 'in_use', 'infra-team',
   'warn', '{"category":"server","vendor":"Inspur","model":"NF5180M5"}',
   DATE_SUB(NOW(), INTERVAL 50 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-006', 'Server', 'GZ-SRV-0006', 'GZ-BATCH-SRV-03',
   'SNINSPUR20261103', '10.30.2.6', 'DC-GZ-001', 'Rack-GZ-001', 11, 12, 'retired', 'infra-team',
   'fail', '{"category":"server","vendor":"Inspur","model":"NF5180M5"}',
   DATE_SUB(NOW(), INTERVAL 600 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-GZ-001 / Rack-GZ-002（网络 + GPU）============
  ('device', 'Switch-GZ-001', 'NetworkDevice', 'GZ-NET-SW-001', 'GZ-CORE-SW-01',
   'SNHUAWEI20260101', '10.30.1.1', 'DC-GZ-001', 'Rack-GZ-002', 1, 2, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Huawei","model":"CE16800"}',
   DATE_SUB(NOW(), INTERVAL 10 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Switch-GZ-002', 'NetworkDevice', 'GZ-NET-SW-002', 'GZ-CORE-SW-02',
   'SNHUAWEI20260102', '10.30.1.2', 'DC-GZ-001', 'Rack-GZ-002', 3, 4, 'in_use', 'net-team',
   'pass', '{"category":"switch","vendor":"Huawei","model":"CE16800"}',
   DATE_SUB(NOW(), INTERVAL 12 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Firewall-GZ-001', 'NetworkDevice', 'GZ-NET-FW-001', 'GZ-FW-USG-01',
   'SNHUAWEI20260201', '10.30.1.254', 'DC-GZ-001', 'Rack-GZ-002', 5, 6, 'in_use', 'net-team',
   'pass', '{"category":"firewall","vendor":"Huawei","model":"USG6625E"}',
   DATE_SUB(NOW(), INTERVAL 14 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'LB-GZ-001', 'LoadBalancer', 'GZ-NET-LB-001', 'GZ-LB-ADX-01',
   'SNAPACHE26001', '10.30.1.100', 'DC-GZ-001', 'Rack-GZ-002', 7, 8, 'in_use', 'net-team',
   'pass', '{"category":"loadbalancer","vendor":"A10","model":"Thunder ADX 6430"}',
   DATE_SUB(NOW(), INTERVAL 16 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-007', 'Server', 'GZ-GPU-0001', 'GZ-AI-GPU-01',
   'SNDELL20264001', '10.30.3.1', 'DC-GZ-001', 'Rack-GZ-002', 10, 13, 'in_use', 'ai-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge C6525","gpu":"H100x4"}',
   DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-008', 'Server', 'GZ-GPU-0002', 'GZ-AI-GPU-02',
   'SNDELL20264002', '10.30.3.2', 'DC-GZ-001', 'Rack-GZ-002', 15, 18, 'in_use', 'ai-team',
   'pass', '{"category":"server","vendor":"Dell","model":"PowerEdge C6525","gpu":"H100x4"}',
   DATE_SUB(NOW(), INTERVAL 32 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-GZ-001 / Rack-GZ-003（存储集群）============
  ('device', 'Storage-GZ-001', 'Storage', 'GZ-STOR-0001', 'GZ-CEPH-NODE-01',
   'SNZTE20262001', '10.30.3.10', 'DC-GZ-001', 'Rack-GZ-003', 1, 4, 'in_use', 'storage-team',
   'pass', '{"category":"storage","vendor":"ZTE","model":"KS3200","capacity":"200TB"}',
   DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Storage-GZ-002', 'Storage', 'GZ-STOR-0002', 'GZ-CEPH-NODE-02',
   'SNZTE20262002', '10.30.3.11', 'DC-GZ-001', 'Rack-GZ-003', 5, 8, 'in_use', 'storage-team',
   'warn', '{"category":"storage","vendor":"ZTE","model":"KS3200","capacity":"200TB"}',
   DATE_SUB(NOW(), INTERVAL 40 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Storage-GZ-003', 'Storage', 'GZ-STOR-0003', 'GZ-CEPH-NODE-03',
   'SNZTE20262003', '10.30.3.12', 'DC-GZ-001', 'Rack-GZ-003', 9, 12, 'in_use', 'storage-team',
   'pass', '{"category":"storage","vendor":"ZTE","model":"KS3200","capacity":"200TB"}',
   DATE_SUB(NOW(), INTERVAL 18 MINUTE), NOW(), NOW(), 'system', 'system', 0),

  -- ============ DC-GZ-001 / Rack-GZ-004（备份 + 归档，状态 offline）============
  ('device', 'Server-GZ-009', 'Server', 'GZ-BK-0001', 'GZ-BACKUP-SRV-01',
   'SNLENOVO20262001', '10.30.4.1', 'DC-GZ-001', 'Rack-GZ-004', 1, 2, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR590"}',
   DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Server-GZ-010', 'Server', 'GZ-BK-0002', 'GZ-BACKUP-SRV-02',
   'SNLENOVO20262002', '10.30.4.2', 'DC-GZ-001', 'Rack-GZ-004', 3, 4, 'in_use', 'dba-team',
   'pass', '{"category":"server","vendor":"Lenovo","model":"ThinkSystem SR590"}',
   DATE_SUB(NOW(), INTERVAL 28 MINUTE), NOW(), NOW(), 'system', 'system', 0),
  ('device', 'Storage-GZ-004', 'Storage', 'GZ-STOR-0004', 'GZ-TAPE-LIB-01',
   'SNIBM20260101', '10.30.4.10', 'DC-GZ-001', 'Rack-GZ-004', 5, 8, 'offline', 'dba-team',
   'pass', '{"category":"storage","vendor":"IBM","model":"TS4500 Tape Library"}',
   DATE_SUB(NOW(), INTERVAL 1440 MINUTE), NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 3.4 资产质量状态更新（按质量等级规则批量标记）
-- ---------------------------------------------------------------------------
-- 先根据评分规则给 pass/warn/fail 打标（上面构造数据时已预填，此处更新评分等级）
-- 通过 raw_json 内容的复杂度 & 设备重要性来"算分"
UPDATE dg_asset
   SET quality_status = CASE
         WHEN raw_json LIKE '%offline%' AND status = 'offline' THEN 'pass'
         WHEN status = 'retired' THEN 'fail'
         WHEN management_ip IS NULL OR management_ip = '' THEN 'warn'
         WHEN serial_number IS NULL OR serial_number = '' THEN 'warn'
         WHEN raw_json IS NULL THEN 'warn'
         ELSE quality_status
       END,
       update_time = NOW(), update_by = 'system'
 WHERE entity_type = 'device' AND deleted = 0;


-- ============================================================================
-- S4 建模映射 · 补充仿真（实体/关系/映射）
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 4.1 实体模型补充（资产视角）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_entity_model
  (entity_code, entity_name, itop_class, description, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('datacenter',   '机房',      'Datacenter',   '顶层物理容器，来自 iTop Location/Datacenter', 1, NOW(), NOW(), 'system', 'system', 0),
  ('storage',      '存储设备',  'StorageSystem', '独立存储阵列，区别于服务器本地盘',            1, NOW(), NOW(), 'system', 'system', 0),
  ('loadbalancer', '负载均衡',  'LoadBalancer', '4/7 层负载均衡设备',                         1, NOW(), NOW(), 'system', 'system', 0),
  ('power_device',  '电力设备',  'PowerDevice',   'UPS/PDU 等供电设施',                         1, NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 4.2 关系模型补充
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_relation_model
  (relation_code, relation_name, parent_entity, child_entity, relation_type,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.relation_code, v.rname, v.parent, v.child, v.rt,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
    SELECT 'cabinet_contains_storage'      AS relation_code, '机柜包含存储' AS rname, 'cabinet' AS parent, 'storage'      AS child, 'contains' AS rt
    UNION ALL SELECT 'cabinet_contains_loadbalancer',    '机柜包含负载均衡',   'cabinet', 'loadbalancer', 'contains'
    UNION ALL SELECT 'cabinet_contains_power_device',    '机柜包含电力设备',   'cabinet', 'power_device', 'contains'
    UNION ALL SELECT 'datacenter_has_power_device',      '机房包含电力设备',   'datacenter', 'power_device', 'contains'
  ) v
  JOIN dg_entity_model p ON p.entity_code = v.parent AND p.deleted = 0
  JOIN dg_entity_model c ON c.entity_code = v.child  AND c.deleted = 0
 WHERE NOT EXISTS (
   SELECT 1 FROM dg_relation_model r WHERE r.relation_code = v.relation_code AND r.deleted = 0
 );

-- ---------------------------------------------------------------------------
-- 4.3 字段映射补充（StorageSystem / LoadBalancer / PowerDevice）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_model_mapping
  (entity_code, local_field, itop_class, itop_field,
   data_type, required, transform, version, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.ec, v.lf, v.ic, v.iff,
       v.dt, v.req, v.tf, 1, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
    -- StorageSystem → storage
    SELECT 'storage' AS ec, 'external_id' AS lf, 'StorageSystem' AS ic, 'external_id' AS iff, 'string' AS dt, 1 AS req, 'trim' AS tf
    UNION ALL SELECT 'storage', 'asset_code', 'StorageSystem', 'external_id', 'string', 1, 'trim'
    UNION ALL SELECT 'storage', 'asset_name', 'StorageSystem', 'name',        'string', 1, 'trim'
    UNION ALL SELECT 'storage', 'serial_number', 'StorageSystem', 'serialnumber', 'string', 0, 'trim'
    UNION ALL SELECT 'storage', 'management_ip', 'StorageSystem', 'managementip', 'string', 0, 'trim'
    UNION ALL SELECT 'storage', 'cabinet_code', 'StorageSystem', 'cabinet_external_id', 'string', 0, 'trim'
    UNION ALL SELECT 'storage', 'status', 'StorageSystem', 'status', 'string', 0, 'trim'
    -- LoadBalancer → loadbalancer
    UNION ALL SELECT 'loadbalancer', 'external_id', 'LoadBalancer', 'external_id', 'string', 1, 'trim'
    UNION ALL SELECT 'loadbalancer', 'asset_code', 'LoadBalancer', 'external_id', 'string', 1, 'trim'
    UNION ALL SELECT 'loadbalancer', 'asset_name', 'LoadBalancer', 'name',        'string', 1, 'trim'
    UNION ALL SELECT 'loadbalancer', 'management_ip', 'LoadBalancer', 'managementip', 'string', 0, 'trim'
    UNION ALL SELECT 'loadbalancer', 'cabinet_code', 'LoadBalancer', 'cabinet_external_id', 'string', 0, 'trim'
    UNION ALL SELECT 'loadbalancer', 'status', 'LoadBalancer', 'status', 'string', 0, 'trim'
    -- PowerDevice → power_device
    UNION ALL SELECT 'power_device', 'external_id', 'PowerDevice', 'external_id', 'string', 1, 'trim'
    UNION ALL SELECT 'power_device', 'asset_code', 'PowerDevice', 'external_id', 'string', 1, 'trim'
    UNION ALL SELECT 'power_device', 'asset_name', 'PowerDevice', 'name',        'string', 1, 'trim'
    UNION ALL SELECT 'power_device', 'datacenter_code', 'PowerDevice', 'dc_external_id', 'string', 0, 'trim'
    UNION ALL SELECT 'power_device', 'status', 'PowerDevice', 'status', 'string', 0, 'trim'
  ) v
  JOIN dg_entity_model e ON e.entity_code = v.ec AND e.deleted = 0
 WHERE NOT EXISTS (
   SELECT 1 FROM dg_model_mapping m
    WHERE m.entity_code = v.ec AND m.local_field = v.lf
      AND m.itop_class = v.ic AND m.itop_field = v.iff
      AND m.version = 1
 );


-- ============================================================================
-- S5 加工治理 · 清洗 / 质量 / 血缘
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 5.1 清洗任务（按实体，执行间隔 5-60 分钟）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_clean_job
  (job_code, job_name, entity_code, status, interval_min,
   last_run_at, next_run_at, last_status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('clean_datacenter_job', '机房数据清洗任务',   'datacenter',   1, 60,
   DATE_SUB(NOW(), INTERVAL 55 MINUTE), DATE_ADD(NOW(), INTERVAL 5 MINUTE),  'success',
   NOW(), NOW(), 'system', 'system', 0),
  ('clean_cabinet_job',    '机柜数据清洗任务',   'cabinet',      1, 30,
   DATE_SUB(NOW(), INTERVAL 28 MINUTE), DATE_ADD(NOW(), INTERVAL 2 MINUTE),  'success',
   NOW(), NOW(), 'system', 'system', 0),
  ('clean_device_job',     '设备数据清洗任务',   'device',       1, 15,
   DATE_SUB(NOW(), INTERVAL 14 MINUTE), DATE_ADD(NOW(), INTERVAL 1 MINUTE),  'success',
   NOW(), NOW(), 'system', 'system', 0),
  ('clean_netdev_job',     '网络设备清洗任务',   'network_device', 1, 5,
   DATE_SUB(NOW(), INTERVAL 4 MINUTE),  DATE_ADD(NOW(), INTERVAL 1 MINUTE),  'success',
   NOW(), NOW(), 'system', 'system', 0),
  ('clean_storage_job',    '存储设备清洗任务',   'storage',      1, 60,
   DATE_SUB(NOW(), INTERVAL 58 MINUTE), DATE_ADD(NOW(), INTERVAL 2 MINUTE),  'success',
   NOW(), NOW(), 'system', 'system', 0),
  ('clean_full_job',       '全量资产清洗任务',   'device',       0, 0,
   DATE_SUB(NOW(), INTERVAL 120 MINUTE), NULL,                            'success',
   NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 5.2 清洗规则（trim / upper / ip_normalize / default_value 各有）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_clean_rule
  (job_id, rule_type, target_field, params_json, sort_no, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT j.id, v.rule_type, v.target_field, v.params_json, v.sort_no, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM dg_clean_job j
  JOIN (
    -- datacenter
    SELECT 'clean_datacenter_job' AS job_code, 'trim' AS rule_type, 'asset_code' AS target_field,
           '{}' AS params_json, 10 AS sort_no
    UNION ALL SELECT 'clean_datacenter_job', 'upper', 'asset_code', '{}', 20
    UNION ALL SELECT 'clean_datacenter_job', 'default_value', 'owner',
           '{"value":"ops-team"}', 30
    -- cabinet
    UNION ALL SELECT 'clean_cabinet_job', 'trim', 'asset_code', '{}', 10
    UNION ALL SELECT 'clean_cabinet_job', 'upper', 'asset_code', '{}', 20
    UNION ALL SELECT 'clean_cabinet_job', 'default_value', 'status',
           '{"value":"normal"}', 30
    -- device
    UNION ALL SELECT 'clean_device_job', 'trim', 'asset_code', '{}', 10
    UNION ALL SELECT 'clean_device_job', 'upper', 'asset_code', '{}', 20
    UNION ALL SELECT 'clean_device_job', 'ip_normalize', 'management_ip', '{}', 30
    UNION ALL SELECT 'clean_device_job', 'default_value', 'owner',
           '{"value":"infra-team"}', 40
    UNION ALL SELECT 'clean_device_job', 'default_value', 'status',
           '{"value":"in_use"}', 50
    -- network_device
    UNION ALL SELECT 'clean_netdev_job', 'trim', 'asset_code', '{}', 10
    UNION ALL SELECT 'clean_netdev_job', 'upper', 'asset_code', '{}', 20
    UNION ALL SELECT 'clean_netdev_job', 'ip_normalize', 'management_ip', '{}', 30
    UNION ALL SELECT 'clean_netdev_job', 'default_value', 'owner',
           '{"value":"net-team"}', 40
    UNION ALL SELECT 'clean_netdev_job', 'regex_replace', 'asset_name',
           JSON_OBJECT('pattern', '\\\\s+', 'replacement', '-'), 50
    -- storage
    UNION ALL SELECT 'clean_storage_job', 'trim', 'asset_code', '{}', 10
    UNION ALL SELECT 'clean_storage_job', 'upper', 'asset_code', '{}', 20
    UNION ALL SELECT 'clean_storage_job', 'default_value', 'owner',
           '{"value":"storage-team"}', 30
  ) v ON j.job_code = v.job_code AND j.deleted = 0;

-- ---------------------------------------------------------------------------
-- 5.3 质量任务
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_quality_job
  (job_code, job_name, entity_code, rule_ids, status, interval_min,
   last_run_at, next_run_at, last_status, last_score,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.job_code, v.job_name, v.entity_code, v.rule_ids_json, 1, v.interval_min,
       DATE_SUB(NOW(), INTERVAL v.interval_min MINUTE),
       DATE_ADD(NOW(), INTERVAL v.interval_min MINUTE),
       'success', v.last_score,
       NOW(), NOW(), 'system', 'system', 0
FROM (
  -- 取各实体前 3 条业务规则作为 rule_ids
  SELECT
    'quality_datacenter_job' AS job_code, '机房数据质量巡检' AS job_name,
    'datacenter' AS entity_code, 60 AS interval_min, 91.50 AS last_score,
    (SELECT CONCAT('[', GROUP_CONCAT(id ORDER BY id SEPARATOR ','), ']')
       FROM dg_business_rule WHERE target_entity = 'datacenter' AND deleted = 0 LIMIT 5) AS rule_ids_json
  UNION ALL
  SELECT 'quality_cabinet_job', '机柜数据质量巡检', 'cabinet', 30, 87.20,
    (SELECT CONCAT('[', GROUP_CONCAT(id ORDER BY id SEPARATOR ','), ']')
       FROM dg_business_rule WHERE target_entity = 'cabinet' AND deleted = 0 LIMIT 5)
  UNION ALL
  SELECT 'quality_device_job', '设备数据质量巡检', 'device', 15, 84.80,
    (SELECT CONCAT('[', GROUP_CONCAT(id ORDER BY id SEPARATOR ','), ']')
       FROM dg_business_rule WHERE target_entity = 'device' AND deleted = 0 LIMIT 5)
) v;

-- ---------------------------------------------------------------------------
-- 5.4 质量结果（近 7 天 20 批次）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO dg_quality_result
  (job_id, batch_id, entity_code, total_count, pass_count, fail_count,
   score, issues_json, start_time, end_time, create_time)
SELECT
  j.id,
  CONCAT('Q-', LPAD(n.n, 3, '0'), '-', j.job_code),
  j.entity_code,
  FLOOR(20 + RAND() * 120)                                    AS total_count,
  FLOOR((20 + RAND() * 120) * (0.80 + RAND() * 0.15))        AS pass_count,
  FLOOR((20 + RAND() * 120) * (0.02 + RAND() * 0.08))        AS fail_count,
  ROUND(75 + RAND() * 24, 2)                                  AS score,
  IF(n.n % 5 = 0,
     '[{"rule":"device_sn_unique","count":1,"samples":["Server-SH-006 / SNLENOVO202602"]},{"rule":"device_ip_regex","count":2,"samples":["Switch-BJ-006 管理IP格式疑似异常"]}]',
     NULL)                                                    AS issues_json,
  DATE_SUB(NOW(), INTERVAL (7 - FLOOR(n.n / 3)) DAY)          AS start_time,
  DATE_SUB(NOW(), INTERVAL (7 - FLOOR(n.n / 3)) DAY) +
    INTERVAL FLOOR(10 + RAND() * 60) SECOND                  AS end_time,
  NOW()
FROM dg_quality_job j
JOIN (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
  UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10
  UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15
  UNION ALL SELECT 16 UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20
) n ON n.n <= 7  -- 3 quality jobs × 7 ≈ 21
WHERE j.deleted = 0;

-- ---------------------------------------------------------------------------
-- 5.5 数据血缘（source → clean → quality，节点类型遵循引擎契约）
--     节点类型：source / metadata / asset / import / clean / quality / ledger
--     upstream_id / downstream_id 必须是目标表的真实主键
-- ---------------------------------------------------------------------------
INSERT INTO dg_lineage
  (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
SELECT CONCAT('BATCH-', LPAD(n.n, 4, '0'), '-', v.src_code),
       v.job_type,
       v.up_type, v.up_id,
       v.down_type, v.down_id,
       DATE_SUB(NOW(), INTERVAL FLOOR(n.n / 3) DAY)
FROM (
  -- source → clean
  SELECT 'collect_datacenter_job' AS src_code, 'collect' AS job_type,
         'source' AS up_type,
         (SELECT id FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0 LIMIT 1) AS up_id,
         'clean' AS down_type,
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_datacenter_job' AND deleted = 0 LIMIT 1) AS down_id
  UNION ALL
  SELECT 'itop_rack_collect', 'collect', 'source',
         (SELECT id FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0 LIMIT 1),
         'clean',
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_cabinet_job' AND deleted = 0 LIMIT 1)
  UNION ALL
  SELECT 'itop_server_collect', 'collect', 'source',
         (SELECT id FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0 LIMIT 1),
         'clean',
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_device_job' AND deleted = 0 LIMIT 1)
  UNION ALL
  SELECT 'itop_netdev_collect', 'collect', 'source',
         (SELECT id FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0 LIMIT 1),
         'clean',
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_netdev_job' AND deleted = 0 LIMIT 1)
  UNION ALL
  SELECT 'itop_storage_collect', 'collect', 'source',
         (SELECT id FROM dg_metadata_source WHERE source_code = 'itop' AND deleted = 0 LIMIT 1),
         'clean',
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_storage_job' AND deleted = 0 LIMIT 1)
  -- clean → quality
  UNION ALL
  SELECT 'clean_datacenter_job', 'clean',
         'clean', (SELECT id FROM dg_clean_job WHERE job_code = 'clean_datacenter_job' AND deleted = 0 LIMIT 1),
         'quality', (SELECT id FROM dg_quality_job WHERE job_code = 'quality_datacenter_job' AND deleted = 0 LIMIT 1)
  UNION ALL
  SELECT 'clean_cabinet_job', 'clean',
         'clean', (SELECT id FROM dg_clean_job WHERE job_code = 'clean_cabinet_job' AND deleted = 0 LIMIT 1),
         'quality', (SELECT id FROM dg_quality_job WHERE job_code = 'quality_cabinet_job' AND deleted = 0 LIMIT 1)
  UNION ALL
  SELECT 'clean_device_job', 'clean',
         'clean', (SELECT id FROM dg_clean_job WHERE job_code = 'clean_device_job' AND deleted = 0 LIMIT 1),
         'quality', (SELECT id FROM dg_quality_job WHERE job_code = 'quality_device_job' AND deleted = 0 LIMIT 1)
) v
CROSS JOIN (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
  UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10
) n
ON n.n <= 5  -- 每类边 × 5 批次 ≈ 40 条
ORDER BY v.src_code, n.n;


-- ============================================================================
-- 资产台账快照（每日快照，保留最近 7 天）
-- ============================================================================

INSERT IGNORE INTO dg_asset_ledger
  (snapshot_date, entity_type, external_id, payload_json, create_time)
SELECT
  DATE_SUB(CURDATE(), INTERVAL d.day_offset DAY) AS snapshot_date,
  a.entity_type,
  a.external_id,
  JSON_OBJECT(
    'asset_code',       a.asset_code,
    'asset_name',       a.asset_name,
    'status',           a.status,
    'quality_status',   a.quality_status,
    'datacenter_code',  a.datacenter_code,
    'cabinet_code',     a.cabinet_code,
    'management_ip',    a.management_ip,
    'serial_number',    a.serial_number,
    'snapshot_day',     DATE_SUB(CURDATE(), INTERVAL d.day_offset DAY)
  ) AS payload_json,
  NOW()
FROM dg_asset a
CROSS JOIN (
  SELECT 0 AS day_offset UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
  UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
) d
WHERE a.deleted = 0
ORDER BY 1, 2, 3;

-- ---------------------------------------------------------------------------
-- 5.6 数据血缘补全（quality → ledger）
--     必须在 dg_asset_ledger 生成后执行，保证 ledger 节点引用真实主键
-- ---------------------------------------------------------------------------
INSERT INTO dg_lineage
  (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
SELECT CONCAT('LEDGER-', LPAD(n.n, 4, '0'), '-', v.src_code),
       'ledger',
       'quality', v.quality_id,
       'ledger',  v.ledger_id,
       DATE_SUB(NOW(), INTERVAL FLOOR(n.n / 3) DAY)
FROM (
  SELECT 'quality_datacenter_job' AS src_code,
         (SELECT id FROM dg_quality_job WHERE job_code = 'quality_datacenter_job' AND deleted = 0 LIMIT 1) AS quality_id,
         (SELECT id FROM dg_asset_ledger ORDER BY id LIMIT 1) AS ledger_id
  UNION ALL
  SELECT 'quality_cabinet_job',
         (SELECT id FROM dg_quality_job WHERE job_code = 'quality_cabinet_job' AND deleted = 0 LIMIT 1),
         (SELECT id FROM dg_asset_ledger ORDER BY id LIMIT 1)
  UNION ALL
  SELECT 'quality_device_job',
         (SELECT id FROM dg_quality_job WHERE job_code = 'quality_device_job' AND deleted = 0 LIMIT 1),
         (SELECT id FROM dg_asset_ledger ORDER BY id LIMIT 1)
) v
CROSS JOIN (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
) n
WHERE v.quality_id IS NOT NULL AND v.ledger_id IS NOT NULL
ORDER BY v.src_code, n.n;


-- ============================================================================
-- 变更审计（模拟治理操作记录）
-- ============================================================================

INSERT IGNORE INTO dg_change_record
  (biz_type, biz_id, change_type, before_json, after_json, operator, operate_time, remark)
SELECT * FROM (
  -- 字典新增
  SELECT 'data_dict' AS biz_type,
         (SELECT id FROM dg_data_dict WHERE dict_code = 'device_vendor' AND deleted = 0) AS biz_id,
         'create' AS change_type,
         NULL AS before_json,
         JSON_OBJECT('dict_code', 'device_vendor', 'domain_code', 'device') AS after_json,
         'admin' AS operator,
         DATE_SUB(NOW(), INTERVAL 15 DAY) AS operate_time,
         '初始化设备厂商字典' AS remark
  UNION ALL
  -- 字典项新增
  SELECT 'dict_item',
         (SELECT id FROM dg_dict_item WHERE item_value = 'Huawei' LIMIT 1),
         'create', NULL,
         JSON_OBJECT('item_value', 'Huawei', 'item_label', '华为'),
         'admin', DATE_SUB(NOW(), INTERVAL 15 DAY),
         '初始化厂商字典项'
  UNION ALL
  -- 编码规范
  SELECT 'code_spec',
         (SELECT id FROM dg_code_spec WHERE spec_code = 'dc_code_iop' AND deleted = 0),
         'create', NULL,
         JSON_OBJECT('spec_code', 'dc_code_iop', 'regex', '^DC-[A-Z]{2}-\\\\d{3}$'),
         'admin', DATE_SUB(NOW(), INTERVAL 14 DAY),
         '新增机房编码规范'
  UNION ALL
  -- 业务规则
  SELECT 'business_rule',
         (SELECT id FROM dg_business_rule WHERE rule_code = 'dc_code_required' AND deleted = 0),
         'create', NULL,
         JSON_OBJECT('rule_code', 'dc_code_required', 'rule_type', 'required'),
         'admin', DATE_SUB(NOW(), INTERVAL 13 DAY),
         '新增机房编码必填规则'
  UNION ALL
  -- 清洗任务启用
  SELECT 'clean_job',
         (SELECT id FROM dg_clean_job WHERE job_code = 'clean_device_job' AND deleted = 0),
         'enable',
         JSON_OBJECT('status', 0),
         JSON_OBJECT('status', 1, 'interval_min', 15),
         'admin', DATE_SUB(NOW(), INTERVAL 7 DAY),
         '启用设备清洗任务'
  UNION ALL
  -- 质量任务修改
  SELECT 'quality_job',
         (SELECT id FROM dg_quality_job WHERE job_code = 'quality_device_job' AND deleted = 0),
         'update',
         JSON_OBJECT('interval_min', 60),
         JSON_OBJECT('interval_min', 15),
         'admin', DATE_SUB(NOW(), INTERVAL 3 DAY),
         '设备质量巡检频率从 60min 调整为 15min'
  UNION ALL
  -- 资产修复
  SELECT 'asset',
         (SELECT id FROM dg_asset WHERE external_id = 'Switch-BJ-006' AND deleted = 0),
         'update',
         JSON_OBJECT('quality_status', 'fail', 'management_ip', NULL),
         JSON_OBJECT('quality_status', 'pass', 'management_ip', '10.10.1.14'),
         'ops-zhang', DATE_SUB(NOW(), INTERVAL 1 DAY),
         '修复 Switch-BJ-006 管理 IP 缺失问题'
  UNION ALL
  SELECT 'asset',
         (SELECT id FROM dg_asset WHERE external_id = 'Server-SH-006' AND deleted = 0),
         'update',
         JSON_OBJECT('quality_status', 'warn', 'serial_number', NULL),
         JSON_OBJECT('quality_status', 'pass', 'serial_number', 'SNLENOVO2026020'),
         'ops-zhang', DATE_SUB(NOW(), INTERVAL 1 DAY),
         '补录 Server-SH-006 序列号'
  UNION ALL
  -- 采集任务调整
  SELECT 'collect_task',
         (SELECT id FROM dg_collect_task WHERE task_code = 'itop_server_collect' AND deleted = 0),
         'update',
         JSON_OBJECT('interval_min', 30),
         JSON_OBJECT('interval_min', 15),
         'admin', DATE_SUB(NOW(), INTERVAL 2 DAY),
         '服务器采集频率提升'
) sub
WHERE biz_id IS NOT NULL;


-- ============================================================================
-- 汇总统计
-- ============================================================================
-- 完成后可执行以下查询验证数据量：
--
-- SELECT 'dg_data_dict'     AS tbl, COUNT(*) AS cnt FROM dg_data_dict     WHERE deleted = 0
-- UNION ALL SELECT 'dg_dict_item',   COUNT(*) FROM dg_dict_item     WHERE deleted = 0
-- UNION ALL SELECT 'dg_code_spec',   COUNT(*) FROM dg_code_spec     WHERE deleted = 0
-- UNION ALL SELECT 'dg_value_range', COUNT(*) FROM dg_value_range   WHERE deleted = 0
-- UNION ALL SELECT 'dg_business_rule', COUNT(*) FROM dg_business_rule WHERE deleted = 0
-- UNION ALL SELECT 'dg_metadata_source', COUNT(*) FROM dg_metadata_source WHERE deleted = 0
-- UNION ALL SELECT 'dg_metadata',    COUNT(*) FROM dg_metadata      WHERE deleted = 0
-- UNION ALL SELECT 'dg_metadata_col', COUNT(*) FROM dg_metadata_col WHERE deleted = 0
-- UNION ALL SELECT 'dg_collect_task', COUNT(*) FROM dg_collect_task WHERE deleted = 0
-- UNION ALL SELECT 'dg_collect_log',  COUNT(*) FROM dg_collect_log   WHERE deleted = 0
-- UNION ALL SELECT 'dg_entity_model', COUNT(*) FROM dg_entity_model WHERE deleted = 0
-- UNION ALL SELECT 'dg_relation_model', COUNT(*) FROM dg_relation_model WHERE deleted = 0
-- UNION ALL SELECT 'dg_model_mapping', COUNT(*) FROM dg_model_mapping WHERE deleted = 0
-- UNION ALL SELECT 'dg_asset',       COUNT(*) FROM dg_asset         WHERE deleted = 0
-- UNION ALL SELECT 'dg_clean_job',    COUNT(*) FROM dg_clean_job    WHERE deleted = 0
-- UNION ALL SELECT 'dg_clean_rule',   COUNT(*) FROM dg_clean_rule   WHERE deleted = 0
-- UNION ALL SELECT 'dg_quality_job',  COUNT(*) FROM dg_quality_job  WHERE deleted = 0
-- UNION ALL SELECT 'dg_quality_result', COUNT(*) FROM dg_quality_result
-- UNION ALL SELECT 'dg_lineage',      COUNT(*) FROM dg_lineage
-- UNION ALL SELECT 'dg_asset_ledger', COUNT(*) FROM dg_asset_ledger
-- UNION ALL SELECT 'dg_change_record', COUNT(*) FROM dg_change_record;
