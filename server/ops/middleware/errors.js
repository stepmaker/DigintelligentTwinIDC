/**
 * 运维 API 统一错误与响应工具
 *
 * 结构与治理模块保持一致：{ success, errorCode, errorMessage, traceId, data }
 * 错误码前缀 OPS-。
 */
const { createLogger } = require('../../logger');

const logger = createLogger({ module: 'ops' });

class OpsError extends Error {
  constructor(errorCode, message, status = 400, details) {
    super(message);
    this.name = 'OpsError';
    this.errorCode = errorCode;
    this.status = status;
    this.details = details;
  }
}

function success(res, data, req) {
  res.json({ success: true, data, traceId: req?.traceId });
}

function fail(res, req, errorCode, errorMessage, status = 400, details) {
  res.status(status).json({
    success: false,
    errorCode,
    errorMessage,
    traceId: req?.traceId,
    details,
  });
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function mapDatabaseError(error, prefix = 'OPS') {
  if (error && error.code === 'ER_DUP_ENTRY') {
    return new OpsError(`${prefix}-4090`, '数据已存在（唯一约束冲突）', 409);
  }
  if (error && ['ECONNREFUSED', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR'].includes(error.code)) {
    return new OpsError(`${prefix}-5001`, '数据库连接失败', 500);
  }
  if (error && error.code === 'OPS_DEP_MISSING') {
    return new OpsError(`${prefix}-5001`, error.message, 500);
  }
  return error;
}

/**
 * 生成指定前缀的错误处理中间件。
 * 运维域用 OPS-，电源域用 PWR-；鉴权/校验等复用中间件抛出的 OPS- 码会被改写为该前缀。
 */
function createErrorHandler(prefix = 'OPS') {
  const normalizeCode = (code) =>
    typeof code === 'string' && code.startsWith('OPS-')
      ? `${prefix}-${code.slice(4)}`
      : code;

  return function errorHandler(err, req, res, _next) {
    const mapped = mapDatabaseError(err, prefix);
    if (mapped instanceof OpsError) {
      fail(
        res,
        req,
        normalizeCode(mapped.errorCode),
        mapped.message,
        mapped.status,
        mapped.details,
      );
      return;
    }
    logger.exception('未处理的运维接口异常', mapped, {
      traceId: req?.traceId,
      errorCode: `${prefix}-5000`,
    });
    fail(res, req, `${prefix}-5000`, mapped.message || '服务端异常', 500);
  };
}

const errorHandler = createErrorHandler('OPS');

module.exports = {
  OpsError,
  success,
  fail,
  asyncHandler,
  createErrorHandler,
  errorHandler,
};
