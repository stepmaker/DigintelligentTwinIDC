-- ============================================================================
-- S6 权限种子数据（可重复执行）
-- 版本：004_seed_permission
-- 注意：dg_sys_role 使用 (role_code, deleted) 唯一键，dg_sys_permission 使用 perm_code 唯一键
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('governance:read', '治理数据只读', NOW()),
  ('governance:write', '治理配置写入', NOW()),
  ('governance:execute', '治理任务执行', NOW()),
  ('governance:export', '治理数据导出', NOW());

INSERT IGNORE INTO dg_sys_role (role_code, role_name, create_time, update_time, deleted)
VALUES
  ('admin', '系统管理员', NOW(), NOW(), 0),
  ('engineer', '数据工程师', NOW(), NOW(), 0),
  ('operator', '运维操作员', NOW(), NOW(), 0),
  ('viewer', '只读用户', NOW(), NOW(), 0);

-- admin：全部权限点
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0;

-- engineer：读写执行导出
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p ON p.perm_code IN (
    'governance:read', 'governance:write', 'governance:execute', 'governance:export'
  )
 WHERE r.role_code = 'engineer' AND r.deleted = 0;

-- operator：只读 + 执行
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p ON p.perm_code IN ('governance:read', 'governance:execute')
 WHERE r.role_code = 'operator' AND r.deleted = 0;

-- viewer：只读
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p ON p.perm_code IN ('governance:read')
 WHERE r.role_code = 'viewer' AND r.deleted = 0;
