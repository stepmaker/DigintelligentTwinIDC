/**
 * 评估集冻结门禁（方案 V1.1 §13.2 P0-04）
 *
 * 目的：在样本量未达标时禁止把 ops_scene_dataset 置为 frozen。
 * 现状（itop_ops）：10 个评估集均为 draft，positive_count/negative_count 均为 0，
 * 因此门禁结论为 insufficient——这是正确结果，不是失败。
 */

/** 评估集是否具备冻结条件；纯函数，便于单测 */
function evaluateDatasetGate(row) {
  if (!row) {
    return { ok: false, status: 'insufficient', reasons: ['评估集不存在'] };
  }

  const needPositive = Number(row.required_positive ?? 0);
  const needNegative = Number(row.required_negative ?? 0);
  const positive = Number(row.positive_count ?? 0);
  const negative = Number(row.negative_count ?? 0);
  const reasons = [];

  if (positive < needPositive) {
    reasons.push(`正样本不足：${positive}/${needPositive}`);
  }
  if (negative < needNegative) {
    reasons.push(`负样本不足：${negative}/${needNegative}`);
  }
  if (row.status === 'archived') {
    reasons.push('评估集已归档，不能冻结');
  }
  if (!row.label_definition) {
    reasons.push('缺少标注口径 label_definition');
  }

  return {
    ok: reasons.length === 0,
    status: reasons.length === 0 ? 'ready' : 'insufficient',
    reasons,
    counts: { positive, negative, needPositive, needNegative },
  };
}

/** 冻结前调用：不满足即抛 DATASET_INSUFFICIENT，禁止静默冻结 */
function assertFreezable(row) {
  const result = evaluateDatasetGate(row);
  if (!result.ok) {
    const error = new Error(`评估集不可冻结：${result.reasons.join('；')}`);
    error.code = 'DATASET_INSUFFICIENT';
    error.details = result;
    throw error;
  }
  return result;
}

/** 冻结后一致性校验：frozen 必须同时满足 checksum 非空且样本量达标 */
function verifyFrozen(row) {
  const errors = [];
  if (!row || row.status !== 'frozen') {
    errors.push('状态不是 frozen');
  } else {
    if (!row.checksum) errors.push('frozen 状态缺少 checksum');
    const gate = evaluateDatasetGate(row);
    if (!gate.ok) errors.push(...gate.reasons);
  }
  return { ok: errors.length === 0, errors };
}

module.exports = { evaluateDatasetGate, assertFreezable, verifyFrozen };
