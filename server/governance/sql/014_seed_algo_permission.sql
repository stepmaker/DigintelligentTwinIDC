-- ============================================================================
-- 算法治理一级模块权限种子（由治理迁移器执行，可重复执行）
-- 版本：014_seed_algo_permission
--
-- 说明：权限表 dg_sys_permission / dg_sys_role_perm 位于治理库 itop_dg，
--       因此本脚本必须放在 server/governance/sql 下由治理迁移器执行，
--       不能放入 server/ops/sql（运维库无该表）。
--       resolveRolePermissions 查库有结果时不合并静态矩阵，
--       必须完整写入 algo 权限点与角色映射，否则 /api/algo/v1 会返回 403。
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('algo:read', '算法治理只读', NOW()),
  ('algo:write', '算法治理配置写入', NOW()),
  ('algo:execute', '算法门禁与发布执行', NOW()),
  ('algo:export', '算法治理数据导出', NOW());

-- admin：全部算法治理权限（与 '*' 并存，避免 '*' 被误删后整体失效）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0
   AND p.perm_code LIKE 'algo:%';

-- engineer：读写执行导出
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'engineer' AND r.deleted = 0
   AND p.perm_code IN (
     'algo:read', 'algo:write', 'algo:execute', 'algo:export'
   );

-- operator：只读 + 门禁重跑（执行）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'operator' AND r.deleted = 0
   AND p.perm_code IN ('algo:read', 'algo:execute');

-- viewer：只读
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'viewer' AND r.deleted = 0
   AND p.perm_code = 'algo:read';
