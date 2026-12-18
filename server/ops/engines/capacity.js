/**
 * I2 容量与部件预测（纯函数）
 *
 * 容量预测：线性/指数外推 + 阈值穿越日期 + 95% 置信区间；
 * 部件预测：磁盘/电源/光模块劣化趋势，输出风险分与预计剩余天数。
 *
 * 无足够样本时返回 status=insufficient，绝不填充默认值冒充结论。
 */
const DAY_MS = 24 * 60 * 60 * 1000;

const PART_RULES = [
  { partType: 'disk', metricCode: 'disk_health', direction: 'down', threshold: 60 },
  { partType: 'psu', metricCode: 'psu_health', direction: 'down', threshold: 70 },
  { partType: 'optical', metricCode: 'optical_rx_power_dbm', direction: 'down', threshold: -20 },
];

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function clamp(value, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseDay(value) {
  const text = String(value || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatDay(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function addDays(day, days) {
  const base = parseDay(day);
  if (base === null) return null;
  return formatDay(base + days * DAY_MS);
}

function dayDiff(later, earlier) {
  const a = parseDay(later);
  const b = parseDay(earlier);
  if (a === null || b === null) return null;
  return Math.round((a - b) / DAY_MS);
}

/** 归一化日序列：按日期升序、去重（保留最后一条）、过滤非法值 */
function normalizeSeries(series = []) {
  const byDay = new Map();
  for (const point of series) {
    const day = String(point.date ?? point.day ?? point.bucketTime ?? point.bucket_time ?? '').slice(0, 10);
    const value = Number(point.value ?? point.avgValue ?? point.avg_value);
    if (!parseDay(day) || !Number.isFinite(value)) continue;
    byDay.set(day, value);
  }
  return [...byDay.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function mean(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function fitLinear(points) {
  const n = points.length;
  if (n < 2) return null;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const sumX = xs.reduce((sum, value) => sum + value, 0);
  const sumY = ys.reduce((sum, value) => sum + value, 0);
  const sumXY = points.reduce((sum, point) => sum + point.x * point.y, 0);
  const sumXX = xs.reduce((sum, value) => sum + value * value, 0);
  const denominator = n * sumXX - sumX * sumX;
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-12) return null;
  const slope = (n * sumXY - sumX * sumY) / denominator;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  let sse = 0;
  let sst = 0;
  for (const point of points) {
    const predicted = intercept + slope * point.x;
    sse += (point.y - predicted) ** 2;
    sst += (point.y - meanY) ** 2;
  }
  const r2 = sst === 0 ? (sse === 0 ? 1 : 0) : 1 - sse / sst;
  const residualStd = n > 2 ? Math.sqrt(sse / (n - 2)) : 0;
  return {
    algorithm: 'linear',
    slope,
    intercept,
    r2: clamp(r2, 0, 1),
    residualStd,
    predict: (x) => intercept + slope * x,
  };
}

function fitExponential(points) {
  if (points.length < 2 || points.some((point) => point.y <= 0)) return null;
  const transformed = points.map((point) => ({ x: point.x, y: Math.log(point.y) }));
  const base = fitLinear(transformed);
  if (!base) return null;
  const predict = (x) => Math.exp(base.intercept + base.slope * x);
  const ys = points.map((point) => point.y);
  const meanY = mean(ys);
  let sse = 0;
  let sst = 0;
  for (const point of points) {
    sse += (point.y - predict(point.x)) ** 2;
    sst += (point.y - meanY) ** 2;
  }
  const r2 = sst === 0 ? (sse === 0 ? 1 : 0) : 1 - sse / sst;
  return {
    algorithm: 'exponential',
    slope: base.slope,
    intercept: base.intercept,
    r2: clamp(r2, 0, 1),
    residualStd: Math.sqrt(sse / Math.max(1, points.length - 2)),
    predict,
    logSlope: base.slope,
  };
}

/**
 * 容量预测。
 * @param {object} options
 * @param {Array<{date:string,value:number}>} options.series 日粒度序列
 * @param {number} options.threshold 阈值（百分比或绝对值）
 * @param {number} [options.horizonDays=90]
 * @param {number} [options.minDays=7]
 * @param {number} [options.minPoints=7]
 */
function forecastCapacity({
  series = [],
  threshold,
  horizonDays = 90,
  minDays = 7,
  minPoints = 7,
} = {}) {
  const normalized = normalizeSeries(series);
  const base = {
    sampleCount: normalized.length,
    currentValue: normalized.length ? round(normalized[normalized.length - 1].value) : null,
    thresholdValue: Number.isFinite(Number(threshold)) ? round(Number(threshold)) : null,
    crossDate: null,
    daysToCross: null,
    algorithm: 'linear',
    slope: null,
    intercept: null,
    r2: null,
    ciLow: null,
    ciHigh: null,
    confidence: 0,
    status: 'insufficient',
    evidence: {},
  };

  if (normalized.length < minPoints) {
    return { ...base, evidence: { reason: `样本不足：${normalized.length}/${minPoints}` } };
  }
  const spanDays = dayDiff(normalized[normalized.length - 1].date, normalized[0].date);
  if (spanDays === null || spanDays < minDays) {
    return { ...base, evidence: { reason: `时间跨度不足：${spanDays ?? 0}/${minDays} 天` } };
  }
  if (!Number.isFinite(Number(threshold))) {
    return { ...base, evidence: { reason: '阈值未配置，拒绝输出穿越日期' } };
  }

  const first = parseDay(normalized[0].date);
  const points = normalized.map((point) => ({
    x: Math.round((parseDay(point.date) - first) / DAY_MS),
    y: point.value,
  }));
  const linear = fitLinear(points);
  const exponential = fitExponential(points);
  if (!linear) {
    return { ...base, evidence: { reason: '序列无有效趋势（分母为 0）' } };
  }
  const model = exponential && exponential.r2 > linear.r2 + 0.05 ? exponential : linear;
  const last = normalized[normalized.length - 1];
  const lastX = points[points.length - 1].x;
  const lastValue = last.value;
  const dailySlope = model.algorithm === 'exponential'
    ? lastValue * (Math.exp(model.logSlope) - 1)
    : model.slope;

  let daysToCross = null;
  let crossDate = null;
  if (lastValue >= threshold) {
    daysToCross = 0;
    crossDate = last.date;
  } else if (dailySlope > 1e-9) {
    if (model.algorithm === 'exponential') {
      const targetX = (Math.log(threshold) - model.intercept) / model.logSlope;
      if (Number.isFinite(targetX)) daysToCross = Math.max(0, Math.ceil(targetX - lastX));
    } else {
      const targetX = (threshold - model.intercept) / model.slope;
      if (Number.isFinite(targetX)) daysToCross = Math.max(0, Math.ceil(targetX - lastX));
    }
    if (daysToCross !== null && daysToCross <= horizonDays) {
      crossDate = addDays(last.date, daysToCross);
    } else if (daysToCross !== null && daysToCross > horizonDays) {
      daysToCross = null;
    }
  }

  const meanX = mean(points.map((point) => point.x));
  const sxx = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  let ciLow = null;
  let ciHigh = null;
  if (Number.isFinite(model.residualStd)) {
    const evalX = daysToCross !== null ? lastX + daysToCross : lastX;
    const se = model.residualStd * Math.sqrt(
      1 + 1 / points.length + (sxx === 0 ? 0 : (evalX - meanX) ** 2 / sxx),
    );
    const predicted = model.predict(evalX);
    ciLow = round(predicted - 1.96 * se);
    ciHigh = round(predicted + 1.96 * se);
  }

  const confidence = round(
    clamp(model.r2 * (normalized.length >= 30 ? 1 : 0.8), 0, 1),
    3,
  );
  const status = model.r2 < 0.5 || normalized.length < 14 ? 'degraded' : 'ok';

  return {
    ...base,
    algorithm: model.algorithm,
    slope: round(dailySlope, 6),
    intercept: round(model.intercept, 6),
    r2: round(model.r2),
    crossDate,
    daysToCross,
    ciLow,
    ciHigh,
    confidence,
    status,
    evidence: {
      sampleCount: normalized.length,
      windowDays: spanDays,
      lastDate: last.date,
      lastValue: round(lastValue),
      threshold: round(Number(threshold)),
      algorithm: model.algorithm,
      r2: round(model.r2),
      residualStd: round(model.residualStd),
      dailySlope: round(dailySlope, 6),
      horizonDays,
      modelSelectedReason: model.algorithm === 'exponential'
        ? '指数模型 R² 优于线性模型 0.05 以上'
        : '线性模型拟合更优或指数模型不可用',
    },
  };
}

/**
 * 部件劣化预测。
 * @param {object} options
 * @param {Array} options.series
 * @param {object} options.rule {partType, metricCode, direction, threshold}
 * @param {number} [options.minPoints=7]
 */
function predictPartFailure({ series = [], rule, minPoints = 7 } = {}) {
  const normalized = normalizeSeries(series);
  const threshold = Number(rule?.threshold);
  const direction = rule?.direction === 'up' ? 'up' : 'down';
  const base = {
    partType: rule?.partType || 'unknown',
    metricCode: rule?.metricCode || null,
    direction,
    thresholdValue: Number.isFinite(threshold) ? round(threshold) : null,
    sampleCount: normalized.length,
    currentValue: normalized.length ? round(normalized[normalized.length - 1].value) : null,
    slope: null,
    riskScore: 0,
    etaDays: null,
    status: 'insufficient',
    evidence: {},
  };
  if (normalized.length < minPoints || !Number.isFinite(threshold)) {
    return {
      ...base,
      evidence: { reason: `样本不足或阈值缺失：${normalized.length}/${minPoints}` },
    };
  }

  const first = parseDay(normalized[0].date);
  const points = normalized.map((point) => ({
    x: Math.round((parseDay(point.date) - first) / DAY_MS),
    y: point.value,
  }));
  const fit = fitLinear(points);
  if (!fit) {
    return { ...base, evidence: { reason: '序列无有效趋势' } };
  }
  const last = normalized[normalized.length - 1];
  const current = last.value;
  const distance = direction === 'down' ? current - threshold : threshold - current;
  const scale = Math.max(Math.abs(threshold) * 0.5, 1);
  const proximity = distance <= 0 ? 1 : clamp(1 - distance / scale, 0, 1);
  const toward = direction === 'down' ? -fit.slope : fit.slope;
  const trend = toward > 0 ? clamp((toward * 30) / Math.max(distance, scale * 0.2), 0, 1) : 0;
  const risk = clamp(
    (0.55 * proximity + 0.45 * trend) * (0.65 + 0.35 * clamp(fit.r2, 0, 1)),
    0,
    1,
  );
  const etaDays = toward > 0 && distance > 0
    ? Math.min(3650, Math.ceil(distance / toward))
    : distance <= 0
      ? 0
      : null;
  const status = risk >= 0.8
    ? 'critical'
    : risk >= 0.6
      ? 'warning'
      : risk >= 0.4
        ? 'watch'
        : 'normal';

  return {
    ...base,
    currentValue: round(current),
    slope: round(fit.slope, 6),
    riskScore: round(risk, 3),
    etaDays,
    status,
    evidence: {
      sampleCount: normalized.length,
      lastDate: last.date,
      currentValue: round(current),
      threshold: round(threshold),
      distance: round(distance),
      dailySlope: round(fit.slope, 6),
      r2: round(fit.r2),
      proximity: round(proximity),
      trend: round(trend),
      reason: `当前 ${round(current)}，阈值 ${round(threshold)}，距阈值 ${round(distance)}，风险 ${round(risk, 3)}`,
    },
  };
}

module.exports = {
  DAY_MS,
  PART_RULES,
  parseDay,
  formatDay,
  addDays,
  dayDiff,
  normalizeSeries,
  mean,
  fitLinear,
  fitExponential,
  forecastCapacity,
  predictPartFailure,
};
