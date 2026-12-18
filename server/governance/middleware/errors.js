/**
 * 治理 API 统一错误与响应工具
 */
const { createLogger } = require('../../logger');

const logger = createLogger({ module: 'governance' });

class AppError extends Error {
  constructor(errorCode, message, status = 400, details) {
    super(message);
    this.name = 'AppError';
    this.errorCode = errorCode;
    this.status = status;
    this.details = details;
  }
}

function success(res, data, req) {
  res.json({ success: true, data, traceId: req?.traceId });
}

function fail(res, req, errorCode, errorMessage, status = 400, details) {
  res
    .status(status)
    .json({ success: false, errorCode, errorMessage, traceId: req?.traceId, details });
}

/** 包装异步路由，避免 unhandled rejection */
function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function mapDatabaseError(error) {
  if (error && error.code === 'ER_DUP_ENTRY') {
    return new AppError('DG-4002', '数据已存在（唯一约束冲突）', 409);
  }
  if (error && (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT')) {
    return new AppError('DG-5001', '数据库连接失败', 500);
  }
  return error;
}

function errorHandler(err, req, res, _next) {
  const mapped = mapDatabaseError(err);
  if (mapped instanceof AppError) {
    fail(res, req, mapped.errorCode, mapped.message, mapped.status, mapped.details);
    return;
  }
  logger.exception('未处理的治理接口异常', mapped, {
    traceId: req?.traceId,
    errorCode: 'DG-5000',
  });
  fail(res, req, 'DG-5000', mapped.message || '服务端异常', 500);
}

module.exports = { AppError, success, fail, asyncHandler, errorHandler };
