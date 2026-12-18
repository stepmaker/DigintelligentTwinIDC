/**
 * 治理审计写入
 *
 * 变更审计必须与业务写入在同一事务内，保证「改了但没记录」不会发生。
 * 操作日志允许失败，不阻断业务。
 */
const { getPool } = require('../db');

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function toJson(value) {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

/** 在事务连接上写入变更审计 */
async function recordChange(conn, payload) {
  const {
    bizType,
    bizId,
    changeType,
    before,
    after,
    operator,
    remark = null,
  } = payload;
  await conn.execute(
    `INSERT INTO dg_change_record
       (biz_type, biz_id, change_type, before_json, after_json, operator, operate_time, remark)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bizType,
      bizId,
      changeType,
      toJson(before),
      toJson(after),
      operator,
      formatNow(),
      remark,
    ],
  );
}

const RESOURCE_MAP = Object.freeze({
  standard: 'standard',
  sources: 'source',
  'collect-tasks': 'collect-task',
  imports: 'import',
  metadata: 'metadata',
  tags: 'tag',
  ledger: 'ledger',
  changes: 'change',
  'operation-logs': 'operation-log',
  // S4
  modeling: 'model',
  // S5
  'clean-jobs': 'clean-job',
  'clean-results': 'clean-result',
  'quality-jobs': 'quality-job',
  lineage: 'lineage',
  // S6
  roles: 'role',
  'user-scopes': 'user-scope',
  // §4.2.1 治理体系化
  'data-assets': 'data-asset',
  'service-catalog': 'service-catalog',
  'service-slas': 'service-sla',
  'service-metrics': 'service-metric',
  'data-classes': 'data-class',
  'lifecycle-archives': 'lifecycle-archive',
  'quality-owners': 'quality-owner',
  'quality-remediations': 'quality-remediation',
});

/**
 * 解析需要记操作日志的请求。
 * 仅记录治理写操作、执行类操作与导出；读请求不落日志。
 */
function resolveOperation(req) {
  const segments = String(req.path || '')
    .split('/')
    .filter(Boolean);
  const resource = RESOURCE_MAP[segments[0]];
  if (!resource) return null;
  const last = segments[segments.length - 1];

  if (req.method === 'GET' && (segments[1] === 'export' || last === 'error-report')) {
    return { action: 'export', resource };
  }
  if (req.method === 'GET' && resource === 'clean-result') {
    return { action: 'view', resource };
  }
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return null;
  }

  if (last === 'test') return { action: 'test', resource };
  if (last === 'run') return { action: 'run', resource };
  if (last === 'toggle') return { action: 'toggle', resource };
  if (last === 'validate') return { action: 'validate', resource };
  if (last === 'batch') return { action: 'batch', resource };

  if (resource === 'import') {
    if (req.method === 'POST' && segments.length === 1) return { action: 'import', resource };
  }

  // 元数据标签绑定：POST /metadata/{id}/tags、DELETE /metadata/{id}/tags/{tagId}
  if (resource === 'metadata' && segments.includes('tags')) {
    if (req.method === 'POST') return { action: 'bind-tag', resource };
    if (req.method === 'DELETE') return { action: 'unbind-tag', resource };
  }
  if (req.method === 'DELETE') return { action: 'delete', resource };
  if (req.method === 'POST') return { action: 'create', resource };
  return { action: 'update', resource };
}

/**
 * 操作日志中间件：挂在 authenticate 之后，覆盖权限校验失败（403）场景。
 * 写入失败不阻断业务。
 */
function operationLogMiddleware() {
  return (req, res, next) => {
    const meta = resolveOperation(req);
    if (!meta) {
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
      recordOperation({
        operator: req.ctx?.operator || 'unknown',
        role: req.ctx?.role || null,
        action: meta.action,
        resource: meta.resource,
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

/** 操作日志：独立写入，失败只告警 */
async function recordOperation(payload) {
  const {
    operator,
    role,
    action,
    resource,
    method,
    path,
    result,
    errorCode = null,
    ip = null,
    costMs = null,
    requestId = null,
  } = payload;
  try {
    await getPool().execute(
      `INSERT INTO dg_operation_log
         (operator, role_code, action, resource, method, path, result, error_code, ip, cost_ms, request_id, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        operator,
        role,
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
    console.error('[audit] 操作日志写入失败:', error.message);
  }
}

module.exports = { recordChange, recordOperation, operationLogMiddleware, resolveOperation };
