/**
 * I0 场景与数据准备：纯校验、确定性摘要与效果指标计算。
 * 不访问数据库，便于对冻结口径做可复现单元测试。
 */
const { createHash } = require('node:crypto');
const { OpsError } = require('../middleware/errors');

const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATASET_SOURCE_TYPES = ['history', 'import', 'synthetic'];

function invariant(condition, message) {
  if (!condition) throw new OpsError('OPS-4001', message, 400);
}

function finiteNumber(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const number = Number(value);
  invariant(Number.isFinite(number) && number >= min && number <= max, `${name} 必须是 ${min}～${max} 的数字`);
  return number;
}

function nonNegativeInteger(value, name) {
  const number = Number(value);
  invariant(Number.isInteger(number) && number >= 0, `${name} 必须是非负整数`);
  return number;
}

function calculatePriority(value, feasibility, risk) {
  const scores = [value, feasibility, risk].map((item, index) =>
    finiteNumber(item, ['价值评分', '可行性评分', '风险评分'][index], { min: 0, max: 10 }),
  );
  return Math.round((scores[0] * 0.5 + scores[1] * 0.3 - scores[2] * 0.2) * 100) / 100;
}

function parseDateTime(value, name) {
  invariant(DATE_TIME_PATTERN.test(String(value || '')), `${name} 必须为 YYYY-MM-DD HH:mm:ss`);
  const date = new Date(`${String(value).replace(' ', 'T')}+08:00`);
  invariant(!Number.isNaN(date.getTime()), `${name} 不是有效时间`);
  return date;
}

function windowDays(start, end) {
  return (parseDateTime(end, 'windowEnd').getTime() - parseDateTime(start, 'windowStart').getTime()) / DAY_MS;
}

function validateDataset(definition, now = new Date()) {
  const errors = [];
  const warnings = [];
  const positiveCount = Number(definition.positiveCount || 0);
  const negativeCount = Number(definition.negativeCount || 0);
  const sampleCount = Number(definition.sampleCount || 0);
  const requiredPositive = Number(definition.requiredPositive || 0);
  const requiredNegative = Number(definition.requiredNegative || 0);
  const confidence = Number(definition.confidence || 0);

  if (!DATASET_SOURCE_TYPES.includes(definition.sourceType)) errors.push('sourceType 仅支持 history/import/synthetic');
  if (!String(definition.labelDefinition || '').trim()) errors.push('必须提供标注口径');
  if (!String(definition.ownerName || '').trim()) errors.push('必须提供评估集责任人');
  if (!Number.isInteger(requiredPositive) || requiredPositive < 1) errors.push('正样本门槛必须大于 0');
  if (!Number.isInteger(requiredNegative) || requiredNegative < 1) errors.push('负样本门槛必须大于 0');
  if (positiveCount < requiredPositive) errors.push(`正样本不足：${positiveCount}/${requiredPositive}`);
  if (negativeCount < requiredNegative) errors.push(`负样本不足：${negativeCount}/${requiredNegative}`);
  if (sampleCount !== positiveCount + negativeCount) errors.push('总样本数必须等于正负样本数之和');
  if (!(confidence > 0 && confidence <= 1)) errors.push('置信度必须在 0～1 之间');

  let days = 0;
  try {
    days = windowDays(definition.windowStart, definition.windowEnd);
    if (days <= 0) errors.push('评估窗口结束时间必须晚于开始时间');
    if (days > 90) errors.push('评估窗口不得超过 90 天');
    if (days < 30) {
      if (confidence >= 0.7) errors.push('评估窗口不足 30 天时，置信度必须小于 0.7');
      else warnings.push('评估窗口不足 30 天，结果仅可作为低置信度参考');
    }
    if (parseDateTime(definition.windowEnd, 'windowEnd').getTime() > now.getTime()) {
      errors.push('评估窗口不得包含未来时间');
    }
  } catch (error) {
    errors.push(error.message);
  }

  if (definition.sourceType === 'synthetic') warnings.push('合成样本仅用于功能测试，不计入正式 I0 门禁');
  return { errors, warnings, windowDays: Math.round(days * 1000) / 1000 };
}

function canonicalize(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    invariant(Number.isFinite(value), '摘要输入包含非法数字');
    return value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const output = {};
  for (const key of Object.keys(value).sort()) output[key] = canonicalize(value[key]);
  return output;
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function checksumPayload(payload) {
  return createHash('sha256').update(JSON.stringify(canonicalize(payload)), 'utf8').digest('hex');
}

function effectChecksum(metric) {
  return checksumPayload({
    metricCode: metric.metricCode ?? metric.metric_code,
    calcCode: metric.calcCode ?? metric.calc_code,
    version: Number(metric.version),
    windowStart: metric.windowStart ?? metric.baseline_window_start,
    windowEnd: metric.windowEnd ?? metric.baseline_window_end,
    input: parseJson(metric.input ?? metric.baseline_input),
    sourceEvidence: metric.sourceEvidence ?? metric.source_evidence ?? null,
    value: Number(metric.value ?? metric.baseline_value),
    detail: parseJson(metric.detail ?? metric.baseline_detail),
    sampleCount: Number(metric.sampleCount ?? metric.sample_count),
  });
}

function checksumSamples(samples) {
  const normalized = samples
    .map((sample) => ({
      sampleKey: sample.sampleKey ?? sample.sample_key,
      sampleTime: sample.sampleTime ?? sample.sample_time,
      label: Number(sample.label),
      assetId: sample.assetId ?? sample.asset_id ?? null,
      featureValues: parseJson(sample.featureValues ?? sample.feature_values),
      evidence: parseJson(sample.evidence ?? sample.evidence_json),
    }))
    .sort((a, b) => a.sampleKey.localeCompare(b.sampleKey) || a.sampleTime.localeCompare(b.sampleTime));
  return checksumPayload(normalized);
}

function inputNumber(input, key) {
  invariant(Object.prototype.hasOwnProperty.call(input, key), `缺少指标输入 ${key}`);
  return finiteNumber(input[key], key);
}

function percent(numerator, denominator) {
  return denominator === 0 ? null : (numerator / denominator) * 100;
}

function rounded(value) {
  return value === null ? null : Math.round(value * 1000000) / 1000000;
}

/** 返回 { value, detail, sampleCount }；分母为 0 时 value=null，禁止冻结。 */
function computeEffectMetric(calcCode, input = {}) {
  invariant(input && typeof input === 'object' && !Array.isArray(input), '指标输入必须是对象');
  let value;
  let detail = {};
  let sampleCount = 0;

  switch (calcCode) {
    case 'auto_rate': {
      const numerator = inputNumber(input, 'autoCompleted');
      sampleCount = inputNumber(input, 'eligibleAlerts');
      value = percent(numerator, sampleCount);
      break;
    }
    case 'mttr': {
      const seconds = inputNumber(input, 'totalRecoverySeconds');
      sampleCount = inputNumber(input, 'recoveredCount');
      value = sampleCount === 0 ? null : seconds / sampleCount / 60;
      detail = { unit: 'minute' };
      break;
    }
    case 'alert_accuracy': {
      const numerator = inputNumber(input, 'validAlerts');
      sampleCount = inputNumber(input, 'totalAlerts');
      value = percent(numerator, sampleCount);
      break;
    }
    case 'alert_reduction': {
      const baseline = inputNumber(input, 'baselineAlertCount');
      const current = inputNumber(input, 'currentAlertCount');
      sampleCount = current;
      value = baseline === 0 ? null : percent(baseline - current, baseline);
      break;
    }
    case 'top3_hit_rate': {
      const numerator = inputNumber(input, 'top3HitCount');
      sampleCount = inputNumber(input, 'reviewedFaultCount');
      value = percent(numerator, sampleCount);
      break;
    }
    case 'prediction_validity': {
      const numerator = inputNumber(input, 'validPredictionCount');
      sampleCount = inputNumber(input, 'totalPredictionCount');
      value = percent(numerator, sampleCount);
      break;
    }
    case 'cabinets_per_operator': {
      const cabinets = inputNumber(input, 'cabinetCount');
      sampleCount = inputNumber(input, 'operatorCount');
      value = sampleCount === 0 ? null : cabinets / sampleCount;
      break;
    }
    case 'unattended_hours': {
      const seconds = inputNumber(input, 'totalUnattendedSeconds');
      sampleCount = inputNumber(input, 'targetDays');
      value = sampleCount === 0 ? null : seconds / sampleCount / 3600;
      detail = { unit: 'hour/day' };
      break;
    }
    case 'execution_reliability': {
      const succeeded = inputNumber(input, 'successExecutions');
      sampleCount = inputNumber(input, 'totalExecutions');
      const rollbackSucceeded = inputNumber(input, 'rollbackSucceeded');
      const rollbackTotal = inputNumber(input, 'rollbackTotal');
      value = percent(succeeded, sampleCount);
      detail = { rollbackRate: rounded(percent(rollbackSucceeded, rollbackTotal)) };
      break;
    }
    case 'change_failure_rate': {
      const numerator = inputNumber(input, 'failedChanges');
      sampleCount = inputNumber(input, 'totalChanges');
      value = percent(numerator, sampleCount);
      break;
    }
    case 'service_availability': {
      const numerator = inputNumber(input, 'successfulCalls');
      sampleCount = inputNumber(input, 'totalCalls');
      value = percent(numerator, sampleCount);
      detail = { p95LatencyMs: inputNumber(input, 'p95LatencyMs') };
      break;
    }
    case 'quality_compliance': {
      const numerator = inputNumber(input, 'passedQualityRules');
      sampleCount = inputNumber(input, 'totalQualityRules');
      value = percent(numerator, sampleCount);
      break;
    }
    default:
      throw new OpsError('OPS-4001', `未知效果指标计算器: ${calcCode}`, 400);
  }

  if (value !== null) invariant(value <= 1000000, '指标结果超出允许范围');
  nonNegativeInteger(sampleCount, 'sampleCount');
  return { value: rounded(value), detail, sampleCount };
}

module.exports = {
  DATASET_SOURCE_TYPES,
  calculatePriority,
  parseDateTime,
  windowDays,
  validateDataset,
  canonicalize,
  parseJson,
  checksumPayload,
  effectChecksum,
  checksumSamples,
  computeEffectMetric,
};
