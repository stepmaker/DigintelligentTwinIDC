-- §8.8 数据安全分类分级（P1-2）
-- 版本：012_security_classification
-- 只新增列，不改动既有字段；通过 information_schema 判断，重复执行安全。

-- 元数据实体：分级必填（默认 L2 内部），保证存量与新增记录的完整率
SET @col_entity := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dg_metadata' AND COLUMN_NAME = 'data_level'
);
SET @sql_entity := IF(
  @col_entity = 0,
  'ALTER TABLE dg_metadata ADD COLUMN data_level VARCHAR(8) NOT NULL DEFAULT ''L2'' COMMENT ''L1公开/L2内部/L3敏感/L4核心'' AFTER owner',
  'SELECT 1'
);
PREPARE stmt_entity FROM @sql_entity;
EXECUTE stmt_entity;
DEALLOCATE PREPARE stmt_entity;

-- 元数据字段：字段级分级，用于 L3/L4 脱敏
SET @col_field := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dg_metadata_col' AND COLUMN_NAME = 'data_level'
);
SET @sql_field := IF(
  @col_field = 0,
  'ALTER TABLE dg_metadata_col ADD COLUMN data_level VARCHAR(8) NOT NULL DEFAULT ''L2'' COMMENT ''L1公开/L2内部/L3敏感/L4核心'' AFTER data_type',
  'SELECT 1'
);
PREPARE stmt_field FROM @sql_field;
EXECUTE stmt_field;
DEALLOCATE PREPARE stmt_field;
