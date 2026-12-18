-- ---------------------------------------------------------------------------
-- P2 补齐：安全基线定义管理、算力配额审批流
-- 说明：全部使用 CREATE TABLE IF NOT EXISTS，可重复执行；唯一键均包含 deleted。
-- ---------------------------------------------------------------------------

-- 安全基线定义（模板）
CREATE TABLE IF NOT EXISTS ops_security_baseline_def (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  def_code VARCHAR(64) NOT NULL COMMENT '基线定义编码',
  def_name VARCHAR(128) NOT NULL COMMENT '基线定义名称',
  category VARCHAR(32) NULL COMMENT 'os/db/network/middleware/account',
  risk_level VARCHAR(16) NOT NULL DEFAULT 'warning' COMMENT 'info/warning/major/critical',
  check_method VARCHAR(32) NOT NULL DEFAULT 'manual' COMMENT 'manual/script/agent',
  standard VARCHAR(1024) NULL COMMENT '合规依据/标准条款',
  description VARCHAR(1024) NULL COMMENT '检查说明',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 / 0 停用',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_def_code (def_code, deleted),
  KEY idx_category (category),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='安全基线定义';

-- 算力配额审批申请
CREATE TABLE IF NOT EXISTS ops_compute_quota_request (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_no VARCHAR(64) NOT NULL COMMENT '申请单号',
  asset_id VARCHAR(128) NOT NULL,
  quota_code VARCHAR(64) NOT NULL,
  current_value DECIMAL(20,4) NULL COMMENT '申请时配额值',
  requested_value DECIMAL(20,4) NOT NULL COMMENT '申请配额值',
  unit VARCHAR(32) NULL,
  reason VARCHAR(512) NULL COMMENT '申请原因',
  applicant VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/approved/rejected/cancelled',
  approver VARCHAR(64) NULL,
  approve_time DATETIME NULL,
  approve_comment VARCHAR(512) NULL,
  apply_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_request_no (request_no, deleted),
  KEY idx_status (status),
  KEY idx_asset_quota (asset_id, quota_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算力配额审批申请';
