-- ============================================================================
-- T0 技术治理：治理域 13 张表（itop_ops schema，与 ops_* / algo_* 同库）
--
-- 设计约束（对应方案 3.2 / 7 / 12.1）：
--   1. tech_asset 为技术资产的唯一权威源，设备/数据资产只引用不复制；
--   2. 不修改任何 ops_* / dg_* 既有表结构；
--   3. 全部 CREATE TABLE IF NOT EXISTS，可重复执行；
--   4. 主表唯一键包含 deleted，支持软删除后重新登记；
--   5. 时间列统一 DATETIME，读写格式 'YYYY-MM-DD HH:mm:ss'（TZ=Asia/Shanghai）；
--   6. 不建外键：跨表引用由服务层强校验 + 每日机检（T1/T8）兜底。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 技术资产主表（一物一码）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_asset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_code VARCHAR(64) NOT NULL COMMENT '一物一码，全局唯一',
  asset_name VARCHAR(128) NOT NULL,
  category VARCHAR(24) NOT NULL
    COMMENT 'infra/software/platform/self_dev/delivery',
  sub_type VARCHAR(32) NULL COMMENT 'database/mq/cache/gateway 等',
  provider_type VARCHAR(16) NOT NULL COMMENT 'open_source/commercial/self_dev',
  license_code VARCHAR(64) NULL COMMENT '关联 tech_license_rule.license_code',
  current_version VARCHAR(64) NULL COMMENT '冗余当前版本，权威在 tech_asset_version',
  criticality TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '1 核心 / 2 重要 / 3 一般',
  lifecycle_status VARCHAR(16) NOT NULL DEFAULT 'draft'
    COMMENT 'draft/approved/in_use/deprecated/retired',
  xinchuang_flag TINYINT NOT NULL DEFAULT 0 COMMENT '是否信创',
  risk_level TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '1 高 / 2 中 / 3 低',
  owner VARCHAR(64) NULL COMMENT '责任人',
  department VARCHAR(64) NULL COMMENT '归属部门',
  dg_asset_id BIGINT UNSIGNED NULL COMMENT '映射数据治理 dg_asset.id',
  ops_device_id BIGINT UNSIGNED NULL COMMENT '映射设备台账 ops_device.id',
  description VARCHAR(512) NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_asset_code (asset_code, deleted),
  KEY idx_category_status (category, lifecycle_status),
  KEY idx_owner (owner),
  KEY idx_dg_asset (dg_asset_id),
  KEY idx_ops_device (ops_device_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术资产主表（唯一权威源）';

-- ---------------------------------------------------------------------------
-- 2. 资产版本（不可变版本行）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_asset_version (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id BIGINT UNSIGNED NOT NULL,
  version VARCHAR(64) NOT NULL COMMENT '语义化版本，禁止 latest',
  release_date DATE NULL COMMENT '发布/上线日期',
  eol_date DATE NULL COMMENT '停止维护日期',
  image_digest VARCHAR(128) NULL COMMENT '镜像 digest（sha256:...）',
  artifact_checksum CHAR(64) NULL COMMENT '主制品 sha256',
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/verified/baseline/deprecated',
  verified_by VARCHAR(64) NULL,
  verified_at DATETIME NULL,
  notes VARCHAR(512) NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_asset_version (asset_id, version),
  KEY idx_eol (eol_date),
  KEY idx_asset_status (asset_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术资产版本（不可变）';

-- ---------------------------------------------------------------------------
-- 3. 制品与证据
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_artifact (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_version_id BIGINT UNSIGNED NOT NULL,
  artifact_type VARCHAR(16) NOT NULL COMMENT 'image/helm/sdk/package/config/doc',
  uri VARCHAR(512) NOT NULL COMMENT '内网存储引用，禁止公网地址',
  sha256 CHAR(64) NOT NULL COMMENT '制品摘要（小写）',
  size_bytes BIGINT UNSIGNED NULL,
  sbom_checksum CHAR(64) NULL COMMENT 'SBOM 证据校验和',
  signature_status VARCHAR(16) NOT NULL DEFAULT 'unsigned'
    COMMENT 'unsigned/signed/verified',
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_artifact (asset_version_id, artifact_type, uri(191)),
  KEY idx_artifact_sha (sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术制品与证据';

-- ---------------------------------------------------------------------------
-- 4. 环境基线（当前态，历史由变更单与审计追溯）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_baseline (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  environment VARCHAR(16) NOT NULL COMMENT 'prod/staging/test',
  asset_id BIGINT UNSIGNED NOT NULL,
  baseline_version VARCHAR(64) NOT NULL,
  enforced TINYINT NOT NULL DEFAULT 1 COMMENT '是否强制',
  effective_from DATETIME NOT NULL,
  change_no VARCHAR(64) NULL COMMENT '关联变更单',
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_env_asset (environment, asset_id),
  KEY idx_baseline_version (baseline_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='环境基线（当前态）';

-- ---------------------------------------------------------------------------
-- 5. 技术准入申报与结论
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_admission (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  apply_no VARCHAR(64) NOT NULL,
  asset_id BIGINT UNSIGNED NULL COMMENT '已登记资产；新引入可为空',
  asset_code VARCHAR(64) NULL,
  asset_name VARCHAR(128) NULL,
  category VARCHAR(24) NULL,
  sub_type VARCHAR(32) NULL,
  provider_type VARCHAR(16) NULL,
  license_code VARCHAR(64) NULL,
  version VARCHAR(64) NULL,
  purpose VARCHAR(512) NULL COMMENT '用途',
  alternatives VARCHAR(512) NULL COMMENT '替代方案',
  auto_check_json JSON NULL COMMENT '预检明细（规则码、实际值、阈值、结论）',
  auto_check_result VARCHAR(16) NULL COMMENT 'pass/blocked/insufficient',
  manual_scores_json JSON NULL COMMENT '人工评分（维度、权重、得分、评审人）',
  total_score DECIMAL(5,2) NULL COMMENT '加权总分',
  conclusion VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/approved/rejected/expired',
  reviewers_json JSON NULL COMMENT '评审人列表',
  itop_ticket_id VARCHAR(64) NULL,
  applied_by VARCHAR(64) NOT NULL,
  applied_at DATETIME NOT NULL,
  reviewed_at DATETIME NULL,
  expire_at DATETIME NULL COMMENT '结论有效期',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_apply_no (apply_no, deleted),
  KEY idx_conclusion_time (conclusion, applied_at),
  KEY idx_admission_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术准入申报与结论';

-- ---------------------------------------------------------------------------
-- 6. 可执行门禁规则
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_gate_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(48) NOT NULL COMMENT '如 LIC-001',
  rule_name VARCHAR(128) NOT NULL,
  dimension VARCHAR(24) NOT NULL
    COMMENT 'security/license/xinchuang/ops/compliance/performance',
  `field` VARCHAR(64) NOT NULL
    COMMENT '取值字段：cve_high_open、license_policy、eol_date、sbom_present 等',
  operator VARCHAR(8) NOT NULL COMMENT 'eq/ne/gt/gte/lt/lte/in/not_in/exists',
  threshold VARCHAR(128) NULL,
  required TINYINT NOT NULL DEFAULT 1 COMMENT '是否必需',
  weight INT NOT NULL DEFAULT 0 COMMENT '人工评分权重',
  enabled TINYINT NOT NULL DEFAULT 1,
  description VARCHAR(512) NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_rule_code (rule_code),
  KEY idx_dimension_enabled (dimension, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术准入可执行门禁规则';

-- ---------------------------------------------------------------------------
-- 7. 技术变更单
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_change (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  change_no VARCHAR(64) NOT NULL,
  asset_id BIGINT UNSIGNED NOT NULL,
  environment VARCHAR(16) NOT NULL,
  change_type VARCHAR(16) NOT NULL COMMENT 'upgrade/config/rollback/retire',
  from_version VARCHAR(64) NULL,
  to_version VARCHAR(64) NULL,
  risk_level TINYINT UNSIGNED NOT NULL COMMENT '1 高 / 2 中 / 3 低',
  impact_json JSON NULL COMMENT '依赖影响面（来自 dg_lineage）',
  rollback_plan TEXT NOT NULL COMMENT '回滚预案，高风险必填',
  approval_status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/approved/rejected',
  itop_ticket_id VARCHAR(64) NULL,
  execute_status VARCHAR(16) NOT NULL DEFAULT 'pending'
    COMMENT 'pending/success/failed/rolled_back',
  executed_at DATETIME NULL,
  executed_by VARCHAR(64) NULL,
  reason VARCHAR(512) NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_change_no (change_no, deleted),
  KEY idx_asset_env (asset_id, environment),
  KEY idx_approval_execute (approval_status, execute_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术变更单';

-- ---------------------------------------------------------------------------
-- 8. 扫描批次（外部扫描结果导入，平台不执行扫描）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_scan (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scan_no VARCHAR(64) NOT NULL,
  target_type VARCHAR(16) NOT NULL COMMENT 'image/package/code/container',
  target_ref VARCHAR(255) NOT NULL COMMENT '镜像名 / 包名',
  target_digest VARCHAR(128) NULL COMMENT '目标摘要',
  scanner VARCHAR(64) NOT NULL,
  scanner_version VARCHAR(32) NULL,
  rule_version VARCHAR(32) NULL COMMENT '规则库版本',
  scan_time DATETIME NOT NULL,
  sbom_json JSON NULL COMMENT 'SBOM 明细（单段 ≤ TECH_SCAN_MAX_BYTES）',
  license_json JSON NULL COMMENT '许可证清单',
  cve_json JSON NULL COMMENT 'CVE 清单',
  evidence_checksum CHAR(64) NOT NULL COMMENT '导入文件 sha256',
  source VARCHAR(16) NOT NULL DEFAULT 'import' COMMENT 'import/manual',
  imported_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_scan_no (scan_no, deleted),
  KEY idx_digest_time (target_digest, scan_time),
  KEY idx_scan_time (scan_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术扫描批次（导入）';

-- ---------------------------------------------------------------------------
-- 9. 漏洞与处置
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_vulnerability (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scan_id BIGINT UNSIGNED NOT NULL,
  asset_id BIGINT UNSIGNED NULL COMMENT '映射资产',
  cve_id VARCHAR(32) NOT NULL,
  severity VARCHAR(16) NOT NULL COMMENT 'critical/high/medium/low',
  component VARCHAR(128) NULL,
  component_version VARCHAR(128) NULL,
  fixed_version VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    COMMENT 'open/mitigating/fixed/accepted/closed',
  due_date DATE NULL COMMENT '整改截止',
  ticket_id VARCHAR(64) NULL,
  handled_by VARCHAR(64) NULL,
  handled_at DATETIME NULL,
  evidence VARCHAR(512) NULL COMMENT '处置证据',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_vuln (scan_id, cve_id, component(64), component_version(64)),
  KEY idx_sev_status (severity, status),
  KEY idx_due (due_date),
  KEY idx_vuln_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='漏洞与处置状态';

-- ---------------------------------------------------------------------------
-- 10. 许可证策略（SPDX 标识）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_license_rule (
  license_code VARCHAR(64) NOT NULL PRIMARY KEY COMMENT 'SPDX 标识',
  transmission_type VARCHAR(16) NOT NULL DEFAULT 'none' COMMENT 'strong/weak/none',
  policy VARCHAR(16) NOT NULL COMMENT 'allow/review/deny',
  risk_level TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '1 高 / 2 中 / 3 低',
  note VARCHAR(255) NULL,
  update_time DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='许可证策略';

-- ---------------------------------------------------------------------------
-- 11. 技术债务
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_debt (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  debt_no VARCHAR(64) NOT NULL,
  asset_id BIGINT UNSIGNED NOT NULL,
  level VARCHAR(8) NOT NULL COMMENT 'high/medium/low',
  description VARCHAR(512) NOT NULL,
  remediation VARCHAR(512) NULL COMMENT '整改计划',
  owner VARCHAR(64) NULL COMMENT '责任人',
  due_date DATE NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    COMMENT 'open/in_progress/done/accepted',
  accepted_by VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_debt_no (debt_no, deleted),
  KEY idx_debt_status (status, due_date),
  KEY idx_debt_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术债务台账';

-- ---------------------------------------------------------------------------
-- 12. 信创适配矩阵
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_xinchuang (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id BIGINT UNSIGNED NOT NULL,
  cpu_arch VARCHAR(16) NOT NULL COMMENT 'x86/arm/loongarch/sw',
  os VARCHAR(32) NOT NULL COMMENT '国产操作系统标识',
  crypto VARCHAR(16) NOT NULL COMMENT 'gm/standard',
  status VARCHAR(16) NOT NULL COMMENT 'adapted/partial/not_adapted/unknown',
  evidence_checksum CHAR(64) NULL COMMENT '适配报告 sha256',
  report_ref VARCHAR(255) NULL COMMENT '报告编号 / 内网路径',
  verified_by VARCHAR(64) NULL,
  verified_at DATETIME NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_xc (asset_id, cpu_arch, os, deleted),
  KEY idx_xc_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='信创适配矩阵';

-- ---------------------------------------------------------------------------
-- 13. 风险接受与例外（到期自动失效）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tech_exception (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  exception_no VARCHAR(64) NOT NULL,
  scope_type VARCHAR(24) NOT NULL
    COMMENT 'asset/version/baseline/vulnerability/license',
  scope_ref VARCHAR(128) NOT NULL,
  reason VARCHAR(512) NOT NULL,
  risk_level TINYINT UNSIGNED NOT NULL,
  approver VARCHAR(64) NOT NULL,
  approved_at DATETIME NULL,
  expire_at DATETIME NOT NULL COMMENT '到期时间，过期自动失效',
  status VARCHAR(16) NOT NULL DEFAULT 'active' COMMENT 'active/expired/revoked',
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  create_time DATETIME NOT NULL,
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_exception_no (exception_no, deleted),
  KEY idx_status_expire (status, expire_at),
  KEY idx_scope (scope_type, scope_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='技术治理例外（到期失效）';
