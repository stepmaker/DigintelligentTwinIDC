/**
 * 高风险阻断工单（方案 10.7 A5-F4）
 *
 * 触发场景：越权下发（一级风险未审批/无归因）或一致性 C3/C8 失败。
 * 约束：
 *   - iTop 未配置时降级为审计记录，不阻断业务；
 *   - 建单失败只告警，不覆盖原始阻断原因；
 *   - 工单仅回写关联号到审计（ops_oper_log），内容留存于 iTop。
 */
const { isItopConfigured, createItopTicket } = require('../../ops/linkage/itop');
const { recordOperation } = require('../../ops/middleware/audit');
const { formatNow } = require('../../ops/common/utils');
const { createLogger } = require('../../logger');

const logger = createLogger({ module: 'algo-risk-ticket' });

const CATEGORY_LABELS = Object.freeze({
  c3: '准入缺失（C3）',
  c8: '自治认证缺失（C8）',
  unauthorized: '越权下发',
  explain: '高风险归因缺失',
  drift: '影子漂移阻断',
});

function buildTicketPayload({ algoCode, modelVersion, riskLevel, category, reason, operator }) {
  const label = CATEGORY_LABELS[category] || category || '高风险阻断';
  return {
    alert_no: `ALG-${String(category || 'RISK').toUpperCase()}-${Date.now().toString(36).toUpperCase()}`,
    level: Number(riskLevel) === 1 ? 'critical' : 'warning',
    rule_code: `ALG-${String(category || 'RISK').toUpperCase()}`,
    rule_name: `算法${label}`,
    asset_name: algoCode || '-',
    asset_id: algoCode || '-',
    metric_code: modelVersion || '-',
    alert_value: reason || '-',
    threshold: label,
    first_time: formatNow(),
    last_time: formatNow(),
    operator,
  };
}

async function writeAudit({ ticketId, algoCode, category, reason, operator, created, configured }) {
  try {
    await recordOperation({
      operator: operator || 'system',
      roleCode: null,
      action: 'execute',
      resource: 'risk-ticket',
      method: 'POST',
      path: `/api/algo/v1/risk-tickets/${ticketId || 'unconfigured'}?algoCode=${encodeURIComponent(algoCode || '')}&category=${encodeURIComponent(category || '')}`,
      result: created ? 'success' : 'fail',
      errorCode: created ? null : configured ? 'ALG-5020' : 'ALG-5021',
      ip: null,
      costMs: 0,
      requestId: null,
    });
  } catch (error) {
    logger.warn(`[algo-risk-ticket] 审计写入失败: ${error.message}`);
  }
}

/**
 * 创建高风险阻断工单；任何失败都不抛错，返回结构化结果供调用方附加到 409 响应。
 * @returns {Promise<{created:boolean, configured:boolean, ticketId:string|null, message:string}>}
 */
async function raiseRiskTicket({
  algoCode,
  modelVersion = null,
  riskLevel = 2,
  category = 'unauthorized',
  reason = '',
  operator = 'system',
} = {}) {
  const payload = buildTicketPayload({
    algoCode,
    modelVersion,
    riskLevel,
    category,
    reason,
    operator,
  });

  if (!isItopConfigured()) {
    const message = 'iTop 未配置，已记录阻断审计，请人工补建变更单';
    await writeAudit({ ticketId: null, algoCode, category, reason, operator, created: false, configured: false });
    return { created: false, configured: false, ticketId: null, message };
  }

  try {
    const ticket = await createItopTicket(payload, { operator });
    await writeAudit({
      ticketId: ticket.ticketId,
      algoCode,
      category,
      reason,
      operator,
      created: true,
      configured: true,
    });
    return {
      created: true,
      configured: true,
      ticketId: ticket.ticketId,
      ticketClass: ticket.ticketClass,
      message: `已创建 iTop 工单 ${ticket.ticketId}`,
    };
  } catch (error) {
    logger.warn(`[algo-risk-ticket] 创建工单失败: ${error.message}`);
    await writeAudit({ ticketId: null, algoCode, category, reason, operator, created: false, configured: true });
    return { created: false, configured: true, ticketId: null, message: `创建工单失败: ${error.message}` };
  }
}

module.exports = { raiseRiskTicket, CATEGORY_LABELS };
