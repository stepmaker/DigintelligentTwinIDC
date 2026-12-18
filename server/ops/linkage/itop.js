/**
 * iTop 工单联动（方案 0.9）
 *
 * 约束：
 *   - 服务端直接构造 iTop REST 1.3 请求，凭据只从环境变量读取；
 *   - 超时 10s，失败重试 1 次（4xx / iTop 业务错误不重试）；
 *   - 创建 UserRequest 后解析工单号（ref），写 ops_itop_ticket_rel、
 *     回填 ops_alert.ticket_id 并记录 ticket 事件；
 *   - 同一告警只建一单（uk_alert 唯一键兜底并发）。
 */
const { getOpsConfig } = require('../config');
const { query, withOpsTransaction } = require('../db');
const { OpsError } = require('../middleware/errors');
const { formatNow } = require('../common/utils');

const RETRY_DELAY_MS = 300;
const DEFAULT_TICKET_CLASS = 'UserRequest';

/** 读取 iTop 配置；OPS_ITOP_* 优先，回退全局 ITOP_* */
function resolveItopConfig(env = process.env) {
  const { itop } = getOpsConfig(env);
  return {
    baseUrl: String(itop.baseUrl || '').replace(/\/+$/, ''),
    apiUser: itop.apiUser || '',
    apiKey: itop.apiKey || '',
    ticketClass: itop.ticketClass || DEFAULT_TICKET_CLASS,
    orgId: itop.orgId || '',
    callerId: itop.callerId || '',
    timeoutMs: Number(itop.timeoutMs) || 10000,
    retries: Number.isFinite(Number(itop.retries)) ? Number(itop.retries) : 1,
  };
}

function isItopConfigured(env = process.env) {
  const config = resolveItopConfig(env);
  return Boolean(config.baseUrl && config.apiUser && config.apiKey);
}

function itopError(message, { retryable = false, cause } = {}) {
  const error = new OpsError('OPS-5020', message, 502);
  error.retryable = retryable;
  if (cause) error.cause = cause;
  return error;
}

/**
 * 调用 iTop REST；返回解析后的 JSON。
 * @param {string} operation core/create 等
 * @param {object} params 附加到 json_data 的参数
 * @param {object} options { config, env, fetchImpl, timeoutMs, retries, retryDelayMs }
 */
async function itopRequest(operation, params = {}, options = {}) {
  const config = options.config || resolveItopConfig(options.env);
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = Number(options.timeoutMs) || config.timeoutMs;
  const maxRetries = Number.isFinite(Number(options.retries))
    ? Math.max(0, Number(options.retries))
    : config.retries;
  const retryDelayMs = Number.isFinite(Number(options.retryDelayMs))
    ? Math.max(0, Number(options.retryDelayMs))
    : RETRY_DELAY_MS;

  if (!config.baseUrl) {
    throw itopError('未配置 iTop 地址（OPS_ITOP_BASE_URL 或 ITOP_BASE_URL）');
  }
  if (!config.apiUser || !config.apiKey) {
    throw itopError('未配置 iTop 账号或密钥（OPS_ITOP_API_USER / OPS_ITOP_API_KEY）');
  }

  const url = `${config.baseUrl}/webservices/rest.php`;
  const body = new URLSearchParams();
  body.set('version', '1.3');
  body.set('auth_user', config.apiUser);
  body.set('auth_pwd', config.apiKey);
  body.set('json_data', JSON.stringify({ operation, ...params }));

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw itopError(`iTop 返回非 JSON: ${String(text).slice(0, 200)}`, {
          retryable: response.status >= 500,
        });
      }
      if (parsed.code !== undefined && Number(parsed.code) !== 0) {
        throw itopError(`iTop 错误 [code=${parsed.code}]: ${parsed.message || '未知错误'}`, {
          retryable: false,
        });
      }
      if (!response.ok) {
        throw itopError(`iTop HTTP ${response.status}`, {
          retryable: response.status >= 500,
        });
      }
      return parsed;
    } catch (error) {
      if (error instanceof OpsError) {
        lastError = error;
      } else if (error.name === 'AbortError') {
        lastError = itopError(`iTop 请求超时(${timeoutMs}ms)`, { retryable: true });
      } else {
        lastError = itopError(`iTop 请求失败: ${error.message}`, {
          retryable: true,
          cause: error,
        });
      }
      if (attempt >= maxRetries || lastError.retryable === false) break;
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

/** 从 core/create 响应解析工单号：优先 ref（如 R-000123），回退对象 id */
function parseTicketResponse(parsed) {
  const objects = parsed?.objects || {};
  const entries = Object.entries(objects);
  if (entries.length === 0) return null;
  const [key, obj] = entries[0];
  const fields = obj?.fields || {};
  const className = obj?.class || String(key).split('::')[0] || DEFAULT_TICKET_CLASS;
  const objectId = fields.id ?? String(key).split('::')[1] ?? null;
  const ticketId = fields.ref || objectId;
  if (!ticketId) return null;
  return {
    ticketId: String(ticketId).slice(0, 64),
    ticketClass: String(className).slice(0, 64),
  };
}

function buildTicketFields(alert, config = {}) {
  const level = String(alert.level || 'warning').toUpperCase();
  const ruleName = alert.rule_name || alert.rule_code || alert.metric_code || '运维告警';
  const assetName = alert.asset_name || alert.asset_id || '-';
  const title = `[${level}] ${ruleName} - ${assetName}`.slice(0, 255);
  const description = [
    `告警编号: ${alert.alert_no || '-'}`,
    `告警级别: ${alert.level || '-'}`,
    `资产: ${assetName} (${alert.asset_id || '-'})`,
    `规则: ${alert.rule_code || '-'} ${alert.rule_name || ''}`.trim(),
    `指标: ${alert.metric_code || '-'} = ${alert.alert_value ?? '-'} (阈值 ${alert.threshold ?? '-'})`,
    `首次发生: ${alert.first_time || '-'}`,
    `最近发生: ${alert.last_time || '-'}`,
  ].join('<br/>');
  const fields = { title, description };
  if (config.orgId) fields.org_id = String(config.orgId);
  if (config.callerId) fields.caller_id = String(config.callerId);
  return fields;
}

/** 创建 iTop 工单，返回 { ticketId, ticketClass } */
async function createItopTicket(alert, options = {}) {
  const config = options.config || resolveItopConfig(options.env);
  const fields = buildTicketFields(alert, config);
  // iTop 3.3 的 Ticket 类在 REST 变更时要求顶层 comment（写入工单日志），
  // 缺失会返回 code=100 "Missing parameter 'comment'"。
  const comment = `[智慧运维] 告警 ${alert.alert_no || '-'} 自动创建工单`;
  const parsed = await itopRequest(
    'core/create',
    {
      class: config.ticketClass || DEFAULT_TICKET_CLASS,
      fields,
      comment,
      output_fields: 'id,ref',
    },
    { ...options, config },
  );
  const ticket = parseTicketResponse(parsed);
  if (!ticket) throw itopError('iTop 已响应但未解析到工单号');
  return ticket;
}

/**
 * 为告警创建工单（幂等）：已存在关联时直接返回，不再调用 iTop。
 * @returns {Promise<{duplicated:boolean, alertId:number, ticketId:string, ticketClass:string|null}>}
 */
async function createTicketForAlert(alertId, options = {}) {
  const id = Number(alertId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new OpsError('OPS-4001', 'alertId 非法', 400);
  }
  const rows = await query(
    `SELECT a.*, r.rule_code, r.rule_name
       FROM ops_alert a
       LEFT JOIN ops_alert_rule r ON r.id = a.rule_id
      WHERE a.id = ? AND a.deleted = 0`,
    [id],
  );
  const alert = rows[0];
  if (!alert) throw new OpsError('OPS-4040', '告警不存在', 404);
  if (![0, 1, 2].includes(Number(alert.status))) {
    throw new OpsError('OPS-4009', '仅未关闭告警可创建工单', 400);
  }

  const existing = await query(
    'SELECT ticket_id, ticket_class FROM ops_itop_ticket_rel WHERE alert_id = ?',
    [id],
  );
  if (existing[0]) {
    return {
      duplicated: true,
      alertId: id,
      ticketId: existing[0].ticket_id,
      ticketClass: existing[0].ticket_class,
    };
  }
  if (alert.ticket_id) {
    return { duplicated: true, alertId: id, ticketId: alert.ticket_id, ticketClass: null };
  }

  const ticket = await createItopTicket(alert, options);
  const now = formatNow();
  try {
    await withOpsTransaction(async (conn) => {
      await conn.execute(
        `INSERT INTO ops_itop_ticket_rel
           (alert_id, ticket_id, ticket_class, sync_status, create_time, update_time)
         VALUES (?, ?, ?, 'created', ?, ?)`,
        [id, ticket.ticketId, ticket.ticketClass, now, now],
      );
      await conn.execute('UPDATE ops_alert SET ticket_id = ?, update_time = ? WHERE id = ?', [
        ticket.ticketId,
        now,
        id,
      ]);
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      const raced = await query(
        'SELECT ticket_id, ticket_class FROM ops_itop_ticket_rel WHERE alert_id = ?',
        [id],
      );
      if (raced[0]) {
        return {
          duplicated: true,
          alertId: id,
          ticketId: raced[0].ticket_id,
          ticketClass: raced[0].ticket_class,
        };
      }
    }
    throw error;
  }

  await query(
    `INSERT INTO ops_alert_event
       (alert_id, event_type, from_status, to_status, operator, detail, create_time)
     VALUES (?, 'ticket', ?, ?, ?, ?, ?)`,
    [
      id,
      alert.status,
      alert.status,
      options.operator || 'system',
      `创建 iTop 工单 ${ticket.ticketId}`,
      now,
    ],
  );

  return {
    duplicated: false,
    alertId: id,
    ticketId: ticket.ticketId,
    ticketClass: ticket.ticketClass,
  };
}

module.exports = {
  resolveItopConfig,
  isItopConfigured,
  itopRequest,
  parseTicketResponse,
  buildTicketFields,
  createItopTicket,
  createTicketForAlert,
};
