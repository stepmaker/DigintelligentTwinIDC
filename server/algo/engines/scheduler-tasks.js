/**
 * 算法治理每日定时任务（方案 10.7 A5-F5）
 *
 *   algo_gate_expire  审批过期：pending/approved 且 expire_at < now → expired
 *   algo_consistency  一致性巡检：C1–C10，失败写审计；C3/C8 失败自动建 iTop 工单
 *
 * 复用 ops/engines/scheduler.js 的轮询与租约锁（只有持锁副本执行），
 * 通过日期键保证每日最多执行一次；ALGO_ENABLED=false 时整体跳过。
 */
const { query } = require('../db');
const { getAlgoConfig } = require('../config');
const { formatNow } = require('../../ops/common/utils');
const { recordOperation } = require('../../ops/middleware/audit');
const { createLogger } = require('../../logger');
const { runConsistencyCheck } = require('./consistency');
const { raiseRiskTicket } = require('./risk-ticket');

const logger = createLogger({ module: 'algo-scheduler' });

const state = {
  expireDate: null,
  consistencyDate: null,
  ticketDate: null,
  ticketKeys: new Set(),
};

/** 审批过期：仅处理显式设置了 expire_at 的记录 */
async function expireApprovals({ now = new Date() } = {}) {
  const nowText = formatNow(now);
  const result = await query(
    `UPDATE algo_approval
        SET conclusion = 'expired', update_time = ?, update_by = 'system'
      WHERE deleted = 0 AND conclusion IN ('pending', 'approved')
        AND expire_at IS NOT NULL AND expire_at < ?`,
    [nowText, nowText],
  );
  return { expired: Number(result?.affectedRows || 0), executedAt: nowText };
}

/** 一致性巡检：写审计；C3/C8 失败按日去重后建高风险工单 */
async function inspectConsistency({ now = new Date() } = {}) {
  const checkedAt = formatNow(now);
  const dateKey = checkedAt.slice(0, 10);
  if (state.ticketDate !== dateKey) {
    state.ticketDate = dateKey;
    state.ticketKeys.clear();
  }

  const result = await runConsistencyCheck({ includeDemo: false });
  const failing = result.items.filter((item) => item.status === 'fail');

  try {
    await recordOperation({
      operator: 'system',
      roleCode: null,
      action: 'execute',
      resource: 'consistency',
      method: 'POST',
      path: `/api/algo/v1/consistency/check?pass=${result.summary.pass}&fail=${result.summary.fail}`,
      result: result.summary.fail === 0 ? 'success' : 'fail',
      errorCode: result.summary.fail === 0 ? null : 'ALG-4099',
      ip: null,
      costMs: 0,
      requestId: null,
    });
  } catch (error) {
    logger.warn(`[algo-scheduler] 一致性巡检审计写入失败: ${error.message}`);
  }

  const tickets = [];
  for (const item of failing) {
    if (!['C3', 'C8'].includes(item.code)) continue;
    const key = `${item.code}:${dateKey}`;
    if (state.ticketKeys.has(key)) continue;
    state.ticketKeys.add(key);
    const ticket = await raiseRiskTicket({
      algoCode: 'consistency',
      riskLevel: 1,
      category: item.code === 'C3' ? 'c3' : 'c8',
      reason: item.detail || item.name,
      operator: 'system',
    });
    tickets.push({ code: item.code, ...ticket });
  }

  return {
    summary: result.summary,
    checkedAt,
    failing: failing.map((item) => item.code),
    tickets,
  };
}

/**
 * 每轮调度调用：按日期键执行一次；force=true 强制立即执行（用于测试/手工触发）。
 */
async function runDueTasks({ now = new Date(), force = false } = {}) {
  const config = getAlgoConfig();
  if (!config.enabled) {
    return { skipped: true, reason: 'ALGO_ENABLED=false', executed: [] };
  }
  const dateKey = formatNow(now).slice(0, 10);
  const executed = [];

  if (force || state.expireDate !== dateKey) {
    const expireResult = await expireApprovals({ now });
    state.expireDate = dateKey;
    executed.push({ task: 'algo_gate_expire', dateKey, ...expireResult });
    if (expireResult.expired > 0) {
      logger.info(`[algo-scheduler] 审批过期 ${expireResult.expired} 条`);
    }
  }

  if (force || state.consistencyDate !== dateKey) {
    const consistencyResult = await inspectConsistency({ now });
    state.consistencyDate = dateKey;
    executed.push({ task: 'algo_consistency', dateKey, ...consistencyResult });
    logger.info(
      `[algo-scheduler] 一致性巡检：通过 ${consistencyResult.summary.pass}/${consistencyResult.summary.total}，失败 ${consistencyResult.summary.fail}`,
    );
  }

  return { skipped: false, dateKey, executed };
}

/** 仅用于单元测试：重置内存日期键 */
function resetState() {
  state.expireDate = null;
  state.consistencyDate = null;
  state.ticketDate = null;
  state.ticketKeys.clear();
}

module.exports = {
  expireApprovals,
  inspectConsistency,
  runDueTasks,
  resetState,
};
