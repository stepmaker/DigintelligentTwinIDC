-- ============================================================================
-- 智慧运维模块权限种子（由治理迁移器执行，可重复执行）
-- 版本：011_seed_ops_permission
--
-- 注意：resolveRolePermissions 查库有结果时只返回库内权限点、不合并静态矩阵，
--       因此这里必须完整写入 admin 的 '*' 与全部 ops:* 权限点。
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('*', '全部权限', NOW()),
  ('ops:read', '运维数据只读', NOW()),
  ('ops:write', '运维配置写入', NOW()),
  ('ops:execute', '运维任务执行', NOW()),
  ('ops:export', '运维数据导出', NOW()),
  ('ops:alert:ack', '运维告警确认', NOW()),
  ('ops:domain:device', '设备域访问', NOW()),
  ('ops:domain:donghuan', '动环域访问', NOW()),
  ('ops:domain:storage', '存储域访问', NOW()),
  ('ops:domain:network', '网络域访问', NOW()),
  ('ops:domain:security', '安全域访问', NOW()),
  ('ops:domain:compute', '算力域访问', NOW());

-- admin：'*' + 全部 ops:*（兜底，避免 '*' 被误删后整体失效）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0
   AND (p.perm_code = '*' OR p.perm_code LIKE 'ops:%');

-- engineer：读写执行导出 + 告警确认
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'engineer' AND r.deleted = 0
   AND p.perm_code IN (
     'ops:read', 'ops:write', 'ops:execute', 'ops:export', 'ops:alert:ack'
   );

-- operator：只读 + 执行 + 告警确认
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'operator' AND r.deleted = 0
   AND p.perm_code IN ('ops:read', 'ops:execute', 'ops:alert:ack');

-- viewer：只读
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'viewer' AND r.deleted = 0
   AND p.perm_code = 'ops:read';
