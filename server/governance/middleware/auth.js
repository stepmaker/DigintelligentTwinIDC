/**
 * 治理模块鉴权
 *
 * 身份来自网关注入的 X-DG-User / X-DG-Role 请求头（过渡方案，可被伪造）。
 * S6 起权限点以 dg_sys_role / dg_sys_role_perm 为准，查库失败时回退静态矩阵，
 * 保证迁移未执行或数据库短暂不可用时服务仍可用。
 */
const { query } = require('../db');

const ROLE_PERMISSIONS = Object.freeze({
  admin: ['*'],
  engineer: [
    'governance:read',
    'governance:write',
    'governance:execute',
    'governance:export',
    // 智慧运维（DG_SKIP_MIGRATION=1 或治理库不可用时的静态回退）
    'ops:read',
    'ops:write',
    'ops:execute',
    'ops:export',
    'ops:alert:ack',
    // 电源管理一级模块（方案 9.1 静态回退矩阵）
    'power:read',
    'power:write',
    'power:execute',
    'power:export',
    // 算法 / 技术治理
    'algo:read',
    'algo:write',
    'algo:execute',
    'algo:export',
    'tech:read',
    'tech:write',
    'tech:execute',
    'tech:export',
    // AI 智能体模块（P0-05 静态回退）
    'agent:read',
    'agent:write',
    'agent:train:learn',
    'agent:train:author',
    'agent:train:review',
  ],
  operator: [
    'governance:read',
    'governance:execute',
    'ops:read',
    'ops:execute',
    'ops:alert:ack',
    // operator：只读 + 控制执行，无配置写入与导出
    'power:read',
    'power:execute',
    'algo:read',
    'algo:execute',
    'tech:read',
    'tech:execute',
    // AI 智能体模块（P0-05 静态回退）
    'agent:read',
    'agent:train:learn',
  ],
  viewer: [
    'governance:read',
    'ops:read',
    'power:read',
    'algo:read',
    'tech:read',
    // AI 智能体模块（P0-05 静态回退）
    'agent:read',
    'agent:train:learn',
  ],
});

function sendAuthError(res, req, errorCode, message, status) {
  res.status(status).json({
    success: false,
    errorCode,
    errorMessage: message,
    traceId: req.traceId,
  });
}

/** 读取角色权限点；角色不存在返回 null */
async function resolveRolePermissions(roleCode) {
  // 先查静态矩阵（O(1)，DB 不可用 / 未迁移时立即回退）
  const staticPerms = ROLE_PERMISSIONS[roleCode];
  if (!staticPerms) return null;

  // DB 可用时用更权威的来源（迁移后生效）
  // P0 阶段 DB 权限表未迁移，静态矩阵就是真源，完全跳过 DB 查询。
  // 设置 DG_SKIP_ROLE_DB=0 或移除该环境变量可恢复 DB 查询。
  if (process.env.DG_SKIP_ROLE_DB === '0') {
    try {
      const rows = await query(
        `SELECT p.perm_code
           FROM dg_sys_role r
           JOIN dg_sys_role_perm rp ON rp.role_id = r.id
           JOIN dg_sys_permission p ON p.id = rp.perm_id
          WHERE r.role_code = ? AND r.deleted = 0`,
        [roleCode],
      );
      if (rows.length > 0) return rows.map((row) => row.perm_code);
    } catch (error) {
      console.warn('[auth] 权限表读取失败，回退静态矩阵:', error.message);
    }
  }
  return [...staticPerms];
}

async function authenticate(req, res, next) {
  const operator = String(req.headers['x-dg-user'] || '').trim();
  const role = String(req.headers['x-dg-role'] || '').trim() || 'viewer';

  if (!operator) {
    sendAuthError(res, req, 'DG-4010', '缺少 X-DG-User 身份', 401);
    return;
  }

  try {
    const perms = await resolveRolePermissions(role);
    if (!perms) {
      sendAuthError(res, req, 'DG-4030', `未知角色: ${role}`, 403);
      return;
    }
    req.ctx = { operator, role, perms };
    next();
  } catch (error) {
    next(error);
  }
}

function requirePerm(permission) {
  return (req, res, next) => {
    const perms = req.ctx?.perms || [];
    if (perms.includes('*') || perms.includes(permission)) {
      next();
      return;
    }
    sendAuthError(res, req, 'DG-4030', `缺少权限: ${permission}`, 403);
  };
}

module.exports = {
  authenticate,
  requirePerm,
  resolveRolePermissions,
  ROLE_PERMISSIONS,
};
