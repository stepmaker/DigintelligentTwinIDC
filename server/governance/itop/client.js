/**
 * iTop REST 1.3 只读客户端
 *
 * 约束：
 *   - 仅使用 core/check 与 core/get，禁止写接口；
 *   - 凭据只从环境变量读取（数据源仅保存环境变量名 auth_secret_env）；
 *   - 超时与重试可配置，网络异常指数退避重试。
 */
const { getConfig } = require('../config');

const RETRY_BASE_MS = 300;

class ItopError extends Error {
  constructor(message, { code = null, status = null, cause } = {}) {
    super(message);
    this.name = 'ItopError';
    this.code = code;
    this.status = status;
    this.cause = cause;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 解析数据源连接配置：数据源字段优先，其次环境变量 */
function resolveSourceConfig(source, env = process.env) {
  const baseUrl = String(source?.base_url || env.ITOP_BASE_URL || '').replace(
    /\/+$/,
    '',
  );
  const authUser = source?.auth_user || env.ITOP_API_USER || '';
  const secretEnv = source?.auth_secret_env || 'ITOP_API_KEY';
  const authPwd = env[secretEnv] || env.ITOP_API_KEY || '';
  return { baseUrl, authUser, authPwd, secretEnv };
}

function isRetryable(error) {
  if (error.code !== null && error.code !== undefined) return false;
  if (error.status && error.status >= 400 && error.status < 500) return false;
  return true;
}

/**
 * 调用 iTop REST。
 * @param {object} source dg_metadata_source 行
 * @param {string} operation core/check | core/get
 * @param {object} params 附加到 json_data 的参数
 * @param {object} options { timeoutMs, retries, fetchImpl, env }
 */
async function itopRequest(source, operation, params = {}, options = {}) {
  const { collect } = getConfig(options.env);
  const timeoutMs = options.timeoutMs || collect.timeoutMs;
  const maxRetries = options.retries ?? 2;
  const fetchImpl = options.fetchImpl || fetch;
  const { baseUrl, authUser, authPwd, secretEnv } = resolveSourceConfig(
    source,
    options.env,
  );

  if (!baseUrl) {
    throw new ItopError('未配置 iTop 地址（数据源 base_url 或 ITOP_BASE_URL）');
  }
  if (!authUser || !authPwd) {
    throw new ItopError(`未配置 iTop 账号或密钥（环境变量 ${secretEnv}）`);
  }

  const url = `${baseUrl}/webservices/rest.php`;
  const body = new URLSearchParams();
  body.set('version', '1.3');
  body.set('auth_user', authUser);
  body.set('auth_pwd', authPwd);
  body.set('json_data', JSON.stringify({ operation, ...params }));

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ItopError(`iTop 返回非 JSON: ${text.slice(0, 200)}`, {
          status: response.status,
        });
      }
      if (parsed.code !== undefined && parsed.code !== 0) {
        throw new ItopError(
          `iTop 错误 [code=${parsed.code}]: ${parsed.message || '未知错误'}`,
          { code: parsed.code, status: response.status },
        );
      }
      if (!response.ok) {
        throw new ItopError(`iTop HTTP ${response.status}`, {
          status: response.status,
        });
      }
      return parsed;
    } catch (error) {
      lastError =
        error instanceof ItopError
          ? error
          : new ItopError(`iTop 请求失败: ${error.message}`, { cause: error });
      if (attempt === maxRetries || !isRetryable(lastError)) break;
      await sleep(RETRY_BASE_MS * 3 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

/** 连通性测试：优先 core/check，旧版本不支持时回退到 core/get */
async function testConnection(source, options = {}) {
  const started = Date.now();
  try {
    try {
      await itopRequest(source, 'core/check', {}, options);
    } catch (error) {
      if (
        error instanceof ItopError &&
        error.code !== null &&
        /unknown|invalid|not supported/i.test(error.message)
      ) {
        await itopRequest(
          source,
          'core/get',
          {
            class: 'Rack',
            key: 'SELECT Rack',
            output_fields: 'id',
            limit: 1,
            page: 1,
          },
          options,
        );
      } else {
        throw error;
      }
    }
    return {
      reachable: true,
      message: 'iTop 连接正常',
      costMs: Date.now() - started,
    };
  } catch (error) {
    return {
      reachable: false,
      message: error.message,
      costMs: Date.now() - started,
    };
  }
}

/** 从 iTop 对象 key（如 Server::42）解析数字 ID */
function parseObjectId(key) {
  const match = String(key || '').match(/(\d+)\s*$/);
  return match ? Number(match[1]) : null;
}

/**
 * 拉取某类的全部对象（分页 + 去重）。
 * 增量优先 SELECT ... WHERE id > watermark；失败时回退全量。
 * 返回 { items, mode, maxId }。
 */
async function fetchClassObjects(source, itopClass, options = {}) {
  const { collect } = getConfig(options.env);
  const pageSize = options.pageSize || collect.pageSize;
  const watermarkId = Number(options.watermarkId) || null;
  const fetchImpl = options.fetchImpl;
  const seen = new Set();
  const items = [];
  let mode = watermarkId ? 'incremental' : 'full';
  let page = 1;

  const requestPage = (useWatermark, pageNo) =>
    itopRequest(
      source,
      'core/get',
      {
        class: itopClass,
        key: useWatermark
          ? `SELECT ${itopClass} WHERE id > ${watermarkId}`
          : `SELECT ${itopClass}`,
        output_fields: '*',
        limit: pageSize,
        page: pageNo,
      },
      { fetchImpl, env: options.env },
    );

  while (page <= 100) {
    let parsed;
    try {
      parsed = await requestPage(Boolean(watermarkId), page);
    } catch (error) {
      if (watermarkId && page === 1) {
        // 增量条件不被支持时回退全量
        mode = 'full-fallback';
        parsed = await requestPage(false, page);
      } else {
        throw error;
      }
    }

    const objects = parsed.objects || {};
    const entries = Object.entries(objects).map(([key, obj]) => ({
      key,
      id: parseObjectId(key),
      fields: obj?.fields || {},
    }));

    let newCount = 0;
    for (const entry of entries) {
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      items.push(entry);
      newCount += 1;
    }

    if (entries.length < pageSize || newCount === 0) break;
    page += 1;
  }

  const maxId = items.reduce(
    (max, item) => (item.id && item.id > max ? item.id : max),
    watermarkId || 0,
  );

  return { items, mode, maxId: maxId || null };
}

module.exports = {
  ItopError,
  resolveSourceConfig,
  itopRequest,
  testConnection,
  fetchClassObjects,
  parseObjectId,
};
