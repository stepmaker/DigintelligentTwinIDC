-- ============================================================================
-- 05-power-foundation.sql
-- 电源管理模块 · 基础数据仿真 SQL
-- 目标库：itop_ops
-- 依赖：001_init.sql（已建基础表）+ 018_power_module.sql（已扩展字段）
-- 规模：
--   - ops_donghuan_power   ~470 条（8 进线 + 24 配电柜 + 72 UPS + 288 PDU + 150 分支 + 少量精密配电）
--   - ops_donghuan_battery   72 条（每 UPS 一组电池）
--   - ops_donghuan_point   ~1880 条（每回路 4-5 个测点）
--   - ops_asset_ref          自动补齐电源资产投影
-- 约定：INSERT IGNORE / CREATE TABLE IF NOT EXISTS，幂等可重放
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- PART 0. UPS 电池表（若不存在则创建）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_donghuan_battery (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '关联的 UPS 资产 ID',
  battery_code VARCHAR(64) NOT NULL COMMENT '电池组编码',
  battery_name VARCHAR(128) NULL COMMENT '电池组名称',
  install_time DATETIME NULL COMMENT '投运时间',
  design_life_years INT NULL COMMENT '设计寿命年',
  cycle_count INT NULL COMMENT '循环次数',
  capacity_rate DECIMAL(10,4) NULL COMMENT '容量系数',
  internal_resistance DECIMAL(10,4) NULL COMMENT '内阻 mOhm',
  health_score DECIMAL(10,4) NULL COMMENT '健康分数 0-100',
  remaining_days INT NULL COMMENT '预估剩余天数',
  predict_time DATETIME NULL COMMENT '预估时间点',
  status VARCHAR(16) NULL COMMENT 'normal/warning/critical',
  soh_version VARCHAR(32) NULL COMMENT 'SOH 算法版本',
  soh_detail_json JSON NULL COMMENT 'SOH 扣分明细',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(32) NULL COMMENT '创建人',
  update_by VARCHAR(32) NULL COMMENT '更新人',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_battery_code (battery_code, deleted),
  KEY idx_asset (asset_id),
  KEY idx_status (status),
  KEY idx_health (health_score)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='UPS 电池组健康台账';

CREATE TABLE IF NOT EXISTS ops_donghuan_power (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '资产ID',
  circuit_code VARCHAR(64) NOT NULL COMMENT '回路编码',
  circuit_name VARCHAR(128) NULL COMMENT '回路名称',
  parent_circuit VARCHAR(128) NULL COMMENT '上级回路',
  voltage DECIMAL(10,4) NULL COMMENT '电压V',
  current_value DECIMAL(10,4) NULL COMMENT '电流A',
  load_rate DECIMAL(8,4) NULL COMMENT '负载率%',
  battery_count INT NULL COMMENT '电池数量',
  battery_health DECIMAL(10,4) NULL COMMENT '电池健康度',
  inspect_time DATETIME NULL COMMENT '巡检时间',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1正常',
  circuit_type VARCHAR(32) NULL COMMENT '回路类型',
  rated_current DECIMAL(10,4) NULL COMMENT '额定电流A',
  rated_power DECIMAL(10,4) NULL COMMENT '额定功率kW',
  redundancy_group VARCHAR(32) NULL COMMENT '冗余分组',
  phase VARCHAR(8) NULL COMMENT '相序',
  parent_asset_id VARCHAR(128) NULL COMMENT '父资产',
  location_cabinet VARCHAR(128) NULL COMMENT '机柜位置',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_asset (asset_id),
  KEY idx_circuit_code (circuit_code),
  KEY idx_type (circuit_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供电拓扑回路';

CREATE TABLE IF NOT EXISTS ops_donghuan_point (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '资产ID',
  point_code VARCHAR(64) NOT NULL COMMENT '测点编码',
  point_name VARCHAR(128) NULL COMMENT '测点名称',
  point_type VARCHAR(32) NULL COMMENT '测点类型',
  unit VARCHAR(16) NULL COMMENT '单位',
  value_num DECIMAL(14,4) NULL COMMENT '数值',
  collect_time DATETIME NULL COMMENT '采集时间',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1正常',
  meter_role VARCHAR(32) NULL COMMENT '计量角色',
  load_class VARCHAR(32) NULL COMMENT '负载分类',
  rated_value DECIMAL(14,4) NULL COMMENT '额定值',
  dead_band DECIMAL(10,4) NULL COMMENT '死区',
  stale_sec INT NULL COMMENT '过期秒数',
  remark VARCHAR(256) NULL COMMENT '备注',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_point_code (point_code, deleted),
  KEY idx_asset (asset_id),
  KEY idx_meter_role (meter_role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='电源测点数据';

CREATE TABLE IF NOT EXISTS ops_asset_ref (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '资产ID',
  asset_code VARCHAR(64) NULL COMMENT '资产编码',
  asset_name VARCHAR(256) NULL COMMENT '资产名称',
  asset_type VARCHAR(32) NULL COMMENT '资产类型',
  itop_class VARCHAR(64) NULL COMMENT 'iTOP类名',
  domain_code VARCHAR(32) NULL COMMENT '域编码',
  datacenter_code VARCHAR(32) NULL COMMENT '数据中心编码',
  cabinet_code VARCHAR(64) NULL COMMENT '机柜编码',
  status VARCHAR(16) NOT NULL DEFAULT 'active' COMMENT '状态',
  sync_time DATETIME NULL COMMENT '同步时间',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_asset (asset_id),
  KEY idx_type (asset_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资产投影表';


-- ============================================================================
-- PART 1. 供电拓扑 —— ops_donghuan_power
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1.1 交流进线 AC Input（8 条）
--     4 数据中心 × A/B 双路
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
VALUES
  -- 北京 BJ
  ('BJ-PWR-AC-001', 'BJ-CT-AC-A01', '北京一号机房 A 路市电进线', NULL,
   380, 1200, 60.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  ('BJ-PWR-AC-002', 'BJ-CT-AC-B01', '北京一号机房 B 路市电进线', NULL,
   380, 1150, 57.5000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  -- 上海 SH
  ('SH-PWR-AC-001', 'SH-CT-AC-A01', '上海一号机房 A 路市电进线', NULL,
   380, 1100, 55.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  ('SH-PWR-AC-002', 'SH-CT-AC-B01', '上海一号机房 B 路市电进线', NULL,
   380, 1080, 54.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  -- 深圳 SZ
  ('SZ-PWR-AC-001', 'SZ-CT-AC-A01', '深圳一号机房 A 路市电进线', NULL,
   380, 980, 49.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  ('SZ-PWR-AC-002', 'SZ-CT-AC-B01', '深圳一号机房 B 路市电进线', NULL,
   380, 950, 47.5000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  -- 广州 GZ
  ('GZ-PWR-AC-001', 'GZ-CT-AC-A01', '广州一号机房 A 路市电进线', NULL,
   380, 880, 44.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW()),
  ('GZ-PWR-AC-002', 'GZ-CT-AC-B01', '广州一号机房 B 路市电进线', NULL,
   380, 860, 43.0000, NULL, NULL,
   NOW(), 1,
   'acinput', 2000.0000, 1316.0000, NULL, 'ABC',
   NULL, NULL,
   NOW(), NOW());


-- ---------------------------------------------------------------------------
-- 1.2 低压配电柜 Dist（每 AC input 下 3 面，共 24 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
SELECT
  CONCAT(dc.prefix, '-PWR-DIST-', LPAD((ab.seq_no - 1) * 3 + seq.dist_no, 3, '0'))             AS asset_id,
  CONCAT(dc.prefix, '-CT-DIST-', ab.abbr, LPAD(seq.dist_no, 2, '0'))                           AS circuit_code,
  CONCAT(dc.name, ' ', ab.label, '路低压配电柜-', LPAD(seq.dist_no, 2, '0'))                   AS circuit_name,
  CONCAT(dc.prefix, '-CT-AC-', ab.abbr, '01')                                                  AS parent_circuit,
  380                                                                                           AS voltage,
  ROUND(900 + RAND() * 500, 2)                                                                  AS current_value,
  ROUND((900 + RAND() * 500) / 1600 * 100, 2)                                                   AS load_rate,
  NULL                                                                                          AS battery_count,
  NULL                                                                                          AS battery_health,
  NOW()                                                                                         AS inspect_time,
  1                                                                                             AS status,
  'dist'                                                                                        AS circuit_type,
  1600.0000                                                                                     AS rated_current,
  1053.0000                                                                                     AS rated_power,
  NULL                                                                                          AS redundancy_group,
  'ABC'                                                                                         AS phase,
  CONCAT(dc.prefix, '-PWR-AC-', ab.seq_no)                                                      AS parent_asset_id,
  NULL                                                                                          AS location_cabinet,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time
FROM
  -- 4 数据中心
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  -- A/B 双路
  (SELECT 'A' AS abbr, 'A' AS label, '001' AS seq_no
   UNION ALL SELECT 'B', 'B', '002') ab
CROSS JOIN
  -- 每路 3 面配电柜
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) seq;


-- ---------------------------------------------------------------------------
-- 1.3 UPS 主机（每配电柜下 3 台，24 × 3 = 72 条，2N 冗余）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
SELECT
  CONCAT(dc.prefix, '-PWR-UPS-', LPAD((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no, 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-CT-UPS-', ab.abbr, LPAD(dist.dist_no, 2, '0'), '-', LPAD(ups.ups_no, 2, '0')) AS circuit_code,
  CONCAT(dc.name, ' ', ab.label, '-Dist', LPAD(dist.dist_no, 2, '0'), '-UPS', LPAD(ups.ups_no, 2, '0')) AS circuit_name,
  CONCAT(dc.prefix, '-CT-DIST-', ab.abbr, LPAD(dist.dist_no, 2, '0'))                          AS parent_circuit,
  380                                                                                           AS voltage,
  ROUND(40 + RAND() * 50, 2)                                                                   AS current_value,
  ROUND((40 + RAND() * 50) / ups.rated_a * 100, 2)                                             AS load_rate,
  NULL                                                                                          AS battery_count,
  NULL                                                                                          AS battery_health,
  NOW()                                                                                         AS inspect_time,
  IF(ups.ups_no = 3 AND RAND() < 0.08, 0, 1)                                                   AS status,
  'ups'                                                                                         AS circuit_type,
  ups.rated_a                                                                                   AS rated_current,
  ups.rated_kw                                                                                  AS rated_power,
  '2N'                                                                                          AS redundancy_group,
  'ABC'                                                                                         AS phase,
  CONCAT(dc.prefix, '-PWR-DIST-', LPAD((ab.seq_no - 1) * 3 + dist.dist_no, 3, '0'))            AS parent_asset_id,
  NULL                                                                                          AS location_cabinet,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS abbr, 'A' AS label, 1 AS seq_no
   UNION ALL SELECT 'B', 'B', 2) ab
CROSS JOIN
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) dist
CROSS JOIN
  -- 3 台 UPS，额定功率递增
  (SELECT 1 AS ups_no, 100.0000 AS rated_a, 40.0000 AS rated_kw, 0 AS global_no
   UNION ALL SELECT 2, 200.0000, 80.0000, 0
   UNION ALL SELECT 3, 300.0000, 120.0000, 0) ups;


-- ---------------------------------------------------------------------------
-- 1.4 PDU（每 UPS 输出下 4 台，72 × 4 = 288 条，A/B 冗余组）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
SELECT
  CONCAT(dc.prefix, '-PWR-PDU-',
         LPAD(((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no - 1) * 4 + pdu.pdu_no, 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-CT-PDU-', ab.abbr, LPAD(dist.dist_no, 2, '0'), '-',
         LPAD(ups.ups_no, 2, '0'), '-', LPAD(pdu.pdu_no, 2, '0'))                              AS circuit_code,
  CONCAT(dc.name, ' ', ab.label, '-Dist', LPAD(dist.dist_no, 2, '0'),
         '-UPS', LPAD(ups.ups_no, 2, '0'), '-PDU', LPAD(pdu.pdu_no, 2, '0'))                   AS circuit_name,
  CONCAT(dc.prefix, '-CT-UPS-', ab.abbr, LPAD(dist.dist_no, 2, '0'), '-', LPAD(ups.ups_no, 2, '0')) AS parent_circuit,
  220                                                                                           AS voltage,
  ROUND(30 + RAND() * 50, 2)                                                                   AS current_value,
  ROUND((30 + RAND() * 50) / pdu.rated_a * 100, 2)                                             AS load_rate,
  NULL                                                                                          AS battery_count,
  NULL                                                                                          AS battery_health,
  NOW()                                                                                         AS inspect_time,
  IF(RAND() < 0.02, 0, 1)                                                                       AS status,
  'pdu'                                                                                         AS circuit_type,
  pdu.rated_a                                                                                   AS rated_current,
  ROUND(pdu.rated_a * 220 / 1000, 4)                                                            AS rated_power,
  pdu.red_group                                                                                 AS redundancy_group,
  pdu.phase                                                                                     AS phase,
  CONCAT(dc.prefix, '-PWR-UPS-', LPAD((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no, 3, '0')) AS parent_asset_id,
  NULL                                                                                          AS location_cabinet,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS abbr, 'A' AS label, 1 AS seq_no
   UNION ALL SELECT 'B', 'B', 2) ab
CROSS JOIN
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) dist
CROSS JOIN
  (SELECT 1 AS ups_no UNION ALL SELECT 2 UNION ALL SELECT 3) ups
CROSS JOIN
  -- 4 台 PDU，A/B 冗余交替
  (SELECT 1 AS pdu_no, 63.0000 AS rated_a, 'A' AS red_group, 'ABC' AS phase
   UNION ALL SELECT 2, 63.0000, 'B', 'ABC'
   UNION ALL SELECT 3, 125.0000, 'A', 'ABC'
   UNION ALL SELECT 4, 125.0000, 'B', 'ABC') pdu;


-- ---------------------------------------------------------------------------
-- 1.5 精密配电（每 DC × 2 = 8 条，挂在首批 PDU 下）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
SELECT
  CONCAT(dc.prefix, '-PWR-PDP-', LPAD(ROW_NUMBER() OVER (ORDER BY dc.prefix, ab.seq_no), 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-CT-PDP-', ab.abbr, '01')                                                  AS circuit_code,
  CONCAT(dc.name, ' ', ab.label, '路精密配电柜')                                                AS circuit_name,
  CONCAT(dc.prefix, '-CT-PDU-', ab.abbr, '01-01-01')                                            AS parent_circuit,
  220                                                                                           AS voltage,
  ROUND(60 + RAND() * 30, 2)                                                                   AS current_value,
  ROUND((60 + RAND() * 30) / 125.0 * 100, 2)                                                   AS load_rate,
  NULL                                                                                          AS battery_count,
  NULL                                                                                          AS battery_health,
  NOW()                                                                                         AS inspect_time,
  1                                                                                             AS status,
  'pdu'                                                                                         AS circuit_type,
  125.0000                                                                                      AS rated_current,
  27.5000                                                                                       AS rated_power,
  ab.label                                                                                      AS redundancy_group,
  'ABC'                                                                                         AS phase,
  CONCAT(dc.prefix, '-PWR-PDU-001')                                                             AS parent_asset_id,
  NULL                                                                                          AS location_cabinet,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS abbr, 'A' AS label, 1 AS seq_no
   UNION ALL SELECT 'B', 'B', 2) ab;


-- ---------------------------------------------------------------------------
-- 1.6 机柜分支回路（4 DC × 10 机柜 × 2 路 = 80 条）
--     映射到已有机柜编码，location_cabinet 填充
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit,
   voltage, current_value, load_rate, battery_count, battery_health,
   inspect_time, status,
   circuit_type, rated_current, rated_power, redundancy_group, phase,
   parent_asset_id, location_cabinet,
   create_time, update_time)
SELECT
  CONCAT(dc.prefix, '-PWR-BRANCH-',
         LPAD(ROW_NUMBER() OVER (ORDER BY dc.prefix, cab.cab_no, br.seq_label), 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-CT-BR-', LPAD(cab.cab_no, 2, '0'), '-', br.seq_label)                    AS circuit_code,
  CONCAT(dc.name, '-机柜', LPAD(cab.cab_no, 2, '0'), '-分支', br.seq_label)                     AS circuit_name,
  CONCAT(dc.prefix, '-CT-PDU-', br.pdu_ref)                                                     AS parent_circuit,
  220                                                                                           AS voltage,
  ROUND(2 + RAND() * 6, 2)                                                                     AS current_value,
  ROUND((2 + RAND() * 6) / 16.0 * 100, 2)                                                      AS load_rate,
  NULL                                                                                          AS battery_count,
  NULL                                                                                          AS battery_health,
  NOW()                                                                                         AS inspect_time,
  IF(RAND() < 0.03, 0, 1)                                                                       AS status,
  'cabinet'                                                                                     AS circuit_type,
  16.0000                                                                                       AS rated_current,
  3.5200                                                                                        AS rated_power,
  br.red_group                                                                                  AS redundancy_group,
  br.phase                                                                                      AS phase,
  CONCAT(dc.prefix, '-PWR-PDU-', LPAD(br.pdu_global, 3, '0'))                                   AS parent_asset_id,
  CONCAT(dc.prefix, '-CAB-', LPAD(cab.cab_no, 3, '0'))                                          AS location_cabinet,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 1 AS cab_no UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10) cab
CROSS JOIN
  (SELECT 'A' AS seq_label, 'A' AS red_group, 'ABC' AS phase,
          'A01-01-01' AS pdu_ref, 1 AS pdu_global
   UNION ALL SELECT 'B', 'B', 'ABC', 'A01-01-02', 2) br;


-- ============================================================================
-- PART 2. UPS 电池组 —— ops_donghuan_battery
--         每 UPS 一组电池，2 Dist × 3 UPS × 4 DC × 2 A/B = 72 组
--         status 由 health_score 派生，保证一致性
--         health_score 范围：85-100 新(30%) / 60-85 中(50%) / <60 待换(20%)
-- ============================================================================
INSERT IGNORE INTO ops_donghuan_battery
  (asset_id, battery_code, battery_name,
   install_time, design_life_years, cycle_count,
   capacity_rate, internal_resistance,
   health_score, remaining_days, predict_time, status,
   soh_version, soh_detail_json,
   create_time, update_time, create_by, update_by, deleted)
SELECT
  t.asset_id, t.battery_code, t.battery_name,
  t.install_time, t.design_life_years, t.cycle_count,
  t.capacity_rate, t.internal_resistance,
  t.health_score,
  t.remaining_days,
  t.predict_time,
  CASE
    WHEN t.health_score < 60 THEN 'critical'
    WHEN t.health_score < 80 THEN 'warning'
    ELSE 'normal'
  END                                                                                                         AS status,
  t.soh_version, t.soh_detail_json,
  t.create_time, t.update_time, t.create_by, t.update_by, t.deleted
FROM (
  SELECT
    CONCAT(dc.prefix, '-PWR-UPS-', LPAD((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no, 3, '0')) AS asset_id,
    CONCAT(dc.prefix, '-BAT-', ab.abbr, LPAD(dist.dist_no, 2, '0'), '-', LPAD(ups.ups_no, 2, '0'))             AS battery_code,
    CONCAT(dc.name, ' ', ab.label, '-Dist', LPAD(dist.dist_no, 2, '0'), '-UPS', LPAD(ups.ups_no, 2, '0'), ' 电池组') AS battery_name,
    DATE_SUB(NOW(), INTERVAL FLOOR(30 + RAND() * 1800) DAY)                                                    AS install_time,
    5                                                                                                          AS design_life_years,
    FLOOR(10 + RAND() * 490)                                                                                   AS cycle_count,
    ROUND(CASE
      WHEN RAND() < 0.30 THEN (85 + RAND() * 15)
      WHEN RAND() < 0.80 THEN (60 + RAND() * 25)
      ELSE (35 + RAND() * 25)
    END / 100, 4)                                                                                              AS capacity_rate,
    ROUND(2.0 + RAND() * 0.5, 4)                                                                               AS internal_resistance,
    ROUND(CASE
      WHEN RAND() < 0.30 THEN (85 + RAND() * 15)
      WHEN RAND() < 0.80 THEN (60 + RAND() * 25)
      ELSE (35 + RAND() * 25)
    END, 2)                                                                                                    AS health_score,
    FLOOR(CASE
      WHEN RAND() < 0.30 THEN (85 + RAND() * 15)
      WHEN RAND() < 0.80 THEN (60 + RAND() * 25)
      ELSE (35 + RAND() * 25)
    END / 100 * 1825)                                                                                          AS remaining_days,
    NOW()                                                                                                      AS predict_time,
    'SOH-v2.3.1'                                                                                               AS soh_version,
    JSON_OBJECT('capacityFactor', ROUND(0.8 + RAND() * 0.2, 2),
                'cycleLoss', FLOOR(RAND() * 15),
                'voltageDip', ROUND(RAND() * 5, 2),
                'temperatureFactor', ROUND(0.9 + RAND() * 0.1, 2))                                            AS soh_detail_json,
    NOW()                                                                                                      AS create_time,
    NOW()                                                                                                      AS update_time,
    'system'                                                                                                   AS create_by,
    'system'                                                                                                   AS update_by,
    0                                                                                                          AS deleted
  FROM
    (SELECT 'BJ' AS prefix, '北京一号机房' AS name
     UNION ALL SELECT 'SH', '上海一号机房'
     UNION ALL SELECT 'SZ', '深圳一号机房'
     UNION ALL SELECT 'GZ', '广州一号机房') dc
  CROSS JOIN
    (SELECT 'A' AS abbr, 'A' AS label, 1 AS seq_no
     UNION ALL SELECT 'B', 'B', 2) ab
  CROSS JOIN
    (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) dist
  CROSS JOIN
    (SELECT 1 AS ups_no UNION ALL SELECT 2 UNION ALL SELECT 3) ups
) t;


-- ============================================================================
-- PART 3. 电源测点 —— ops_donghuan_point（每回路 4-5 个测点）
-- meter_role 分布：total / it / cooling / ups_in / ups_out / branch
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 3.1 AC Input 测点（8 × 5 = 40 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  ac.asset_id,
  CONCAT(ac.asset_id, '-', p.point_key)                                                AS point_code,
  CONCAT(ac.circuit_name, '-', p.point_label)                                          AS point_name,
  p.point_type                                                                         AS point_type,
  p.unit                                                                               AS unit,
  p.value_expr                                                                         AS value_num,
  NOW()                                                                                AS collect_time,
  1                                                                                    AS status,
  'total'                                                                              AS meter_role,
  'other'                                                                              AS load_class,
  p.rated_value                                                                        AS rated_value,
  p.dead_band                                                                          AS dead_band,
  60                                                                                   AS stale_sec,
  '市电进线总计量'                                                                      AS remark,
  NOW()                                                                                AS create_time,
  NOW()                                                                                AS update_time,
  0                                                                                    AS deleted
FROM
  (SELECT 'BJ-PWR-AC-001' AS asset_id, 'BJ-CT-AC-A01' AS circuit_name
   UNION ALL SELECT 'BJ-PWR-AC-002', '北京一号机房 B 路市电进线'
   UNION ALL SELECT 'SH-PWR-AC-001', '上海一号机房 A 路市电进线'
   UNION ALL SELECT 'SH-PWR-AC-002', '上海一号机房 B 路市电进线'
   UNION ALL SELECT 'SZ-PWR-AC-001', '深圳一号机房 A 路市电进线'
   UNION ALL SELECT 'SZ-PWR-AC-002', '深圳一号机房 B 路市电进线'
   UNION ALL SELECT 'GZ-PWR-AC-001', '广州一号机房 A 路市电进线'
   UNION ALL SELECT 'GZ-PWR-AC-002', '广州一号机房 B 路市电进线') ac
CROSS JOIN
  (SELECT 'VOLT' AS point_key, '三相电压' AS point_label, 'voltage' AS point_type, 'V' AS unit,
          380.0000 AS rated_value, 5.0000 AS dead_band, 380.0000 AS value_expr
   UNION ALL SELECT 'CURR', '三相电流', 'current', 'A', 2000.0000, 10.0000, 1100.0000
   UNION ALL SELECT 'POWR', '有功功率', 'power', 'kW', 1316.0000, 20.0000, 750.0000
   UNION ALL SELECT 'FREQ', '频率', 'frequency', 'Hz', 50.0000, 0.5000, 50.0000
   UNION ALL SELECT 'TEMP', '温度', 'temperature', '℃', 50.0000, 2.0000, 35.0000) p;


-- ---------------------------------------------------------------------------
-- 3.2 Dist 配电柜测点（24 × 5 = 120 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  CONCAT(dc.prefix, '-PWR-DIST-', LPAD((ab.seq_no - 1) * 3 + seq.dist_no, 3, '0'))             AS asset_id,
  CONCAT(dc.prefix, '-PWR-DIST-', LPAD((ab.seq_no - 1) * 3 + seq.dist_no, 3, '0'), '-', p.point_key) AS point_code,
  CONCAT(dc.name, ' ', ab.label, '-Dist', LPAD(seq.dist_no, 2, '0'), '-', p.point_label)      AS point_name,
  p.point_type                                                                                 AS point_type,
  p.unit                                                                                       AS unit,
  p.rated_value                                                                                AS value_num,
  NOW()                                                                                        AS collect_time,
  1                                                                                            AS status,
  'total'                                                                                      AS meter_role,
  'other'                                                                                      AS load_class,
  p.rated_value                                                                                AS rated_value,
  p.dead_band                                                                                  AS dead_band,
  60                                                                                           AS stale_sec,
  '配电柜计量'                                                                                  AS remark,
  NOW()                                                                                        AS create_time,
  NOW()                                                                                        AS update_time,
  0                                                                                            AS deleted
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS label, 1 AS seq_no UNION ALL SELECT 'B', 2) ab
CROSS JOIN
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) seq
CROSS JOIN
  (SELECT 'VOLT' AS point_key, '电压' AS point_label, 'voltage' AS point_type, 'V' AS unit,
          380.0000 AS rated_value, 5.0000 AS dead_band
   UNION ALL SELECT 'CURR', '电流', 'current', 'A', 1600.0000, 10.0000
   UNION ALL SELECT 'POWR', '有功功率', 'power', 'kW', 1053.0000, 20.0000
   UNION ALL SELECT 'FREQ', '频率', 'frequency', 'Hz', 50.0000, 0.5000
   UNION ALL SELECT 'PFAC', '功率因数', 'power_factor', '', 0.9500, 0.0200) p;


-- ---------------------------------------------------------------------------
-- 3.3 UPS 测点（72 × 6 = 432 条，区分 ups_in / ups_out）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  CONCAT(dc.prefix, '-PWR-UPS-', LPAD((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no, 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-PWR-UPS-', LPAD((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no, 3, '0'), '-', p.point_key) AS point_code,
  CONCAT(dc.name, ' UPS', LPAD(ups.ups_no, 2, '0'), '-', p.point_label)                         AS point_name,
  p.point_type                                                                                  AS point_type,
  p.unit                                                                                        AS unit,
  p.rated_value                                                                                 AS value_num,
  NOW()                                                                                         AS collect_time,
  1                                                                                             AS status,
  p.meter_role                                                                                  AS meter_role,
  'it'                                                                                          AS load_class,
  p.rated_value                                                                                 AS rated_value,
  p.dead_band                                                                                   AS dead_band,
  60                                                                                            AS stale_sec,
  'UPS 输入/输出计量'                                                                            AS remark,
  NOW()                                                                                         AS create_time,
  NOW()                                                                                         AS update_time,
  0                                                                                             AS deleted
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS label, 1 AS seq_no UNION ALL SELECT 'B', 2) ab
CROSS JOIN
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) dist
CROSS JOIN
  (SELECT 1 AS ups_no UNION ALL SELECT 2 UNION ALL SELECT 3) ups
CROSS JOIN
  -- UPS 输入 3 + 输出 3 测点
  (SELECT 'INV' AS point_key, '输入电压' AS point_label, 'voltage' AS point_type, 'V' AS unit,
          380.0000 AS rated_value, 5.0000 AS dead_band, 'ups_in' AS meter_role
   UNION ALL SELECT 'INC', '输入电流', 'current', 'A', 200.0000, 5.0000, 'ups_in'
   UNION ALL SELECT 'INP', '输入功率', 'power', 'kW', 80.0000, 5.0000, 'ups_in'
   UNION ALL SELECT 'OUTV', '输出电压', 'voltage', 'V', 380.0000, 5.0000, 'ups_out'
   UNION ALL SELECT 'OUTC', '输出电流', 'current', 'A', 150.0000, 5.0000, 'ups_out'
   UNION ALL SELECT 'OUTP', '输出功率', 'power', 'kW', 60.0000, 5.0000, 'ups_out') p;


-- ---------------------------------------------------------------------------
-- 3.4 PDU 测点（288 × 4 = 1152 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  CONCAT(dc.prefix, '-PWR-PDU-',
         LPAD(((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no - 1) * 4 + pdu.pdu_no, 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-PWR-PDU-',
         LPAD(((ab.seq_no - 1) * 9 + (dist.dist_no - 1) * 3 + ups.ups_no - 1) * 4 + pdu.pdu_no, 3, '0'), '-', p.point_key) AS point_code,
  CONCAT(dc.name, ' PDU-', LPAD(pdu.pdu_no, 2, '0'), '-', p.point_label)                        AS point_name,
  p.point_type                                                                                 AS point_type,
  p.unit                                                                                       AS unit,
  p.rated_value                                                                                AS value_num,
  NOW()                                                                                        AS collect_time,
  1                                                                                            AS status,
  p.meter_role                                                                                 AS meter_role,
  'it'                                                                                         AS load_class,
  p.rated_value                                                                                AS rated_value,
  p.dead_band                                                                                  AS dead_band,
  60                                                                                           AS stale_sec,
  'PDU 输出计量'                                                                                AS remark,
  NOW()                                                                                        AS create_time,
  NOW()                                                                                        AS update_time,
  0                                                                                            AS deleted
FROM
  (SELECT 'BJ' AS prefix, '北京一号机房' AS name
   UNION ALL SELECT 'SH', '上海一号机房'
   UNION ALL SELECT 'SZ', '深圳一号机房'
   UNION ALL SELECT 'GZ', '广州一号机房') dc
CROSS JOIN
  (SELECT 'A' AS label, 1 AS seq_no UNION ALL SELECT 'B', 2) ab
CROSS JOIN
  (SELECT 1 AS dist_no UNION ALL SELECT 2 UNION ALL SELECT 3) dist
CROSS JOIN
  (SELECT 1 AS ups_no UNION ALL SELECT 2 UNION ALL SELECT 3) ups
CROSS JOIN
  (SELECT 1 AS pdu_no UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) pdu
CROSS JOIN
  (SELECT 'VOLT' AS point_key, '输出电压' AS point_label, 'voltage' AS point_type, 'V' AS unit,
          220.0000 AS rated_value, 3.0000 AS dead_band, 'it' AS meter_role
   UNION ALL SELECT 'CURR', '输出电流', 'current', 'A', 100.0000, 5.0000, 'it'
   UNION ALL SELECT 'POWR', '有功功率', 'power', 'kW', 20.0000, 2.0000, 'it'
   UNION ALL SELECT 'TEMP', '机柜温度', 'temperature', '℃', 45.0000, 2.0000, 'branch') p;


-- ---------------------------------------------------------------------------
-- 3.5 分支回路测点（80 × 3 = 240 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  CONCAT(dc.prefix, '-PWR-BRANCH-',
         LPAD(ROW_NUMBER() OVER (ORDER BY dc.prefix, cab.cab_no, br.seq_label), 3, '0')) AS asset_id,
  CONCAT(dc.prefix, '-PWR-BRANCH-',
         LPAD(ROW_NUMBER() OVER (ORDER BY dc.prefix, cab.cab_no, br.seq_label), 3, '0'), '-', p.point_key) AS point_code,
  CONCAT(dc.prefix, '-机柜', LPAD(cab.cab_no, 2, '0'), '-分支', br.seq_label, '-', p.point_label) AS point_name,
  p.point_type                                                                                 AS point_type,
  p.unit                                                                                       AS unit,
  p.rated_value                                                                                AS value_num,
  NOW()                                                                                        AS collect_time,
  1                                                                                            AS status,
  'branch'                                                                                     AS meter_role,
  'it'                                                                                         AS load_class,
  p.rated_value                                                                                AS rated_value,
  p.dead_band                                                                                  AS dead_band,
  60                                                                                           AS stale_sec,
  '机柜末端分支计量'                                                                             AS remark,
  NOW()                                                                                        AS create_time,
  NOW()                                                                                        AS update_time,
  0                                                                                            AS deleted
FROM
  (SELECT 'BJ' AS prefix UNION ALL SELECT 'SH' UNION ALL SELECT 'SZ' UNION ALL SELECT 'GZ') dc
CROSS JOIN
  (SELECT 1 AS cab_no UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10) cab
CROSS JOIN
  (SELECT 'A' AS seq_label UNION ALL SELECT 'B') br
CROSS JOIN
  (SELECT 'VOLT' AS point_key, '电压' AS point_label, 'voltage' AS point_type, 'V' AS unit,
          220.0000 AS rated_value, 3.0000 AS dead_band
   UNION ALL SELECT 'CURR', '电流', 'current', 'A', 10.0000, 1.0000
   UNION ALL SELECT 'POWR', '功率', 'power', 'kW', 2.0000, 0.5000) p;


-- ============================================================================
-- PART 4. 资产投影补齐 —— ops_asset_ref
-- ============================================================================

-- 将电源模块所有子表引用到的 asset_id 同步到 ops_asset_ref（若不存在）
-- 覆盖回路、测点、电池、事件、控制，保证跨表引用完整
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time,
   create_time, update_time, deleted)
SELECT
  x.asset_id,
  x.asset_id                                                                AS asset_code,
  LEFT(x.asset_id, 128)                                                     AS asset_name,
  'power'                                                                   AS asset_type,
  NULL                                                                      AS itop_class,
  'power'                                                                   AS domain_code,
  NULL                                                                      AS datacenter_code,
  NULL                                                                      AS cabinet_code,
  'active'                                                                  AS status,
  NOW()                                                                     AS sync_time,
  NOW()                                                                     AS create_time,
  NOW()                                                                     AS update_time,
  0                                                                         AS deleted
FROM (
  SELECT asset_id AS asset_id FROM ops_donghuan_power   WHERE deleted = 0
  UNION SELECT asset_id AS asset_id FROM ops_donghuan_point   WHERE deleted = 0
  UNION SELECT asset_id AS asset_id FROM ops_donghuan_battery WHERE deleted = 0
  UNION SELECT asset_id AS asset_id FROM ops_power_event      WHERE deleted = 0
  UNION SELECT asset_id AS asset_id FROM ops_power_control    WHERE deleted = 0
) x
WHERE x.asset_id IS NOT NULL AND x.asset_id <> '';

-- ----------------------------------------------------------------------------
-- PART 4.1 治理侧资产登记（保证投影幂等的关键）
-- 说明：ops_asset_ref 是 dg_asset 的只读投影，启动投影会清理「治理侧不存在」的资产。
--       这里把 04/05 直接写入投影的运维原生资产（电源/算力/存储/安全/网络/动环）
--       同步登记到 itop_dg.dg_asset，使投影刷新时不会误删。
-- ----------------------------------------------------------------------------
INSERT IGNORE INTO itop_dg.dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, datacenter_code, cabinet_code,
   status, quality_status, last_sync_time, create_time, update_time, create_by, update_by, deleted)
SELECT
  r.asset_type,
  r.asset_id,
  r.itop_class,
  r.asset_code,
  LEFT(r.asset_name, 255),
  r.datacenter_code,
  r.cabinet_code,
  r.status,
  'unchecked',
  NOW(), NOW(), NOW(), 'simdata', 'simdata', 0
FROM ops_asset_ref r
WHERE r.deleted = 0
  AND NOT EXISTS (
    SELECT 1 FROM itop_dg.dg_asset a
     WHERE a.external_id = r.asset_id AND a.deleted = 0
  );


-- ============================================================================
-- PART 5. 统计验证（执行后可选运行，确认各表条数）
-- ============================================================================
SELECT 'ops_donghuan_power' AS tbl, COUNT(*) AS cnt FROM ops_donghuan_power WHERE deleted = 0
UNION ALL
SELECT 'ops_donghuan_battery', COUNT(*) FROM ops_donghuan_battery WHERE deleted = 0
UNION ALL
SELECT 'ops_donghuan_point', COUNT(*) FROM ops_donghuan_point WHERE deleted = 0
UNION ALL
SELECT 'ops_asset_ref(power)', COUNT(*) FROM ops_asset_ref WHERE domain_code = 'power' AND deleted = 0;
