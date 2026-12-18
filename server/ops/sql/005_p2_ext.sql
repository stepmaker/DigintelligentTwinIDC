-- ---------------------------------------------------------------------------
-- P2 扩展：设备备件、动环电池、存储坏盘/重构、网络配置变更审计、安全工单
-- 说明：全部使用 CREATE TABLE IF NOT EXISTS，可重复执行；唯一键均包含 deleted。
-- ---------------------------------------------------------------------------

-- 设备备件台账（P2 备件关联）
CREATE TABLE IF NOT EXISTS ops_device_spare_part (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  spare_no VARCHAR(64) NOT NULL COMMENT '备件编码',
  spare_name VARCHAR(128) NOT NULL,
  model VARCHAR(128) NULL COMMENT '适用型号',
  vendor VARCHAR(128) NULL,
  quantity INT NOT NULL DEFAULT 0 COMMENT '库存数量',
  unit VARCHAR(16) NOT NULL DEFAULT 'pcs',
  min_quantity INT NOT NULL DEFAULT 0 COMMENT '安全库存',
  location VARCHAR(128) NULL COMMENT '库位',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 / 0 停用',
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_spare_no (spare_no, deleted),
  KEY idx_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='设备备件台账';

-- 故障-备件关联（P2 备件关联）
CREATE TABLE IF NOT EXISTS ops_device_fault_spare (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fault_id BIGINT UNSIGNED NOT NULL,
  spare_id BIGINT UNSIGNED NOT NULL,
  spare_no VARCHAR(64) NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_fault_spare (fault_id, spare_id),
  KEY idx_spare (spare_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='故障备件使用记录';

-- 动环电池健康与寿命预测（P2 电池寿命预测）
CREATE TABLE IF NOT EXISTS ops_donghuan_battery (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL,
  battery_code VARCHAR(64) NOT NULL,
  battery_name VARCHAR(128) NULL,
  install_time DATE NULL,
  design_life_years DECIMAL(4,1) NULL,
  cycle_count INT NULL,
  capacity_rate DECIMAL(5,2) NULL COMMENT '健康容量百分比',
  internal_resistance DECIMAL(8,3) NULL COMMENT '内阻（毫欧）',
  health_score DECIMAL(5,2) NULL COMMENT '综合健康分 0~100',
  remaining_days INT NULL COMMENT '预测剩余天数',
  predict_time DATETIME NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'normal' COMMENT 'normal/warning/critical',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_battery (asset_id, battery_code, deleted),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='动环电池健康与寿命预测';

-- 存储坏盘/重构事件（P2 坏盘/重构事件）
CREATE TABLE IF NOT EXISTS ops_storage_disk_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_no VARCHAR(64) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  slot VARCHAR(64) NULL,
  disk_key VARCHAR(128) NULL,
  event_type VARCHAR(32) NOT NULL COMMENT 'bad_disk/rebuild_start/rebuild_done/predict_fail',
  severity VARCHAR(16) NOT NULL DEFAULT 'warning',
  progress DECIMAL(5,2) NULL COMMENT '重构进度 0~100',
  description VARCHAR(1024) NULL,
  event_time DATETIME NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/closed',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_event_no (event_no, deleted),
  KEY idx_asset_time (asset_id, event_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='存储坏盘与重构事件';

-- 网络配置变更审计（P2 配置变更审计）
CREATE TABLE IF NOT EXISTS ops_network_config_change (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  change_no VARCHAR(64) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  backup_id BIGINT UNSIGNED NULL,
  version_from VARCHAR(64) NULL,
  version_to VARCHAR(64) NULL,
  change_type VARCHAR(32) NOT NULL DEFAULT 'config' COMMENT 'config/rollback/manual',
  diff_summary VARCHAR(1024) NULL,
  diff_content MEDIUMTEXT NULL,
  changed_by VARCHAR(64) NULL,
  change_time DATETIME NOT NULL,
  risk_level VARCHAR(16) NOT NULL DEFAULT 'info' COMMENT 'info/warning/major',
  status VARCHAR(16) NOT NULL DEFAULT 'recorded' COMMENT 'recorded/reviewed/ignored',
  review_by VARCHAR(64) NULL,
  review_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_change_no (change_no, deleted),
  KEY idx_asset_time (asset_id, change_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='网络配置变更审计';

-- 安全基线工单（P2 基线检查、安全工单）
CREATE TABLE IF NOT EXISTS ops_security_workorder (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workorder_no VARCHAR(64) NOT NULL,
  baseline_id BIGINT UNSIGNED NULL,
  asset_id VARCHAR(128) NULL,
  title VARCHAR(255) NOT NULL,
  risk_level VARCHAR(16) NOT NULL DEFAULT 'warning',
  assignee VARCHAR(64) NULL,
  due_time DATETIME NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'open/processing/done/closed',
  remediation VARCHAR(1024) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_workorder_no (workorder_no, deleted),
  KEY idx_asset (asset_id),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='安全基线工单';
