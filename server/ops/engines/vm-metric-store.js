/**
 * VictoriaMetrics MetricStore 实现（P2 可选）
 *
 * 与 MySQL 实现共享相同的函数签名：
 *   writeBatch / queryMetrics / latestValues / aggregateRollup
 *
 * VictoriaMetrics 写入接口：
 *   POST /api/v1/write  (prometheus remote_write 兼容协议)
 *   GET  /api/v1/query_range  (PromQL range query)
 *   GET  /api/v1/query     (即时查询)
 *
 * 通过 OPS_METRIC_STORE=vm 启用；VM 不可用时自动降级 MySQL。
 *
 * 配置（从 OPS_* 环境变量读取）：
 *   OPS_VM_URL         VictoriaMetrics 服务地址（默认 http://victoriametrics:8428）
 *   OPS_VM_USERNAME    基础认证用户名（可选）
 *   OPS_VM_PASSWORD    基础认证密码（可选）
 *   OPS_VM_TIMEOUT_MS  单请求超时（默认 10000）
 *   OPS_VM_MAX_POINTS  单次写入最大点数（默认 5000）
 */

const DEFAULT_VM_URL = 'http://victoriametrics:8428';
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_POINTS = 5000;
const MAX_POINT_BUFFER = 5000;

let vmWriteBuffer = [];
let lastVmWarn = 0;

function getVmConfig() {
  return {
    url: process.env.OPS_VM_URL || DEFAULT_VM_URL,
    username: process.env.OPS_VM_USERNAME,
    password: process.env.OPS_VM_PASSWORD,
    timeoutMs: Number(process.env.OPS_VM_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    maxPoints: Number(process.env.OPS_VM_MAX_POINTS) || DEFAULT_MAX_POINTS,
  };
}

/** 统一 fetch：超时 + 可选 Basic Auth */
async function vmFetch(path, options = {}) {
  const { url, username, password, timeoutMs } = getVmConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { ...options.headers };
    if (username && password) {
      const token = Buffer.from(`${username}:${password}`).toString('base64');
      headers.Authorization = `Basic ${token}`;
    }
    const resp = await fetch(`${url}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`VM HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    return resp;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

/** 把 Ops point 转成 Prometheus remote_write 时序格式 */
function toVmTimeseries(points) {
  const nowSec = Math.floor(Date.now() / 1000);
  return points
    .filter((p) => p.valueNum !== null && Number.isFinite(Number(p.valueNum)))
    .map((p) => {
      const timestamp = p.collectTime
        ? Math.floor(new Date(String(p.collectTime).replace(' ', 'T')).getTime() / 1000)
        : nowSec;
      return {
        metric: {
          __name__: p.metricCode,
          asset_id: p.assetId,
        },
        samples: [
          {
            value: Number(p.valueNum),
            timestamp: timestamp * 1000, // ms
          },
        ],
      };
    });
}

/** 批量写入 VictoriaMetrics */
async function writeToVm(points) {
  const timeseries = toVmTimeseries(points);
  if (timeseries.length === 0) return { written: 0 };

  // 分批（防止单次请求过大）
  const { maxPoints } = getVmConfig();
  let written = 0;
  for (let i = 0; i < timeseries.length; i += maxPoints) {
    const batch = timeseries.slice(i, i + maxPoints);
    const resp = await vmFetch('/api/v1/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-protobuf' },
      body: JSON.stringify({ timeseries: batch }),
    });
    if (resp.ok) written += batch.length;
  }
  return { written };
}

/** 写入接口：缓冲满或显式 flush */
async function writeBatch(points, options = {}) {
  const normalized = (points || []).filter(
    (p) =>
      p &&
      String(p.assetId || '').trim() &&
      String(p.metricCode || '').trim(),
  );
  vmWriteBuffer.push(...normalized);

  // 实时写入：如果禁用缓冲或缓冲足够小
  const { maxPoints } = getVmConfig();
  if (vmWriteBuffer.length >= Math.min(MAX_POINT_BUFFER, maxPoints)) {
    const flushBatch = vmWriteBuffer;
    vmWriteBuffer = [];
    try {
      const result = await writeToVm(flushBatch);
      return {
        written: result.written,
        buffered: 0,
        store: 'vm',
      };
    } catch (err) {
      // VM 不可用时降级写 MySQL（仅 latest）
      // 避免无意义的重复日志
      const now = Date.now();
      if (now - lastVmWarn > 60000) {
        console.warn(`[ops-vm] 写入失败，降级 MySQL latest: ${err.message}`);
        lastVmWarn = now;
      }
      vmWriteBuffer = [...flushBatch, ...vmWriteBuffer].slice(0, MAX_POINT_BUFFER * 2);
      // 降级调用 MySQL latest 写入
      const mysqlStore = require('./metric-store');
      return mysqlStore.writeBatch(normalized, options);
    }
  }

  return {
    written: 0,
    buffered: vmWriteBuffer.length,
    store: 'vm-buffered',
  };
}

/** 显式 flush 缓冲 */
async function flushBuffer() {
  if (vmWriteBuffer.length === 0) return 0;
  const batch = vmWriteBuffer;
  vmWriteBuffer = [];
  try {
    const result = await writeToVm(batch);
    return result.written;
  } catch (err) {
    console.warn(`[ops-vm] flush 失败，丢弃 ${batch.length} 点: ${err.message}`);
    return 0;
  }
}

/** 构造 PromQL range query */
function buildRangeQuery({ assetId, metricCode, from, to, stepSec }) {
  const step = stepSec ? `${stepSec}s` : '5m';
  return {
    query: `${metricCode}{asset_id="${assetId}"}`,
    start: from ? String(from).replace(' ', 'T') + 'Z' : undefined,
    end: to ? String(to).replace(' ', 'T') + 'Z' : undefined,
    step,
  };
}

async function queryMetrics({ assetId, metricCode, from, to, step } = {}) {
  const { metric } = require('../config').getOpsConfig();
  const stepSec = Number(step) || 300;
  const params = buildRangeQuery({
    assetId,
    metricCode,
    from,
    to,
    stepSec,
  });
  const search = new URLSearchParams(params);
  try {
    const resp = await vmFetch(`/api/v1/query_range?${search}`);
    const data = await resp.json();

    if (data.status !== 'success' || !data.data?.result || data.data.result.length === 0) {
      // VM 无数据时降级 MySQL
      const mysqlStore = require('./metric-store');
      return mysqlStore.queryMetrics({ assetId, metricCode, from, to, step });
    }

    const series = data.data.result[0];
    return {
      step: stepSec,
      mode: 'vm',
      from: params.start,
      to: params.end,
      points: series.values.map(([ts, value]) => ({
        time: new Date(Number(ts) * 1000)
          .toISOString()
          .replace('T', ' ')
          .slice(0, 19),
        value: Number(value),
        count: 1,
      })),
    };
  } catch (err) {
    const now = Date.now();
    if (now - lastVmWarn > 60000) {
      console.warn(`[ops-vm] query 失败，降级 MySQL: ${err.message}`);
      lastVmWarn = now;
    }
    const mysqlStore = require('./metric-store');
    return mysqlStore.queryMetrics({ assetId, metricCode, from, to, step });
  }
}

/** 即时查询 latest values */
async function latestValues({ assetIds = [], metricCodes = [] } = {}) {
  if (assetIds.length === 0) return [];
  const idList = assetIds.map((id) => String(id).trim()).slice(0, 500);
  const results = [];

  for (const assetId of idList) {
    let query;
    if (metricCodes.length > 0) {
      query = `{asset_id="${assetId}",__name__=~"${metricCodes.join('|')}"}`;
    } else {
      query = `{asset_id="${assetId}"}`;
    }
    try {
      const resp = await vmFetch(
        `/api/v1/query?query=${encodeURIComponent(query)}`,
      );
      const data = await resp.json();
      if (data.status === 'success' && data.data?.result) {
        for (const series of data.data.result) {
          results.push({
            assetId: series.metric.asset_id || assetId,
            metricCode: series.metric.__name__,
            collectTime: new Date(Number(series.value[0]) * 1000)
              .toISOString()
              .replace('T', ' ')
              .slice(0, 19),
            valueNum: Number(series.value[1]),
            quality: 1,
          });
        }
      }
    } catch (_err) {
      // 单 asset 失败不阻塞其他
    }
  }

  if (results.length === 0) {
    // 降级 MySQL
    const mysqlStore = require('./metric-store');
    return mysqlStore.latestValues({ assetIds, metricCodes });
  }
  return results;
}

/** aggregateRollup：VM 模式下 rollup 由 VM 查询引擎实时完成 */
async function aggregateRollup() {
  // VM 不需要定时 rollup，promQL 直接按 step 聚合
  // 定期 flush 缓冲即可
  const flushed = await flushBuffer();
  return { mode: 'vm', flushed };
}

/** VM 健康检查 */
async function healthCheck() {
  try {
    const resp = await vmFetch('/api/v1/status/buildinfo');
    return { ok: true, store: 'vm', url: getVmConfig().url };
  } catch (err) {
    return { ok: false, store: 'vm', reason: err.message };
  }
}

module.exports = {
  writeBatch,
  queryMetrics,
  latestValues,
  aggregateRollup,
  flushBuffer,
  healthCheck,
  getVmConfig,
};
