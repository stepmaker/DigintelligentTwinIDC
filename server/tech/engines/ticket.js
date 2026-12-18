/**
 * T2 iTop 工单集成（方案 §10.3）
 *
 * 独立模块，未配置时降级为审计并标注 not_configured，不阻断准入/变更流程。
 *
 * 配置：TECH_ITOP_URL / TECH_ITOP_APP_KEY / TECH_ITOP_TEMPLATE_CLASS（默认 Ticket）。
 * 协议：iTop v2 REST POST {url + path}/create + /get；create 后返回 Ticket id。
 */
const { getTechConfig } = require('../config');

function configured() {
  const cfg = getTechConfig().itop || {};
  return Boolean(cfg.url && cfg.appKey);
}

function ticketClass() {
  const cfg = getTechConfig().itop || {};
  return cfg.templateClass || 'Ticket';
}

async function callItop(action, params) {
  const cfg = getTechConfig().itop || {};
  if (!cfg.url || !cfg.appKey) {
    return { success: false, reason: 'not_configured' };
  }
  const base = String(cfg.url).replace(/\/+$/, '');
  const url = `${base}/web/rest/v1.0/Operations/${action}`;
  const body = {
    auth_user: cfg.authUser || 'admin',
    auth_pwd: cfg.authPwd || '',
    app_key: cfg.appKey,
    ...params,
  };
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout((cfg.timeoutMs || 8000)),
    });
    const text = await response.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!response.ok || json?.code !== 0) {
      return {
        success: false,
        reason: 'api_error',
        http: response.status,
        detail: json || text,
      };
    }
    return { success: true, data: json };
  } catch (error) {
    return {
      success: false,
      reason: 'network',
      detail: error.message,
    };
  }
}

/** 创建工单，返回 { ticketId, externalRef, status } 或降级 not_configured */
async function createTicket({ title, description, caller = 'TechG governance', category = 'Technical', externalRef = null } = {}) {
  if (!configured()) {
    return {
      success: false,
      configured: false,
      reason: 'not_configured',
      message: 'iTop 未配置，工单不创建',
    };
  }
  const res = await callItop('create', {
    class: ticketClass(),
    fields: {
      title,
      description: description || title,
      caller_id: caller,
      category,
      external_ref: externalRef,
    },
  });
  if (!res.success) {
    return {
      success: false,
      configured: true,
      reason: res.reason,
      message: `iTop 工单创建失败（${res.reason}）`,
      detail: res,
    };
  }
  const data = res.data?.data || {};
  const item = Array.isArray(data) ? data[0] : data;
  return {
    success: true,
    ticketId: String(item?.id || ''),
    externalRef: item?.external_ref || externalRef,
    status: item?.status || 'new',
    configured: true,
  };
}

module.exports = {
  configured,
  ticketClass,
  createTicket,
  callItop,
};
