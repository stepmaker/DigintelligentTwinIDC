-- ============================================================================
-- 技术治理一级模块权限种子（由治理迁移器执行，可重复执行）
-- 版本：015_seed_tech_permission
--
-- 说明：权限表 dg_sys_permission / dg_sys_role_perm 位于治理库 itop_dg，
--       因此本脚本必须放在 server/governance/sql 下由治理迁移器执行，
--       不能放入 server/ops/sql（运维库无该表）。
--       resolveRolePermissions 查库有结果时不合并静态矩阵，
--       必须完整写入 tech 权限点与角色映射，否则 /api/tech/v1 会返回 403。
-- 授权（方案 6.8）：
--       admin    read/write/execute/export
--       engineer read/write/execute
--       operator read/execute
--       viewer   read
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('tech:read', '技术治理只读', NOW()),
  ('tech:write', '技术治理写入', NOW()),
  ('tech:execute', '技术治理执行（审批/基线/处置）', NOW()),
  ('tech:export', '技术治理数据导出', NOW());

-- admin：全部技术治理权限（与 '*' 并存，避免 '*' 被误删后整体失效）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0
   AND p.perm_code LIKE 'tech:%';

-- engineer：读 / 写 / 执行
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'engineer' AND r.deleted = 0
   AND p.perm_code IN ('tech:read', 'tech:write', 'tech:execute');

-- operator：只读 + 执行（变更执行）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'operator' AND r.deleted = 0
   AND p.perm_code IN ('tech:read', 'tech:execute');

-- viewer：只读
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'viewer' AND r.deleted = 0
   AND p.perm_code = 'tech:read';
