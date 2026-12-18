/**
 * 告警中心 API（方案 0.8）
 *
 * 规则 CRUD 与作用域、告警列表/详情、确认/清除/关闭状态流转。
 * 状态机：0 未确认 → 1 已确认 → 2 已清除 → 3 已关闭，每次流转写 ops_alert_event。
 */
const express = require('express');
const { query } = require('../db');
const { OpsError, success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  formatNow,
  paging,
  ensure,
  parseId,
  toJsonOrNull,
  buildUpdateSets,
  normalizeKeyword,
} = require('../common/utils');
const {
  sendWithRetry,
  buildNotifyPayload,
  writeNotifyLog,
} = require('../engines/alert');

const CODE_RE = /^[A-Za-z][A-Za-z0-9_-]{1,63}$/;
const DOMAINS = ['device', 'donghuan', 'storage', 'network', 'security', 'compute'];
const OPERATORS = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'absence'];
const LEVELS = ['info', 'warning', 'major', 'critical'];
const SCOPE_TYPES = ['all', 'asset', 'cabinet', 'domain', 'tag'];
const CHANNEL_TYPES = ['dingtalk', 'email', 'webhook'];
/** config_json 只允许非敏感项，命中以下键时要求改用 credential_ref */
const SENSITIVE_CONFIG_KEY_RE = /(pass(word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key|credential|auth)/i;

const ruleMapper = (row) => ({
  id: row.id,
  ruleCode: row.rule_code,
  ruleName: row.rule_name,
  domainCode: row.domain_code,
  metricCode: row.metric_code,
  operator: row.operator,
  threshold: row.threshold === null ? null : Number(row.threshold),
  durationSec: row.duration_sec,
  level: row.level,
  silenceSec: row.silence_sec,
  notifyChannels: row.notify_channels,
  autoTicket: row.auto_ticket,
  autoClear: row.auto_clear ?? 1,
  status: row.status,
  scopes: row.scopes || [],
  createTime: row.create_time,
  updateTime: row.update_time,
});

const alertMapper = (row) => ({
  id: row.id,
  alertNo: row.alert_no,
  fingerprint: row.fingerprint,
  assetId: row.asset_id,
  assetName: row.asset_name,
  objectType: row.object_type,
  objectKey: row.object_key,
  domainCode: row.domain_code,
  ruleId: row.rule_id,
  ruleCode: row.rule_code,
  ruleName: row.rule_name,
  metricCode: row.metric_code,
  level: row.level,
  alertValue: row.alert_value,
  threshold: row.threshold,
  status: row.status,
  firstTime: row.first_time,
  lastTime: row.last_time,
  ackTime: row.ack_time,
  clearTime: row.clear_time,
  closeTime: row.close_time,
  ackBy: row.ack_by,
  groupKey: row.group_key,
  parentAlertId: row.parent_alert_id,
  autoClear: row.auto_clear,
  ticketId: row.ticket_id,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function safeParseJson(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const channelMapper = (row) => ({
  id: row.id,
  channelCode: row.channel_code,
  channelName: row.channel_name,
  channelType: row.channel_type,
  configJson: safeParseJson(row.config_json) || {},
  credentialRef: row.credential_ref,
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function assertNoSensitiveConfig(config, path = 'configJson') {
  if (!config || typeof config !== 'object') return;
  for (const [key, value] of Object.entries(config)) {
    ensure(
      !SENSITIVE_CONFIG_KEY_RE.test(key),
      `${path}.${key} 疑似敏感字段，请改用 credentialRef 引用凭据`,
    );
    if (value && typeof value === 'object') assertNoSensitiveConfig(value, `${path}.${key}`);
  }
}

function ensureHttpUrl(value, label) {
  ensure(/^https?:\/\//i.test(String(value || '').trim()), `${label} 必须是 http(s) 地址`);
}

function validateChannelConfig(channelType, config = {}) {
  if (channelType === 'webhook') {
    ensureHttpUrl(config.url, 'configJson.url');
    return;
  }
  if (channelType === 'dingtalk') {
    ensureHttpUrl(config.webhookUrl || config.url, 'configJson.webhookUrl');
    return;
  }
  if (channelType === 'email') {
    ensure(String(config.to || '').trim(), '邮件渠道必须配置 configJson.to');
    if (config.webhookUrl || config.url) {
      ensureHttpUrl(config.webhookUrl || config.url, 'configJson.webhookUrl');
    }
    return;
  }
  ensure(false, `channelType 非法，可选值: ${CHANNEL_TYPES.join('/')}`);
}

function validateChannelPayload(body, partial = false) {
  if (!partial || body.channelCode !== undefined) {
    ensure(
      CODE_RE.test(String(body.channelCode || '').trim()),
      'channelCode 需字母开头，2~64 位字母数字下划线中划线',
    );
  }
  if (!partial || body.channelName !== undefined) {
    ensure(String(body.channelName || '').trim(), 'channelName 必填');
  }
  if (!partial || body.channelType !== undefined) {
    ensure(
      CHANNEL_TYPES.includes(body.channelType),
      `channelType 非法，可选值: ${CHANNEL_TYPES.join('/')}`,
    );
  }
  if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');
  if (body.configJson !== undefined) {
    ensure(
      body.configJson && typeof body.configJson === 'object' && !Array.isArray(body.configJson),
      'configJson 必须是对象',
    );
    assertNoSensitiveConfig(body.configJson);
  }
}

async function ensureCredentialExists(credentialRef) {
  if (credentialRef === undefined || credentialRef === null || credentialRef === '') return;
  const name = String(credentialRef).trim();
  const rows = await query(
    'SELECT id FROM ops_credential WHERE credential_ref = ? AND deleted = 0',
    [name],
  );
  ensure(rows[0], `credentialRef 不存在: ${name}`);
}

async function loadScopes(ruleIds) {
  if (ruleIds.length === 0) return new Map();
  const rows = await query(
    `SELECT rule_id, scope_type, scope_value
       FROM ops_alert_rule_scope
      WHERE deleted = 0 AND rule_id IN (${ruleIds.map(() => '?').join(', ')})`,
    ruleIds,
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.rule_id)) map.set(row.rule_id, []);
    map.get(row.rule_id).push({ scopeType: row.scope_type, scopeValue: row.scope_value });
  }
  return map;
}

function validateRulePayload(body, partial = false) {
  if (!partial || body.ruleCode !== undefined) {
    ensure(CODE_RE.test(String(body.ruleCode || '').trim()), 'ruleCode 格式非法');
  }
  if (!partial || body.ruleName !== undefined) {
    ensure(String(body.ruleName || '').trim(), 'ruleName 必填');
  }
  if (body.domainCode !== undefined || !partial) {
    ensure(DOMAINS.includes(body.domainCode), `domainCode 非法，可选值: ${DOMAINS.join('/')}`);
  }
  if (body.metricCode !== undefined || !partial) {
    ensure(String(body.metricCode || '').trim(), 'metricCode 必填');
  }
  if (body.operator !== undefined || !partial) {
    ensure(OPERATORS.includes(body.operator), `operator 非法，可选值: ${OPERATORS.join('/')}`);
  }
  if (body.level !== undefined || !partial) {
    ensure(LEVELS.includes(body.level), `level 非法，可选值: ${LEVELS.join('/')}`);
  }
  if (body.durationSec !== undefined) ensure(Number(body.durationSec) >= 0, 'durationSec 不能为负');
  if (body.silenceSec !== undefined) ensure(Number(body.silenceSec) >= 0, 'silenceSec 不能为负');
  if (body.operator !== 'absence' && body.threshold === undefined && !partial) {
    ensure(body.threshold !== undefined, 'threshold 必填');
  }
  if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');
}

async function replaceScopes(ruleId, scopes) {
  await query('DELETE FROM ops_alert_rule_scope WHERE rule_id = ?', [ruleId]);
  for (const scope of scopes) {
    const type = String(scope.scopeType || scope.scope_type || '').trim();
    ensure(SCOPE_TYPES.includes(type), `scopeType 非法，可选值: ${SCOPE_TYPES.join('/')}`);
    const value = String(scope.scopeValue ?? scope.scope_value ?? '').trim();
    if (type !== 'all') ensure(value, '非 all 作用域必须提供 scopeValue');
    const now = formatNow();
    await query(
      `INSERT INTO ops_alert_rule_scope
         (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, 'system', 'system', 0)`,
      [ruleId, type, value.slice(0, 128), now, now],
    );
  }
}

async function findAlert(id) {
  const rows = await query(
    `SELECT a.*, r.rule_code, r.rule_name
       FROM ops_alert a
       LEFT JOIN ops_alert_rule r ON r.id = a.rule_id
      WHERE a.id = ? AND a.deleted = 0`,
    [id],
  );
  return rows[0] || null;
}

async function writeEvent(alertId, type, fromStatus, toStatus, operator, detail) {
  await query(
    `INSERT INTO ops_alert_event
       (alert_id, event_type, from_status, to_status, operator, detail, create_time)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [alertId, type, fromStatus ?? null, toStatus ?? null, operator, detail || null, formatNow()],
  );
}

/** 人工清除后保持静默，直到条件恢复才重新计时 */
async function suppressRule(alert, operator) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_rule_state
       (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state, create_time, update_time)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'cleared', ?, ?)
     ON DUPLICATE KEY UPDATE
       state = 'cleared',
       last_eval_time = VALUES(last_eval_time),
       update_time = VALUES(update_time)`,
    [alert.rule_id, alert.asset_id, alert.object_type, alert.object_key, now, now, now, now],
  );
  await writeEvent(alert.id, 'suppress', null, null, operator, '人工清除后静默，等待条件恢复');
}

function createAlertRouter() {
  const router = express.Router();

  // ==================== 规则 ====================
  router.get(
    '/alert/rules',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.domain) {
        where.push('domain_code = ?');
        params.push(req.query.domain);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      if (req.query.level) {
        where.push('level = ?');
        params.push(req.query.level);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(rule_code LIKE ? OR rule_name LIKE ? OR metric_code LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_alert_rule WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_alert_rule WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      const scopes = await loadScopes(rows.map((row) => row.id));
      success(
        res,
        {
          list: rows.map((row) => ruleMapper({ ...row, scopes: scopes.get(row.id) || [] })),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/alert/rules/:id',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_alert_rule WHERE id = ? AND deleted = 0', [id]);
      ensure(rows[0], '告警规则不存在');
      const scopes = await loadScopes([id]);
      success(res, ruleMapper({ ...rows[0], scopes: scopes.get(id) || [] }), req);
    }),
  );

  router.post(
    '/alert/rules',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      validateRulePayload(body);
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_alert_rule
           (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
            level, silence_sec, notify_channels, auto_ticket, auto_clear, status,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          String(body.ruleCode).trim(),
          String(body.ruleName).trim(),
          body.domainCode,
          String(body.metricCode).trim(),
          body.operator,
          body.threshold === undefined || body.threshold === null ? null : Number(body.threshold),
          Number(body.durationSec || 0),
          body.level,
          Number(body.silenceSec === undefined ? 300 : body.silenceSec),
          toJsonOrNull(body.notifyChannels),
          Number(body.autoTicket || 0),
          Number(body.autoClear === undefined ? 1 : body.autoClear),
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      if (Array.isArray(body.scopes) && body.scopes.length > 0) {
        await replaceScopes(result.insertId, body.scopes);
      }
      const created = await query('SELECT * FROM ops_alert_rule WHERE id = ?', [result.insertId]);
      const scopes = await loadScopes([result.insertId]);
      res.status(201).json({
        success: true,
        data: ruleMapper({ ...created[0], scopes: scopes.get(result.insertId) || [] }),
        traceId: req.traceId,
      });
    }),
  );

  router.put(
    '/alert/rules/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_alert_rule WHERE id = ? AND deleted = 0', [id]);
      ensure(rows[0], '告警规则不存在');
      const body = req.body || {};
      validateRulePayload(body, true);

      const payload = { ...body };
      if (payload.notifyChannels !== undefined) {
        payload.notifyChannels = toJsonOrNull(payload.notifyChannels);
      }
      const { sets, params } = buildUpdateSets(payload, {
        ruleCode: 'rule_code',
        ruleName: 'rule_name',
        domainCode: 'domain_code',
        metricCode: 'metric_code',
        operator: 'operator',
        threshold: 'threshold',
        durationSec: 'duration_sec',
        level: 'level',
        silenceSec: 'silence_sec',
        notifyChannels: 'notify_channels',
        autoTicket: 'auto_ticket',
        autoClear: 'auto_clear',
        status: 'status',
      });
      if (sets.length > 0) {
        sets.push('update_time = ?', 'update_by = ?');
        params.push(formatNow(), req.ctx.operator);
        await query(`UPDATE ops_alert_rule SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
          ...params,
          id,
        ]);
      }
      if (body.scopes !== undefined) {
        ensure(Array.isArray(body.scopes), 'scopes 必须是数组');
        await replaceScopes(id, body.scopes);
      }
      const updated = await query('SELECT * FROM ops_alert_rule WHERE id = ?', [id]);
      const scopes = await loadScopes([id]);
      success(res, ruleMapper({ ...updated[0], scopes: scopes.get(id) || [] }), req);
    }),
  );

  router.delete(
    '/alert/rules/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_alert_rule WHERE id = ? AND deleted = 0', [id]);
      ensure(rows[0], '告警规则不存在');
      await query(
        'UPDATE ops_alert_rule SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  router.put(
    '/alert/rules/:id/scopes',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_alert_rule WHERE id = ? AND deleted = 0', [id]);
      ensure(rows[0], '告警规则不存在');
      ensure(Array.isArray(req.body?.scopes), 'scopes 必须是数组');
      await replaceScopes(id, req.body.scopes);
      const scopes = await loadScopes([id]);
      success(res, scopes.get(id) || [], req);
    }),
  );

  // ==================== 告警列表 / 详情 ====================
  router.get(
    '/alerts',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['a.deleted = 0'];
      const params = [];
      if (req.query.status !== undefined && req.query.status !== '') {
        const statuses = String(req.query.status)
          .split(',')
          .map((item) => Number(item))
          .filter((item) => item >= 0 && item <= 3);
        if (statuses.length > 0) {
          where.push(`a.status IN (${statuses.map(() => '?').join(', ')})`);
          params.push(...statuses);
        }
      }
      if (req.query.level) {
        where.push('a.level = ?');
        params.push(req.query.level);
      }
      if (req.query.assetId) {
        where.push('a.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.domain) {
        where.push('a.domain_code = ?');
        params.push(req.query.domain);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(a.alert_no LIKE ? OR a.asset_name LIKE ? OR a.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_alert a WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT a.*, r.rule_code, r.rule_name
           FROM ops_alert a
           LEFT JOIN ops_alert_rule r ON r.id = a.rule_id
          WHERE ${clause}
          ORDER BY a.last_time DESC, a.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(alertMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/alerts/:id',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const alert = await findAlert(id);
      ensure(alert, '告警不存在');
      const events = await query(
        `SELECT id, event_type, from_status, to_status, operator, detail, create_time
           FROM ops_alert_event WHERE alert_id = ? ORDER BY id ASC`,
        [id],
      );
      success(
        res,
        {
          ...alertMapper(alert),
          events: events.map((event) => ({
            id: event.id,
            eventType: event.event_type,
            fromStatus: event.from_status,
            toStatus: event.to_status,
            operator: event.operator,
            detail: event.detail,
            createTime: event.create_time,
          })),
        },
        req,
      );
    }),
  );

  // ==================== 状态流转 ====================
  router.post(
    '/alerts/:id/ack',
    requireOpsPerm('ops:alert:ack'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const alert = await findAlert(id);
      ensure(alert, '告警不存在');
      if (alert.status !== 0) {
        throw new OpsError('OPS-4009', '仅未确认告警可确认', 400);
      }
      const now = formatNow();
      await query(
        `UPDATE ops_alert
            SET status = 1, ack_time = ?, ack_by = ?, update_time = ?
          WHERE id = ? AND status = 0`,
        [now, req.ctx.operator, now, id],
      );
      await writeEvent(id, 'ack', 0, 1, req.ctx.operator, '人工确认');
      success(res, { id, status: 1 }, req);
    }),
  );

  router.post(
    '/alerts/:id/clear',
    requireOpsPerm('ops:alert:ack'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const alert = await findAlert(id);
      ensure(alert, '告警不存在');
      if (![0, 1].includes(alert.status)) {
        throw new OpsError('OPS-4009', '仅未确认或已确认告警可清除', 400);
      }
      const now = formatNow();
      await query(
        `UPDATE ops_alert
            SET status = 2, clear_time = ?, update_time = ?
          WHERE id = ? AND status IN (0, 1)`,
        [now, now, id],
      );
      await writeEvent(id, 'clear', alert.status, 2, req.ctx.operator, '人工清除');
      await suppressRule(alert, req.ctx.operator);
      await query('UPDATE ops_alert_group SET status = 1, update_time = ? WHERE root_alert_id = ? AND status = 0', [
        now,
        id,
      ]);
      await query('UPDATE ops_alert SET parent_alert_id = NULL, update_time = ? WHERE parent_alert_id = ?', [
        now,
        id,
      ]);
      success(res, { id, status: 2 }, req);
    }),
  );

  router.post(
    '/alerts/:id/close',
    requireOpsPerm('ops:alert:ack'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const alert = await findAlert(id);
      ensure(alert, '告警不存在');
      if (alert.status !== 2) {
        throw new OpsError('OPS-4009', '仅已清除告警可关闭', 400);
      }
      const now = formatNow();
      await query(
        'UPDATE ops_alert SET status = 3, close_time = ?, update_time = ? WHERE id = ? AND status = 2',
        [now, now, id],
      );
      await writeEvent(id, 'close', 2, 3, req.ctx.operator, req.body?.remark || '人工关闭');
      success(res, { id, status: 3 }, req);
    }),
  );

  // ==================== 通知渠道 ====================
  router.get(
    '/alert/channels',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.channelType) {
        where.push('channel_type = ?');
        params.push(String(req.query.channelType));
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(channel_code LIKE ? OR channel_name LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_notify_channel WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_notify_channel WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(channelMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/alert/channels',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      validateChannelPayload(body);
      ensure(
        body.configJson && typeof body.configJson === 'object',
        'configJson 必填（只放非敏感配置）',
      );
      validateChannelConfig(body.channelType, body.configJson);
      await ensureCredentialExists(body.credentialRef);

      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_notify_channel
           (channel_code, channel_name, channel_type, config_json, credential_ref, status,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          String(body.channelCode).trim(),
          String(body.channelName).trim(),
          body.channelType,
          JSON.stringify(body.configJson),
          body.credentialRef ? String(body.credentialRef) : null,
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query('SELECT * FROM ops_notify_channel WHERE id = ?', [result.insertId]);
      res.status(201).json({
        success: true,
        data: channelMapper(rows[0]),
        traceId: req.traceId,
      });
    }),
  );

  router.put(
    '/alert/channels/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM ops_notify_channel WHERE id = ? AND deleted = 0',
        [id],
      );
      const current = rows[0];
      ensure(current, '通知渠道不存在');
      const body = req.body || {};
      validateChannelPayload(body, true);

      const channelType = body.channelType === undefined ? current.channel_type : body.channelType;
      const configJson =
        body.configJson === undefined ? safeParseJson(current.config_json) || {} : body.configJson;
      if (body.channelType !== undefined || body.configJson !== undefined) {
        validateChannelConfig(channelType, configJson);
      }
      if (body.credentialRef !== undefined) {
        await ensureCredentialExists(body.credentialRef);
      }

      const payload = { ...body };
      if (payload.configJson !== undefined) payload.configJson = JSON.stringify(payload.configJson);
      if (payload.credentialRef === '') payload.credentialRef = null;
      const { sets, params } = buildUpdateSets(payload, {
        channelCode: 'channel_code',
        channelName: 'channel_name',
        channelType: 'channel_type',
        configJson: 'config_json',
        credentialRef: 'credential_ref',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);
      await query(
        `UPDATE ops_notify_channel SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
        [...params, id],
      );
      const updated = await query('SELECT * FROM ops_notify_channel WHERE id = ?', [id]);
      success(res, channelMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/alert/channels/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT id FROM ops_notify_channel WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows[0], '通知渠道不存在');
      await query(
        'UPDATE ops_notify_channel SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  router.post(
    '/alert/channels/:id/test',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM ops_notify_channel WHERE id = ? AND deleted = 0',
        [id],
      );
      const channel = rows[0];
      ensure(channel, '通知渠道不存在');

      const now = formatNow();
      const payload = buildNotifyPayload(
        {
          alert_no: 'CHANNEL_TEST',
          level: 'info',
          asset_id: 'channel-test',
          asset_name: '渠道连通性测试',
          alert_value: '-',
          threshold: '-',
          first_time: now,
          last_time: now,
        },
        { rule_code: 'CHANNEL_TEST' },
        'test',
      );
      payload.message = `[渠道测试] ${channel.channel_name} (${channel.channel_code}) 于 ${now} 发起连通性测试`;
      payload.text = { content: payload.message };

      const result = await sendWithRetry(channel, payload);
      await writeNotifyLog(
        0,
        channel.channel_code,
        channel.channel_type,
        result.target || channel.channel_code,
        result.ok ? 'success' : 'failed',
        result.retryCount,
        result.ok ? null : result.error,
      );

      success(
        res,
        {
          channelCode: channel.channel_code,
          channelType: channel.channel_type,
          result: result.ok ? 'ok' : 'fail',
          attempts: result.attempts,
          retryCount: result.retryCount,
          target: result.target,
          costMs: result.costMs,
          error: result.error,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createAlertRouter,
  OPERATORS,
  LEVELS,
  SCOPE_TYPES,
  CHANNEL_TYPES,
  validateChannelPayload,
  validateChannelConfig,
  assertNoSensitiveConfig,
};
