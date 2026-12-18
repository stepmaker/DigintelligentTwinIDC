-- ============================================================================
-- 告警规则自动清除开关（可重复执行）
-- 版本：004_alert_rule_auto_clear
--
-- 0.8 告警引擎按规则决定"条件恢复后自动清除"还是"仅标记待人工清除"。
-- MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，这里用 information_schema 判断后动态执行。
-- ============================================================================

SET @ops_col_exists := (
  SELECT COUNT(*)
    FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'ops_alert_rule'
     AND COLUMN_NAME = 'auto_clear'
);

SET @ops_ddl := IF(
  @ops_col_exists = 0,
  'ALTER TABLE ops_alert_rule ADD COLUMN auto_clear TINYINT NOT NULL DEFAULT 1 COMMENT ''1 条件恢复自动清除 0 仅标记待人工清除'' AFTER auto_ticket',
  'SELECT 1'
);

PREPARE ops_alert_ddl FROM @ops_ddl;
EXECUTE ops_alert_ddl;
DEALLOCATE PREPARE ops_alert_ddl;
