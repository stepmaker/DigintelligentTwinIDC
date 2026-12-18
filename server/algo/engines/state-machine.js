/**
 * 算法生命周期状态机（方案 5.2 / A1-F9）
 *
 * 约定：
 *   - 只允许 LIFECYCLE_TRANSITIONS 中声明的边，其余一律 409；
 *   - 前置条件（包已校验、门禁未过期）由调用方在流转前校验，本引擎只负责“边”；
 *   - 纯函数，便于单元测试不依赖 MySQL。
 */
const { OpsError } = require('../../ops/middleware/errors');
const { LIFECYCLE_STATUS, LIFECYCLE_TRANSITIONS } = require('../constants');

function isKnownStatus(status) {
  return LIFECYCLE_STATUS.includes(status);
}

/** 判断是否为允许的流转边 */
function canTransition(from, to) {
  if (!isKnownStatus(from) || !isKnownStatus(to)) return false;
  return (LIFECYCLE_TRANSITIONS[from] || []).includes(to);
}

/** 返回当前状态的合法后继，用于前端下拉与错误提示 */
function nextStatuses(from) {
  return [...(LIFECYCLE_TRANSITIONS[from] || [])];
}

/** 流转校验：非法流转抛 409（错误码在算法域会被改写为 ALG-4091） */
function assertTransition(from, to) {
  if (!isKnownStatus(from)) {
    throw new OpsError('OPS-4091', `未知的生命周期状态：${from}`, 409);
  }
  if (!isKnownStatus(to)) {
    throw new OpsError('OPS-4091', `未知的生命周期状态：${to}`, 409);
  }
  if (!canTransition(from, to)) {
    throw new OpsError(
      'OPS-4091',
      `不允许的生命周期流转：${from} → ${to}`,
      409,
      { allowed: nextStatuses(from) },
    );
  }
  return true;
}

module.exports = {
  canTransition,
  nextStatuses,
  assertTransition,
  isKnownStatus,
};
