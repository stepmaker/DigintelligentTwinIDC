-- ============================================================================
-- 06-power-events-control.sql
-- 电源事件与控制申请/执行仿真数据
-- 目标库：itop_ops
-- 依赖：05-power-foundation.sql（已建 ops_donghuan_power / ops_donghuan_battery / ops_donghuan_point）
-- 规模：
--   ops_power_event     50 条（7 种 event_type，4 种 event_level，近 7 天）
--   ops_power_control   30 条（on/off/reset × outlet/breaker/ups，dry_run 与正式执行）
-- 约定：INSERT IGNORE 幂等；DATETIME 用 DATE_SUB/NOW()；event_time < recv_time
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- PART 0. 表结构（若不存在则创建）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_power_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_code VARCHAR(64) NOT NULL COMMENT '事件唯一编码',
  event_type VARCHAR(32) NOT NULL COMMENT 'switch/protect/recover/transfer/lightning/control/startup',
  event_level VARCHAR(16) NOT NULL COMMENT 'critical/major/warning/info',
  circuit_code VARCHAR(64) NULL COMMENT '关联回路编码',
  asset_id VARCHAR(128) NULL COMMENT '关联电源资产 ID',
  event_time DATETIME NOT NULL COMMENT '设备端事件产生时间',
  recv_time DATETIME NOT NULL COMMENT '网关接收时间（通常晚 0.5-5 秒）',
  event_source VARCHAR(32) NOT NULL DEFAULT 'gateway' COMMENT 'gateway/manual/system',
  event_detail JSON NULL COMMENT '事件细节 JSON',
  parent_event_code VARCHAR(64) NULL COMMENT '前序关联事件编码',
  alert_event_id BIGINT UNSIGNED NULL COMMENT '关联 ops_alert_event.id',
  remark VARCHAR(255) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_event_code (event_code, deleted),
  KEY idx_circuit (circuit_code),
  KEY idx_asset (asset_id),
  KEY idx_type (event_type),
  KEY idx_time (event_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='电源事件日志';


CREATE TABLE IF NOT EXISTS ops_power_control (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL COMMENT '控制申请 UUID',
  action VARCHAR(16) NOT NULL COMMENT 'on/off/reset',
  target_type VARCHAR(16) NOT NULL COMMENT 'outlet/breaker/ups',
  target_code VARCHAR(64) NOT NULL COMMENT '目标编码（插座/断路器/UPS）',
  target_asset_id VARCHAR(128) NULL COMMENT '目标电源资产 ID',
  reason VARCHAR(255) NOT NULL COMMENT '控制原因（中文）',
  applicant VARCHAR(64) NOT NULL COMMENT '申请人',
  approver VARCHAR(64) NULL COMMENT '审批人',
  approval_status VARCHAR(16) NOT NULL COMMENT 'pending/approved/rejected',
  execute_status VARCHAR(16) NOT NULL COMMENT 'pending/running/success/failed/rolled_back',
  dry_run TINYINT NOT NULL DEFAULT 1 COMMENT '1=预执行(模拟) 0=正式执行',
  before_state VARCHAR(16) NULL COMMENT '执行前状态 on/off',
  after_state VARCHAR(16) NULL COMMENT '执行后状态 on/off',
  result_message VARCHAR(512) NULL COMMENT '执行结果说明',
  error_code VARCHAR(32) NULL COMMENT '失败/拒绝原因码',
  request_time DATETIME NOT NULL,
  approval_time DATETIME NULL,
  execute_time DATETIME NULL,
  finish_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_request_id (request_id, deleted),
  KEY idx_target (target_code),
  KEY idx_status (execute_status),
  KEY idx_applicant (applicant),
  KEY idx_time (request_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='电源控制申请与执行记录';


-- ============================================================================
-- PART 1. ops_power_event（50 条）
--         时间分布：近 7 天，event_time 早于 recv_time 0.5-5 秒
--         event_type：switch 12 / protect 8 / recover 10 / transfer 8 / lightning 3 / control 6 / startup 3
--         event_level：critical 10% / major 25% / warning 35% / info 30%
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1.1 市电切换 switch（12 条，多为 critical/major）
--     典型：BJ-CT-AC-A01 / SH-CT-AC-A01 / SZ-CT-AC-A01 / GZ-CT-AC-A01 各 3 条
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-SW-BJ-001', 'switch', 'critical', 'BJ-CT-AC-A01', 'BJ-CT-AC-A01-P', 'BJ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('北京一号机房 A 路市电掉电，UPS 转电池', ' | ', JSON_OBJECT('from_source','grid','to_source','battery','voltage_from',380.0,'voltage_to',0.0,'transfer_ms',12))),
  ('PE-SW-BJ-002', 'switch', 'major', 'BJ-CT-AC-A01', 'BJ-CT-AC-A01-P', 'BJ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('北京一号机房 A 路市电恢复，UPS 旁路', ' | ', JSON_OBJECT('from_source','battery','to_source','grid','voltage_from',375.0,'voltage_to',380.2,'transfer_ms',8))),
  ('PE-SW-BJ-003', 'switch', 'warning', 'BJ-CT-AC-B01', 'BJ-CT-AC-B01-P', 'BJ-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('北京一号机房 B 路短时切换备用发电机', ' | ', JSON_OBJECT('from_source','grid','to_source','generator','voltage_from',380.0,'voltage_to',378.5))),
  ('PE-SW-SH-001', 'switch', 'critical', 'SH-CT-AC-A01', 'SH-CT-AC-A01-P', 'SH-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 4 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海一号机房 A 路市电掉电', ' | ', JSON_OBJECT('from_source','grid','to_source','battery','transfer_ms',15))),
  ('PE-SW-SH-002', 'switch', 'major', 'SH-CT-AC-A01', 'SH-CT-AC-A01-P', 'SH-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海一号机房 A 路市电恢复', ' | ', JSON_OBJECT('from_source','battery','to_source','grid'))),
  ('PE-SW-SH-003', 'switch', 'warning', 'SH-CT-AC-B01', 'SH-CT-AC-B01-P', 'SH-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海一号机房 B 路电压波动短时切换', ' | ', JSON_OBJECT('from_source','grid','to_source','battery'))),
  ('PE-SW-SZ-001', 'switch', 'critical', 'SZ-CT-AC-A01', 'SZ-CT-AC-A01-P', 'SZ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 7 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 7 DAY), INTERVAL 5 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳一号机房 A 路市电掉电（电缆故障）', ' | ', JSON_OBJECT('from_source','grid','to_source','battery','transfer_ms',18))),
  ('PE-SW-SZ-002', 'switch', 'major', 'SZ-CT-AC-A01', 'SZ-CT-AC-A01-P', 'SZ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 7 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 7 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳一号机房 A 路抢修后恢复', ' | ', JSON_OBJECT('from_source','battery','to_source','grid'))),
  ('PE-SW-SZ-003', 'switch', 'info', 'SZ-CT-AC-B01', 'SZ-CT-AC-B01-P', 'SZ-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 12 HOUR), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳一号机房 B 路计划性切换', ' | ', JSON_OBJECT('transfer_reason','planned_maintenance'))),
  ('PE-SW-GZ-001', 'switch', 'major', 'GZ-CT-AC-A01', 'GZ-CT-AC-A01-P', 'GZ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 48 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 48 HOUR), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('广州一号机房 A 路市电告警切换', ' | ', JSON_OBJECT('from_source','grid','to_source','battery'))),
  ('PE-SW-GZ-002', 'switch', 'info', 'GZ-CT-AC-A01', 'GZ-CT-AC-A01-P', 'GZ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 47 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 47 HOUR), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('广州一号机房 A 路恢复', ' | ', JSON_OBJECT('from_source','battery','to_source','grid'))),
  ('PE-SW-GZ-003', 'switch', 'warning', 'GZ-CT-AC-B01', 'GZ-CT-AC-B01-P', 'GZ-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 8 HOUR), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('广州一号机房 B 路瞬断切换', ' | ', JSON_OBJECT('from_source','grid','to_source','battery')));


-- ---------------------------------------------------------------------------
-- 1.2 UPS 保护 protect（8 条，多为 warning）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-PT-BJ-001', 'protect', 'major', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-001 电池低电压保护（跟随市电掉电）', ' | ', JSON_OBJECT('protect_type','low_battery','battery_level_pct',15.0,'load_kw',38.5))),
  ('PE-PT-BJ-002', 'protect', 'warning', 'BJ-CT-UPS-A01-02', 'BJ-CT-UPS-A01-02-P', 'BJ-PWR-UPS-002', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-002 短时过载保护（已自动降载）', ' | ', JSON_OBJECT('protect_type','overload','load_rate_pct',105.2))),
  ('PE-PT-SH-001', 'protect', 'major', 'SH-CT-UPS-A01-01', 'SH-CT-UPS-A01-01-P', 'SH-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 4 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海 UPS-001 电池低压保护', ' | ', JSON_OBJECT('protect_type','low_battery','battery_level_pct',12.5))),
  ('PE-PT-SZ-001', 'protect', 'critical', 'SZ-CT-UPS-A01-01', 'SZ-CT-UPS-A01-01-P', 'SZ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 7 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 7 DAY), INTERVAL 5 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳 UPS-001 电池耗尽触发紧急下电', ' | ', JSON_OBJECT('protect_type','low_battery','battery_level_pct',8.0,'action','shutdown'))),
  ('PE-PT-SZ-002', 'protect', 'warning', 'SZ-CT-UPS-B01-02', 'SZ-CT-UPS-B01-02-P', 'SZ-PWR-UPS-014', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-014 散热风扇故障保护', ' | ', JSON_OBJECT('protect_type','fan_fault','component','fan-02'))),
  ('PE-PT-GZ-001', 'protect', 'warning', 'GZ-CT-UPS-A01-03', 'GZ-CT-UPS-A01-03-P', 'GZ-PWR-UPS-027', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-027 内部温度过高保护', ' | ', JSON_OBJECT('protect_type','temperature_high','temp_c',58.3))),
  ('PE-PT-GZ-002', 'protect', 'major', 'GZ-CT-UPS-A02-01', 'GZ-CT-UPS-A02-01-P', 'GZ-PWR-UPS-028', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-028 输出短路保护动作', ' | ', JSON_OBJECT('protect_type','output_short','trip_current_a',450))),
  ('PE-PT-BJ-003', 'protect', 'info', 'BJ-CT-UPS-B01-03', 'BJ-CT-UPS-B01-03-P', 'BJ-PWR-UPS-018', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-018 EEPROM 校验异常自动恢复', ' | ', JSON_OBJECT('protect_type','eeprom_parity','recovered',TRUE)));


-- ---------------------------------------------------------------------------
-- 1.3 恢复 recover（10 条，多为 info）
--     典型：市电恢复 → UPS 旁路 → 电池充电
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-RC-BJ-001', 'recover', 'info', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-001 切回市电旁路并开始充电', ' | ', JSON_OBJECT('recover_type','bypass','battery_start_charge',TRUE,'charge_rate_kw',12.5))),
  ('PE-RC-BJ-002', 'recover', 'warning', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-001 电池充满电', ' | ', JSON_OBJECT('recover_type','battery_full','battery_level_pct',100.0,'charge_duration_min',240))),
  ('PE-RC-SH-001', 'recover', 'info', 'SH-CT-UPS-A01-01', 'SH-CT-UPS-A01-01-P', 'SH-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海 UPS-001 旁路恢复', ' | ', JSON_OBJECT('recover_type','bypass'))),
  ('PE-RC-SH-002', 'recover', 'info', 'SH-CT-UPS-A01-01', 'SH-CT-UPS-A01-01-P', 'SH-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海 UPS-001 电池充满', ' | ', JSON_OBJECT('recover_type','battery_full','charge_duration_min',180))),
  ('PE-RC-SZ-001', 'recover', 'major', 'SZ-CT-UPS-A01-01', 'SZ-CT-UPS-A01-01-P', 'SZ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳 UPS-001 重启后恢复市电供电', ' | ', JSON_OBJECT('recover_type','bypass_and_reboot','reason','shutdown_recovery'))),
  ('PE-RC-SZ-002', 'recover', 'warning', 'SZ-CT-UPS-B01-02', 'SZ-CT-UPS-B01-02-P', 'SZ-PWR-UPS-014', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-014 风扇恢复正常', ' | ', JSON_OBJECT('recover_type','fan_norm'))),
  ('PE-RC-GZ-001', 'recover', 'info', 'GZ-CT-UPS-A01-03', 'GZ-CT-UPS-A01-03-P', 'GZ-PWR-UPS-027', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-027 温度恢复正常', ' | ', JSON_OBJECT('recover_type','temp_norm','temp_c',42.1))),
  ('PE-RC-GZ-002', 'recover', 'major', 'GZ-CT-UPS-A02-01', 'GZ-CT-UPS-A02-01-P', 'GZ-PWR-UPS-028', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-028 输出短路解除自动重合闸', ' | ', JSON_OBJECT('recover_type','short_clear'))),
  ('PE-RC-BJ-003', 'recover', 'info', 'BJ-CT-AC-B01', 'BJ-CT-AC-B01-P', 'BJ-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('北京 B 路市电恢复正常', ' | ', JSON_OBJECT('recover_type','grid_norm'))),
  ('PE-RC-SH-003', 'recover', 'info', 'SH-CT-AC-B01', 'SH-CT-AC-B01-P', 'SH-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海 B 路市电恢复正常', ' | ', JSON_OBJECT('recover_type','grid_norm')));


-- ---------------------------------------------------------------------------
-- 1.4 电池转市电 transfer（8 条，多为 warning/info）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-TR-BJ-001', 'transfer', 'info', 'BJ-CT-UPS-A01-01', 'BJ-CT-UPS-A01-01-P', 'BJ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-001 从电池模式转回在线模式', ' | ', JSON_OBJECT('from_mode','battery','to_mode','online','transfer_ms',6,'grid_quality','ok'))),
  ('PE-TR-BJ-002', 'transfer', 'warning', 'BJ-CT-UPS-A01-02', 'BJ-CT-UPS-A01-02-P', 'BJ-PWR-UPS-002', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-002 因市电电压偏高转 ECO 模式', ' | ', JSON_OBJECT('from_mode','online','to_mode','ecom','reason','grid_voltage_high'))),
  ('PE-TR-SH-001', 'transfer', 'info', 'SH-CT-UPS-A01-01', 'SH-CT-UPS-A01-01-P', 'SH-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海 UPS-001 从电池转回在线', ' | ', JSON_OBJECT('from_mode','battery','to_mode','online','transfer_ms',7))),
  ('PE-TR-SZ-001', 'transfer', 'info', 'SZ-CT-UPS-A01-01', 'SZ-CT-UPS-A01-01-P', 'SZ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳 UPS-001 抢修后人工恢复在线模式', ' | ', JSON_OBJECT('from_mode','battery','to_mode','online','recovery','manual'))),
  ('PE-TR-SZ-002', 'transfer', 'warning', 'SZ-CT-UPS-B02-03', 'SZ-CT-UPS-B02-03-P', 'SZ-PWR-UPS-024', DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 18 HOUR), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-024 因市电骤降转电池模式', ' | ', JSON_OBJECT('from_mode','online','to_mode','battery','reason','grid_sag','sag_v',365))),
  ('PE-TR-GZ-001', 'transfer', 'info', 'GZ-CT-UPS-A01-03', 'GZ-CT-UPS-A01-03-P', 'GZ-PWR-UPS-027', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-027 市电恢复质量后转回在线', ' | ', JSON_OBJECT('from_mode','ecom','to_mode','online','reason','grid_quality_ok'))),
  ('PE-TR-GZ-002', 'transfer', 'major', 'GZ-CT-UPS-B02-02', 'GZ-CT-UPS-B02-02-P', 'GZ-PWR-UPS-041', DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 12 HOUR), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-041 模块故障转旁路模式（需现场处理）', ' | ', JSON_OBJECT('from_mode','online','to_mode','bypass','reason','ups_module_fault'))),
  ('PE-TR-BJ-003', 'transfer', 'info', 'BJ-CT-UPS-B02-01', 'BJ-CT-UPS-B02-01-P', 'BJ-PWR-UPS-016', DATE_SUB(NOW(), INTERVAL 6 HOUR), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 HOUR), INTERVAL 1 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-016 旁路检修结束恢复在线', ' | ', JSON_OBJECT('from_mode','bypass','to_mode','online','reason','manual_close')));


-- ---------------------------------------------------------------------------
-- 1.5 雷击 lightning（3 条，关联 SPD 回路）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-LT-BJ-001', 'lightning', 'major', 'BJ-CT-AC-A01', 'BJ-CT-AC-A01-P', 'BJ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 5 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('北京强雷雨，A 路 SPD 动作泄放 28.5kA 浪涌', ' | ', JSON_OBJECT('spd_trip','SPD-A-01','surge_ka',28.5,'response_us',25))),
  ('PE-LT-SH-001', 'lightning', 'warning', 'SH-CT-AC-B01', 'SH-CT-AC-B01-P', 'SH-PWR-AC-002', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('上海雷暴，B 路 SPD 轻度动作', ' | ', JSON_OBJECT('spd_trip','SPD-B-02','surge_ka',15.2))),
  ('PE-LT-GZ-001', 'lightning', 'critical', 'GZ-CT-AC-A01', 'GZ-CT-AC-A01-P', 'GZ-PWR-AC-001', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 5 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('广州雷击造成 SPD 失效，需要更换，伴随市电骤降', ' | ', JSON_OBJECT('spd_failed','SPD-A-01','reason','over_voltage','max_voltage_v',1250,'replace_needed',TRUE)));


-- ---------------------------------------------------------------------------
-- 1.6 控制回执 control（6 条，与 ops_power_control 关联）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-CT-BJ-001', 'control', 'info', 'BJ-CT-PDU-A01-01-01', 'BJ-CT-PDU-A01-01-01-P', 'BJ-PWR-PDU-001', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 1 SECOND), 'manual', NOW(), NOW(), 0, CONCAT('手动关闭 PDU-001 插座 03（设备下线检修）', ' | ', JSON_OBJECT('request_id','CTRL-REQ-001','action','off','target','outlet-03','result','success'))),
  ('PE-CT-BJ-002', 'control', 'warning', 'BJ-CT-BR-03-A', 'BJ-CT-BR-03-A-P', 'BJ-PWR-BRANCH-005', DATE_SUB(NOW(), INTERVAL 3 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 2 SECOND), 'system', NOW(), NOW(), 0, CONCAT('系统自动重置机柜 03 分支断路器', ' | ', JSON_OBJECT('request_id','CTRL-REQ-002','action','reset','target','breaker-BJ03-A','reason','auto_reconnect'))),
  ('PE-CT-SH-001', 'control', 'info', 'SH-CT-UPS-A01-02', 'SH-CT-UPS-A01-02-P', 'SH-PWR-UPS-002', DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 1 SECOND), 'manual', NOW(), NOW(), 0, CONCAT('手动重启 UPS-002（故障恢复）', ' | ', JSON_OBJECT('request_id','CTRL-REQ-003','action','reset','target','UPS-SH-002','reason','故障恢复重启'))),
  ('PE-CT-SZ-001', 'control', 'major', 'SZ-CT-UPS-A01-01', 'SZ-CT-UPS-A01-01-P', 'SZ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 3 SECOND), 'system', NOW(), NOW(), 0, CONCAT('系统紧急下电（电池耗尽保护）', ' | ', JSON_OBJECT('request_id','CTRL-REQ-004','action','off','target','UPS-SZ-001','reason','auto_shutdown','trigger','battery_depleted'))),
  ('PE-CT-GZ-001', 'control', 'info', 'GZ-CT-PDU-B02-02-01', 'GZ-CT-PDU-B02-02-01-P', 'GZ-PWR-PDU-056', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 1 SECOND), 'manual', NOW(), NOW(), 0, CONCAT('新设备上架，开启插座 07', ' | ', JSON_OBJECT('request_id','CTRL-REQ-005','action','on','target','outlet-07','reason','新设备上架'))),
  ('PE-CT-GZ-002', 'control', 'warning', 'GZ-CT-UPS-A02-01', 'GZ-CT-UPS-A02-01-P', 'GZ-PWR-UPS-028', DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 2 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-028 短路保护后手动复位', ' | ', JSON_OBJECT('request_id','CTRL-REQ-006','action','reset','target','UPS-GZ-028','result','success','duration_ms',8200)));


-- ---------------------------------------------------------------------------
-- 1.7 启动 startup（3 条，UPS 自诊断 / 自启动）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_power_event
  (event_no, event_type, event_level, circuit_code, point_code, asset_id, event_time, recv_time, source, create_time, update_time, deleted, content)
VALUES
  ('PE-ST-BJ-001', 'startup', 'info', 'BJ-CT-UPS-A01-03', 'BJ-CT-UPS-A01-03-P', 'BJ-PWR-UPS-003', DATE_SUB(NOW(), INTERVAL 7 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 7 DAY), INTERVAL 3 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-003 自启动通过（周期性自检）', ' | ', JSON_OBJECT('diagnostic_ok',TRUE,'self_test_sec',45,'battery_test_v',398.5))),
  ('PE-ST-SH-001', 'startup', 'warning', 'SH-CT-UPS-B01-01', 'SH-CT-UPS-B01-01-P', 'SH-PWR-UPS-010', DATE_SUB(NOW(), INTERVAL 4 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 5 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('UPS-010 启动自诊断发现电池电压偏低', ' | ', JSON_OBJECT('diagnostic_ok',FALSE,'battery_test_v',372.1,'need_repair',TRUE))),
  ('PE-ST-SZ-001', 'startup', 'major', 'SZ-CT-UPS-A01-01', 'SZ-CT-UPS-A01-01-P', 'SZ-PWR-UPS-001', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_ADD(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 6 SECOND), 'gateway', NOW(), NOW(), 0, CONCAT('深圳 UPS-001 人工重启自启动记录', ' | ', JSON_OBJECT('diagnostic_ok',TRUE,'reason','manual_reboot','boot_duration_sec',112)));


-- ============================================================================
-- PART 2. ops_power_control（30 条）
--         action：on 6 / off 18 / reset 6
--         target_type：outlet 18 / breaker 9 / ups 3
--         dry_run：1=预执行 70% / 0=正式 30%
--         approval_status：pending 15% / approved 50% / rejected 5%  / 执行类还需关联 execute_status
-- ============================================================================

-- 2.1 正式执行（dry_run=0）12 条 —— 含 success/failed/rolled_back
INSERT IGNORE INTO ops_power_control
  (request_id, action, target_type, target_key, asset_id, reason, applicant, approver, approval_status, execute_status, dry_run, before_state, after_state, result_message, approve_time, execute_time, create_time, update_time, deleted, risk_level)
VALUES
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-BJ-001-OUT-03', 'BJ-PWR-PDU-001', '设备下线检修', 'wangwu', 'zhangsan', 'approved', 'success', 0, 'on', 'off', '插座 03 成功断电，电流归零', DATE_SUB(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 10 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 15 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'breaker', 'BRK-BJ-03-A', 'BJ-PWR-BRANCH-005', '机柜分支断路器临时关闭', 'lisi', 'zhangsan', 'approved', 'success', 0, 'on', 'off', '分支断路器 BR-03-A 已跳闸', DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 5 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 8 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-SH-002', 'SH-PWR-UPS-002', '故障恢复重启', 'wangwu', 'zhangsan', 'approved', 'success', 0, 'on', 'on', 'UPS 冷复位完成，输出恢复稳定', DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 15 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 20 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-GZ-056-OUT-07', 'GZ-PWR-PDU-056', '新设备上架接电', 'lisi', 'wangwu', 'approved', 'success', 0, 'off', 'on', '插座 07 上电成功，电流 2.3A', DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 3 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 5 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-GZ-028', 'GZ-PWR-UPS-028', '短路保护后手动复位', 'wangwu', 'zhangsan', 'approved', 'success', 0, 'off', 'on', '短路故障清除，UPS 恢复在线输出', DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 20 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 25 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-BJ-014-OUT-02', 'BJ-PWR-PDU-014', '服务器临时关闭（内存泄漏处理）', 'lisi', 'wangwu', 'approved', 'success', 0, 'on', 'off', '服务器 BJ-SRV-023 已安全下电', DATE_SUB(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 10 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 6 DAY), INTERVAL 12 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-SH-033-OUT-15', 'SH-PWR-PDU-033', '测试服务器上电', 'wangwu', 'lisi', 'approved', 'success', 0, 'off', 'on', '测试服务器 SH-SRV-045 上电成功', DATE_SUB(DATE_SUB(NOW(), INTERVAL 8 HOUR), INTERVAL 2 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 8 HOUR), INTERVAL 3 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'breaker', 'BRK-BJ-04-B', 'BJ-PWR-BRANCH-008', '机柜 04-B 断路器检修', 'lisi', 'zhangsan', 'approved', 'failed', 0, 'on', 'on', '影响面预检未通过：该回路下挂有 12 台生产服务器', DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 5 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 7 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-BJ-006', 'BJ-PWR-UPS-006', 'UPS 周期性重启（夜间窗口）', 'wangwu', 'zhangsan', 'approved', 'failed', 0, 'on', 'on', '目标设备离线，Modbus 无响应', DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 10 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 12 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SZ-024-OUT-08', 'SZ-PWR-PDU-024', 'UPS 电池耗尽自动下电', 'system', 'zhangsan', 'approved', 'failed', 0, 'on', 'on', '执行冲突：另一控制并发操作同一插座', DATE_SUB(NOW(), INTERVAL 6 DAY), DATE_SUB(NOW(), INTERVAL 6 DAY), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'breaker', 'BRK-GZ-02-A', 'GZ-PWR-BRANCH-002', '分支断路器重新合闸', 'lisi', 'wangwu', 'approved', 'failed', 0, 'off', 'off', '合闸失败：下游存在短路电流 52A，已拒动', DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 3 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 4 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-BJ-023-OUT-05', 'BJ-PWR-PDU-023', '空调故障临时下电 CPU 密集型节点', 'wangwu', 'zhangsan', 'approved', 'rolled_back', 0, 'on', 'on', '执行后 2 分钟温度恢复正常，自动回滚保持在线', DATE_SUB(DATE_SUB(NOW(), INTERVAL 12 HOUR), INTERVAL 5 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 12 HOUR), INTERVAL 8 MINUTE), NOW(), NOW(), 0, 'major');


-- 2.2 预执行（dry_run=1）18 条 —— 模拟运行，多为 pending/running/success
INSERT IGNORE INTO ops_power_control
  (request_id, action, target_type, target_key, asset_id, reason, applicant, approver, approval_status, execute_status, dry_run, before_state, after_state, result_message, approve_time, execute_time, create_time, update_time, deleted, risk_level)
VALUES
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-BJ-002-OUT-12', 'BJ-PWR-PDU-002', '插座临时关闭(预演)', 'wangwu', 'zhangsan', 'approved', 'success', 1, 'on', 'off', '【预执行】模拟关闭成功，影响面 1 台服务器', DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 5 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 DAY), INTERVAL 7 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SH-037-OUT-01', 'SH-PWR-PDU-037', '机柜 037 全机柜下电预演', 'lisi', 'zhangsan', 'approved', 'success', 1, 'on', 'off', '【预执行】全机柜 16 个插座，下电耗时预估 8s', DATE_SUB(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 10 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 4 DAY), INTERVAL 12 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'breaker', 'BRK-SH-03-B', 'SH-PWR-BRANCH-003', '分支断路器关闭预演', 'wangwu', 'lisi', 'approved', 'success', 1, 'on', 'off', '【预执行】无生产影响，可安全执行', DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 3 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 3 DAY), INTERVAL 4 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-SH-010', 'SH-PWR-UPS-010', 'UPS 重启预演（窗口评估）', 'lisi', 'zhangsan', 'approved', 'success', 1, 'on', 'on', '【预执行】重启时长约 60s，负载转移 120s', DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 15 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 18 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-SZ-072-OUT-22', 'SZ-PWR-PDU-072', '新节点接电预评估', 'wangwu', 'lisi', 'approved', 'success', 1, 'off', 'on', '【预执行】插座空闲，可直接开启', DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 2 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 3 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SZ-064-OUT-09', 'SZ-PWR-PDU-064', '故障设备隔离预演', 'lisi', 'zhangsan', 'approved', 'success', 1, 'on', 'off', '【预执行】隔离无影响，链路已切换', DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 4 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 5 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-GZ-108-OUT-18', 'GZ-PWR-PDU-108', '机柜 GZ-108 下电窗口申请', 'wangwu', NULL, 'pending', 'pending', 1, 'on', NULL, '等待审批中', NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-GZ-014', 'GZ-PWR-UPS-014', 'UPS 固件升级前重启', 'lisi', NULL, 'pending', 'pending', 1, 'on', NULL, '等待审批中', NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'breaker', 'BRK-GZ-10-A', 'GZ-PWR-BRANCH-010', '分支 A 负载排查', 'wangwu', NULL, 'pending', 'pending', 1, 'on', NULL, '等待审批中', NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-BJ-048-OUT-24', 'BJ-PWR-PDU-048', '批量设备上电', 'system', NULL, 'pending', 'running', 1, 'off', NULL, '【预执行】批量执行中，已完成 6/24', NULL, DATE_SUB(NOW(), INTERVAL 20 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'breaker', 'BRK-BJ-07-B', 'BJ-PWR-BRANCH-007', '断路器自动重合闸', 'system', 'zhangsan', 'approved', 'running', 1, 'off', NULL, '【预执行】重合闸计时中，剩余 35s', NULL, DATE_SUB(NOW(), INTERVAL 10 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-BJ-096-OUT-01', 'BJ-PWR-PDU-096', '误操作：生产机柜下电预演', 'lisi', 'zhangsan', 'rejected', 'failed', 1, 'on', 'on', '审批驳回：属于生产核心柜，禁止预执行下电', DATE_SUB(DATE_SUB(NOW(), INTERVAL 2 DAY), INTERVAL 1 MINUTE), NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SH-020-OUT-07', 'SH-PWR-PDU-020', '机柜 SH-020 局部下电', 'wangwu', NULL, 'pending', 'pending', 1, 'on', NULL, NULL, NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-SH-020-OUT-08', 'SH-PWR-PDU-020', '机柜 SH-020 局部上电', 'lisi', NULL, 'pending', 'pending', 1, 'off', NULL, NULL, NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'breaker', 'BRK-SZ-04-A', 'SZ-PWR-BRANCH-004', '分支 04-A 停电窗口', 'wangwu', NULL, 'pending', 'pending', 1, 'on', NULL, NULL, NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'reset', 'ups', 'UPS-SZ-024', 'SZ-PWR-UPS-024', 'UPS ECO 模式切换预演', 'lisi', NULL, 'pending', 'pending', 1, 'on', NULL, NULL, NULL, NULL, NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'on', 'outlet', 'PDU-BJ-081-OUT-12', 'BJ-PWR-PDU-081', '新机柜接电预执行', 'wangwu', 'zhangsan', 'approved', 'success', 1, 'off', 'on', '【预执行】插座 BJ-PDU-081-12 空闲，可用', DATE_SUB(NOW(), INTERVAL 85 MINUTE), DATE_SUB(NOW(), INTERVAL 82 MINUTE), NOW(), NOW(), 0, 'major'),
  (REPLACE(UUID(), '-',''), 'off', 'outlet', 'PDU-SH-110-OUT-03', 'SH-PWR-PDU-110', '存储节点下电预演', 'lisi', 'wangwu', 'approved', 'success', 1, 'on', 'off', '【预执行】存储节点已切换主备，可安全下电', DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 8 MINUTE), DATE_SUB(DATE_SUB(NOW(), INTERVAL 1 DAY), INTERVAL 10 MINUTE), NOW(), NOW(), 0, 'major');


-- ============================================================================
-- PART 3. 统计验证（可选运行）
-- ============================================================================
SELECT 'ops_power_event' AS tbl, COUNT(*) AS cnt
  FROM ops_power_event WHERE deleted = 0
UNION ALL
SELECT '  - switch', COUNT(*) FROM ops_power_event WHERE event_type='switch' AND deleted=0
UNION ALL
SELECT '  - protect', COUNT(*) FROM ops_power_event WHERE event_type='protect' AND deleted=0
UNION ALL
SELECT '  - recover', COUNT(*) FROM ops_power_event WHERE event_type='recover' AND deleted=0
UNION ALL
SELECT '  - transfer', COUNT(*) FROM ops_power_event WHERE event_type='transfer' AND deleted=0
UNION ALL
SELECT '  - lightning', COUNT(*) FROM ops_power_event WHERE event_type='lightning' AND deleted=0
UNION ALL
SELECT '  - control', COUNT(*) FROM ops_power_event WHERE event_type='control' AND deleted=0
UNION ALL
SELECT '  - startup', COUNT(*) FROM ops_power_event WHERE event_type='startup' AND deleted=0
UNION ALL
SELECT 'ops_power_control', COUNT(*) FROM ops_power_control WHERE deleted=0;
