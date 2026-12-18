/**
 * 采集适配器公共能力
 *
 * 约定：适配器实现 { protocol, test(source), collect(source, task, templates) }
 * 统一超时、重试与错误包装，调度器不感知协议差异。
 */
class AdapterError extends Error {
  constructor(message, code = 'OPS-5020', details) {
    super(`[${code}] ${message}`);
    this.name = 'AdapterError';
    this.errorCode = code;
    this.details = details;
  }
}

function runWithTimeout(executor, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AdapterError(`采集请求超时(${timeoutMs}ms)`, 'OPS-5021'));
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve().then(() => executor(controller.signal)), timeout])
    .catch((error) => {
      if (error?.name === 'AbortError') {
        throw new AdapterError(`采集请求超时(${timeoutMs}ms)`, 'OPS-5021');
      }
      throw error;
    })
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}

/**
 * 重试：retries 为额外重试次数（0 表示只执行一次）
 * E6-7 要求：指数退避（base=500ms, factor=2, cap=30s），每次重试等待间隔递增
 */
async function withRetry(executor, { retries = 0, timeoutMs = 10000, baseDelayMs = 500, backoffFactor = 2, maxDelayMs = 30000 } = {}) {
  let lastError = null;
  const attempts = Math.max(0, Number(retries) || 0) + 1;
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await runWithTimeout(executor, timeoutMs);
    } catch (error) {
      lastError = error;
      if (index < attempts - 1) {
        // 指数退避：baseDelayMs * (backoffFactor ^ index)，上限 maxDelayMs
        const delay = Math.min(
          baseDelayMs * Math.pow(backoffFactor, index),
          maxDelayMs,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}

/** 按协议获取适配器；未实现的协议抛出统一错误 */
function getAdapter(protocol) {
  const normalized = String(protocol || '').toLowerCase();
  switch (normalized) {
    case 'http':
    case 'https':
      // 延迟 require，避免 base 与 http 循环依赖
      return require('./http');
    case 'snmp':
    case 'snmpv2c':
    case 'snmpv3':
      return require('./snmp');
    case 'modbus':
    case 'modbus-tcp':
    case 'modbustcp':
      return require('./modbus');
    default:
      throw new AdapterError(`暂不支持的采集协议: ${protocol || '(空)'}`, 'OPS-5010');
  }
}

module.exports = { AdapterError, runWithTimeout, withRetry, getAdapter };
