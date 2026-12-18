/**
 * Agent 交接契约校验器（方案 V1.1 §3.4，P0-06）
 *
 * 规则（任一不满足即 fail-fast，返回 degrade=contract_invalid）：
 *   1. trace_id / agent / stage 必填，stage 属于 ops_event.status 允许集合；
 *   2. claims 非空，每条 claim 必须有 evidence_ids；
 *   3. evidence_refs 的 evidence_id 必须覆盖全部 claim 引用，来源类型合法；
 *   4. risk_level 必须是 1/2/3，且不得高于引擎给定值（禁止弱化风险）；
 *   5. confidence 必须在 0–1；degrade 必须是约定枚举或 null。
 */
const { DEGRADES, EVIDENCE_TYPES, EVENT_STAGES, isRiskLevel } = require('./caliber');

const HTTP_CODE = 'AGT-4220';

const ERROR_CODE = Object.freeze({
  INVALID_BODY: 'INVALID_BODY',
  MISSING_FIELD: 'MISSING_FIELD',
  INVALID_STAGE: 'INVALID_STAGE',
  EMPTY_CLAIMS: 'EMPTY_CLAIMS',
  EMPTY_EVIDENCE: 'EMPTY_EVIDENCE',
  UNKNOWN_EVIDENCE: 'UNKNOWN_EVIDENCE',
  INVALID_EVIDENCE_TYPE: 'INVALID_EVIDENCE_TYPE',
  INVALID_RISK: 'INVALID_RISK',
  RISK_WEAKENED: 'RISK_WEAKENED',
  INVALID_CONFIDENCE: 'INVALID_CONFIDENCE',
  INVALID_DEGRADE: 'INVALID_DEGRADE',
});

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function validateEnvelope(envelope, options = {}) {
  const errors = [];
  const fail = (field, code, message) => errors.push({ field, code, message });

  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    fail('body', ERROR_CODE.INVALID_BODY, '信封必须是对象');
    return { ok: false, httpCode: HTTP_CODE, degrade: 'contract_invalid', errors };
  }

  for (const field of ['trace_id', 'agent', 'stage']) {
    if (!isNonEmptyString(envelope[field])) {
      fail(field, ERROR_CODE.MISSING_FIELD, `${field} 必填且不能为空`);
    }
  }
  if (isNonEmptyString(envelope.stage) && !EVENT_STAGES.includes(envelope.stage)) {
    fail('stage', ERROR_CODE.INVALID_STAGE, `stage 不在允许集合内：${envelope.stage}`);
  }

  const claims = Array.isArray(envelope.claims) ? envelope.claims : [];
  if (claims.length === 0) {
    fail('claims', ERROR_CODE.EMPTY_CLAIMS, '结论列表不能为空');
  }

  const refs = Array.isArray(envelope.evidence_refs) ? envelope.evidence_refs : [];
  const refIds = new Set();
  for (const [index, ref] of refs.entries()) {
    const field = `evidence_refs[${index}]`;
    if (!isNonEmptyString(ref?.evidence_id)) {
      fail(field, ERROR_CODE.MISSING_FIELD, 'evidence_id 必填');
      continue;
    }
    if (refIds.has(ref.evidence_id)) {
      fail(field, ERROR_CODE.MISSING_FIELD, `evidence_id 重复：${ref.evidence_id}`);
    }
    refIds.add(ref.evidence_id);
    if (!EVIDENCE_TYPES.includes(ref.type)) {
      fail(`${field}.type`, ERROR_CODE.INVALID_EVIDENCE_TYPE, `证据类型非法：${ref.type}`);
    }
    if (ref.type === 'rag' && ref.knowledge_id === undefined) {
      fail(`${field}.knowledge_id`, ERROR_CODE.MISSING_FIELD, 'rag 证据必须携带 knowledge_id');
    }
  }

  for (const [index, claim] of claims.entries()) {
    const field = `claims[${index}]`;
    if (!isNonEmptyString(claim?.claim_id)) {
      fail(field, ERROR_CODE.MISSING_FIELD, 'claim_id 必填');
    }
    if (!isNonEmptyString(claim?.text)) {
      fail(`${field}.text`, ERROR_CODE.MISSING_FIELD, 'claim text 必填');
    }
    const evidenceIds = Array.isArray(claim?.evidence_ids) ? claim.evidence_ids : [];
    if (evidenceIds.length === 0) {
      fail(`${field}.evidence_ids`, ERROR_CODE.EMPTY_EVIDENCE, '结论必须绑定证据');
    }
    for (const evidenceId of evidenceIds) {
      if (!refIds.has(evidenceId)) {
        fail(`${field}.evidence_ids`, ERROR_CODE.UNKNOWN_EVIDENCE, `引用不存在：${evidenceId}`);
      }
    }
    if (claim?.confidence !== undefined && !isUnitInterval(claim.confidence)) {
      fail(`${field}.confidence`, ERROR_CODE.INVALID_CONFIDENCE, 'confidence 必须在 0–1');
    }
  }

  if (!isRiskLevel(envelope.risk_level)) {
    fail('risk_level', ERROR_CODE.INVALID_RISK, 'risk_level 仅允许 1 高 / 2 中 / 3 低');
  } else if (isRiskLevel(options.engineRiskLevel) && envelope.risk_level > options.engineRiskLevel) {
    fail(
      'risk_level',
      ERROR_CODE.RISK_WEAKENED,
      `risk_level=${envelope.risk_level} 弱化了引擎结论 ${options.engineRiskLevel}`,
    );
  }

  if (envelope.degrade !== null && envelope.degrade !== undefined) {
    if (!DEGRADES.includes(envelope.degrade)) {
      fail('degrade', ERROR_CODE.INVALID_DEGRADE, `degrade 非法：${envelope.degrade}`);
    }
  }

  const ok = errors.length === 0;
  return { ok, httpCode: ok ? null : HTTP_CODE, degrade: ok ? null : 'contract_invalid', errors };
}

function isUnitInterval(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** 校验失败时抛出带错误码的异常，供接口层直接映射为 AGT-4220 */
function assertEnvelope(envelope, options) {
  const result = validateEnvelope(envelope, options);
  if (!result.ok) {
    const error = new Error(`契约校验失败：${result.errors.map((item) => item.code).join(',')}`);
    error.code = HTTP_CODE;
    error.details = result.errors;
    throw error;
  }
  return envelope;
}

module.exports = { HTTP_CODE, ERROR_CODE, validateEnvelope, assertEnvelope };
