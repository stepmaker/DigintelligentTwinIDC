/**
 * 门禁判定引擎（方案 5.3 / A2-F4）
 *
 * 纯函数，不访问数据库，便于单元测试覆盖边界：
 *   - compareValues：>= / <= / == / exists 四种比较符，等于阈值视为满足；
 *   - matchScope：规则适用域 global/scene/algo/risk；
 *   - evaluateGate：逐项判定并给出 pass/blocked/insufficient，样本不足不等于通过；
 *   - validateReview：双人复核约束（禁止自审、禁止重复复核、一级风险必须有关联变更单）；
 *   - isGateExpired / gateExpireAt：门禁有效期计算；
 *   - diffSemanticFields：判断规则语义是否变化，决定是否升版本。
 *
 * 判定优先级（必须稳定）：
 *   1. 必需项存在实测值但不满足阈值 → blocked；
 *   2. 必需项缺少实测值 → insufficient；
 *   3. 无任何可判定规则（空规则集或全部未接入）→ insufficient；
 *   4. 其余 → pass。
 */
const { OpsError } = require('../../ops/middleware/errors');
const { GATE_OPERATORS, GATE_TYPES } = require('../constants');

/** 规则作用域 */
const SCOPE_TYPES = ['global', 'scene', 'algo', 'risk'];

/**
 * 平台已接入实测数据来源的指标。
 * 未接入的指标由 ABAC/环境类数据产生（如单元测试、鲁棒性），判定为“未接入”，
 * 既不视为通过也不参与阻断，必须在明细与前端如实展示。
 */
const INSTRUMENTED_METRICS = [
  'accuracy',
  'precision',
  'recall',
  'f1',
  'auc',
  'mae',
  'rmse',
  'mape',
  'false_positive_rate',
  'p95_latency_ms',
  'latency_ms',
  'throughput_qps',
  'sbom_complete',
  'explain_topk',
];

/** 规则语义字段：任一变化必须新增版本，禁止静默改写已上线语义 */
const SEMANTIC_FIELDS = [
  'gateType',
  'metricCode',
  'compareOp',
  'thresholdValue',
  'scopeType',
  'scopeValue',
  'requiredFlag',
];

const GATE_TYPE_SUGGESTIONS = {
  unit: '补齐单元测试并重新登记测试报告',
  offline: '在冻结数据集上重跑离线评估，并登记评估结果',
  robust: '补充缺失指标、抖动、扩容场景的鲁棒性测试',
  simulate: '重跑仿真推演，修正越界参数后再次执行门禁',
  perf: '优化推理性能或扩容运行时，使 P95 时延满足阈值',
  compliance: '补齐依赖清单、SBOM 与许可证声明',
  explain: '补充 Top-N 特征归因并校验归因 checksum',
};

const REVIEW_REQUIRED_BY_RISK = { 1: 2, 2: 2, 3: 2 };

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isPresent(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'boolean') return value;
  return true;
}

/**
 * 比较符求值
 * @param {string} op >= / <= / == / exists
 * @param {*} actual 实测值
 * @param {*} threshold 阈值（exists 时忽略）
 */
function compareValues(op, actual, threshold) {
  if (!GATE_OPERATORS.includes(op)) {
    throw new OpsError('OPS-4001', `不支持的门禁比较符：${op}`, 400);
  }
  if (op === 'exists') return isPresent(actual);
  const left = numberOrNull(actual);
  const right = numberOrNull(threshold);
  if (left === null || right === null) return false;
  if (op === '>=') return left >= right;
  if (op === '<=') return left <= right;
  // == 允许浮点误差，避免 0.8 与 0.800000 判定不一致
  return Math.abs(left - right) < 1e-9;
}

/** 数据库行 → 引擎规则对象（驼峰，兼容 snake_case 入参） */
function normalizeRule(row = {}) {
  return {
    id: row.id ?? null,
    ruleCode: row.ruleCode ?? row.rule_code ?? '',
    ruleName: row.ruleName ?? row.rule_name ?? '',
    gateType: row.gateType ?? row.gate_type ?? '',
    metricCode: row.metricCode ?? row.metric_code ?? null,
    compareOp: row.compareOp ?? row.compare_op ?? '>=',
    thresholdValue: row.thresholdValue ?? row.threshold_value ?? null,
    scopeType: row.scopeType ?? row.scope_type ?? 'global',
    scopeValue: row.scopeValue ?? row.scope_value ?? null,
    requiredFlag: row.requiredFlag ?? row.required_flag ?? 1,
    version: Number(row.version ?? 1),
    status: Number(row.status ?? 1),
    note: row.note ?? null,
  };
}

/** 规则作用域是否命中本次门禁上下文 */
function matchScope(rule, context = {}) {
  const scopeType = rule.scopeType || 'global';
  if (scopeType === 'global') return true;
  const expected = rule.scopeValue === null || rule.scopeValue === undefined
    ? ''
    : String(rule.scopeValue);
  if (!expected) return false;
  if (scopeType === 'scene') return expected === String(context.sceneCode || '');
  if (scopeType === 'algo') return expected === String(context.algoCode || '');
  if (scopeType === 'risk') return expected === String(context.riskLevel ?? '');
  return false;
}

/** 过滤出启用且作用域命中的规则 */
function selectApplicableRules(rules, context = {}) {
  return (rules || [])
    .map(normalizeRule)
    .filter((rule) => Number(rule.status) === 1 && matchScope(rule, context));
}

function compareText(rule) {
  if (rule.compareOp === 'exists') return '要求存在';
  return `${rule.compareOp} ${rule.thresholdValue}`;
}

function buildSuggestion(gateType) {
  return GATE_TYPE_SUGGESTIONS[gateType] || '补齐门禁所需的评估或证据后重跑';
}

/** 单条规则判定 */
function evaluateRule(rule, metrics = {}, options = {}) {
  const instrumented = options.instrumentedMetrics || INSTRUMENTED_METRICS;
  const normalized = normalizeRule(rule);
  const metricCode = String(normalized.metricCode || '');
  const actual = metrics[metricCode];
  const required = Number(normalized.requiredFlag) === 1;

  let status;
  let message;
  if (!metricCode) {
    status = 'not_applicable';
    message = '规则未配置指标编码，暂不参与判定';
  } else if (!instrumented.includes(metricCode)) {
    status = 'not_applicable';
    message = `指标 ${metricCode} 尚未接入平台台账，暂不参与判定`;
  } else if (!isPresent(actual)) {
    status = 'missing';
    message = `缺少 ${normalized.ruleName || metricCode} 实测值`;
  } else if (compareValues(normalized.compareOp, actual, normalized.thresholdValue)) {
    status = 'pass';
    message = `${actual} 满足 ${compareText(normalized)}`;
  } else {
    status = 'fail';
    message = `${actual} 不满足 ${compareText(normalized)}`;
  }

  return {
    ruleCode: normalized.ruleCode,
    ruleName: normalized.ruleName,
    gateType: normalized.gateType,
    metricCode: normalized.metricCode,
    compareOp: normalized.compareOp,
    thresholdValue: normalized.thresholdValue === null
      ? null
      : numberOrNull(normalized.thresholdValue),
    required,
    version: normalized.version,
    actual: typeof actual === 'boolean' ? actual : numberOrNull(actual),
    status,
    message,
    suggestion: status === 'fail' ? buildSuggestion(normalized.gateType) : null,
  };
}

/** 汇总统计 */
function summarizeChecks(checks) {
  const summary = { total: checks.length, pass: 0, fail: 0, missing: 0, notApplicable: 0 };
  for (const check of checks) {
    if (check.status === 'pass') summary.pass += 1;
    else if (check.status === 'fail') summary.fail += 1;
    else if (check.status === 'missing') summary.missing += 1;
    else summary.notApplicable += 1;
  }
  return summary;
}

/**
 * 门禁判定
 * @param {Array} rules 已启用规则（本函数内部再次按 status 与作用域过滤）
 * @param {object} metrics 指标实测值
 * @param {object} [options]
 * @param {object} [options.context] {algoCode, sceneCode, riskLevel}
 * @param {string[]} [options.instrumentedMetrics]
 * @returns {{ result: string, checks: Array, blockedReasons: Array, blockedReasonText: string|null, summary: object }}
 */
function evaluateGate(rules, metrics = {}, options = {}) {
  const applicable = selectApplicableRules(rules, options.context || {});
  const checks = applicable.map((rule) => evaluateRule(rule, metrics, options));
  const summary = summarizeChecks(checks);

  const requiredChecks = checks.filter((check) => check.required);
  const failed = requiredChecks.filter((check) => check.status === 'fail');
  const missing = requiredChecks.filter((check) => check.status === 'missing');
  const applicableChecks = checks.filter((check) => check.status !== 'not_applicable');

  let result;
  if (failed.length > 0) {
    result = 'blocked';
  } else if (missing.length > 0) {
    result = 'insufficient';
  } else if (applicableChecks.length === 0) {
    result = 'insufficient';
  } else {
    result = 'pass';
  }

  const blockedReasons = failed.map((check) => ({
    ruleCode: check.ruleCode,
    ruleName: check.ruleName,
    gateType: check.gateType,
    message: check.message,
    suggestion: check.suggestion,
  }));
  if (result === 'insufficient') {
    if (missing.length > 0) {
      for (const check of missing) {
        blockedReasons.push({
          ruleCode: check.ruleCode,
          ruleName: check.ruleName,
          gateType: check.gateType,
          message: check.message,
          suggestion: buildSuggestion(check.gateType),
        });
      }
    } else {
      blockedReasons.push({
        ruleCode: null,
        ruleName: '门禁规则',
        gateType: null,
        message: '没有可判定的启用规则，样本不足，暂不判定',
        suggestion: '检查门禁规则是否启用，或补齐门禁所需的实测数据',
      });
    }
  }

  const blockedReasonText = blockedReasons.length > 0
    ? blockedReasons.map((reason) => reason.message).join('；')
    : null;

  return { result, checks, blockedReasons, blockedReasonText, summary };
}

/** 解析 'YYYY-MM-DD HH:mm:ss' 为本地时间；非法返回 null */
function parseDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const parsed = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 门禁过期时间 = 执行时间 + 有效期 */
function gateExpireAt(executedAt, expireHours) {
  const base = parseDateTime(executedAt);
  if (!base) return null;
  return formatDateTime(new Date(base.getTime() + Number(expireHours) * 3600 * 1000));
}

/** 门禁是否已过期（无执行时间视为过期，禁止放行） */
function isGateExpired(executedAt, expireHours, now = new Date()) {
  const base = parseDateTime(executedAt);
  if (!base) return true;
  return now.getTime() > base.getTime() + Number(expireHours) * 3600 * 1000;
}

/** 规则语义变化字段；为空表示仅名称/备注/启停调整，可原地更新 */
function diffSemanticFields(previous, next) {
  const before = normalizeRule(previous);
  const after = normalizeRule(next);
  const sameValue = (field) => {
    if (field === 'thresholdValue') {
      const left = numberOrNull(before[field]);
      const right = numberOrNull(after[field]);
      if (left === null || right === null) return left === right;
      return Math.abs(left - right) < 1e-9;
    }
    if (field === 'requiredFlag') {
      return Number(before[field] ? 1 : 0) === Number(after[field] ? 1 : 0);
    }
    return String(before[field] ?? '') === String(after[field] ?? '');
  };
  return SEMANTIC_FIELDS.filter((field) => !sameValue(field));
}

/** 双人复核所需人数：一级风险不低于 2 人 */
function requiredApprovals(riskLevel, minReviewers = 2) {
  const risk = Number(riskLevel);
  const configured = Math.max(1, Number(minReviewers) || 1);
  return Math.max(REVIEW_REQUIRED_BY_RISK[risk] || 1, configured);
}

/**
 * 复核约束校验（纯函数）
 * @returns {null | { errorCode: string, message: string }}
 */
function validateReview(input = {}) {
  const reviewers = Array.isArray(input.reviewers) ? input.reviewers : [];
  const operator = String(input.operator || '');
  const submittedBy = String(input.submittedBy || '');
  const conclusion = input.conclusion;

  if (!['approve', 'reject'].includes(conclusion)) {
    return { errorCode: 'OPS-4001', message: '复核结论必须为 approve 或 reject' };
  }
  if (!operator) {
    return { errorCode: 'OPS-4010', message: '缺少复核人身份' };
  }
  if (operator === submittedBy) {
    return { errorCode: 'OPS-4096', message: '需另一名复核人，不允许自审自批' };
  }
  if (reviewers.some((reviewer) => String(reviewer.user) === operator)) {
    return { errorCode: 'OPS-4097', message: '同一用户不可重复复核' };
  }
  if (
    conclusion === 'approve'
    && Number(input.riskLevel) === 1
    && !isPresent(input.itopChangeId)
  ) {
    return { errorCode: 'OPS-4001', message: '一级风险算法必须关联 iTop 变更单号' };
  }
  return null;
}

/** 复核后的审批结论 */
function nextApprovalConclusion(reviewers, required) {
  const list = Array.isArray(reviewers) ? reviewers : [];
  const approved = list.filter((reviewer) => reviewer.conclusion === 'approve').length;
  const rejected = list.filter((reviewer) => reviewer.conclusion === 'reject').length;
  if (rejected > 0) return 'rejected';
  return approved >= required ? 'approved' : 'pending';
}

/** 审批进度（前端可视化与接口共用） */
function buildReviewProgress(reviewers, required) {
  const list = Array.isArray(reviewers) ? reviewers : [];
  const approved = list.filter((reviewer) => reviewer.conclusion === 'approve').length;
  return {
    required,
    approved,
    remaining: Math.max(0, required - approved),
    reviewers: list,
  };
}

module.exports = {
  SCOPE_TYPES,
  INSTRUMENTED_METRICS,
  SEMANTIC_FIELDS,
  GATE_TYPE_SUGGESTIONS,
  compareValues,
  normalizeRule,
  matchScope,
  selectApplicableRules,
  evaluateRule,
  evaluateGate,
  summarizeChecks,
  parseDateTime,
  formatDateTime,
  gateExpireAt,
  isGateExpired,
  diffSemanticFields,
  requiredApprovals,
  validateReview,
  nextApprovalConclusion,
  buildReviewProgress,
  GATE_TYPES,
};
