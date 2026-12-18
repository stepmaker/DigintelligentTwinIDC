/**
 * T2 准入门禁规则引擎（方案 §10.3）
 *
 * 只消费 tech_gate_rule 表，阈值/比较符/必需/权重全部来自表，不写死代码。
 *
 * 输入（assessment）：
 *   - assetInfo 基本信息（category/providerType/criticality/xinchuangFlag 等）
 *   - sbomPresent 1/0、signatureStatus verified 等布尔/枚举值
 *   - vulnerabilitySummary { criticalOpen, highOpen, totalOpen }
 *   - licenseCodes SPDX 标识数组（自动查 tech_license_rule 得 policy）
 *   - eolDays 距离 EOL 还剩多少天（asset.eol_date / 版本 eol_date 优先，无则 null）
 *
 * 输出（evaluation）：
 *   - result：'pass' / 'blocked' / 'insufficient'
 *   - items：逐条规则 { ruleCode, field, actual, threshold, op, required, pass, reason, fixSuggestion }
 *   - manualIssues：非必需规则未通过但不阻断
 *   - summary：blocked / insufficient / passed 计数、必需总权重
 */
const { query } = require('../db');
const { OpsError } = require('../../ops/middleware/errors');

const SUPPORTED_OPS = new Set([
  'eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'exists', 'missing',
]);

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toBool(value) {
  if (value === 1 || value === '1' || value === true || value === 'true') return 1;
  if (value === 0 || value === '0' || value === false || value === 'false') return 0;
  return null;
}

function compare(op, actual, threshold) {
  switch (op) {
    case 'eq': {
      // 优先数值比较（规则阈值从 DB 出是字符串，actual 可能是数字）
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a !== null && t !== null) return a === t;
      // fall back 字符串比较
      return String(actual ?? '') === String(threshold);
    }
    case 'ne': {
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a !== null && t !== null) return a !== t;
      return String(actual ?? '') !== String(threshold);
    }
    case 'gt': {
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a === null || t === null) return false;
      return a > t;
    }
    case 'gte': {
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a === null || t === null) return false;
      return a >= t;
    }
    case 'lt': {
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a === null || t === null) return false;
      return a < t;
    }
    case 'lte': {
      const a = toNumber(actual); const t = toNumber(threshold);
      if (a === null || t === null) return false;
      return a <= t;
    }
    case 'in':
      return threshold.split(',').map((item) => item.trim()).includes(String(actual));
    case 'not_in':
      return !threshold.split(',').map((item) => item.trim()).includes(String(actual));
    case 'exists':
      return actual !== null && actual !== undefined && actual !== '' && actual !== 0;
    case 'missing':
      return actual === null || actual === undefined || actual === '' || actual === 0;
    default:
      throw new OpsError('OPS-4001', `不支持的操作符：${op}`, 400);
  }
}

function buildFixSuggestion(rule) {
  const code = rule.rule_code;
  switch (code) {
    case 'SEC-001': return '关闭或申请例外所有 critical CVE';
    case 'SEC-002': return '关闭高危 CVE，未闭环 ≤ 2 条';
    case 'LIC-001': return '移除 deny 许可证组件或申请例外';
    case 'LIC-002': return '评审 review 许可证组件并记录';
    case 'XC-001': return '补充信创适配报告与 sha256';
    case 'OPS-001': return '补 SBOM 导入并生成 evidence_checksum';
    case 'OPS-002': return '用制品签名工具重新签名并验证';
    case 'CMP-001': return '升级到维护中版本或执行退役';
    case 'PERF-001': return '评估升级路径，形成计划';
    default: return '对照规则说明整改';
  }
}

function resolveFieldValue({ field, licensePolicy, vulnerabilitySummary, eolDays, assessment }) {
  // 许可证策略：实际值是 deny/review/allow 三者之一，LIC-001/LIC-002 用
  if (field === 'license_policy') return licensePolicy;
  // 漏洞计数
  if (field === 'cve_critical_open') return Number(vulnerabilitySummary?.criticalOpen ?? 0);
  if (field === 'cve_high_open') return Number(vulnerabilitySummary?.highOpen ?? 0);
  // SBOM 存在
  if (field === 'sbom_present') return toBool(assessment?.sbomPresent);
  // 制品签名状态
  if (field === 'signature_status') return String(assessment?.signatureStatus || '');
  // 信创标记
  if (field === 'xinchuang_flag') return toBool(assessment?.xinchuangFlag);
  // EOL 剩余天数
  if (field === 'eol_days') {
    const value = toNumber(eolDays);
    if (value === null) return null;
    return value;
  }
  // 资产分类/提供者：留作通用字段
  if (assessment && assessment[field] !== undefined) return assessment[field];
  return null;
}

async function loadEnabledRules(queryFn = query) {
  const rows = await queryFn(
    `SELECT * FROM tech_gate_rule WHERE enabled = 1 ORDER BY dimension ASC, id ASC`,
  );
  return rows.map((row) => ({
    id: Number(row.id),
    ruleCode: row.rule_code,
    ruleName: row.rule_name,
    dimension: row.dimension,
    field: row.field,
    operator: row.operator,
    threshold: row.threshold,
    required: Number(row.required) === 1,
    weight: Number(row.weight || 0),
    enabled: Number(row.enabled) === 1,
    description: row.description,
  }));
}

async function resolveLicensePolicy(licenseCodes = [], queryFn = query) {
  if (!Array.isArray(licenseCodes) || licenseCodes.length === 0) return { policy: null, denyCodes: [], reviewCodes: [] };
  const codes = [...new Set(licenseCodes.map((item) => String(item).trim()).filter(Boolean))];
  const placeholders = codes.map(() => '?').join(', ');
  const rows = await queryFn(
    `SELECT license_code, policy FROM tech_license_rule WHERE license_code IN (${placeholders})`,
    codes,
  );
  const map = new Map(rows.map((row) => [String(row.license_code), String(row.policy)]));
  let worst = 'allow';
  const denyCodes = [];
  const reviewCodes = [];
  for (const code of codes) {
    const policy = map.get(code) || 'unknown';
    if (policy === 'deny') denyCodes.push(code);
    if (policy === 'review') reviewCodes.push(code);
    if (policy === 'deny') worst = 'deny';
    else if (policy === 'review' && worst === 'allow') worst = 'review';
  }
  return { policy: worst, denyCodes, reviewCodes };
}

async function evaluate(assessment, { queryFn = query, rules = null } = {}) {
  const loadedRules = rules || (await loadEnabledRules(queryFn));
  const licenseRes = await resolveLicensePolicy(assessment?.licenseCodes || [], queryFn);
  const summary = { blocked: 0, insufficient: 0, passed: 0 };
  const manualIssues = [];
  const items = [];

  for (const rule of loadedRules) {
    if (!SUPPORTED_OPS.has(rule.operator)) {
      items.push({
        ruleCode: rule.ruleCode,
        field: rule.field,
        actual: null,
        threshold: rule.threshold,
        op: rule.operator,
        required: rule.required,
        pass: false,
        reason: `规则操作符非法：${rule.operator}`,
        fixSuggestion: '联系治理管理员修正规则',
        ruleName: rule.ruleName,
      });
      summary.blocked += 1;
      continue;
    }
    const actual = resolveFieldValue({
      field: rule.field,
      licensePolicy: licenseRes.policy,
      vulnerabilitySummary: assessment?.vulnerabilitySummary || {},
      eolDays: assessment?.eolDays,
      assessment,
    });
    // 统一正向语义：compare 返回 true = 合规（pass），false = 违规
    const compliant = compare(rule.operator, actual, rule.threshold);
    let resultKind;
    let reason;
    if (actual === null || actual === undefined) {
      resultKind = rule.required ? 'insufficient' : 'manual';
      reason = `字段 ${rule.field} 未提供或无法计算`;
    } else if (compliant) {
      resultKind = 'pass';
      reason = '通过';
    } else if (rule.required) {
      resultKind = 'blocked';
      reason = `实际值 ${actual} 不满足 ${rule.field} ${rule.operator} ${rule.threshold}`;
    } else {
      resultKind = 'manual';
      reason = `实际值 ${actual} 不满足 ${rule.field} ${rule.operator} ${rule.threshold}（非必需，进入人工评审）`;
    }
    if (resultKind === 'pass') summary.passed += 1;
    else if (resultKind === 'blocked') summary.blocked += 1;
    else if (resultKind === 'insufficient') summary.insufficient += 1;
    if (resultKind === 'manual') manualIssues.push({
      ruleCode: rule.ruleCode,
      ruleName: rule.ruleName,
      reason,
      actual,
      threshold: rule.threshold,
    });
    items.push({
      ruleCode: rule.ruleCode,
      ruleName: rule.ruleName,
      field: rule.field,
      operator: rule.operator,
      threshold: rule.threshold,
      actual,
      required: rule.required,
      pass: resultKind === 'pass',
      reason,
      kind: resultKind,
      fixSuggestion: resultKind === 'pass' ? null : buildFixSuggestion(rule),
    });
  }

  let overall = 'pass';
  if (summary.blocked > 0) overall = 'blocked';
  else if (summary.insufficient > 0) overall = 'insufficient';

  const manualTotalWeight = loadedRules
    .filter((rule) => !rule.required && rule.weight > 0)
    .reduce((sum, rule) => sum + Number(rule.weight), 0);

  return {
    result: overall,
    items,
    manualIssues,
    summary,
    license: {
      policy: licenseRes.policy,
      denyCodes: licenseRes.denyCodes,
      reviewCodes: licenseRes.reviewCodes,
    },
    meta: {
      evaluatedAt: new Date().toISOString(),
      manualTotalWeight,
      ruleCount: loadedRules.length,
    },
  };
}

module.exports = {
  SUPPORTED_OPS,
  compare,
  resolveFieldValue,
  loadEnabledRules,
  resolveLicensePolicy,
  evaluate,
  buildFixSuggestion,
};
