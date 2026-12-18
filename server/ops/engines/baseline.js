/**
 * I1 动态基线（方案 I1-1）
 *
 * 口径固定为：按时段/周期分桶 → 每桶计算移动中位数、EWMA、均值与标准差，
 * 上/下界 = 中位数 ± sigma × 有效标准差。纯函数，不访问数据库。
 *
 * 设计取舍：
 *   - 中位数抗离群，作为基线中心；EWMA 反映近期趋势，单独暴露供解释；
 *   - 标准差异常为 0 时用「中位数 1% 且不小于 0.001」兜底，避免任何微小波动被判成无穷偏离；
 *   - 样本不足的桶置信度低，调用方必须按置信度过滤，不得直接告警。
 */
const { OpsError } = require('../middleware/errors');

const GRANULARITIES = ['hour', 'day', 'all'];
const DEFAULT_SIGMA = 3;
const DEFAULT_MIN_SAMPLES = 5;
const DEFAULT_ALPHA = 0.3;

function toDate(value) {
  if (value instanceof Date) return value;
  const text = String(value || '').replace(' ', 'T');
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new OpsError('OPS-4101', `无效时间: ${value}`, 400);
  return date;
}

function round(value, digits = 4) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

/** 时段分桶：hour=星期几+小时，day=星期几，all=全时段 */
function bucketKey(value, granularity = 'hour') {
  if (!GRANULARITIES.includes(granularity)) {
    throw new OpsError('OPS-4101', `不支持的分桶粒度: ${granularity}`, 400);
  }
  if (granularity === 'all') return 'all';
  const date = toDate(value);
  const weekday = date.getDay();
  if (granularity === 'day') return `wd${weekday}`;
  return `wd${weekday}-h${String(date.getHours()).padStart(2, '0')}`;
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, item) => sum + item, 0) / values.length;
}

/** 样本标准差（n-1）；n<2 时为 0 */
function stdDev(values, center = mean(values)) {
  if (!values.length || center === null) return 0;
  if (values.length < 2) return 0;
  const variance =
    values.reduce((sum, item) => sum + (item - center) ** 2, 0) / (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/** 中位数绝对偏差 × 1.4826，作为稳健标准差的参考值写入证据 */
function robustSigma(values, center) {
  if (!values.length) return 0;
  const abs = values.map((item) => Math.abs(item - center));
  return (median(abs) || 0) * 1.4826;
}

/** EWMA：返回完整序列与末值；alpha 越大越贴近最新值 */
function ewma(values, alpha = DEFAULT_ALPHA) {
  const weight = Number(alpha);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 1) {
    throw new OpsError('OPS-4101', 'alpha 必须在 (0, 1] 区间', 400);
  }
  if (!values.length) return { series: [], value: null };
  const series = [values[0]];
  for (let index = 1; index < values.length; index += 1) {
    series.push(weight * values[index] + (1 - weight) * series[index - 1]);
  }
  return { series, value: series[series.length - 1] };
}

/** 居中移动中位数 */
function movingMedian(values, windowSize = 5) {
  const size = Math.max(1, Math.floor(Number(windowSize) || 1));
  return values.map((_, index) => {
    const half = Math.floor(size / 2);
    const start = Math.max(0, index - half);
    const end = Math.min(values.length, index + half + 1);
    return median(values.slice(start, end));
  });
}

function effectiveStd(std, center) {
  const numeric = Number(std);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  return Math.max(Math.abs(Number(center) || 0) * 0.01, 0.001);
}

function confidenceOf(sampleCount, minSamples = DEFAULT_MIN_SAMPLES) {
  if (sampleCount <= 0) return 0;
  const target = Math.max(minSamples * 4, 20);
  return round(Math.min(1, sampleCount / target), 3);
}

/**
 * 单桶统计。
 * @param {Array<{time: Date|string, value: number}>} points 必须已排序或由本函数排序
 */
function summarize(points, options = {}) {
  const sigma = Number(options.sigma ?? DEFAULT_SIGMA);
  const alpha = Number(options.alpha ?? DEFAULT_ALPHA);
  const minSamples = Number(options.minSamples ?? DEFAULT_MIN_SAMPLES);
  const ordered = [...points]
    .filter((point) => Number.isFinite(Number(point.value)))
    .sort((a, b) => toDate(a.time).getTime() - toDate(b.time).getTime());
  const values = ordered.map((point) => Number(point.value));
  const center = median(values);
  const average = mean(values);
  const std = stdDev(values, average);
  const ewmaResult = ewma(values, alpha);
  const effective = effectiveStd(std, center);
  return {
    sampleCount: values.length,
    median: round(center),
    mean: round(average),
    std: round(std),
    robustSigma: round(robustSigma(values, center)),
    ewma: round(ewmaResult.value),
    movingMedian: round(movingMedian(values, Math.min(5, values.length))[values.length - 1] ?? null),
    sigma,
    effectiveStd: round(effective, 6),
    upper: center === null ? null : round(center + sigma * effective),
    lower: center === null ? null : round(center - sigma * effective),
    confidence: confidenceOf(values.length, minSamples),
    minSamplesMet: values.length >= minSamples,
    firstTime: ordered[0]?.time ?? null,
    lastTime: ordered[ordered.length - 1]?.time ?? null,
  };
}

/**
 * 按时段分桶计算基线，并额外给出 all 全时段回退基线。
 * @param {Array<{time: Date|string, value: number}>} points
 * @returns {{ buckets: Array<object>, fallback: object|null }}
 */
function computeBaselines(points, options = {}) {
  const granularity = options.granularity || 'hour';
  if (!GRANULARITIES.includes(granularity)) {
    throw new OpsError('OPS-4101', `不支持的分桶粒度: ${granularity}`, 400);
  }
  const groups = new Map();
  for (const point of points) {
    if (!Number.isFinite(Number(point.value))) continue;
    const key = bucketKey(point.time, granularity);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  const buckets = [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, items]) => ({
      bucketKey: key,
      granularity,
      ...summarize(items, options),
    }));
  const usable = points.filter((point) => Number.isFinite(Number(point.value)));
  const fallback = usable.length
    ? { bucketKey: 'all', granularity, ...summarize(usable, options) }
    : null;
  return { buckets, fallback };
}

/** 选择评估用基线：优先精确匹配时段桶，其次 all 回退 */
function selectBaseline(baselines, key) {
  if (!Array.isArray(baselines) || baselines.length === 0) return null;
  const exact = baselines.find((item) => item.bucketKey === key);
  if (exact) return { ...exact, matched: 'bucket' };
  const fallback = baselines.find((item) => item.bucketKey === 'all');
  return fallback ? { ...fallback, matched: 'fallback' } : null;
}

/** 偏离度 → 严重级别；阈值固定，避免调用方各自解释 */
function severityOf(absZ) {
  if (absZ >= 6) return 'critical';
  if (absZ >= 4.5) return 'major';
  return 'warning';
}

/**
 * 评估单点是否异常。
 * @param {number} value
 * @param {object} baseline summarize()/selectBaseline() 结果
 * @param {{sigma?: number, minSamples?: number}} options
 */
function evaluateValue(value, baseline, options = {}) {
  const sigma = Number(options.sigma ?? baseline?.sigma ?? DEFAULT_SIGMA);
  const minSamples = Number(options.minSamples ?? DEFAULT_MIN_SAMPLES);
  const observed = Number(value);
  if (!baseline || !Number.isFinite(observed)) {
    return { isAnomaly: false, reason: 'no-baseline', zScore: null, deviationRatio: null, severity: null, confidence: 0 };
  }
  if (Number(baseline.sampleCount || 0) < minSamples) {
    return {
      isAnomaly: false,
      reason: 'insufficient-samples',
      zScore: null,
      deviationRatio: null,
      severity: null,
      confidence: Number(baseline.confidence || 0),
    };
  }
  const center = Number(baseline.median);
  const std = effectiveStd(baseline.std, center);
  const delta = observed - center;
  const zScore = std > 0 ? delta / std : 0;
  const absZ = Math.abs(zScore);
  const upper = Number(baseline.upper ?? center + sigma * std);
  const lower = Number(baseline.lower ?? center - sigma * std);
  const isAnomaly = observed > upper || observed < lower;
  const baseConfidence = Number(baseline.confidence || 0);
  const confidence = isAnomaly
    ? round(Math.min(1, baseConfidence * (0.5 + 0.5 * Math.min(1, (absZ - sigma) / sigma))), 3)
    : round(baseConfidence, 3);
  return {
    isAnomaly,
    reason: isAnomaly ? 'out-of-bound' : 'within-bound',
    zScore: round(zScore),
    deviationRatio: center === 0 ? null : round(delta / Math.abs(center)),
    severity: isAnomaly ? severityOf(absZ) : null,
    confidence,
    upper: round(upper),
    lower: round(lower),
    baselineValue: round(center),
    matched: baseline.matched || 'bucket',
  };
}

module.exports = {
  GRANULARITIES,
  DEFAULT_SIGMA,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_ALPHA,
  toDate,
  round,
  bucketKey,
  mean,
  stdDev,
  median,
  robustSigma,
  ewma,
  movingMedian,
  effectiveStd,
  confidenceOf,
  summarize,
  computeBaselines,
  selectBaseline,
  severityOf,
  evaluateValue,
};
