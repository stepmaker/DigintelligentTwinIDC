/**
 * 评估漂移聚合纯函数（方案 10.6 A4-F1 / A4-F5 / A4-U3）
 *
 * 约束：
 *   - 只做统计与映射，不访问数据库，便于单元测试覆盖空数据/单版本/多版本边界；
 *   - 无样本时返回 null 而不是 0，前端据此显示“样本不足”；
 *   - 时间统一 'YYYY-MM-DD HH:mm:ss'（Asia/Shanghai，由连接池时区保证）。
 */

const METRIC_DEFINITIONS = Object.freeze([
  { key: 'accuracy', column: 'accuracy' },
  { key: 'recall', column: 'recall' },
  { key: 'falsePositiveRate', column: 'false_positive_rate' },
  { key: 'latencyMs', column: 'latency_ms' },
]);

const DRIFT_STATUSES = Object.freeze(['ok', 'watch', 'drift', 'insufficient']);
const RETRAIN_STATUSES = Object.freeze([
  'pending',
  'approved',
  'rejected',
  'published',
  'cancelled',
]);

const SOURCE_TABLES = Object.freeze({
  evaluate: 'ops_model_eval',
  drift: 'ops_model_drift',
  retrain: 'ops_retrain_request',
});

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** Date → 'YYYY-MM-DD HH:mm:ss'；已是字符串时原样返回 */
function formatDateTime(value = new Date()) {
  if (typeof value === 'string') return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** 窗口起始时间：now - windowDays 天 */
function windowStartText(windowDays, now = new Date()) {
  const days = Number(windowDays) > 0 ? Number(windowDays) : 30;
  return formatDateTime(new Date(now.getTime() - days * 24 * 3600 * 1000));
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function average(values) {
  if (!values || values.length === 0) return null;
  const sum = values.reduce((total, item) => total + item, 0);
  return Number((sum / values.length).toFixed(6));
}

/**
 * 评估汇总：空集合返回 hasData=false 与 null 指标，禁止用 0 冒充达标。
 * @param {Array<object>} rows ops_model_eval 行（可含 model_id / sample_count / create_time）
 */
function summarizeEvaluations(rows = []) {
  const modelIds = new Set();
  const samples = {};
  for (const definition of METRIC_DEFINITIONS) samples[definition.key] = [];
  let sampleCount = 0;
  let latestAt = null;

  for (const row of rows) {
    if (row.model_id !== undefined && row.model_id !== null) {
      modelIds.add(String(row.model_id));
    }
    sampleCount += Number(row.sample_count || 0);
    for (const definition of METRIC_DEFINITIONS) {
      const value = toNumberOrNull(row[definition.column]);
      if (value !== null) samples[definition.key].push(value);
    }
    const time = row.create_time ? String(row.create_time) : null;
    if (time && (!latestAt || time > latestAt)) latestAt = time;
  }

  const metrics = {};
  for (const definition of METRIC_DEFINITIONS) {
    metrics[definition.key] = average(samples[definition.key]);
  }

  return {
    evalCount: rows.length,
    modelCount: modelIds.size,
    sampleCount,
    hasData: rows.length > 0,
    latestAt,
    metrics,
  };
}

/**
 * 漂移汇总：按 status 计数；drift 视为“需重跑门禁”。
 * @param {Array<object>} rows 每行至少包含 status / computed_at
 */
function summarizeDrift(rows = []) {
  const summary = { total: 0, latestAt: null, needsGateRerun: 0 };
  for (const status of DRIFT_STATUSES) summary[status] = 0;
  for (const row of rows) {
    const total = Number(row.total === undefined ? 1 : row.total) || 0;
    summary.total += total;
    const status = String(row.status || '');
    if (DRIFT_STATUSES.includes(status)) {
      summary[status] += total;
      if (status === 'drift') summary.needsGateRerun += total;
    }
    const time = row.computed_at ? String(row.computed_at) : null;
    if (time && (!summary.latestAt || time > summary.latestAt)) summary.latestAt = time;
  }
  return summary;
}

/** 再训练申请计数：未知状态忽略，避免脏数据污染统计 */
function summarizeRetrain(rows = []) {
  const summary = { total: 0 };
  for (const status of RETRAIN_STATUSES) summary[status] = 0;
  for (const row of rows) {
    const total = Number(row.total === undefined ? 1 : row.total) || 0;
    summary.total += total;
    const status = String(row.status || '');
    if (RETRAIN_STATUSES.includes(status)) summary[status] += total;
  }
  return summary;
}

/** drift 结论联动：仅 drift 需要重跑门禁，watch 只提示观察 */
function driftGateHint(status) {
  if (status === 'drift') return '漂移超出阈值，需重跑门禁后再评估发布';
  if (status === 'watch') return '漂移接近阈值，建议关注并补充评估样本';
  if (status === 'insufficient') return '评估次数不足，无法判定漂移';
  return null;
}

function mapDriftRow(row) {
  const status = String(row.status || '');
  return {
    id: row.id,
    driftNo: row.drift_no,
    modelCode: row.model_code,
    modelVersion: row.model_version,
    sceneCode: row.scene_code,
    baselineAccuracy: toNumberOrNull(row.baseline_accuracy),
    currentAccuracy: toNumberOrNull(row.current_accuracy),
    driftScore: toNumberOrNull(row.drift_score),
    threshold: toNumberOrNull(row.threshold_value),
    status,
    sampleCount: Number(row.sample_count || 0),
    windowStart: row.window_start || null,
    windowEnd: row.window_end || null,
    computedAt: row.computed_at || null,
    needsGateRerun: status === 'drift',
    gateHint: driftGateHint(status),
  };
}

function mapRetrainRow(row) {
  return {
    id: row.id,
    requestNo: row.request_no,
    modelCode: row.model_code,
    sceneCode: row.scene_code,
    driftId: row.drift_id,
    triggerType: row.trigger_type,
    status: row.status,
    reason: row.reason,
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
    publishedVersion: row.published_version,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

/** 同一模型多次评估取最新一条（无排序假设，按 create_time + id 比较） */
function pickLatestByModel(rows = []) {
  const latest = new Map();
  for (const row of rows) {
    const key = String(row.model_id);
    const current = latest.get(key);
    if (!current) {
      latest.set(key, row);
      continue;
    }
    const time = String(row.create_time || '');
    const currentTime = String(current.create_time || '');
    if (time > currentTime || (time === currentTime && Number(row.id) > Number(current.id))) {
      latest.set(key, row);
    }
  }
  return [...latest.values()];
}

/** 按 (model_code, model_version) 取最新漂移记录 */
function pickLatestDriftByModelVersion(rows = []) {
  const latest = new Map();
  for (const row of rows) {
    const key = `${row.model_code}::${row.model_version}`;
    const current = latest.get(key);
    if (!current) {
      latest.set(key, row);
      continue;
    }
    const time = String(row.computed_at || '');
    const currentTime = String(current.computed_at || '');
    if (time > currentTime || (time === currentTime && Number(row.id) > Number(current.id))) {
      latest.set(key, row);
    }
  }
  return latest;
}

function buildOpsLinks({ algoCode, modelCode }) {
  const code = algoCode || modelCode || '';
  return {
    opsModel: `/ops/model?modelCode=${encodeURIComponent(code)}`,
    opsAdaptive: `/ops/adaptive?modelCode=${encodeURIComponent(code)}`,
    gate: `/algorithm/gate?algoCode=${encodeURIComponent(code)}`,
  };
}

module.exports = {
  METRIC_DEFINITIONS,
  DRIFT_STATUSES,
  RETRAIN_STATUSES,
  SOURCE_TABLES,
  formatDateTime,
  windowStartText,
  average,
  summarizeEvaluations,
  summarizeDrift,
  summarizeRetrain,
  driftGateHint,
  mapDriftRow,
  mapRetrainRow,
  pickLatestByModel,
  pickLatestDriftByModelVersion,
  buildOpsLinks,
};
