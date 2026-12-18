-- ============================================================================
-- AI 智能体模块权限种子（由治理迁移器执行，可重复执行）
-- 版本：016_seed_agent_permission
-- 依据：《AI 数字孪生数据中心智能体模块设计和实施方案》V1.1 §8.1
--
-- 注意：resolveRolePermissions 查库有结果时只返回库内权限点、不合并静态矩阵，
--       因此这里必须完整写入 admin 的 '*' 与全部 agent:* 权限点。
-- ============================================================================

INSERT IGNORE INTO dg_sys_permission (perm_code, perm_name, create_time)
VALUES
  ('agent:read', '智能体只读', NOW()),
  ('agent:write', '智能体操作', NOW()),
  ('agent:train:learn', '实训学习', NOW()),
  ('agent:train:author', '实训编制', NOW()),
  ('agent:train:review', '实训复评', NOW()),
  ('agent:train:admin', '实训管理', NOW());

-- admin：'*' + 全部 agent:*（兜底，避免 '*' 被误删后整体失效）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'admin' AND r.deleted = 0
   AND (p.perm_code = '*' OR p.perm_code LIKE 'agent:%');

-- engineer：只读 + 操作 + 学习 + 编制 + 复评（不含实训管理）
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'engineer' AND r.deleted = 0
   AND p.perm_code IN (
     'agent:read', 'agent:write', 'agent:train:learn', 'agent:train:author', 'agent:train:review'
   );

-- operator：只读 + 学习
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'operator' AND r.deleted = 0
   AND p.perm_code IN ('agent:read', 'agent:train:learn');

-- viewer：只读 + 学习
INSERT IGNORE INTO dg_sys_role_perm (role_id, perm_id, create_time)
SELECT r.id, p.id, NOW()
  FROM dg_sys_role r
  JOIN dg_sys_permission p
 WHERE r.role_code = 'viewer' AND r.deleted = 0
   AND p.perm_code IN ('agent:read', 'agent:train:learn');
