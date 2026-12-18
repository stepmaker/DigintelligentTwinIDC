-- ============================================================================
-- 电源管理一级模块权限种子（由治理迁移器执行，可重复执行）
-- 版本：013_seed_power_permission
--
-- 说明：resolveRolePermissions 查库有结果时只返回库内权限点、不合并静态矩阵，
--       因此必须完整写入电源权限点与角色映射，否则 /api/power/v1 会返回 403。
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('power:read', '电源数据只读', NOW()),
  ('power:write', '电源配置写入', NOW()),
  ('power:execute', '电源控制执行', NOW()),
  ('power:export', '电源数据导出', NOW());

-- admin：全部电源权限（与 '*' 并存，避免 '*' 被误删后整体失效）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0
   AND p.perm_code LIKE 'power:%';

-- engineer：读写执行导出
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'engineer' AND r.deleted = 0
   AND p.perm_code IN (
     'power:read', 'power:write', 'power:execute', 'power:export'
   );

-- operator：只读 + 执行
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'operator' AND r.deleted = 0
   AND p.perm_code IN ('power:read', 'power:execute');

-- viewer：只读
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'viewer' AND r.deleted = 0
   AND p.perm_code = 'power:read';
