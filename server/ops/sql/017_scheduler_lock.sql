-- ============================================================================
-- P1-5 高可用：调度单实例租约锁
--
-- 多副本部署时，每个副本的运维调度器在每轮轮询前尝试续约该行；
-- 只有持有未过期租约的副本执行采集/告警/聚合，避免重复执行。
-- 单副本场景默认也会加锁，行为不变。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_scheduler_lock (
  lock_name VARCHAR(64) NOT NULL COMMENT '锁名，固定 ops_scheduler',
  owner VARCHAR(128) NOT NULL COMMENT '持有者：hostname:pid:random',
  expires_at DATETIME NOT NULL COMMENT '租约到期时间，过期后可被其他副本抢占',
  update_time DATETIME NOT NULL,
  PRIMARY KEY (lock_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='调度单实例租约锁';
