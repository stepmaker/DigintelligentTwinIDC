-- ---------------------------------------------------------------------------
-- 018 电源管理模块（一级模块）结构与扩展
-- 说明：
--   1. 数据仍落 itop_ops，由 ops 迁移器统一执行，保证与采集/指标/告警同库同序；
--   2. MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，统一用 information_schema 判断；
--   3. 新表唯一键均包含 deleted，可重复执行；
--   4. 仅回填“已存在配电回路”的资产域编码，禁止泛化改写资产主数据。
-- ---------------------------------------------------------------------------

-- ==================== 测点扩展 ====================
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'meter_role');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN meter_role VARCHAR(16) NOT NULL DEFAULT ''branch'' COMMENT ''计量角色：total/it/ups_in/ups_out/branch/other''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'load_class');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN load_class VARCHAR(16) NOT NULL DEFAULT ''other'' COMMENT ''负载分类：it/cooling/loss/other''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'rated_value');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN rated_value DECIMAL(20,4) NULL COMMENT ''额定值（电压/电流/功率）''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'dead_band');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN dead_band DECIMAL(20,4) NULL COMMENT ''死区，抑制抖动''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'stale_sec');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN stale_sec INT NULL COMMENT ''陈旧判定秒数，默认 2×采集周期''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_point' AND COLUMN_NAME = 'remark');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_point ADD COLUMN remark VARCHAR(255) NULL COMMENT ''备注''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ==================== 回路扩展 ====================
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'circuit_type');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN circuit_type VARCHAR(16) NOT NULL DEFAULT ''dist'' COMMENT ''acinput/dist/ups/pdu/gen/spd/cabinet''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'rated_current');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN rated_current DECIMAL(10,4) NULL COMMENT ''额定电流 A''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'rated_power');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN rated_power DECIMAL(12,4) NULL COMMENT ''额定功率 kW''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'redundancy_group');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN redundancy_group VARCHAR(32) NULL COMMENT ''冗余组：A/B/2N''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'phase');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN phase VARCHAR(8) NULL COMMENT ''A/B/C/ABC''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'parent_asset_id');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN parent_asset_id VARCHAR(128) NULL COMMENT ''上级供电资产''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_power' AND COLUMN_NAME = 'location_cabinet');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_power ADD COLUMN location_cabinet VARCHAR(64) NULL COMMENT ''所属机柜编码''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ==================== 电池扩展 ====================
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_battery' AND COLUMN_NAME = 'soh_version');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_battery ADD COLUMN soh_version VARCHAR(32) NULL COMMENT ''SOH 算法版本''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_donghuan_battery' AND COLUMN_NAME = 'soh_detail_json');
SET @ddl := IF(@has = 0, 'ALTER TABLE ops_donghuan_battery ADD COLUMN soh_detail_json JSON NULL COMMENT ''SOH 扣分明细''', 'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ==================== 电源事件 ====================
CREATE TABLE IF NOT EXISTS ops_power_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_no VARCHAR(64) NOT NULL COMMENT '事件编号',
  asset_id VARCHAR(128) NOT NULL COMMENT '资产主键',
  circuit_code VARCHAR(64) NOT NULL DEFAULT '' COMMENT '回路编码',
  point_code VARCHAR(64) NOT NULL DEFAULT '' COMMENT '测点编码',
  event_type VARCHAR(24) NOT NULL COMMENT 'switch/protect/recover/transfer/lightning/control/startup',
  event_level VARCHAR(16) NOT NULL DEFAULT 'info' COMMENT 'info/warning/major/critical',
  before_value VARCHAR(64) NULL,
  after_value VARCHAR(64) NULL,
  event_time DATETIME(3) NOT NULL COMMENT '事件时间（毫秒）',
  recv_time DATETIME(3) NOT NULL COMMENT '服务端接收时间',
  source VARCHAR(32) NOT NULL DEFAULT 'gateway' COMMENT 'gateway/manual/system',
  content VARCHAR(512) NULL,
  related_alert_id BIGINT UNSIGNED NULL,
  sign_data VARCHAR(512) NULL COMMENT '可选签名（信创项目启用）',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_event_no (event_no, deleted),
  UNIQUE KEY uk_event_dedupe (asset_id, circuit_code, point_code, event_time, event_type, deleted),
  KEY idx_asset_time (asset_id, event_time),
  KEY idx_type_time (event_type, event_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='电源事件（SOE/切换/雷击/控制回执）';

-- ==================== 控制审批 ====================
CREATE TABLE IF NOT EXISTS ops_power_control (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL COMMENT '幂等号',
  asset_id VARCHAR(128) NOT NULL,
  target_type VARCHAR(16) NOT NULL DEFAULT 'outlet' COMMENT 'outlet/breaker/ups',
  target_key VARCHAR(64) NOT NULL COMMENT '插座/回路/设备标识',
  action VARCHAR(16) NOT NULL COMMENT 'on/off/reset',
  reason VARCHAR(512) NOT NULL COMMENT '操作原因，必填',
  risk_level VARCHAR(16) NOT NULL DEFAULT 'major',
  approval_status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/approved/rejected',
  applicant VARCHAR(64) NOT NULL,
  approver VARCHAR(64) NULL,
  approve_time DATETIME NULL,
  execute_status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/running/success/failed/rolled_back',
  dry_run TINYINT NOT NULL DEFAULT 1,
  before_state VARCHAR(64) NULL,
  after_state VARCHAR(64) NULL,
  result_message VARCHAR(512) NULL,
  execute_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_request (request_id, deleted),
  KEY idx_asset_time (asset_id, create_time),
  KEY idx_exec (execute_status),
  KEY idx_approval (approval_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='电源控制申请与执行';

-- ==================== 域编码回填（仅限已有回路/电源测点的资产） ====================
UPDATE ops_asset_ref r
JOIN (SELECT DISTINCT asset_id FROM ops_donghuan_power WHERE deleted = 0) p
  ON p.asset_id = r.asset_id
SET r.domain_code = 'power',
    r.update_time = NOW()
WHERE r.deleted = 0
  AND (r.domain_code IS NULL OR r.domain_code = 'donghuan');

UPDATE ops_asset_ref r
JOIN (
  SELECT DISTINCT asset_id
    FROM ops_donghuan_point
   WHERE deleted = 0 AND point_code LIKE 'pw\\_%'
) p ON p.asset_id = r.asset_id
SET r.domain_code = 'power',
    r.update_time = NOW()
WHERE r.deleted = 0
  AND (r.domain_code IS NULL OR r.domain_code = 'donghuan');
