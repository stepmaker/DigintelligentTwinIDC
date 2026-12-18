/**
 * 告警引擎（方案 0.8 / 0.8a）
 *
 * 评估流程：
 *   1. 加载启用规则与作用域；latest 模式读 ops_metric_latest，history 模式读最近快照；
 *   2. 规则 × 资产求交集，按 (rule_id, asset_id, object_type, object_key) 维护 ops_rule_state；
 *   3. 持续时长满足后才产生告警，指纹 = SHA256(asset_id|rule_code|object_type|object_key)；
 *   4. 同指纹活跃告警去重（uk_active），静默期内只更新 last_time；
 *   5. 条件恢复：auto_clear=1 自动置 status=2 并记录 recovered 事件，否则仅记录待人工清除；
 *   6. 机柜/机房收敛：critical 告警作为根，后续同组告警挂 parent_alert_id 且不重复通知；
 *   7. 未确认告警超时升级并二次通知。
 */
const { createHash, createHmac, randomUUID } = require('node:crypto');
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { decryptSecret } = require('../linkage/credential');
const { createTicketForAlert, isItopConfigured } = require('../linkage/itop');

const LEVEL_RANK = { info: 1, warning: 2, major: 3, critical: 4 };
const LEVELS = ['info', 'warning', 'major', 'critical'];
const SNAPSHOT_LOOKBACK_HOURS = 24;
const CHANNEL_TIMEOUT_MS = 5000;
const MAX_NOTIFY_RETRIES = 2;
const RETRY_DELAY_MS = 300;
const warnedScopes = new Set();
let warnedItopMissing = false;

function toMs(value) {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function fingerprint(assetId, ruleCode, objectType = 'device', objectKey = '') {
  return createHash('sha256')
    .update(`${assetId}|${ruleCode}|${objectType}|${objectKey}`)
    .digest('hex');
}

function compareValue(operator, value, threshold) {
  if (operator === 'absence') return false;
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return false;
  const left = Number(value);
  const right = Number(threshold);
  switch (operator) {
    case 'gt':
      return left > right;
    case 'gte':
      return left >= right;
    case 'lt':
      return left < right;
    case 'lte':
      return left <= right;
    case 'eq':
      return left === right;
    case 'ne':
      return left !== right;
    default:
      return false;
  }
}

function levelAfterUpgrade(level) {
  const index = LEVELS.indexOf(level);
  if (index < 0 || index >= LEVELS.length - 1) return 'critical';
  return LEVELS[index + 1];
}

/** 持续时长是否满足：>= duration_sec */
function isDurationMet(firstMatchTime, now, durationSec) {
  const duration = Number(durationSec) || 0;
  if (duration <= 0) return true;
  const start = toMs(firstMatchTime);
  if (!start) return false;
  return toMs(now) - start >= duration * 1000;
}

/** 作用域与资产求交集 */
function scopeMatches(scope, asset) {
  const type = scope.scope_type || scope.scopeType;
  const value = scope.scope_value ?? scope.scopeValue ?? '';
  switch (type) {
    case 'all':
      return true;
    case 'asset':
      return String(asset.assetId) === String(value);
    case 'cabinet':
      return String(asset.cabinetCode || '') === String(value);
    case 'domain':
      return String(asset.domainCode || '') === String(value);
    case 'tag':
      // 资产投影暂未提供 tags 字段，P1 接入；当前不匹配，避免误告警
      return false;
    default:
      return false;
  }
}

function scopeAllows(rule, asset) {
  const scopes = rule.scopes || [];
  if (scopes.length === 0) return true;
  return scopes.some((scope) => scopeMatches(scope, asset));
}

function replaceTime(value) {
  return value ? String(value) : null;
}

function parseJson(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function loadRules() {
  const rules = await query(
    'SELECT * FROM ops_alert_rule WHERE deleted = 0 AND status = 1',
  );
  if (rules.length === 0) return [];
  const ids = rules.map((rule) => rule.id);
  const scopes = await query(
    `SELECT rule_id, scope_type, scope_value
       FROM ops_alert_rule_scope
      WHERE deleted = 0 AND rule_id IN (${ids.map(() => '?').join(', ')})`,
    ids,
  );
  const byRule = new Map();
  for (const scope of scopes) {
    if (!byRule.has(scope.rule_id)) byRule.set(scope.rule_id, []);
    byRule.get(scope.rule_id).push(scope);
  }
  return rules.map((rule) => ({ ...rule, scopes: byRule.get(rule.id) || [] }));
}

async function loadAssets() {
  const rows = await query(
    'SELECT asset_id, asset_name, asset_type, domain_code, cabinet_code, status FROM ops_asset_ref WHERE deleted = 0',
  );
  return rows.map((row) => ({
    assetId: row.asset_id,
    assetName: row.asset_name,
    assetType: row.asset_type,
    domainCode: row.domain_code,
    cabinetCode: row.cabinet_code,
    status: row.status,
  }));
}

/** 读取参与评估的指标值：history 模式取最近快照，latest 模式取最新表 */
async function loadLatestMetrics() {
  const { metric } = getOpsConfig();
  const map = new Map();
  if (metric.snapshotMode === 'latest') {
    const rows = await query(
      `SELECT asset_id, metric_code, collect_time, value_num, value_text, quality
         FROM ops_metric_latest`,
    );
    for (const row of rows) {
      map.set(`${row.asset_id}|${row.metric_code}`, {
        valueNum: row.value_num === null ? null : Number(row.value_num),
        valueText: row.value_text,
        collectTime: row.collect_time,
        quality: row.quality,
      });
    }
    return map;
  }

  const since = formatNow(new Date(Date.now() - SNAPSHOT_LOOKBACK_HOURS * 3600 * 1000));
  const rows = await query(
    `SELECT asset_id, metric_code, collect_time, value_num, value_text, quality
       FROM (
         SELECT asset_id, metric_code, collect_time, value_num, value_text, quality,
                ROW_NUMBER() OVER (PARTITION BY asset_id, metric_code ORDER BY collect_time DESC) AS rn
           FROM ops_metric_snapshot
          WHERE collect_time >= ?
       ) ranked
      WHERE ranked.rn = 1`,
    [since],
  );
  for (const row of rows) {
    map.set(`${row.asset_id}|${row.metric_code}`, {
      valueNum: row.value_num === null ? null : Number(row.value_num),
      valueText: row.value_text,
      collectTime: row.collect_time,
      quality: row.quality,
    });
  }
  return map;
}

function candidatesForRule(rule, assets) {
  if (rule.scopes.length === 0) return assets;
  for (const scope of rule.scopes) {
    if (scope.scope_type === 'tag' && !warnedScopes.has(rule.id)) {
      warnedScopes.add(rule.id);
      console.warn(`[ops-alert] 规则 ${rule.rule_code} 使用 tag 作用域，资产投影暂无 tags 字段，已跳过`);
    }
  }
  return assets.filter((asset) => scopeAllows(rule, asset));
}

async function writeEvent(alertId, eventType, fromStatus, toStatus, detail, operator = 'system') {
  await query(
    `INSERT INTO ops_alert_event
       (alert_id, event_type, from_status, to_status, operator, detail, create_time)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [alertId, eventType, fromStatus ?? null, toStatus ?? null, operator, detail || null, formatNow()],
  );
}

/** 通知渠道按 code 读取（仅启用且未删除） */
async function loadChannelByCode(channelCode) {
  const rows = await query(
    `SELECT id, channel_code, channel_name, channel_type, config_json, credential_ref, status
       FROM ops_notify_channel
      WHERE channel_code = ? AND deleted = 0 AND status = 1
      LIMIT 1`,
    [String(channelCode)],
  );
  return rows[0] || null;
}

/** 读取渠道引用的凭据明文；失败时返回 null 并告警，不阻断通知 */
async function loadChannelSecret(channel) {
  if (!channel.credential_ref) return null;
  const rows = await query(
    `SELECT cipher_text, iv FROM ops_credential
      WHERE credential_ref = ? AND deleted = 0 AND status = 1 LIMIT 1`,
    [channel.credential_ref],
  );
  if (!rows[0]) return null;
  try {
    return decryptSecret(rows[0].cipher_text, rows[0].iv);
  } catch (error) {
    console.warn(
      `[ops-alert] 渠道 ${channel.channel_code} 凭据解密失败（已按无凭据发送）: ${error.message}`,
    );
    return null;
  }
}

function maskTarget(url) {
  if (!url) return null;
  return String(url)
    .replace(/([?&](?:access_token|token|sign|key|secret)=)[^&]*/gi, '$1***')
    .slice(0, 255);
}

function appendDingtalkSign(url, secret) {
  const timestamp = Date.now();
  const sign = createHmac('sha256', secret)
    .update(`${timestamp}\n${secret}`)
    .digest('base64');
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}timestamp=${timestamp}&sign=${encodeURIComponent(sign)}`;
}

function buildNotifyPayload(alert, rule = {}, reason = 'notify') {
  const level = String(alert.level || 'info').toUpperCase();
  const lines = [
    `[${reason}] ${level} ${alert.alert_no || ''}`.trim(),
    `资产: ${alert.asset_name || alert.asset_id || '-'}`,
    `规则: ${rule.rule_code || rule.ruleCode || '-'}`,
    `指标: ${alert.metric_code || rule.metric_code || '-'} = ${alert.alert_value ?? '-'} (阈值 ${alert.threshold ?? rule.threshold ?? '-'})`,
    `时间: ${alert.last_time || alert.first_time || formatNow()}`,
  ];
  const message = lines.join('\n');
  return {
    msgtype: 'text',
    text: { content: message },
    event: 'ops_alert',
    reason,
    alertNo: alert.alert_no || null,
    level: alert.level || null,
    assetId: alert.asset_id || null,
    assetName: alert.asset_name || null,
    ruleCode: rule.rule_code || rule.ruleCode || null,
    metricCode: alert.metric_code || rule.metric_code || null,
    value: alert.alert_value ?? null,
    threshold: alert.threshold ?? rule.threshold ?? null,
    firstTime: alert.first_time || null,
    lastTime: alert.last_time || null,
    message,
  };
}

/** 单次推送：webhook / dingtalk / email（P0 邮件需 configJson.webhookUrl 转发） */
async function sendChannelMessage(channel, payload, options = {}) {
  const config = parseJson(channel.config_json) || {};
  const timeoutMs = Number(options.timeoutMs || config.timeoutMs || CHANNEL_TIMEOUT_MS);
  const secret =
    options.secret === undefined ? await loadChannelSecret(channel) : options.secret;
  const channelType = channel.channel_type;
  const headers = { 'Content-Type': 'application/json' };
  let url;
  let body;

  if (channelType === 'webhook') {
    url = config.url;
    body = payload;
    if (secret) headers.Authorization = `Bearer ${secret}`;
  } else if (channelType === 'dingtalk') {
    url = config.webhookUrl || config.url;
    body = { msgtype: 'text', text: { content: payload.message || String(payload) } };
    if (secret && config.signEnabled !== false && url) url = appendDingtalkSign(url, secret);
  } else if (channelType === 'email') {
    const forward = config.webhookUrl || config.url;
    if (!forward) {
      return {
        ok: false,
        attempts: 0,
        target: config.to || null,
        error: 'SMTP 未接入（P0）：请在 configJson.webhookUrl 配置邮件转发地址',
      };
    }
    url = forward;
    body = {
      event: 'ops_alert_email',
      to: config.to || null,
      subject: config.subject || '[智慧运维] 告警通知',
      message: payload.message,
      alert: payload,
    };
    if (secret) headers.Authorization = `Bearer ${secret}`;
  } else {
    return {
      ok: false,
      attempts: 0,
      target: null,
      error: `不支持的通知渠道类型: ${channelType}`,
    };
  }

  if (!url) {
    return { ok: false, attempts: 0, target: null, error: '渠道未配置目标地址' };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        attempts: 1,
        target: maskTarget(url),
        costMs: Date.now() - startedAt,
        error: `HTTP ${response.status} ${String(detail).slice(0, 200)}`.trim(),
      };
    }
    return {
      ok: true,
      attempts: 1,
      target: maskTarget(url),
      costMs: Date.now() - startedAt,
    };
  } catch (error) {
    return {
      ok: false,
      attempts: 1,
      target: maskTarget(url),
      costMs: Date.now() - startedAt,
      error:
        error.name === 'AbortError'
          ? `请求超时(${timeoutMs}ms)`
          : error.message || '请求失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 失败重试：默认最多重试 2 次；配置类错误（attempts=0）不重试 */
async function sendWithRetry(channel, payload, options = {}) {
  const maxRetries = Number.isFinite(Number(options.retries))
    ? Math.max(0, Number(options.retries))
    : MAX_NOTIFY_RETRIES;
  const retryDelayMs = Number.isFinite(Number(options.retryDelayMs))
    ? Math.max(0, Number(options.retryDelayMs))
    : RETRY_DELAY_MS;
  let last = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    last = await sendChannelMessage(channel, payload, options);
    if (last.ok) return { ...last, attempts: attempt + 1, retryCount: attempt };
    if (last.attempts === 0) return { ...last, attempts: 0, retryCount: 0 };
    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  return { ...last, attempts: maxRetries + 1, retryCount: maxRetries };
}

async function writeNotifyLog(
  alertId,
  channelCode,
  channelType,
  target,
  status,
  retryCount,
  errorMessage,
) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_alert_notify_log
       (alert_id, channel_code, channel_type, target, status, retry_count, error_message, send_time, create_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(alertId) || 0,
      String(channelCode).slice(0, 64),
      channelType || null,
      target ? String(target).slice(0, 255) : null,
      status,
      Number(retryCount) || 0,
      errorMessage ? String(errorMessage).slice(0, 1024) : null,
      now,
      now,
    ],
  );
}

/**
 * 告警通知：按规则 notify_channels 的渠道编码逐个发送。
 * 未注册或 log 类型保持 0.8a 的占位行为，避免历史规则失效。
 */
async function notify(alert, rule, reason) {
  const channels = parseJson(rule.notify_channels);
  const list = Array.isArray(channels) && channels.length > 0 ? channels.map(String) : ['log'];
  const payload = buildNotifyPayload(alert, rule, reason);

  for (const code of list) {
    const channel = await loadChannelByCode(code);
    if (!channel || channel.channel_type === 'log') {
      await writeNotifyLog(alert.id, code, 'log', code, 'success', 0, null);
      continue;
    }
    const result = await sendWithRetry(channel, payload);
    await writeNotifyLog(
      alert.id,
      code,
      channel.channel_type,
      result.target || code,
      result.ok ? 'success' : 'failed',
      result.retryCount,
      result.ok ? null : result.error,
    );
    if (!result.ok) {
      console.warn(`[ops-alert] 渠道 ${code} 通知失败: ${result.error}`);
    }
  }

  console.log(
    `[ops-alert] ${reason} ${alert.alert_no} asset=${alert.asset_id} level=${alert.level} channels=${list.join(',')}`,
  );
}

async function findActiveAlert(fp) {
  const rows = await query(
    'SELECT * FROM ops_alert WHERE fingerprint = ? AND status IN (0, 1) AND deleted = 0 LIMIT 1',
    [fp],
  );
  return rows[0] || null;
}

function makeAlertNo() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `AL${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${randomUUID().slice(0, 6)}`.slice(
    0,
    32,
  );
}

/** 找到或创建当前活跃收敛组 */
async function attachGroup(alert, asset) {
  if (!asset.cabinetCode) return alert;
  const groupKey = String(asset.cabinetCode).slice(0, 64);
  const activeKey = `cabinet:${groupKey}`;
  const groups = await query(
    'SELECT * FROM ops_alert_group WHERE active_key = ? LIMIT 1',
    [activeKey],
  );
  const group = groups[0];
  if (group) {
    if (Number(group.root_alert_id) === Number(alert.id)) return alert;
    await query(
      'UPDATE ops_alert SET parent_alert_id = ?, group_key = ?, update_time = ? WHERE id = ?',
      [group.root_alert_id, groupKey, formatNow(), alert.id],
    );
    await query(
      'UPDATE ops_alert_group SET member_count = member_count + 1, last_time = ?, update_time = ? WHERE id = ?',
      [formatNow(), formatNow(), group.id],
    );
    return { ...alert, parent_alert_id: group.root_alert_id, group_key: groupKey };
  }
  if (alert.level !== 'critical') {
    await query('UPDATE ops_alert SET group_key = ?, update_time = ? WHERE id = ?', [
      groupKey,
      formatNow(),
      alert.id,
    ]);
    return { ...alert, group_key: groupKey };
  }
  // 机柜内首条 critical 告警作为根（P0 近似策略，后续可由 PDU 掉电事件指定根）
  await query(
    `INSERT INTO ops_alert_group
       (group_key, group_type, root_alert_id, member_count, first_time, last_time, status, create_time, update_time)
     VALUES (?, 'cabinet', ?, 1, ?, ?, 0, ?, ?)`,
    [groupKey, alert.id, formatNow(), formatNow(), formatNow(), formatNow()],
  );
  await query('UPDATE ops_alert SET group_key = ?, update_time = ? WHERE id = ?', [
    groupKey,
    formatNow(),
    alert.id,
  ]);
  return { ...alert, group_key: groupKey };
}

/** 根告警清除后关闭分组并释放子告警 */
async function closeGroupForRoot(alertId) {
  const groups = await query(
    'SELECT id FROM ops_alert_group WHERE root_alert_id = ? AND status = 0',
    [alertId],
  );
  if (groups.length === 0) return;
  for (const group of groups) {
    await query(
      'UPDATE ops_alert_group SET status = 1, update_time = ? WHERE id = ?',
      [formatNow(), group.id],
    );
    await query(
      'UPDATE ops_alert SET parent_alert_id = NULL, update_time = ? WHERE parent_alert_id = ?',
      [formatNow(), alertId],
    );
  }
}

async function createOrRefreshAlert({ rule, asset, state, metric, now }) {
  const objectType = 'device';
  const objectKey = '';
  const fp = fingerprint(asset.assetId, rule.rule_code, objectType, objectKey);
  const collectTime = metric?.collectTime || null;
  const valueText =
    metric?.valueNum === null || metric?.valueNum === undefined
      ? metric?.valueText || null
      : String(metric.valueNum);

  const active = await findActiveAlert(fp);
  if (active) {
    const silenceMs = (Number(rule.silence_sec) || 0) * 1000;
    const shouldNotify = silenceMs <= 0 || toMs(now) - toMs(active.last_time) >= silenceMs;
    await query(
      `UPDATE ops_alert
          SET last_time = ?, alert_value = ?, threshold = ?, level = ?, update_time = ?
        WHERE id = ?`,
      [
        formatNow(now),
        valueText === null ? null : String(valueText).slice(0, 64),
        rule.threshold === null ? null : String(rule.threshold).slice(0, 64),
        rule.level,
        formatNow(now),
        active.id,
      ],
    );
    if (shouldNotify && !active.parent_alert_id) {
      await notify({ ...active, level: rule.level }, rule, 'repeat');
    }
    return { action: 'updated', alertId: active.id };
  }

  const alertNo = makeAlertNo();
  let insertId;
  try {
    const result = await query(
      `INSERT INTO ops_alert
         (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
          rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
          group_key, auto_clear, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, 'system', 'system', 0)`,
      [
        alertNo,
        fp,
        asset.assetId,
        asset.assetName || null,
        objectType,
        objectKey,
        rule.domain_code,
        rule.id,
        rule.metric_code,
        rule.level,
        valueText === null ? null : String(valueText).slice(0, 64),
        rule.threshold === null ? null : String(rule.threshold).slice(0, 64),
        replaceTime(collectTime) || formatNow(now),
        formatNow(now),
        Number(rule.auto_clear ?? 1),
        formatNow(now),
        formatNow(now),
      ],
    );
    insertId = result.insertId;
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    // 并发下由其他进程抢先创建：转为更新
    const raced = await findActiveAlert(fp);
    if (!raced) throw error;
    await query('UPDATE ops_alert SET last_time = ?, update_time = ? WHERE id = ?', [
      formatNow(now),
      formatNow(now),
      raced.id,
    ]);
    return { action: 'updated', alertId: raced.id };
  }

  let alert = {
    id: insertId,
    alert_no: alertNo,
    asset_id: asset.assetId,
    level: rule.level,
    parent_alert_id: null,
  };
  alert = await attachGroup(alert, asset);
  await writeEvent(insertId, 'create', null, 0, `规则 ${rule.rule_code} 触发，值 ${valueText ?? '-'}`);
  if (!alert.parent_alert_id) await notify(alert, rule, 'create');

  // 自动建单：失败只告警，不影响告警落库
  if (Number(rule.auto_ticket) === 1 && !alert.parent_alert_id) {
    if (isItopConfigured()) {
      try {
        await createTicketForAlert(insertId, { operator: 'system' });
      } catch (error) {
        console.warn(`[ops-alert] 告警 ${alertNo} 自动建单失败: ${error.message}`);
      }
    } else if (!warnedItopMissing) {
      warnedItopMissing = true;
      console.warn('[ops-alert] 规则启用 auto_ticket，但未配置 iTop 连接，已跳过建单');
    }
  }

  return { action: 'created', alertId: insertId };
}

/** 条件恢复：自动清除或标记待人工清除 */
async function handleRecovery({ rule, asset, activeState, now }) {
  const fp = fingerprint(asset.assetId, rule.rule_code, 'device', '');
  const active = await findActiveAlert(fp);
  if (active) {
    if (Number(rule.auto_clear ?? 1) === 1) {
      await query(
        `UPDATE ops_alert
            SET status = 2, clear_time = ?, update_time = ?
          WHERE id = ? AND status IN (0, 1)`,
        [formatNow(now), formatNow(now), active.id],
      );
      await writeEvent(active.id, 'recovered', active.status, 2, '指标恢复正常，自动清除');
      await closeGroupForRoot(active.id);
    } else {
      await writeEvent(active.id, 'recovered_pending', active.status, active.status, '条件已恢复，等待人工清除');
    }
  }
  if (activeState) {
    await query(
      'DELETE FROM ops_rule_state WHERE rule_id = ? AND asset_id = ? AND object_type = ? AND object_key = ?',
      [rule.id, asset.assetId, 'device', ''],
    );
  }
}

async function evaluateAlert(rule, asset, metric, now) {
  const key = [rule.id, asset.assetId, 'device', ''];
  const states = await query(
    'SELECT * FROM ops_rule_state WHERE rule_id = ? AND asset_id = ? AND object_type = ? AND object_key = ?',
    key,
  );
  const state = states[0] || null;

  let matched;
  if (rule.operator === 'absence') {
    const last = metric?.collectTime ? toMs(metric.collectTime) : 0;
    const windowMs = Math.max(Number(rule.duration_sec) || 0, 60) * 1000;
    matched = !last || toMs(now) - last >= windowMs;
  } else {
    const usable = metric && Number(metric.quality ?? 1) === 1;
    matched = usable && compareValue(rule.operator, metric.valueNum, rule.threshold);
  }

  if (!matched) {
    if (state) await handleRecovery({ rule, asset, activeState: state, now });
    return;
  }

  // 人工清除后保持静默，直到条件恢复（state 被删除）再重新计时
  if (state?.state === 'cleared') {
    await query(
      'UPDATE ops_rule_state SET last_eval_time = ?, update_time = ? WHERE id = ?',
      [formatNow(now), formatNow(now), state.id],
    );
    return;
  }

  const firstMatchTime = state?.first_match_time || formatNow(now);
  const durationMet = isDurationMet(firstMatchTime, now, rule.duration_sec);
  const nextState = durationMet ? 'firing' : 'pending';
  await query(
    `INSERT INTO ops_rule_state
       (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state, create_time, update_time)
     VALUES (?, ?, 'device', '', ?, ?, 1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       last_eval_time = VALUES(last_eval_time),
       match_count = match_count + 1,
       state = VALUES(state),
       update_time = VALUES(update_time)`,
    [rule.id, asset.assetId, firstMatchTime, formatNow(now), nextState, formatNow(now), formatNow(now)],
  );

  if (!durationMet) return;
  await createOrRefreshAlert({ rule, asset, state, metric, now });
}

/** 未确认告警超时升级并二次通知 */
async function escalateAlerts(now = new Date()) {
  const { alert } = getOpsConfig();
  const minutes = Number(alert.escalateMin) || 15;
  const threshold = formatNow(new Date(now.getTime() - minutes * 60 * 1000));
  const rows = await query(
    `SELECT a.*, r.rule_code, r.notify_channels
       FROM ops_alert a
       JOIN ops_alert_rule r ON r.id = a.rule_id
      WHERE a.status = 0 AND a.deleted = 0 AND a.level <> 'critical'
        AND a.first_time <= ?
        AND NOT EXISTS (
          SELECT 1 FROM ops_alert_event e
           WHERE e.alert_id = a.id AND e.event_type = 'upgrade' AND e.create_time > ?
        )
      LIMIT 100`,
    [threshold, threshold],
  );
  let upgraded = 0;
  for (const row of rows) {
    const nextLevel = levelAfterUpgrade(row.level);
    await query('UPDATE ops_alert SET level = ?, update_time = ? WHERE id = ?', [
      nextLevel,
      formatNow(now),
      row.id,
    ]);
    await writeEvent(row.id, 'upgrade', null, null, `未确认超时，级别 ${row.level} → ${nextLevel}`);
    await notify({ ...row, level: nextLevel }, row, 'escalate');
    upgraded += 1;
  }
  return upgraded;
}

/**
 * 一轮完整评估：规则匹配 + 升级。
 * 表不存在或数据库不可用时由调用方捕获，不影响采集。
 */
async function runAlertEvaluation(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const rules = await loadRules();
  if (rules.length === 0) {
    // 规则全部停用时仍需执行升级扫描，避免存量未确认告警漏升级
    return { evaluated: 0, upgraded: await escalateAlerts(now) };
  }

  const [assets, metrics] = await Promise.all([loadAssets(), loadLatestMetrics()]);
  const metricAssets = [...metrics.keys()].map((key) => {
    const [assetId] = key.split('|');
    return { assetId, assetName: null, cabinetCode: null, domainCode: null, status: null };
  });
  const baseAssets = assets.length > 0 ? assets : dedupeAssets(metricAssets);

  let evaluated = 0;
  for (const rule of rules) {
    const candidates = candidatesForRule(rule, baseAssets);
    for (const asset of candidates) {
      const metric = metrics.get(`${asset.assetId}|${rule.metric_code}`) || null;
      if (!metric && rule.operator !== 'absence') continue;
      evaluated += 1;
      await evaluateAlert(rule, asset, metric, now);
    }
  }
  const upgraded = await escalateAlerts(now);
  return { evaluated, upgraded };
}

function dedupeAssets(items) {
  const map = new Map();
  for (const item of items) map.set(item.assetId, item);
  return [...map.values()];
}

module.exports = {
  runAlertEvaluation,
  evaluateAlert,
  escalateAlerts,
  notify,
  loadChannelByCode,
  loadChannelSecret,
  buildNotifyPayload,
  sendChannelMessage,
  sendWithRetry,
  writeNotifyLog,
  fingerprint,
  compareValue,
  levelAfterUpgrade,
  isDurationMet,
  scopeMatches,
  scopeAllows,
  LEVELS,
  LEVEL_RANK,
  MAX_NOTIFY_RETRIES,
};
