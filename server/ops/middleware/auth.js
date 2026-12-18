/**
 * 运维模块鉴权
 *
 * 复用治理模块 resolveRolePermissions 读取 dg_sys_role_perm；
 * 错误码按方案 6.1 使用 OPS-4010 / OPS-4030。
 */
const { resolveRolePermissions } = require('../../governance/middleware/auth');

function errorPrefixOf(req) {
  // 电源域（/api/power/v1）复用本中间件，错误码前缀统一为 PWR-
  // 算法治理域（/api/algo/v1）复用本中间件，错误码前缀统一为 ALG-
  // 技术治理域（/api/tech/v1）复用本中间件，错误码前缀统一为 TECH-
  const baseUrl = String(req.baseUrl || req.originalUrl || '');
  if (baseUrl.startsWith('/api/power')) return 'PWR';
  if (baseUrl.startsWith('/api/algo')) return 'ALG';
  if (baseUrl.startsWith('/api/tech')) return 'TECH';
  return 'OPS';
}

function sendAuthError(res, req, errorCode, message, status) {
  const prefix = errorPrefixOf(req);
  const code =
    typeof errorCode === 'string' && errorCode.startsWith('OPS-')
      ? `${prefix}-${errorCode.slice(4)}`
      : errorCode;
  res.status(status).json({
    success: false,
    errorCode: code,
    errorMessage: message,
    traceId: req.traceId,
  });
}

async function authenticateOps(req, res, next) {
  const operator = String(req.headers['x-dg-user'] || '').trim();
  const role = String(req.headers['x-dg-role'] || '').trim() || 'viewer';

  if (!operator) {
    sendAuthError(res, req, 'OPS-4010', '缺少 X-DG-User 身份', 401);
    return;
  }

  try {
    const perms = await resolveRolePermissions(role);
    if (!perms) {
      sendAuthError(res, req, 'OPS-4030', `未知角色: ${role}`, 403);
      return;
    }
    req.ctx = { operator, role, perms };
    next();
  } catch (error) {
    next(error);
  }
}

/** 权限点校验；domain 权限点形如 ops:domain:<code> */
function requireOpsPerm(...permissions) {
  return (req, res, next) => {
    const perms = req.ctx?.perms || [];
    if (
      perms.includes('*') ||
      permissions.some((permission) => perms.includes(permission))
    ) {
      next();
      return;
    }
    sendAuthError(
      res,
      req,
      'OPS-4030',
      `缺少权限: ${permissions.join(' 或 ')}`,
      403,
    );
  };
}

module.exports = { authenticateOps, requireOpsPerm };
