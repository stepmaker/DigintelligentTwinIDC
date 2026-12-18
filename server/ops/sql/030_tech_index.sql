-- ---------------------------------------------------------------------------
-- 030 技术治理：查询索引与只读视图（方案 10.5 / 5.1）
--
-- 索引用于 T1–T10 机检、看板 30 天窗口与列表检索；视图作为只读口径，
-- 页面与导出脚本共用，避免各处重写过滤条件导致统计漂移。
-- 索引创建使用 information_schema 守卫，保证脚本重跑安全。
-- ---------------------------------------------------------------------------

-- 1. 资产：在役/停用过滤
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_asset'
     AND index_name = 'idx_asset_lifecycle'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_asset ADD KEY idx_asset_lifecycle (lifecycle_status, deleted, criticality)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. 漏洞：按资产 + 级别 + 状态检索（基线阻断、看板高危统计）
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_vulnerability'
     AND index_name = 'idx_vuln_asset_sev_status'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_vulnerability ADD KEY idx_vuln_asset_sev_status (asset_id, severity, status, deleted)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. 变更：环境 + 审批/执行状态（T7 与待办统计）
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_change'
     AND index_name = 'idx_change_env_status'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_change ADD KEY idx_change_env_status (environment, approval_status, execute_status, deleted)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. 例外：状态 + 到期 + 删除（到期自动失效）
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_exception'
     AND index_name = 'idx_exception_active'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_exception ADD KEY idx_exception_active (status, expire_at, deleted, scope_type)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. 信创：按资产检索（T9 证据完整性）
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_xinchuang'
     AND index_name = 'idx_xc_asset'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_xinchuang ADD KEY idx_xc_asset (asset_id, deleted)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. 技术债务：到期 + 状态（逾期看板）
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tech_debt'
     AND index_name = 'idx_debt_due_status'
);
SET @ddl := IF(@idx_exists = 0,
  'ALTER TABLE tech_debt ADD KEY idx_debt_due_status (due_date, status, deleted)',
  'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 只读视图
-- ---------------------------------------------------------------------------

-- 在役技术资产当前版本视图（已删除资产不进入）
CREATE OR REPLACE VIEW v_tech_asset_current AS
SELECT
  a.id             AS asset_id,
  a.asset_code     AS asset_code,
  a.asset_name     AS asset_name,
  a.category       AS category,
  a.provider_type  AS provider_type,
  a.license_code   AS license_code,
  a.current_version AS current_version,
  a.criticality    AS criticality,
  a.lifecycle_status AS lifecycle_status,
  a.xinchuang_flag AS xinchuang_flag,
  a.risk_level     AS risk_level,
  a.owner          AS owner,
  a.department     AS department,
  a.update_time    AS update_time
FROM tech_asset a
WHERE a.deleted = 0;

-- 未闭环漏洞视图（open / mitigating）
CREATE OR REPLACE VIEW v_tech_vuln_open AS
SELECT
  v.id                AS vuln_id,
  v.asset_id          AS asset_id,
  a.asset_code        AS asset_code,
  a.asset_name        AS asset_name,
  v.cve_id            AS cve_id,
  v.severity          AS severity,
  v.component         AS component,
  v.component_version AS component_version,
  v.fixed_version     AS fixed_version,
  v.status            AS status,
  v.due_date          AS due_date,
  v.ticket_id         AS ticket_id,
  v.handled_by        AS handled_by,
  v.handled_at        AS handled_at,
  v.create_time       AS create_time
FROM tech_vulnerability v
LEFT JOIN tech_asset a ON a.id = v.asset_id AND a.deleted = 0
WHERE v.deleted = 0 AND v.status IN ('open', 'mitigating');
