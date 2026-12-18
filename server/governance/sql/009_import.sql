-- ============================================================================
-- S2 元数据外部导入 · 建表与内置数据源
-- 版本：009_import
--
-- 覆盖：
--   1. dg_import_task  外部导入批次与统计
--   2. dg_import_error 行级校验错误
--   3. local_import    文件导入归属数据源（source_type=local）
--
-- 与方案 4.4 节 DDL 保持同构；脚本可重复执行。
-- ============================================================================

CREATE TABLE IF NOT EXISTS dg_import_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  import_code VARCHAR(64) NOT NULL COMMENT '导入批次编码 IMPyyyyMMddHHmmss+序号',
  entity_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/server/network_device',
  source_id BIGINT UNSIGNED NOT NULL COMMENT '归属数据源；未绑定 sourceId 时固定为 local_import',
  import_mode VARCHAR(16) NOT NULL DEFAULT 'upsert' COMMENT 'insert_only/upsert',
  file_name VARCHAR(255) NOT NULL,
  file_size INT NOT NULL DEFAULT 0 COMMENT '字节数，上限 DG_IMPORT_MAX_SIZE_MB',
  file_content MEDIUMTEXT NOT NULL COMMENT '原始 CSV 文本，执行阶段复用',
  file_md5 CHAR(32) NOT NULL COMMENT '文件指纹，用于重复导入提示',
  template_version VARCHAR(16) NOT NULL DEFAULT 'v1',
  total_count INT NOT NULL DEFAULT 0,
  valid_count INT NOT NULL DEFAULT 0,
  invalid_count INT NOT NULL DEFAULT 0,
  insert_count INT NOT NULL DEFAULT 0,
  update_count INT NOT NULL DEFAULT 0,
  skip_count INT NOT NULL DEFAULT 0,
  run_status VARCHAR(16) NOT NULL DEFAULT 'validated' COMMENT 'validated/invalid/importing/success/partial/failed',
  error_summary VARCHAR(1024) NULL,
  batch_id VARCHAR(64) NULL COMMENT '写入 dg_lineage 的批次号',
  operator VARCHAR(64) NOT NULL,
  start_time DATETIME NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_import_code (import_code, deleted),
  KEY idx_entity_time (entity_code, create_time),
  KEY idx_md5 (file_md5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='外部导入任务';

CREATE TABLE IF NOT EXISTS dg_import_error (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  import_id BIGINT UNSIGNED NOT NULL,
  row_no INT NOT NULL COMMENT 'CSV 行号（表头为第 1 行，数据从第 2 行开始）',
  field_name VARCHAR(64) NULL,
  cell_value VARCHAR(512) NULL,
  error_code VARCHAR(32) NOT NULL COMMENT 'IMP_* 见 7.1.2',
  error_message VARCHAR(512) NOT NULL,
  create_time DATETIME NOT NULL,
  KEY idx_import_row (import_id, row_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='外部导入行级错误';

INSERT INTO dg_metadata_source
  (source_code, source_name, source_type, base_url, auth_user, auth_secret_env,
   status, create_time, update_time, create_by, update_by, deleted)
SELECT 'local_import', '外部文件导入', 'local', NULL, NULL, NULL,
       1, NOW(), NOW(), 'system', 'system', 0
  FROM DUAL
 WHERE NOT EXISTS (
   SELECT 1 FROM dg_metadata_source WHERE source_code = 'local_import' AND deleted = 0
 );
