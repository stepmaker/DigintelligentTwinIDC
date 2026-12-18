/**
 * 运维操作日志
 *
 * 记录范围：所有非 GET 的运维请求（写操作、执行类操作）。
 * 写入 ops_oper_log，失败只告警，不阻断业务。
 */
const { getOpsPool } = require('../db');
const { formatNow } = require('../common/utils');

function resolveAction(req) {
  const segments = String(req.path || '')
    .split('/')
    .filter(Boolean);
  const last = segments[segments.length - 1];
  if (last === 'test') return 'test';
  if (last === 'bulk-from-assets') return 'bulk-create';
  if (req.method === 'POST') return 'create';
  if (req.method === 'PUT' || req.method === 'PATCH') return 'update';
  if (req.method === 'DELETE') return 'delete';
  return 'execute';
}

/**
 * 操作审计中间件
 * @param {object} [options]
 * @param {string} [options.resourcePrefix] 资源名前缀（技术治理固定 tech-，便于按域检索）
 */
function opsOperationLogMiddleware(options = {}) {
  const { resourcePrefix = '' } = options;
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const startedAt = Date.now();
    let errorCode = null;
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (body && body.success === false && body.errorCode) {
        errorCode = body.errorCode;
      }
      return originalJson(body);
    };

    res.on('finish', () => {
      const segments = String(req.path || '')
        .split('/')
        .filter(Boolean);
      recordOperation({
        operator: req.ctx?.operator || 'unknown',
        roleCode: req.ctx?.role || null,
        action: resolveAction(req),
        resource: `${resourcePrefix}${segments[0] || ''}` || null,
        method: req.method,
        path: String(req.originalUrl || req.path).slice(0, 512),
        result: res.statusCode < 400 ? 'success' : 'fail',
        errorCode,
        ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || null,
        costMs: Date.now() - startedAt,
        requestId: req.traceId || null,
      });
    });

    next();
  };
}

async function recordOperation(payload) {
  const {
    operator,
    roleCode = null,
    action,
    resource = null,
    method = null,
    path = null,
    result,
    errorCode = null,
    ip = null,
    costMs = null,
    requestId = null,
  } = payload;
  try {
    await getOpsPool().execute(
      `INSERT INTO ops_oper_log
         (operator, role_code, action, resource, method, path, result, error_code, ip, cost_ms, request_id, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        operator,
        roleCode,
        action,
        resource,
        method,
        path,
        result,
        errorCode,
        ip,
        costMs,
        requestId,
        formatNow(),
      ],
    );
  } catch (error) {
    console.error('[ops-audit] 操作日志写入失败:', error.message);
  }
}

module.exports = { opsOperationLogMiddleware, recordOperation };
