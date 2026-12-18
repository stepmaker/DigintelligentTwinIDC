-- ============================================================================
-- 07-scenario-anomaly.sql
-- 典型异常场景数据集 · 功能验证与边界测试
-- 目标库：itop_ops（含 itop_dg schema 中的 itop_dg.dg_asset / itop_dg.dg_quality_result 部分）
-- 依赖：
--   04-ops-alert-topology.sql（告警基础数据）
--   05-power-foundation.sql  （ops_donghuan_power / battery / point）
--   06-power-events-control.sql（ops_power_event / control）
-- 7 个场景，按时间线呈现，每个包含：数据构造 → 告警链 → 验证 SQL
-- 约定：
--   1. CREATE TABLE IF NOT EXISTS 保护；INSERT IGNORE 幂等
--   2. 所有场景独立可重放，UPDATE 用 WHERE 精确条件避免污染其他数据
--   3. 场景 5 涉及 itop_dg schema（itop_dg.dg_asset 在 itop_ops 中可能同库别名）
-- ============================================================================
SET NAMES utf8mb4;


-- ============================================================================
-- 场景 1：温度跃变场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_donghuan_point / ops_alert / ops_alert_event
-- 数据构造：3 个机柜（BJ-CT-BR-03-A / BJ-CT-BR-05-A / BJ-CT-BR-07-A）的温度测点
--          10 分钟内从 24℃ 逐步上升到 38℃（模拟空调故障）
--          先用 INSERT IGNORE 构造时间序列快照，再用 UPDATE 回写最新值
-- 预期告警链：
--   温度跃变触发 donghuan 域温度高告警
--   ops_alert（rule_code 对应 SIM-RULE-DH-TEMP-M / SIM-RULE-DH-TEMP-C）
--   ops_alert_event 完整 create → ack → clear 链
-- ============================================================================

-- 1.0 若 ops_donghuan_point 中没有温度测点则先补齐（用 INSERT IGNORE 安全）
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  p.asset_id,
  CONCAT(p.asset_id, '-TEMP'),
  CONCAT(p.circuit_name, '-温度测点'),
  'temperature', '℃',
  24.0000,
  DATE_SUB(NOW(), INTERVAL 12 HOUR),
  1,
  'branch', 'other',
  50.0000, 2.0000, 120,
  '场景1-温度跃变测试点',
  NOW(), NOW(), 0
FROM ops_donghuan_power p
WHERE p.circuit_code IN ('BJ-CT-BR-03-A', 'BJ-CT-BR-05-A', 'BJ-CT-BR-07-A')
  AND p.deleted = 0;

-- 1.1 10 分钟内温度从 24℃ → 38℃ 的时间序列快照（每 2 分钟一个点）
--     用 INSERT IGNORE 构造 collect_time 不同的历史序列
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit,
   value_num, collect_time, status,
   meter_role, load_class, rated_value, dead_band, stale_sec, remark,
   create_time, update_time, deleted)
SELECT
  p.asset_id,
  CONCAT(p.asset_id, '-TEMP-', LPAD(step.n * 2, 2, '0')),
  CONCAT(p.circuit_name, '-温度-', LPAD(step.n * 2, 2, '0'), 'min'),
  'temperature', '℃',
  -- 线性升温：24 → 38，步长 2
  24.0 + step.n * 2.0,
  DATE_SUB(NOW(), INTERVAL (10 - step.n * 2) MINUTE),
  1,
  'branch', 'other',
  50.0000, 2.0000, 60,
  CONCAT('场景1-温度跃变序列 ', LPAD(step.n * 2, 2, '0'), 'min'),
  NOW(), NOW(), 0
FROM ops_donghuan_power p
CROSS JOIN (
  SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL
  SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
) step
WHERE p.circuit_code IN ('BJ-CT-BR-03-A', 'BJ-CT-BR-05-A', 'BJ-CT-BR-07-A')
  AND p.deleted = 0;

-- 1.2 回写最新温度值到原测点（触发告警扫描）
UPDATE ops_donghuan_point
  SET value_num = 38.0000,
      collect_time = NOW(),
      update_time = NOW()
WHERE point_code IN (
  SELECT CONCAT(asset_id, '-TEMP')
  FROM ops_donghuan_power
  WHERE circuit_code IN ('BJ-CT-BR-03-A', 'BJ-CT-BR-05-A', 'BJ-CT-BR-07-A')
    AND deleted = 0
)
AND deleted = 0;

-- 1.3 插入温度高告警（ops_alert）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
   domain_code, rule_id, metric_code, level, alert_value, threshold,
   status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
   group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
SELECT
  CONCAT('ALT-SCN1-TEMP-', LPAD(t.id, 4, '0')),
  CONCAT('fp-scn1-temp-', t.asset_id),
  t.asset_id,
  t.circuit_name,
  'point', CONCAT(t.asset_id, '-TEMP'),
  'donghuan',
  (SELECT id FROM ops_alert_rule WHERE rule_code = 'SIM-RULE-DH-TEMP-M' AND deleted = 0 LIMIT 1),
  'temperature_high',
  'major',
  '38.0000',
  '30.0000',
  1,  -- 已确认
  DATE_SUB(NOW(), INTERVAL 10 MINUTE),
  NOW(),
  DATE_SUB(NOW(), INTERVAL 5 MINUTE),
  DATE_SUB(NOW(), INTERVAL 1 MINUTE),
  NULL,
  'wangwu',
  'TKT-SCN1-2026-001',
  CONCAT('TEMP-', SUBSTRING(t.asset_id, 1, 9)),
  NULL, 1,
  DATE_SUB(NOW(), INTERVAL 10 MINUTE),
  DATE_SUB(NOW(), INTERVAL 1 MINUTE),
  'simdata', 'simdata', 0
FROM ops_donghuan_power t
WHERE t.circuit_code IN ('BJ-CT-BR-03-A', 'BJ-CT-BR-05-A', 'BJ-CT-BR-07-A')
  AND t.deleted = 0;

-- 1.4 为新告警插入完整 create → ack → clear 事件链
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'create', NULL, 0, 'system', '场景1-温度跃变：空调故障导致 10 分钟内升温 14℃', first_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN1-TEMP-%' AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'ack', 0, 1, ack_by, '运维人员已接管温度异常处理', ack_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN1-TEMP-%' AND ack_time IS NOT NULL AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'clear', 1, 2, 'system', '空调重启后温度回落至 27℃，告警清除', clear_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN1-TEMP-%' AND clear_time IS NOT NULL AND deleted = 0;

-- 场景 1 验证：
-- SELECT asset_id, value_num, collect_time FROM ops_donghuan_point WHERE point_code LIKE '%-TEMP' AND value_num >= 38;
-- SELECT alert_no, level, status FROM ops_alert WHERE alert_no LIKE 'ALT-SCN1-TEMP-%';


-- ============================================================================
-- 场景 2：链路闪断场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_network_link / ops_alert / ops_alert_group / ops_alert_event
-- 数据构造：2 条链路从 up → down → up，间隔 3 分钟
-- 预期告警链：
--   ops_network_link.status = 'down'
--   触发 port_status 类告警
--   ops_alert_group 收敛组（link_key 聚合）
-- ============================================================================

-- 2.1 构造 2 条测试链路（若不存在则先 INSERT IGNORE）
INSERT IGNORE INTO ops_network_link
  (link_key, a_asset_id, a_port, b_asset_id, b_port, link_type, bandwidth_mbps, status,
   discover_time, create_time, update_time, deleted)
VALUES
  ('fp-scn2-link-01', 'SIM-NET-SW-SH01-01', 'GiEthernet0/24', 'SIM-NET-FW-SH01-01', 'GiEthernet0/2', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  ('fp-scn2-link-02', 'SIM-NET-SW-SH01-02', 'GiEthernet0/23', 'SIM-NET-RTR-SH01-01', 'GiEthernet0/3', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0);

-- 2.2 链路闪断：先 down
UPDATE ops_network_link
  SET status = 'down', update_time = DATE_SUB(NOW(), INTERVAL 6 MINUTE)
WHERE link_key IN ('fp-scn2-link-01', 'fp-scn2-link-02') AND deleted = 0;

-- 2.3 间隔 3 分钟后恢复
UPDATE ops_network_link
  SET status = 'up', update_time = DATE_SUB(NOW(), INTERVAL 3 MINUTE)
WHERE link_key IN ('fp-scn2-link-01', 'fp-scn2-link-02') AND deleted = 0;

-- 2.4 插入闪断告警（critical，已自动清除）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
   domain_code, rule_id, metric_code, level, alert_value, threshold,
   status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
   group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
SELECT
  CONCAT('ALT-SCN2-LINK-', SUBSTRING(l.link_key, 15)),
  CONCAT('fp-scn2-link-', SUBSTRING(l.link_key, 15)),
  l.a_asset_id,
  '链路闪断测试',
  'link', l.link_key,
  'network',
  (SELECT id FROM ops_alert_rule WHERE rule_code = 'SIM-RULE-NET-LINK-C' AND deleted = 0 LIMIT 1),
  'link_down',
  'critical',
  '1.0000', '0.0000',
  2,  -- 已清除
  DATE_SUB(NOW(), INTERVAL 6 MINUTE),
  DATE_SUB(NOW(), INTERVAL 3 MINUTE),
  DATE_SUB(NOW(), INTERVAL 5 MINUTE),
  DATE_SUB(NOW(), INTERVAL 3 MINUTE),
  NULL,
  'wangwu',
  'TKT-SCN2-2026-001',
  CONCAT('LINK-FLAP-', SUBSTRING(l.link_key, 15)),
  NULL, 1,
  DATE_SUB(NOW(), INTERVAL 6 MINUTE),
  DATE_SUB(NOW(), INTERVAL 3 MINUTE),
  'simdata', 'simdata', 0
FROM ops_network_link l
WHERE l.link_key IN ('fp-scn2-link-01', 'fp-scn2-link-02') AND l.deleted = 0;

-- 2.5 插入告警收敛组（ops_alert_group）
INSERT IGNORE INTO ops_alert_group
  (group_key, group_type, root_alert_id, member_count, first_time, last_time, status,
   create_time, update_time)
SELECT
  'GRP-SCN2-LINK-FLAP',
  'link_flap',
  (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SCN2-LINK-01' AND deleted = 0 LIMIT 1),
  2,
  DATE_SUB(NOW(), INTERVAL 6 MINUTE),
  DATE_SUB(NOW(), INTERVAL 3 MINUTE),
  1,
  NOW(), NOW();

-- 2.6 为闪断告警插入事件链
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'create', NULL, 0, 'system', '场景2-链路闪断检测：链路 down', first_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN2-LINK-%' AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'ack', 0, 1, ack_by, '已确认链路闪断', ack_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN2-LINK-%' AND ack_time IS NOT NULL AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'clear', 1, 2, 'system', '链路 3 分钟内自动恢复，告警清除', clear_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN2-LINK-%' AND clear_time IS NOT NULL AND deleted = 0;

-- 场景 2 验证：
-- SELECT link_key, status, update_time FROM ops_network_link WHERE link_key LIKE 'fp-scn2-link-%';
-- SELECT alert_no, status, level FROM ops_alert WHERE alert_no LIKE 'ALT-SCN2-LINK-%';
-- SELECT * FROM ops_alert_group WHERE group_key = 'GRP-SCN2-LINK-FLAP';


-- ============================================================================
-- 场景 3：UPS 切换场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_power_event / ops_donghuan_power / ops_donghuan_battery
-- 数据构造：市电掉电(critical event) → UPS 回路 voltage 380→360V → battery SOH 暂时下降 → recover
-- 预期告警链：UPS 低压 → 电池电压异常 → 市电恢复告警清除
-- ============================================================================

-- 3.1 插入市电掉电 critical 事件
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-SCN3-GRID-DOWN', 'switch', 'critical', 'BJ-CT-AC-A01', 'BJ-CT-AC-A01-P', 'BJ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 25 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 25 MINUTE), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景3-市电掉电：BJ A 路因上级保护跳闸', ' | ', JSON_OBJECT('from_source','grid','to_source','battery','transfer_ms',14,'reason','grid_protection')));

-- 3.2 UPS 输入电压下降（模拟 380→360V，持续 20 分钟）
UPDATE ops_donghuan_power
  SET voltage = 360,
      update_time = DATE_SUB(NOW(), INTERVAL 20 MINUTE)
WHERE asset_id = 'BJ-PWR-UPS-001' AND deleted = 0;

-- 3.3 电池 SOH 暂时下降（模拟放电 20 分钟导致 SOH 评估降低）
UPDATE ops_donghuan_battery
  SET health_score = GREATEST(health_score - 5, 20),
      cycle_count = cycle_count + 1,
      update_time = DATE_SUB(NOW(), INTERVAL 15 MINUTE)
WHERE asset_id = 'BJ-PWR-UPS-001' AND deleted = 0;

-- 3.4 插入 UPS 切换相关事件
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-SCN3-UPS-TRANSFER', 'transfer', 'warning', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 24 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 24 MINUTE), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景3-UPS 转电池模式', ' | ', JSON_OBJECT('from_mode','online','to_mode','battery','battery_level_pct',88.5))),
  ('PE-SCN3-BATT-PROTECT', 'protect', 'warning', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 10 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 10 MINUTE), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景3-电池电量降至 42% 告警', ' | ', JSON_OBJECT('protect_type','low_battery','battery_level_pct',42.0)));

-- 3.5 市电恢复（recover 事件）+ 电压恢复 + 电池 SOH 回升
UPDATE ops_donghuan_power
  SET voltage = 380,
      update_time = DATE_SUB(NOW(), INTERVAL 5 MINUTE)
WHERE asset_id = 'BJ-PWR-UPS-001' AND deleted = 0;

UPDATE ops_donghuan_battery
  SET health_score = LEAST(health_score + 3, 100),
      update_time = NOW()
WHERE asset_id = 'BJ-PWR-UPS-001' AND deleted = 0;
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-SCN3-GRID-RECOVER', 'recover', 'info', 'BJ-CT-AC-A01', 'BJ-CT-AC-A01-P', 'BJ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 5 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 5 MINUTE), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景3-市电恢复', ' | ', JSON_OBJECT('recover_type','grid_restored','voltage_v',380.2))),
  ('PE-SCN3-UPS-BYPASS', 'transfer', 'info', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 4 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 MINUTE), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景3-UPS 切回在线模式并开始充电', ' | ', JSON_OBJECT('from_mode','battery','to_mode','online','battery_charge_start',TRUE)));

-- 场景 3 验证：
-- SELECT event_code, event_type, event_level, event_time FROM ops_power_event WHERE event_code LIKE 'PE-SCN3-%';
-- SELECT asset_id, voltage, update_time FROM ops_donghuan_power WHERE asset_id = 'BJ-PWR-UPS-001';
-- SELECT asset_id, soh_pct, cycle_count FROM ops_donghuan_battery WHERE asset_id = 'BJ-PWR-UPS-001';


-- ============================================================================
-- 场景 4：磁盘故障场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_storage_disk
-- 数据构造：2 块磁盘 health_status ok → failed → 更换新盘（INSERT 新 serial_number）
-- 预期告警链：磁盘故障告警（disk_health = critical）→ 运维更换新盘 → 状态恢复
-- ============================================================================

-- 4.1 先确认测试磁盘存在（若不存在则先插 ok 记录）
INSERT IGNORE INTO ops_storage_disk
  (asset_id, slot, disk_type, capacity_gb, health_status, serial_number, collect_time,
   create_time, update_time, deleted)
VALUES
  ('SIM-STO-HW-BJ01-02', 'slot07', 'SAS', 7680.0, 'ok', 'DISK-SCN4-BJ-07', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-EMC-SH01-02', 'slot09', 'SSD', 1920.0, 'ok', 'DISK-SCN4-SH-09', NOW(), NOW(), NOW(), 0);

-- 4.2 磁盘故障：health_status ok → failed
UPDATE ops_storage_disk
  SET health_status = 'failed',
      collect_time = DATE_SUB(NOW(), INTERVAL 30 MINUTE),
      update_time = DATE_SUB(NOW(), INTERVAL 30 MINUTE)
WHERE (asset_id = 'SIM-STO-HW-BJ01-02' AND slot = 'slot07')
   OR (asset_id = 'SIM-STO-EMC-SH01-02' AND slot = 'slot09')
AND deleted = 0;

-- 4.3 插入磁盘故障 critical 告警
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
   domain_code, rule_id, metric_code, level, alert_value, threshold,
   status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
   group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ALT-SCN4-DISK-BJ', 'fp-scn4-disk-bj', 'SIM-STO-HW-BJ01-02', '华为 OceanStor-BJ01-B', 'disk', 'slot07',
   'storage', NULL, 'disk_health', 'critical', 'failed', 'ok',
   1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), DATE_SUB(NOW(), INTERVAL 10 MINUTE),
   DATE_SUB(NOW(), INTERVAL 25 MINUTE), DATE_SUB(NOW(), INTERVAL 10 MINUTE), NULL,
   'lisi', 'TKT-SCN4-2026-001',
   'STO-DISK-REPLACE-BJ', NULL, 1,
   DATE_SUB(NOW(), INTERVAL 30 MINUTE), DATE_SUB(NOW(), INTERVAL 10 MINUTE),
   'simdata', 'simdata', 0),
  ('ALT-SCN4-DISK-SH', 'fp-scn4-disk-sh', 'SIM-STO-EMC-SH01-02', 'EMC VMAX-SH01-B', 'disk', 'slot09',
   'storage', NULL, 'disk_health', 'critical', 'failed', 'ok',
   1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), DATE_SUB(NOW(), INTERVAL 8 MINUTE),
   DATE_SUB(NOW(), INTERVAL 28 MINUTE), DATE_SUB(NOW(), INTERVAL 8 MINUTE), NULL,
   'lisi', 'TKT-SCN4-2026-001',
   'STO-DISK-REPLACE-SH', NULL, 1,
   DATE_SUB(NOW(), INTERVAL 30 MINUTE), DATE_SUB(NOW(), INTERVAL 8 MINUTE),
   'simdata', 'simdata', 0);

-- 4.4 运维更换新盘：原 slot 保留，新 serial_number，health_status → ok
UPDATE ops_storage_disk
  SET health_status = 'ok',
      serial_number = CONCAT('DISK-NEW-', SUBSTRING(serial_number, 8), '-', LEFT(MD5(CONCAT(NOW(), serial_number)), 8)),
      collect_time = DATE_SUB(NOW(), INTERVAL 8 MINUTE),
      update_time = DATE_SUB(NOW(), INTERVAL 8 MINUTE)
WHERE (asset_id = 'SIM-STO-HW-BJ01-02' AND slot = 'slot07' AND health_status = 'failed')
   OR (asset_id = 'SIM-STO-EMC-SH01-02' AND slot = 'slot09' AND health_status = 'failed')
AND deleted = 0;

-- 4.5 若上面 UPDATE 没有命中（serial_number 已被 UPDATE 改变导致不再匹配），
--     则用 asset_id + slot + serial_number 不为 'DISK-SCN4-%' 作为 WHERE 条件的补充
--     此处已覆盖，不再重复

-- 4.6 插入告警事件链
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'create', NULL, 0, 'system', CONCAT('场景4-磁盘故障检测：', object_key, ' health_status=failed'), first_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN4-DISK-%' AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'ack', 0, 1, ack_by, '磁盘故障已确认，RMA 中', ack_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN4-DISK-%' AND ack_time IS NOT NULL AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'clear', 1, 2, ack_by, CONCAT('新盘 ', object_key, ' 已上线，重建完成'), clear_time
FROM ops_alert WHERE alert_no LIKE 'ALT-SCN4-DISK-%' AND clear_time IS NOT NULL AND deleted = 0;

-- 场景 4 验证：
-- SELECT asset_id, slot, health_status, serial_number FROM ops_storage_disk
--  WHERE (asset_id = 'SIM-STO-HW-BJ01-02' AND slot = 'slot07') OR (asset_id = 'SIM-STO-EMC-SH01-02' AND slot = 'slot09');


-- ============================================================================
-- 场景 5：数据治理脏数据场景
-- ----------------------------------------------------------------------------
-- 关联表：itop_dg.dg_asset（itop_dg schema，实际在 itop_ops 库中同库别名） / itop_dg.dg_quality_result
-- 数据构造：
--   a) 5 条 duplicate asset_code（UPDATE 把相同 code 改冲突）
--   b) 3 条缺失 management_ip（UPDATE 置 NULL）
--   c) 2 条 status 非法（UPDATE 写 'invalid'）
--   触发 itop_dg.dg_quality_result fail
-- 预期：治理质量检测扫描时发现问题，生成 fail 结果
-- ============================================================================

-- 5.0 确保目标行存在（itop_dg.dg_asset 由 02 文件创建）
--     使用 EXTERNAL_ID 精确命中已存在的资产行

-- 5.1 制造 duplicate asset_code：新增 5 条专用的重复编码资产
--     不改写既有资产（避免破坏 device.cabinet_code → cabinet.asset_code 引用），
--     datacenter_code 留空，避免触发资产层级引用校验。
INSERT IGNORE INTO itop_dg.dg_asset
  (entity_type, external_id, itop_class, asset_code, asset_name, datacenter_code, cabinet_code,
   status, quality_status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('cabinet', 'DUP-CODE-TEST-01', 'Rack', 'DUP-CODE-TEST-01', '重复编码测试机柜-1', NULL, NULL, 'normal', 'unchecked', NOW(), NOW(), 'simdata', 'simdata', 0),
  ('cabinet', 'DUP-CODE-TEST-02', 'Rack', 'DUP-CODE-TEST-01', '重复编码测试机柜-2', NULL, NULL, 'normal', 'unchecked', NOW(), NOW(), 'simdata', 'simdata', 0),
  ('cabinet', 'DUP-CODE-TEST-03', 'Rack', 'DUP-CODE-TEST-01', '重复编码测试机柜-3', NULL, NULL, 'normal', 'unchecked', NOW(), NOW(), 'simdata', 'simdata', 0),
  ('cabinet', 'DUP-CODE-TEST-04', 'Rack', 'DUP-CODE-TEST-01', '重复编码测试机柜-4', NULL, NULL, 'normal', 'unchecked', NOW(), NOW(), 'simdata', 'simdata', 0),
  ('cabinet', 'DUP-CODE-TEST-05', 'Rack', 'DUP-CODE-TEST-01', '重复编码测试机柜-5', NULL, NULL, 'normal', 'unchecked', NOW(), NOW(), 'simdata', 'simdata', 0);

-- 5.2 制造缺失 management_ip：置 NULL
UPDATE itop_dg.dg_asset
  SET management_ip = NULL, update_time = NOW()
WHERE external_id IN ('Switch-BJ-001', 'Switch-SH-001', 'Server-BJ-001')
  AND deleted = 0;

-- 5.3 制造 status 非法值
UPDATE itop_dg.dg_asset
  SET status = 'invalid', update_time = NOW()
WHERE external_id = 'Rack-BJ-003' AND deleted = 0;

UPDATE itop_dg.dg_asset
  SET status = 'invalid', update_time = NOW()
WHERE external_id = 'Switch-BJ-002' AND deleted = 0;

-- 5.4 触发质量检测结果（fail）
INSERT IGNORE INTO itop_dg.dg_quality_result
  (job_id, batch_id, entity_code, total_count, pass_count, fail_count,
   score, issues_json, start_time, end_time, create_time)
SELECT
  id,
  CONCAT('Q-SCN5-', LPAD(id, 3, '0')),
  'device',
  50,
  40,
  10,
  80.00,
  JSON_ARRAY(
    JSON_OBJECT('issue_type','duplicate_asset_code','issue_count',5,'field','asset_code','example','DUP-CODE-TEST-01'),
    JSON_OBJECT('issue_type','missing_management_ip','issue_count',3,'field','management_ip','example_external_id','Switch-BJ-001'),
    JSON_OBJECT('issue_type','invalid_status','issue_count',2,'field','status','example_external_id','Rack-BJ-003')
  ),
  DATE_SUB(NOW(), INTERVAL 2 HOUR),
  DATE_SUB(NOW(), INTERVAL 1 HOUR),
  NOW()
FROM itop_dg.dg_quality_job
WHERE job_code = 'JOB-SCN5-DIRTY' AND deleted = 0
LIMIT 1;

-- 5.4 补充：若 itop_dg.dg_quality_job 中没有对应记录则先 INSERT
INSERT IGNORE INTO itop_dg.dg_quality_job
  (job_code, job_name, entity_code, rule_ids, status, interval_min,
   last_run_at, next_run_at, last_status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('JOB-SCN5-DIRTY', '场景5-脏数据检测任务', 'device',
   JSON_ARRAY('RULE-CODE-DUP', 'RULE-IP-NULL', 'RULE-STATUS-VALID'),
   1, 60, DATE_SUB(NOW(), INTERVAL 2 HOUR), DATE_ADD(NOW(), INTERVAL 60 MINUTE),
   'success', NOW(), NOW(), 'simdata', 'simdata', 0);

-- 5.5 再执行一次 5.4 的 INSERT（因为 job 刚插入，需要有 id）
INSERT IGNORE INTO itop_dg.dg_quality_result
  (job_id, batch_id, entity_code, total_count, pass_count, fail_count,
   score, issues_json, start_time, end_time, create_time)
SELECT
  id,
  'Q-SCN5-001',
  'device',
  50,
  40,
  10,
  80.00,
  JSON_ARRAY(
    JSON_OBJECT('issue_type','duplicate_asset_code','issue_count',5,'field','asset_code','example','DUP-CODE-TEST-01'),
    JSON_OBJECT('issue_type','missing_management_ip','issue_count',3,'field','management_ip','example_external_id','Switch-BJ-001'),
    JSON_OBJECT('issue_type','invalid_status','issue_count',2,'field','status','example_external_id','Rack-BJ-003')
  ),
  DATE_SUB(NOW(), INTERVAL 2 HOUR),
  DATE_SUB(NOW(), INTERVAL 1 HOUR),
  NOW()
FROM itop_dg.dg_quality_job
WHERE job_code = 'JOB-SCN5-DIRTY' AND deleted = 0
LIMIT 1;

-- 场景 5 验证：
-- SELECT asset_code, COUNT(*) FROM itop_dg.dg_asset WHERE asset_code = 'DUP-CODE-TEST-01' AND deleted = 0 GROUP BY asset_code;
-- SELECT external_id, management_ip, status FROM itop_dg.dg_asset WHERE management_ip IS NULL OR status = 'invalid' AND deleted = 0;
-- SELECT * FROM itop_dg.dg_quality_result WHERE batch_id = 'Q-SCN5-001';


-- ============================================================================
-- 场景 6：指标缺失场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_metric_snapshot / ops_alert
-- 数据构造：DELETE 某设备某 metric 近 1 小时全部记录 → 触发 absence 规则告警
-- 预期告警链：absence 规则匹配 → ops_alert(info/warning) → ops_alert_event(create)
-- ============================================================================

-- 6.1 确保 ops_metric_snapshot 有该设备数据（若没有则插入种子行）
INSERT IGNORE INTO ops_metric_snapshot
  (asset_id, metric_code, collect_time, value_num, quality, source_id, task_id, create_time)
VALUES
  ('SIM-SRV-BJ01-099', 'cpu_usage', DATE_SUB(NOW(), INTERVAL 2 HOUR), 45.2, 1.0, NULL, NULL, DATE_SUB(NOW(), INTERVAL 2 HOUR)),
  ('SIM-SRV-BJ01-099', 'memory_usage', DATE_SUB(NOW(), INTERVAL 2 HOUR), 68.5, 1.0, NULL, NULL, DATE_SUB(NOW(), INTERVAL 2 HOUR));

-- 6.2 删除近 1 小时该设备 cpu_usage 的所有记录（构造指标缺失）
DELETE FROM ops_metric_snapshot
WHERE asset_id = 'SIM-SRV-BJ01-099'
  AND metric_code = 'cpu_usage'
  AND collect_time >= DATE_SUB(NOW(), INTERVAL 1 HOUR);

-- 6.3 插入指标缺失告警（absence 类型，info）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
   domain_code, rule_id, metric_code, level, alert_value, threshold,
   status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
   group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
SELECT
  'ALT-SCN6-ABSENCE-01',
  'fp-scn6-absence-srv99',
  'SIM-SRV-BJ01-099',
  '场景6-测试服务器 BJ01-099',
  'device', 'cpu_usage',
  'device',
  r.id,
  'cpu_usage',
  'info',
  'absence', 'present',
  0,  -- 未确认
  DATE_SUB(NOW(), INTERVAL 1 HOUR),
  NOW(),
  NULL, NULL, NULL, NULL, NULL,
  'ABSENCE-SRV99-CPU', NULL, 1,
  DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(),
  'simdata', 'simdata', 0
FROM ops_alert_rule r
WHERE r.rule_code = 'SIM-RULE-NET-ABS-I' AND r.deleted = 0
LIMIT 1;

-- 6.4 插入告警事件
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'create', NULL, 0, 'system', '场景6-指标缺失：SIM-SRV-BJ01-099 cpu_usage 近 1 小时无采集', first_time
FROM ops_alert WHERE alert_no = 'ALT-SCN6-ABSENCE-01' AND deleted = 0;

-- 6.5 补充删除 memory_usage 的记录（可选双指标缺失）
DELETE FROM ops_metric_snapshot
WHERE asset_id = 'SIM-SRV-BJ01-099'
  AND metric_code = 'memory_usage'
  AND collect_time >= DATE_SUB(NOW(), INTERVAL 1 HOUR);

-- 场景 6 验证：
-- SELECT asset_id, metric_code, COUNT(*) AS cnt FROM ops_metric_snapshot
--  WHERE asset_id = 'SIM-SRV-BJ01-099' AND collect_time >= DATE_SUB(NOW(), INTERVAL 1 HOUR) GROUP BY metric_code;
-- SELECT * FROM ops_alert WHERE alert_no = 'ALT-SCN6-ABSENCE-01';


-- ============================================================================
-- 场景 7：控制回退场景
-- ----------------------------------------------------------------------------
-- 关联表：ops_power_control / ops_power_event
-- 数据构造：
--   a) 先构造一条 execute_status='failed' 的控制（off outlet）
--   b) 自动 rolled_back：INSERT 一条 execute_status='rolled_back' 的关联控制
--   c) ops_power_event 记录 rollback 事件
-- 预期：回退链完整可追踪（request_id 关联 / parent_event_code 关联）
-- ============================================================================

-- 7.1 先确保 outlet target_code 对应资产存在
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('PDU-SCN7-023', 'PDU-SCN7-023', '场景7-测试 PDU', 'power', NULL, 'power', 'DC-BJ01', 'BJ-CAB-023', 'active', NOW(), NOW(), NOW(), 0);

-- 7.2 主控制：关闭插座（执行失败）
INSERT IGNORE INTO ops_power_control
  (request_id, action, target_type, target_key, asset_id, reason, applicant, approver, approval_status, execute_status, dry_run, before_state, after_state, result_message, approve_time, execute_time, create_time, update_time, deleted, risk_level)
VALUES
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SCN7-023-OUT-05', 'PDU-SCN7-023', '场景7-回退测试：先执行失败的关闭操作', 'wangwu', 'zhangsan', 'approved', 'failed', 0, 'on', 'on', '执行失败：影响面预检未通过——该 PDU 下挂有关键业务负载，自动触发回退', DATE_SUB(NOW(), INTERVAL 28 MINUTE), DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NOW(), 0, 'major');

-- 7.3 回退控制：rolled_back（自动回退动作记录）
INSERT IGNORE INTO ops_power_control
  (request_id, action, target_type, target_key, asset_id, reason, applicant, approver, approval_status, execute_status, dry_run, before_state, after_state, result_message, approve_time, execute_time, create_time, update_time, deleted, risk_level)
VALUES
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-SCN7-023-OUT-05', 'PDU-SCN7-023', '场景7-自动回退：主控制执行失败，系统自动回滚保持原状态', 'system', 'zhangsan', 'approved', 'rolled_back', 0, 'on', 'on', '主控制失败后的自动回退，插座保持 on 状态，无实际变更', NULL, DATE_SUB(NOW(), INTERVAL 24 MINUTE), NOW(), NOW(), 0, 'major');

-- 7.4 ops_power_event 记录回退事件链
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-SCN7-CONTROL', 'control', 'critical', 'BJ-CT-PDU-A02-03-01', 'BJ-CT-PDU-A02-03-01-P', 'BJ-PWR-PDU-023', DATE_SUB(NOW(), INTERVAL 25 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 25 MINUTE), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('场景7-主控制执行失败事件', ' | ', JSON_OBJECT('action','off','target','PDU-SCN7-023-OUT-05','result','failed','error_code','PRECHECK_FAIL'))),
  ('PE-SCN7-ROLLBACK', 'control', 'warning', 'BJ-CT-PDU-A02-03-01', 'BJ-CT-PDU-A02-03-01-P', 'BJ-PWR-PDU-023', DATE_SUB(NOW(), INTERVAL 24 MINUTE), DATE_ADD(DATE_SUB(NOW(), INTERVAL 24 MINUTE), INTERVAL 1 SECOND), 'system', NOW(), NOW(), 0, CONCAT('场景7-自动回退事件', ' | ', JSON_OBJECT('action','rollback','trigger','main_control_failed','rollback_type','auto','original_state','on')));

-- 场景 7 验证：
-- SELECT request_id, action, execute_status, result_message FROM ops_power_control WHERE target_code = 'PDU-SCN7-023-OUT-05';
-- SELECT event_code, event_type, event_level, parent_event_code FROM ops_power_event WHERE event_code LIKE 'PE-SCN7-%';


-- ============================================================================
-- PART 8. 场景总览验证
-- ============================================================================
SELECT '==== 场景 1 温度跃变 ====' AS info;
SELECT asset_id, value_num FROM ops_donghuan_point WHERE point_code IN (
  SELECT CONCAT(asset_id, '-TEMP') FROM ops_donghuan_power
  WHERE circuit_code IN ('BJ-CT-BR-03-A','BJ-CT-BR-05-A','BJ-CT-BR-07-A'));

SELECT '==== 场景 2 链路闪断 ====' AS info;
SELECT link_key, status, update_time FROM ops_network_link WHERE link_key LIKE 'fp-scn2-%';

SELECT '==== 场景 3 UPS 切换事件 ====' AS info;
SELECT event_no, event_type, event_level FROM ops_power_event WHERE event_no LIKE 'PE-SCN3-%';

SELECT '==== 场景 4 磁盘故障 ====' AS info;
SELECT asset_id, slot, health_status FROM ops_storage_disk
WHERE (asset_id='SIM-STO-HW-BJ01-02' AND slot='slot07') OR (asset_id='SIM-STO-EMC-SH01-02' AND slot='slot09');

SELECT '==== 场景 5 脏数据 ====' AS info;
SELECT 'duplicate count' AS metric, COUNT(*) AS cnt FROM itop_dg.dg_asset WHERE asset_code='DUP-CODE-TEST-01' AND deleted=0
UNION ALL
SELECT 'null mgmt_ip', COUNT(*) FROM itop_dg.dg_asset WHERE management_ip IS NULL AND external_id IN ('Switch-BJ-001','Switch-SH-001','Server-BJ-001') AND deleted=0
UNION ALL
SELECT 'invalid status', COUNT(*) FROM itop_dg.dg_asset WHERE status='invalid' AND deleted=0;

SELECT '==== 场景 6 指标缺失 ====' AS info;
SELECT COUNT(*) AS snapshot_count FROM ops_metric_snapshot
WHERE asset_id='SIM-SRV-BJ01-099' AND collect_time >= DATE_SUB(NOW(), INTERVAL 1 HOUR);

SELECT '==== 场景 7 控制回退 ====' AS info;
SELECT action, execute_status, COUNT(*) AS cnt FROM ops_power_control WHERE target_key='PDU-SCN7-023-OUT-05' GROUP BY action, execute_status;
