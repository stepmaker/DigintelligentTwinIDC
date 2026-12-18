/**
 * 技术治理状态机（方案 5.3 / 5.4 / 6.4）
 *
 * 只定义白名单边与取值校验，非法流转抛 OPS-4090（由错误处理器改写为 TECH-4090）。
 * 冻结对象便于单元测试与页面字典共用同一口径。
 */
const { OpsError } = require('../../ops/middleware/errors');

/** 资产分类 */
const ASSET_CATEGORIES = ['infra', 'software', 'platform', 'self_dev', 'delivery'];

/** 提供者类型 */
const PROVIDER_TYPES = ['open_source', 'commercial', 'self_dev'];

/** 资产生命周期：draft → approved → in_use → deprecated → retired */
const LIFECYCLE_STATUS = ['draft', 'approved', 'in_use', 'deprecated', 'retired'];

const LIFECYCLE_TRANSITIONS = {
  draft: ['approved', 'retired'],
  approved: ['in_use', 'retired'],
  in_use: ['deprecated', 'retired'],
  deprecated: ['retired'],
  retired: [],
};

/** 版本状态 */
const VERSION_STATUS = ['draft', 'verified', 'baseline', 'deprecated'];

/** 制品类型与签名状态 */
const ARTIFACT_TYPES = ['image', 'helm', 'sdk', 'package', 'config', 'doc'];
const SIGNATURE_STATUS = ['unsigned', 'signed', 'verified'];

/** 变更审批 / 执行状态 */
const CHANGE_APPROVAL_STATUS = ['pending', 'approved', 'rejected'];
const CHANGE_APPROVAL_TRANSITIONS = {
  pending: ['approved', 'rejected'],
  approved: [],
  rejected: [],
};

const CHANGE_EXECUTE_STATUS = ['pending', 'success', 'failed', 'rolled_back'];
const CHANGE_EXECUTE_TRANSITIONS = {
  pending: ['success', 'failed'],
  success: ['rolled_back'],
  failed: ['rolled_back'],
  rolled_back: [],
};

/** 变更类型 */
const CHANGE_TYPES = ['upgrade', 'config', 'rollback', 'retire'];

/** 漏洞处置：open → mitigating → fixed → closed，或 accepted（需例外） */
const VULN_STATUS = ['open', 'mitigating', 'fixed', 'accepted', 'closed'];
const VULN_TRANSITIONS = {
  open: ['mitigating', 'accepted', 'closed'],
  mitigating: ['fixed', 'accepted'],
  fixed: ['closed'],
  accepted: ['closed'],
  closed: [],
};

/** 漏洞严重级别（critical/high 为高风险） */
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const HIGH_SEVERITIES = ['critical', 'high'];

/** 准入预检结论：insufficient 不等于通过 */
const CHECK_RESULTS = ['pass', 'blocked', 'insufficient'];

/** 环境 */
const ENVIRONMENTS = ['prod', 'staging', 'test'];

function assertEnum(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw new OpsError(
      'OPS-4001',
      `${label} 取值非法：${value}，允许 ${allowed.join('/')}`,
      400,
    );
  }
  return value;
}

/** 校验状态流转：非法边抛 409，保证写接口与页面口径一致 */
function assertTransition(transitions, from, to, label = '状态') {
  const allowed = transitions[from];
  if (!allowed) {
    throw new OpsError('OPS-4090', `${label}当前状态非法：${from}`, 409);
  }
  if (!allowed.includes(to)) {
    throw new OpsError(
      'OPS-4090',
      `${label}不允许从 ${from} 流转到 ${to}（允许：${allowed.join('/') || '无'}）`,
      409,
    );
  }
  return to;
}

const assertLifecycleTransition = (from, to) =>
  assertTransition(LIFECYCLE_TRANSITIONS, from, to, '资产生命周期');

const assertChangeApproveTransition = (from, to) =>
  assertTransition(CHANGE_APPROVAL_TRANSITIONS, from, to, '变更审批');

const assertChangeExecuteTransition = (from, to) =>
  assertTransition(CHANGE_EXECUTE_TRANSITIONS, from, to, '变更执行');

const assertVulnTransition = (from, to) =>
  assertTransition(VULN_TRANSITIONS, from, to, '漏洞处置');

module.exports = {
  ASSET_CATEGORIES,
  PROVIDER_TYPES,
  LIFECYCLE_STATUS,
  LIFECYCLE_TRANSITIONS,
  VERSION_STATUS,
  ARTIFACT_TYPES,
  SIGNATURE_STATUS,
  CHANGE_APPROVAL_STATUS,
  CHANGE_APPROVAL_TRANSITIONS,
  CHANGE_EXECUTE_STATUS,
  CHANGE_EXECUTE_TRANSITIONS,
  CHANGE_TYPES,
  VULN_STATUS,
  VULN_TRANSITIONS,
  SEVERITIES,
  HIGH_SEVERITIES,
  CHECK_RESULTS,
  ENVIRONMENTS,
  assertEnum,
  assertTransition,
  assertLifecycleTransition,
  assertChangeApproveTransition,
  assertChangeExecuteTransition,
  assertVulnTransition,
};
