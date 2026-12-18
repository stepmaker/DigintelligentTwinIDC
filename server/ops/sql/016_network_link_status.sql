-- P0/P2 拓扑链路状态列补齐
-- 版本：016_network_link_status
-- 说明：/topology/links 返回 status，但部分历史库由其他方式创建，基础脚本未包含该列。
--       这里用 information_schema 判断后补齐，已有该列的库不受影响。

SET @col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_network_link' AND COLUMN_NAME = 'status'
);
SET @sql := IF(
  @col = 0,
  'ALTER TABLE ops_network_link ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT ''up'' COMMENT ''up/down'' AFTER bandwidth_mbps',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
