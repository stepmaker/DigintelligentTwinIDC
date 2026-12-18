/**
 * HTTP 采集适配器（P0）
 *
 * 安全约束（方案 0.6）：
 *   - 仅允许私网网段或 config_json.allowHosts 显式允许的主机；
 *   - 默认禁止回环地址，演示/本机联调需在数据源 config_json 中显式 allowLoopback=true；
 *   - 云元数据与链路本地地址（169.254.0.0/16、fe80::/10）永久禁止；
 *   - 禁止跟随重定向；响应体上限 2MB；按任务 timeout_ms 超时。
 *
 * 字段映射：config_json.mapping 支持两种写法
 *   { "cpu_usage": "cpu" }   ← 指标编码 → 响应字段路径（推荐）
 *   { "cpu": "cpu_usage" }   ← 响应字段 → 指标编码（兼容演示种子）
 */
const net = require('node:net');
const dns = require('node:dns').promises;
const { AdapterError, withRetry } = require('./base');

const DEFAULT_PATH = '/metrics';
const MAX_POINTS_PER_RUN = 5000;

function parseConfig(configJson) {
  if (!configJson) return {};
  if (typeof configJson === 'object') return configJson;
  try {
    return JSON.parse(configJson);
  } catch {
    throw new AdapterError('数据源 config_json 不是合法 JSON');
  }
}

function isLoopbackIp(ip) {
  if (net.isIPv4(ip)) return ip.startsWith('127.');
  return ['::1', '0:0:0:0:0:0:0:1'].includes(ip.toLowerCase());
}

function isMetadataOrLinkLocal(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (a === 169 && b === 254) || a === 0 || a >= 224;
  }
  const lower = ip.toLowerCase();
  return lower.startsWith('fe80') || lower.startsWith('ff') || lower === '::';
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  return (
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('::ffff:10.') ||
    lower.startsWith('::ffff:172.') ||
    lower.startsWith('::ffff:192.168.')
  );
}

/**
 * 校验目标主机。lookup 可注入，便于无网络单测。
 */
async function assertSafeTarget(url, config = {}, lookup = dns.lookup) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new AdapterError(`数据源地址非法: ${url}`, 'OPS-5022');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AdapterError(`仅支持 http/https，收到 ${parsed.protocol}`, 'OPS-5022');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const allowHosts = Array.isArray(config.allowHosts)
    ? config.allowHosts.map((item) => String(item).toLowerCase())
    : [];
  const allowlisted = allowHosts.includes(host.toLowerCase());
  const allowLoopback = config.allowLoopback === true;

  let addresses;
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    try {
      const records = await lookup(host, { all: true });
      addresses = records.map((record) => record.address);
    } catch {
      throw new AdapterError(`无法解析主机: ${host}`, 'OPS-5023');
    }
  }
  if (!addresses.length) throw new AdapterError(`无法解析主机: ${host}`, 'OPS-5023');

  for (const ip of addresses) {
    if (isLoopbackIp(ip)) {
      if (!allowLoopback && !allowlisted) {
        throw new AdapterError(`禁止访问回环地址: ${host}`, 'OPS-5024');
      }
      continue;
    }
    if (isMetadataOrLinkLocal(ip)) {
      throw new AdapterError(`禁止访问链路本地/元数据地址: ${host}`, 'OPS-5024');
    }
    if (!isPrivateIp(ip) && !allowlisted) {
      throw new AdapterError(`目标地址不在私网范围: ${host}`, 'OPS-5024');
    }
  }
  return { host, addresses };
}

function buildUrl(source, config) {
  if (config.url) return String(config.url);
  const host = String(source.host || '').trim();
  if (!host) throw new AdapterError('数据源缺少 host', 'OPS-5022');
  const hasScheme = /^https?:\/\//i.test(host);
  const scheme = hasScheme ? '' : `${config.scheme || 'http'}://`;
  const port = source.port || config.port;
  const portPart = port && !/:\d+$/.test(host) ? `:${port}` : '';
  const path = config.path || DEFAULT_PATH;
  return `${scheme}${host}${portPart}${path.startsWith('/') ? path : `/${path}`}`;
}

function readPath(payload, path) {
  if (!path) return undefined;
  return String(path)
    .split('.')
    .reduce((current, key) => (current == null ? undefined : current[key]), payload);
}

/** 从映射中解析某指标在响应里对应的字段路径 */
function resolveMetricPath(mapping, metricCode) {
  if (typeof mapping[metricCode] === 'string') return mapping[metricCode];
  const hit = Object.entries(mapping).find(([, value]) => value === metricCode);
  return hit ? hit[0] : metricCode;
}

function toPointValue(value, dataType) {
  if (value === undefined || value === null || value === '') return null;
  if (dataType === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { valueNum: null, valueText: String(value).slice(0, 255), quality: 0 };
    }
    return { valueNum: num, valueText: null, quality: 1 };
  }
  if (dataType === 'boolean') {
    return { valueNum: value ? 1 : 0, valueText: String(Boolean(value)), quality: 1 };
  }
  return { valueNum: null, valueText: String(value).slice(0, 255), quality: 1 };
}

/**
 * 将上游响应转换为标准化点位。payload 支持对象、对象数组、或 { data: [] }。
 */
function extractPoints(source, task, templates, payload, config, collectTime) {
  const mapping = config.mapping && typeof config.mapping === 'object' ? config.mapping : {};
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : [payload];
  const defaultAssetId = String(
    source.asset_id || source.assetId || config.assetId || '',
  ).trim();
  const points = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const assetId = String(item.assetId || item.asset_id || defaultAssetId || '').trim();
    if (!assetId) continue;
    for (const template of templates) {
      const value = readPath(item, resolveMetricPath(mapping, template.metric_code));
      const converted = toPointValue(value, template.data_type);
      if (!converted) continue;
      points.push({
        assetId,
        metricCode: template.metric_code,
        collectTime,
        valueNum: converted.valueNum,
        valueText: converted.valueText,
        quality: converted.quality,
      });
      if (points.length >= MAX_POINTS_PER_RUN) return points;
    }
  }
  return points;
}

async function readLimitedBody(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new AdapterError('上游响应超过大小上限', 'OPS-5025');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > maxBytes) {
      reader.cancel().catch(() => {});
      throw new AdapterError('上游响应超过大小上限(2MB)', 'OPS-5025');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function requestOptions(source, config, signal) {
  const headers = { accept: 'application/json', ...(config.headers || {}) };
  const method = String(config.method || 'GET').toUpperCase();
  const options = { method, headers, signal, redirect: 'manual' };
  if (method !== 'GET' && method !== 'HEAD') {
    options.headers['content-type'] = 'application/json';
    options.body =
      config.body === undefined
        ? JSON.stringify({ assetId: source.asset_id || source.assetId || '' })
        : typeof config.body === 'string'
          ? config.body
          : JSON.stringify(config.body);
  }
  return options;
}

async function fetchJson(source, task, config, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const url = buildUrl(source, config);
  await assertSafeTarget(url, config, options.lookup || undefined);

  const timeoutMs = Number(task.timeout_ms || task.timeoutMs || 10000);
  const retries = Number(task.retry_times ?? task.retryTimes ?? 1);
  const maxBytes = Number(options.maxResponseBytes || 2 * 1024 * 1024);

  const text = await withRetry(
    async (signal) => {
      const response = await fetchImpl(url, requestOptions(source, config, signal));
      if (response.status >= 300 && response.status < 400) {
        throw new AdapterError('禁止跟随重定向', 'OPS-5026');
      }
      if (!response.ok) {
        throw new AdapterError(`上游返回 HTTP ${response.status}`, 'OPS-5027');
      }
      return readLimitedBody(response, maxBytes);
    },
    { retries, timeoutMs },
  );

  try {
    return JSON.parse(text);
  } catch {
    throw new AdapterError('上游响应不是合法 JSON', 'OPS-5028');
  }
}

const httpAdapter = {
  protocol: 'http',

  /** 连通性测试：只做一次请求，不做指标映射 */
  async test(source, options = {}) {
    const config = parseConfig(source.config_json ?? source.configJson);
    const startedAt = Date.now();
    try {
      const payload = await fetchJson(
        source,
        { timeout_ms: options.timeoutMs || 10000, retry_times: 0 },
        config,
        options,
      );
      return {
        ok: true,
        status: 'ok',
        costMs: Date.now() - startedAt,
        sampleKeys: payload && typeof payload === 'object' ? Object.keys(payload).slice(0, 20) : [],
      };
    } catch (error) {
      return { ok: false, status: 'fail', costMs: Date.now() - startedAt, error: error.message };
    }
  },

  async collect(source, task, templates, options = {}) {
    const config = parseConfig(source.config_json ?? source.configJson);
    const payload = await fetchJson(source, task, config, options);
    const collectTime = options.now || new Date();
    const points = extractPoints(source, task, templates, payload, config, collectTime);
    if (points.length === 0) {
      throw new AdapterError('未从响应中提取到任何指标点位', 'OPS-5029');
    }
    return points;
  },
};

module.exports = httpAdapter;
module.exports.buildUrl = buildUrl;
module.exports.assertSafeTarget = assertSafeTarget;
module.exports.extractPoints = extractPoints;
module.exports.parseConfig = parseConfig;
module.exports.resolveMetricPath = resolveMetricPath;
module.exports.readLimitedBody = readLimitedBody;
module.exports.isPrivateIp = isPrivateIp;
module.exports.isLoopbackIp = isLoopbackIp;
