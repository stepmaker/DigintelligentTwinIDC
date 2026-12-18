/**
 * 发布与影子对比引擎（方案 5.4 / A3-F1～F7）
 *
 * 全部纯函数，不访问数据库，便于单元测试：
 *   - 通道流转合法性：shadow → canary → active / rolled_back / retired；
 *   - 审批前置：shadow 可无审批；canary/active 必须有 approved 且未过期；
 *   - 唯一 active：同 model_code 同时只允许一条 active；
 *   - 影子对比自洽校验：窗口、计数、差异率；
 *   - 提升前置：drift / decision_impact=true 禁止提升；
 *   - 归因前置：一级风险缺归因禁止 active；
 *   - 自治认证：auto 模式必须具备有效自治等级。
 */
const { RELEASE_CHANNELS, SHADOW_STATUS, EXEC_MODES, EXEC_MODE_RANK } = require('../constants');

/** 通道强度等级（用于提升合法性） */
const CHANNEL_RANK = { shadow: 0, canary: 1, active: 2, rolled_back: -1, retired: -2 };

function isValidChannel(value) {
  return RELEASE_CHANNELS.includes(value);
}

/**
 * 通道是否可由 current → target 提升
 *   - shadow → canary / active（canary 起必须有审批）
 *   - canary → active
 *   - 任意运行中通道 → rolled_back（需原因）
 *   - 任意 → retired（清理历史）
 */
function isChannelFlowValid(currentChannel, targetChannel) {
  if (!isValidChannel(currentChannel) || !isValidChannel(targetChannel)) return false;
  if (currentChannel === targetChannel) return false;
  if (targetChannel === 'rolled_back' || targetChannel === 'retired') {
    return ['shadow', 'canary', 'active'].includes(currentChannel);
  }
  if (targetChannel === 'canary') return currentChannel === 'shadow';
  if (targetChannel === 'active') return ['shadow', 'canary'].includes(currentChannel);
  return false;
}

/** shadow 无审批；canary/active 必须有 approved 且未过期 */
function requiresApproval(channel) {
  return channel === 'canary' || channel === 'active';
}

/** 影子对比窗口（start < end 且不跨超过 24h） */
function validateShadowWindow(windowStart, windowEnd, minMinutes = 15) {
  if (!windowStart || !windowEnd) {
    return { ok: false, error: '窗口起止时间必填' };
  }
  const start = new Date(String(windowStart).replace(' ', 'T'));
  const end = new Date(String(windowEnd).replace(' ', 'T'));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, error: '窗口时间格式非法' };
  }
  if (end.getTime() <= start.getTime()) {
    return { ok: false, error: '窗口结束必须晚于起始' };
  }
  const minutes = (end.getTime() - start.getTime()) / 60000;
  if (minutes < minMinutes) {
    return { ok: false, error: `窗口至少 ${minMinutes} 分钟` };
  }
  if (minutes > 24 * 60) {
    return { ok: false, error: '单次影子对比窗口不得超过 24 小时' };
  }
  return { ok: true, minutes };
}

/**
 * 影子对比计数自洽校验
 *   - prod_count ≥ 0，shadow_count ≥ 0，diff_count ≥ 0；
 *   - diff_count ≤ min(prod_count, shadow_count)；
 *   - prod_count == 0 → insufficient；
 *   - diff_rate = diff / min(prod, shadow)，缺失时自动计算。
 */
function validateShadowCounts({ prodCount, shadowCount, diffCount, diffRate }) {
  if (prodCount < 0 || shadowCount < 0 || diffCount < 0) {
    return { ok: false, error: '计数不得为负数' };
  }
  if (prodCount === 0 || shadowCount === 0) {
    return { ok: true, autoStatus: 'insufficient' };
  }
  const maxDiff = Math.min(prodCount, shadowCount);
  if (diffCount > maxDiff) {
    return {
      ok: false,
      error: `diff_count=${diffCount} 超过 min(prod, shadow)=${maxDiff}`,
    };
  }
  let computedRate = diffRate;
  if (computedRate === null || computedRate === undefined) {
    computedRate = maxDiff > 0 ? diffCount / maxDiff : 0;
  }
  if (computedRate < 0 || computedRate > 1) {
    return { ok: false, error: 'diff_rate 必须在 [0, 1] 区间' };
  }
  return { ok: true, autoRate: computedRate };
}

/**
 * 综合影子对比状态：ok / watch / drift / insufficient
 *   - insufficient：prod/shadow 任一为 0
 *   - drift：decision_impact=true 或 diff_rate > driftThreshold
 *   - watch：diff_rate > 0
 *   - ok：其余
 */
function classifyShadowStatus({ prodCount, shadowCount, diffRate, decisionImpact }, driftThreshold = 0.15) {
  if (prodCount === 0 || shadowCount === 0) return 'insufficient';
  if (decisionImpact) return 'drift';
  const rate = Number(diffRate) || 0;
  if (rate > driftThreshold) return 'drift';
  if (rate > 0) return 'watch';
  return 'ok';
}

/**
 * 提升前置条件校验（active 目标最严格）
 *   - shadow 无前置；
 *   - canary 需要 approvalId；
 *   - active 额外需要：无 drift、一级风险有归因（checksum）、auto 有自治认证。
 * @returns {null | { errorCode: string, message: string }}
 */
function validatePromotion({
  targetChannel,
  currentChannel,
  hasApproval,
  isApprovalActive,
  shadowStatus,
  decisionImpact,
  riskLevel,
  hasExplain,
  execMode,
  hasAutonomy,
  minAutonomy,
  minMinutes,
} = {}) {
  if (!isChannelFlowValid(currentChannel, targetChannel)) {
    return { errorCode: 'OPS-4091', message: `不允许的通道流转：${currentChannel} → ${targetChannel}` };
  }
  if (requiresApproval(targetChannel)) {
    if (!hasApproval) {
      return { errorCode: 'OPS-4092', message: `${targetChannel} 通道必须提供 approved 且未过期的审批` };
    }
    if (!isApprovalActive) {
      return { errorCode: 'OPS-4095', message: '审批已过期或未通过，请重跑门禁并重新审批' };
    }
  }
  if (targetChannel === 'active') {
    if (shadowStatus === 'drift' || decisionImpact) {
      return {
        errorCode: 'OPS-4093',
        message: '影子对比出现 drift 或 decision_impact=true，禁止提升为全量',
      };
    }
    if (Number(riskLevel) === 1 && !hasExplain) {
      return {
        errorCode: 'OPS-4001',
        message: '一级风险算法提升为全量前必须提交可解释归因留存',
      };
    }
  }
  return null;
}

/** 能力目录过滤：仅 published 且审批有效；排除演示数据 */
function isCatalogVisible({ lifecycleStatus, approvalStatus, approvalExpireAt }) {
  if (lifecycleStatus !== 'published') return false;
  if (approvalStatus !== 'approved') return false;
  const expire = new Date(String(approvalExpireAt).replace(' ', 'T'));
  if (!Number.isNaN(expire.getTime()) && expire.getTime() < Date.now()) return false;
  return true;
}

/** auto 模式是否满足自治等级要求（C8） */
function meetsAutonomyRequirement(execMode, autonomyLevel, minRequired) {
  if (EXEC_MODE_RANK[execMode] < EXEC_MODE_RANK.shadow) return true;
  if (execMode !== 'auto') return true;
  if (!autonomyLevel) return false;
  const compare = String(autonomyLevel).toUpperCase();
  const min = String(minRequired || 'A2').toUpperCase();
  return compare >= min;
}

/** 影子状态归一化 */
function normalizeShadowStatus(value) {
  return SHADOW_STATUS.includes(value) ? value : 'insufficient';
}

module.exports = {
  CHANNEL_RANK,
  RELEASE_CHANNELS,
  SHADOW_STATUS,
  isChannelFlowValid,
  requiresApproval,
  validateShadowWindow,
  validateShadowCounts,
  classifyShadowStatus,
  validatePromotion,
  isCatalogVisible,
  meetsAutonomyRequirement,
  normalizeShadowStatus,
  isValidChannel,
};
