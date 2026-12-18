/**
 * I3 事件模型：检测规则（R1–R4）、事件创建/去重、状态机与证据链。
 *
 * 原则：
 *   - 事件全部来自真实告警/指标数据，不生成演示事件；
 *   - 证据至少包含 1 条指标 + 1 条日志/事件/告警；
 *   - 活跃事件按 dedup_key 唯一，重复触发只合并 last_seen 与证据。
 */
const { createHash } = require('node:crypto');
const { query, withOpsTransaction } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const decisionEngine = require('./decision');
const { buildEventFacts } = require('./facts');
const { listPersistedRisks } = require('../../power/engines/power-risk');

const EVENT_STATUSES = [
  'open',
  'describing',
  'diagnosing',
  'deciding',
  'executing',
  'verifying',
  'closed',
  'failed',
  'escalated',
];
const ALLOWED_TRANSITIONS = {
  open: ['describing', 'diagnosing', 'deciding', 'executing', 'failed', 'escalated', 'closed'],
  describing: ['diagnosing', 'deciding', 'failed', 'escalated'],
  diagnosing: ['deciding', 'failed', 'escalated'],
  deciding: ['executing', 'closed', 'failed', 'escalated'],
  executing: ['verifying', 'closed', 'failed', 'escalated'],
  verifying: ['closed', 'failed', 'escalated'],
  failed: ['escalated', 'closed', 'diagnosing'],
  escalated: ['closed', 'diagnosing'],
  closed: [],
};
const HEALTH_METRICS = ['health_status', 'health_check', 'http_health', 'process_count'];
const LEVEL_CONFIDENCE = { critical: 0.9, major: 0.86, warning: 0.8, info: 0.72 };
const LEVEL_SEVERITY = { critical: 1, major: 2, warning: 3, info: 4 };

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function dedupKeyOf(assetId, sceneCode, symptom) {
  return sha256(`${assetId}|${sceneCode}|${symptom}`);
}

function genEventNo() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const suffix = `${String(now.getTime()).slice(-6)}${Math.floor(Math.random() * 100)
    .toString()
    .padStart(2, '0')}`;
  return `EV${date}${suffix}`.slice(0, 24);
}

function clamp(value, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeEvidence(evidence) {
  if (!Array.isArray(evidence)) return [];
  return evidence
    .map((item) => {
      const type = String(item.type || '').toLowerCase();
      return {
        type,
        ref: item.ref || item.refId ? String(item.ref || item.refId).slice(0, 64) : null,
        summary: item.summary ? String(item.summary).slice(0, 255) : null,
        payload: item.payload || null,
        value: item.value,
        count: Number(item.count || 0),
      };
    })
    .filter((item) => item.type);
}

function validateEvidence(evidence) {
  const list = normalizeEvidence(evidence);
  const hasMetric = list.some((item) => item.type === 'metric');
  const hasOther = list.some((item) => ['log', 'event', 'trace', 'change', 'ticket'].includes(item.type));
  if (list.length < 2 || !hasMetric || !hasOther) {
    throw new OpsError('OPS-4001', '事件证据至少包含 1 条指标 + 1 条日志/事件/告警', 400);
  }
  return list;
}

async function loadAssetRow(assetId) {
  const rows = await query(
    `SELECT asset_id, asset_name, asset_type, datacenter_code, cabinet_code, status
       FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0 LIMIT 1`,
    [assetId],
  );
  return rows[0] || null;
}

async function loadServiceRows(assetId) {
  return query(
    `SELECT service_code, service_name, tenant_code, criticality, status
       FROM ops_service_map WHERE asset_id = ? AND deleted = 0`,
    [assetId],
  );
}

async function countReplicas(assetId, serviceCodes) {
  if (!serviceCodes.length) return 0;
  const holders = serviceCodes.map(() => '?').join(', ');
  const rows = await query(
    `SELECT service_code, COUNT(DISTINCT asset_id) AS total
       FROM ops_service_map
      WHERE service_code IN (${holders}) AND deleted = 0 AND status = 1 AND asset_id <> ?
      GROUP BY service_code`,
    [...serviceCodes, assetId],
  );
  return rows.reduce((max, row) => Math.max(max, Number(row.total || 0)), 0);
}

async function buildImpact(asset, serviceRows) {
  const serviceCodes = [...new Set(serviceRows.map((row) => row.service_code))];
  const replicas = await countReplicas(asset.asset_id, serviceCodes);
  const order = { critical: 4, high: 3, medium: 2, low: 1 };
  let businessLevel = 'low';
  let weight = 0;
  for (const row of serviceRows) {
    const current = order[row.criticality] || 0;
    if (current > weight) {
      weight = current;
      businessLevel = row.criticality;
    }
  }
  return {
    services: serviceCodes,
    tenants: [...new Set(serviceRows.map((row) => row.tenant_code).filter(Boolean))],
    scope: 'single_instance',
    replicasHealthy: replicas,
    businessLevel,
  };
}

function buildTopologyPath(asset, serviceRows) {
  return [
    asset.datacenter_code,
    asset.cabinet_code,
    asset.asset_id,
    ...new Set(serviceRows.map((row) => row.service_code)),
  ].filter(Boolean);
}

async function findActiveEvent(dedupKey) {
  const rows = await query(
    `SELECT e.* FROM ops_event e
      WHERE e.dedup_key = ? AND e.deleted = 0 AND e.status <> 'closed'
      ORDER BY e.id DESC LIMIT 1`,
    [dedupKey],
  );
  return rows[0] || null;
}

async function mapEventRow(row) {
  const evidence = await query(
    `SELECT evidence_type, ref_id, summary, payload, create_time
       FROM ops_event_evidence WHERE event_id = ? ORDER BY id`,
    [row.id],
  );
  return {
    id: row.id,
    eventNo: row.event_no,
    sceneCode: row.scene_code,
    alertId: row.alert_id,
    assetId: row.asset_id,
    assetName: row.asset_name,
    eventType: row.event_type,
    symptom: row.symptom,
    severity: Number(row.severity),
    status: row.status,
    topologyPath: parseJson(row.topology_path) || [],
    impact: parseJson(row.impact_json) || {},
    confidence: Number(row.confidence),
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    verifiedAt: row.verified_at,
    dedupKey: row.dedup_key,
    knowledgeRef: row.knowledge_ref,
    traceId: row.trace_id,
    createTime: row.create_time,
    evidence: evidence.map((item) => ({
      type: item.evidence_type,
      ref: item.ref_id,
      summary: item.summary,
      payload: parseJson(item.payload),
      createTime: item.create_time,
    })),
  };
}

/**
 * 创建事件；活跃事件命中 dedup_key 时合并证据与 last_seen。
 * @returns {Promise<{duplicated:boolean,event:object}>}
 */
async function createEvent(input = {}, operator = 'system') {
  const assetId = String(input.assetId || '').trim();
  const sceneCode = String(input.sceneCode || '').trim();
  if (!assetId) throw new OpsError('OPS-4001', 'assetId 必填', 400);
  if (!/^S-\d{2}$/.test(sceneCode)) throw new OpsError('OPS-4001', 'sceneCode 非法', 400);
  const eventType = String(input.eventType || '').trim();
  const symptom = String(input.symptom || '').trim();
  if (!eventType || !symptom) throw new OpsError('OPS-4001', 'eventType/symptom 必填', 400);
  const evidence = validateEvidence(input.evidence);

  const asset = await loadAssetRow(assetId);
  if (!asset) throw new OpsError('OPS-4104', '资产不存在或未纳管', 404);
  const serviceRows = await loadServiceRows(assetId);
  const dedupKey = input.dedupKey || dedupKeyOf(assetId, sceneCode, symptom);
  const now = formatNow();
  const confidence = clamp(
    input.confidence === undefined || input.confidence === null || input.confidence === ''
      ? 0.8
      : Number(input.confidence),
  );

  const existing = await findActiveEvent(dedupKey);
  if (existing) {
    await withOpsTransaction(async (conn) => {
      await conn.execute(
        `UPDATE ops_event SET last_seen = ?, confidence = GREATEST(confidence, ?),
                update_time = ?, update_by = ?
          WHERE id = ?`,
        [now, confidence, now, operator || 'system', existing.id],
      );
      for (const item of evidence) {
        await conn.execute(
          `INSERT INTO ops_event_evidence (event_id, evidence_type, ref_id, summary, payload, create_time)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            existing.id,
            item.type,
            item.ref,
            item.summary,
            item.payload === undefined || item.payload === null ? null : JSON.stringify(item.payload),
            now,
          ],
        );
      }
      await conn.execute(
        `INSERT INTO ops_event_transition (event_id, from_status, to_status, action, operator, detail, create_time)
         VALUES (?, ?, ?, 'merge', ?, ?, ?)`,
        [existing.id, existing.status, existing.status, operator || 'system', JSON.stringify({ dedupKey }), now],
      );
    });
    const fresh = await query('SELECT * FROM ops_event WHERE id = ?', [existing.id]);
    return { duplicated: true, event: await mapEventRow(fresh[0]) };
  }

  const topologyPath = input.topologyPath || buildTopologyPath(asset, serviceRows);
  const impact = input.impact || (await buildImpact(asset, serviceRows));
  const eventNo = input.eventNo || genEventNo();
  const severity = Number(input.severity || LEVEL_SEVERITY[String(input.level || 'warning')] || 3);
  let eventId;
  await withOpsTransaction(async (conn) => {
    const [result] = await conn.execute(
      `INSERT INTO ops_event
         (event_no, scene_code, alert_id, asset_id, asset_name, event_type, symptom, severity,
          status, topology_path, impact_json, confidence, first_seen, last_seen, dedup_key,
          knowledge_ref, trace_id, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        eventNo,
        sceneCode,
        input.alertId || null,
        assetId,
        asset.asset_name || assetId,
        eventType,
        symptom,
        Number.isFinite(severity) ? severity : 3,
        JSON.stringify(topologyPath),
        JSON.stringify(impact),
        confidence,
        input.firstSeen || now,
        input.lastSeen || now,
        dedupKey,
        input.knowledgeRef || null,
        input.traceId || null,
        now,
        now,
        operator || 'system',
        operator || 'system',
      ],
    );
    eventId = result.insertId;
    for (const item of evidence) {
      await conn.execute(
        `INSERT INTO ops_event_evidence (event_id, evidence_type, ref_id, summary, payload, create_time)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          eventId,
          item.type,
          item.ref,
          item.summary,
          item.payload === undefined || item.payload === null ? null : JSON.stringify(item.payload),
          now,
        ],
      );
    }
    await conn.execute(
      `INSERT INTO ops_event_transition (event_id, from_status, to_status, action, operator, detail, create_time)
       VALUES (?, NULL, 'open', 'create', ?, ?, ?)`,
      [eventId, operator || 'system', JSON.stringify({ eventNo, dedupKey }), now],
    );
  });
  const rows = await query('SELECT * FROM ops_event WHERE id = ?', [eventId]);
  return { duplicated: false, event: await mapEventRow(rows[0]) };
}

/** 状态流转：非法流转直接拒绝，写 transition 审计 */
async function transitionEvent(eventId, toStatus, { action = 'transition', operator = 'system', detail } = {}) {
  if (!EVENT_STATUSES.includes(toStatus)) {
    throw new OpsError('OPS-4001', `事件状态非法: ${toStatus}`, 400);
  }
  const rows = await query(
    'SELECT id, status FROM ops_event WHERE id = ? AND deleted = 0',
    [eventId],
  );
  const event = rows[0];
  if (!event) throw new OpsError('OPS-4107', '事件不存在', 404);
  const allowed = ALLOWED_TRANSITIONS[event.status] || [];
  if (event.status !== toStatus && !allowed.includes(toStatus)) {
    throw new OpsError('OPS-4099', `事件不允许从 ${event.status} 流转到 ${toStatus}`, 409);
  }
  const now = formatNow();
  await withOpsTransaction(async (conn) => {
    await conn.execute(
      'UPDATE ops_event SET status = ?, update_time = ?, update_by = ? WHERE id = ? AND deleted = 0',
      [toStatus, now, operator, eventId],
    );
    await conn.execute(
      `INSERT INTO ops_event_transition (event_id, from_status, to_status, action, operator, detail, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [eventId, event.status, toStatus, action, operator, detail ? JSON.stringify(detail) : null, now],
    );
  });
  return { id: eventId, fromStatus: event.status, toStatus };
}

async function listEvents({ sceneCode, status, assetId, keyword, page = 1, pageSize = 20 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  for (const [value, column] of [
    [sceneCode, 'scene_code'],
    [status, 'status'],
    [assetId, 'asset_id'],
  ]) {
    if (value) {
      where.push(`${column} = ?`);
      params.push(value);
    }
  }
  if (keyword) {
    where.push('(event_no LIKE ? OR asset_name LIKE ? OR asset_id LIKE ? OR symptom LIKE ?)');
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  const clause = where.join(' AND ');
  const [countRows, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM ops_event WHERE ${clause}`, params),
    query(
      `SELECT * FROM ops_event WHERE ${clause} ORDER BY last_seen DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return { list: rows.map(mapEventRowSync), total: Number(countRows[0]?.total || 0), page, pageSize };
}

function mapEventRowSync(row) {
  return {
    id: row.id,
    eventNo: row.event_no,
    sceneCode: row.scene_code,
    alertId: row.alert_id,
    assetId: row.asset_id,
    assetName: row.asset_name,
    eventType: row.event_type,
    symptom: row.symptom,
    severity: Number(row.severity),
    status: row.status,
    topologyPath: parseJson(row.topology_path) || [],
    impact: parseJson(row.impact_json) || {},
    confidence: Number(row.confidence),
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    verifiedAt: row.verified_at,
    knowledgeRef: row.knowledge_ref,
    createTime: row.create_time,
  };
}

async function getEventDetail(id) {
  const rows = await query('SELECT * FROM ops_event WHERE id = ? AND deleted = 0', [id]);
  if (!rows[0]) throw new OpsError('OPS-4107', '事件不存在', 404);
  const event = await mapEventRow(rows[0]);
  const [decisions, executions, transitions] = await Promise.all([
    query('SELECT * FROM ops_decision WHERE event_id = ? ORDER BY id DESC', [id]),
    query(
      `SELECT id, execution_no, mode, status, verify_status, dry_run, operator_type, manual_flag,
              started_at, finished_at, create_time
         FROM ops_execution WHERE event_id = ? AND deleted = 0 ORDER BY id DESC`,
      [id],
    ),
    query('SELECT * FROM ops_event_transition WHERE event_id = ? ORDER BY id', [id]),
  ]);
  return {
    ...event,
    decisions: decisions.map((row) => ({
      id: row.id,
      planCode: row.plan_code,
      selectedPlan: row.selected_plan,
      rootCause: row.root_cause,
      rootCauseLabel: row.root_cause_label,
      riskLevel: row.risk_level,
      confidence: Number(row.confidence),
      score: Number(row.score),
      a3Eligible: Number(row.a3_eligible) === 1,
      blockers: parseJson(row.block_reasons) || [],
      candidates: parseJson(row.candidates) || [],
      accepted: Number(row.accepted) === 1,
      decidedBy: row.decided_by,
      decidedAt: row.decided_at,
      createdAt: row.created_at,
    })),
    executions: executions.map((row) => ({
      id: row.id,
      executionNo: row.execution_no,
      mode: row.mode,
      status: row.status,
      verifyStatus: row.verify_status,
      dryRun: Number(row.dry_run) === 1,
      operatorType: row.operator_type,
      manualFlag: row.manual_flag,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      createTime: row.create_time,
    })),
    transitions: transitions.map((row) => ({
      id: row.id,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      action: row.action,
      operator: row.operator,
      detail: parseJson(row.detail),
      createTime: row.create_time,
    })),
  };
}

/* ---------------------------- 检测规则 ---------------------------- */

async function assetsUnderMaintenance() {
  const rows = await query(
    `SELECT DISTINCT asset_id FROM ops_alert
      WHERE deleted = 0 AND status IN (0, 1)
        AND metric_code IN ('change_window', 'maintenance_window')`,
  );
  return new Set(rows.map((row) => row.asset_id));
}

async function metricEvidenceFor(assetId, metricCode) {
  const rows = await query(
    `SELECT metric_code, value_num, value_text, collect_time FROM ops_metric_latest
      WHERE asset_id = ? AND metric_code = ? LIMIT 1`,
    [assetId, metricCode],
  );
  if (!rows[0]) return null;
  const row = rows[0];
  return {
    type: 'metric',
    ref: row.metric_code,
    value: row.value_num === null ? row.value_text : Number(row.value_num),
    summary: `最新值 ${row.value_num === null ? row.value_text : row.value_num} @ ${row.collect_time}`,
    payload: { collectTime: row.collect_time },
  };
}

async function restartStormAssets(since) {
  const rows = await query(
    `SELECT asset_id, MAX(max_value) - MIN(min_value) AS delta
       FROM ops_metric_rollup
      WHERE metric_code = 'restart_count' AND bucket_time >= ?
      GROUP BY asset_id HAVING delta >= 3`,
    [since],
  );
  return rows.map((row) => ({ assetId: row.asset_id, delta: Number(row.delta) }));
}

/**
 * 检测并落事件。只扫描真实告警/指标，未命中不造事件。
 */
async function detectEvents({ limit, operator = 'system' } = {}) {
  const config = getOpsConfig();
  const scanLimit = Math.min(500, Number(limit) || config.event.scanLimit);
  const now = new Date();
  const since = formatNow(new Date(now.getTime() - 5 * 60 * 1000));
  const stats = { scanned: 0, created: 0, merged: 0, skipped: 0 };
  const maintenance = await assetsUnderMaintenance();

  const alertRows = await query(
    `SELECT id, alert_no, asset_id, asset_name, metric_code, level, alert_value, threshold,
            first_time, last_time
       FROM ops_alert
      WHERE deleted = 0 AND status IN (0, 1)
        AND metric_code IN ('health_status', 'health_check', 'http_health', 'process_count')
        AND last_time >= ?
      ORDER BY last_time DESC LIMIT ?`,
    [since, scanLimit],
  );

  for (const alert of alertRows) {
    stats.scanned += 1;
    if (maintenance.has(alert.asset_id)) {
      stats.skipped += 1;
      continue;
    }
    const isProcessDown =
      alert.metric_code === 'process_count' && Number(alert.alert_value) === 0;
    const eventType = isProcessDown ? 'process_down' : 'service_unavailable';
    const symptom = isProcessDown ? 'process_count_zero' : 'health_check_failed';
    const metricEvidence =
      (await metricEvidenceFor(alert.asset_id, alert.metric_code)) || {
        type: 'metric',
        ref: alert.metric_code,
        value: alert.alert_value,
        summary: `告警值 ${alert.alert_value ?? '-'}（阈值 ${alert.threshold ?? '-'}）`,
        payload: { alertId: alert.id, threshold: alert.threshold },
      };
    const evidence = [
      metricEvidence,
      {
        type: 'event',
        ref: alert.alert_no,
        summary: `${alert.metric_code} ${alert.level} 持续告警`,
        payload: { alertId: alert.id, firstTime: alert.first_time, lastTime: alert.last_time },
      },
    ];
    try {
      const result = await createEvent(
        {
          assetId: alert.asset_id,
          sceneCode: 'S-09',
          alertId: alert.id,
          eventType,
          symptom,
          level: alert.level,
          severity: LEVEL_SEVERITY[alert.level] || 3,
          confidence: LEVEL_CONFIDENCE[alert.level] || 0.8,
          evidence,
          firstSeen: alert.first_time,
          lastSeen: alert.last_time,
        },
        operator,
      );
      if (result.duplicated) stats.merged += 1;
      else stats.created += 1;
    } catch (error) {
      if (error instanceof OpsError) stats.skipped += 1;
      else throw error;
    }
  }

  const stormSince = formatNow(new Date(now.getTime() - 10 * 60 * 1000));
  const storms = await restartStormAssets(stormSince);
  for (const storm of storms) {
    stats.scanned += 1;
    if (maintenance.has(storm.assetId)) {
      stats.skipped += 1;
      continue;
    }
    const alert = alertRows.find((row) => row.asset_id === storm.assetId);
    const metricEvidence =
      (await metricEvidenceFor(storm.assetId, 'restart_count')) || {
        type: 'metric',
        ref: 'restart_count',
        value: storm.delta,
        summary: `10 分钟窗口重启次数增量 ${storm.delta}`,
      };
    const evidence = [
      metricEvidence,
      {
        type: 'event',
        ref: 'restart_loop',
        summary: `10 分钟内重启次数增量 ${storm.delta} ≥ 3`,
        payload: { delta: storm.delta },
      },
    ];
    try {
      const result = await createEvent(
        {
          assetId: storm.assetId,
          sceneCode: 'S-09',
          alertId: alert?.id || null,
          eventType: 'restart_loop',
          symptom: 'restart_storm',
          confidence: 0.82,
          evidence,
        },
        operator,
      );
      if (result.duplicated) stats.merged += 1;
      else stats.created += 1;
    } catch (error) {
      if (error instanceof OpsError) stats.skipped += 1;
      else throw error;
    }
  }

  // P2-4：容量预测 / 电池寿命预测 → S-05 / S-06 事件（带预测证据）
  const persisted = await listPersistedRisks();
  for (const item of persisted.capacity) {
    stats.scanned += 1;
    if (maintenance.has(item.assetId)) {
      stats.skipped += 1;
      continue;
    }
    try {
      const result = await createEvent(
        {
          assetId: item.assetId,
          sceneCode: 'S-05',
          eventType: 'capacity_risk',
          symptom: 'capacity_threshold_cross',
          level: item.level,
          severity: item.level === 'critical' ? 1 : 3,
          confidence: 0.76,
          evidence: [
            {
              type: 'metric',
              ref: item.metricCode,
              value: item.currentValue,
              summary: `当前 ${item.currentValue ?? '--'}，阈值 ${item.thresholdValue ?? '--'}，预计 ${item.daysToCross ?? '--'} 天穿越`,
              payload: item,
            },
            {
              type: 'event',
              ref: item.forecastNo,
              summary: `容量预测批次 ${item.computedAt || '--'}`,
            },
          ],
        },
        operator,
      );
      if (result.duplicated) stats.merged += 1;
      else stats.created += 1;
    } catch (error) {
      if (error instanceof OpsError) stats.skipped += 1;
      else throw error;
    }
  }

  for (const item of persisted.battery) {
    stats.scanned += 1;
    if (maintenance.has(item.assetId)) {
      stats.skipped += 1;
      continue;
    }
    try {
      const result = await createEvent(
        {
          assetId: item.assetId,
          sceneCode: 'S-06',
          eventType: 'part_degradation',
          symptom: 'battery_soh_low',
          level: item.status === 'critical' ? 'critical' : 'warning',
          severity: item.status === 'critical' ? 1 : 3,
          confidence: 0.82,
          evidence: [
            {
              type: 'metric',
              ref: 'battery_soh',
              value: item.currentValue,
              summary: `SOH ${item.currentValue ?? '--'}%（阈值 ${item.thresholdValue ?? '--'}），预计剩余 ${item.etaDays ?? '--'} 天`,
              payload: item,
            },
            {
              type: 'event',
              ref: item.forecastNo,
              summary: `电池寿命预测批次 ${item.computedAt || '--'}`,
            },
          ],
        },
        operator,
      );
      if (result.duplicated) stats.merged += 1;
      else stats.created += 1;
    } catch (error) {
      if (error instanceof OpsError) stats.skipped += 1;
      else throw error;
    }
  }

  return stats;
}

/** 决议周期：为未决策事件生成决策；可选自动执行（需开启且 A3 通过） */
async function runDecisionCycle({ limit, autoExecute, operator = 'system' } = {}) {
  const config = getOpsConfig();
  const batch = Math.min(50, Number(limit) || config.event.decisionBatch);
  const rows = await query(
    `SELECT e.id FROM ops_event e
       LEFT JOIN ops_decision d ON d.event_id = e.id
      WHERE e.deleted = 0 AND e.status IN ('open', 'diagnosing', 'describing') AND d.id IS NULL
      ORDER BY e.last_seen DESC LIMIT ?`,
    [batch],
  );
  const stats = { scanned: rows.length, decided: 0, autoExecuted: 0, blocked: 0 };
  for (const row of rows) {
    try {
      const decision = await diagnoseEvent(row.id, { operator, persist: true });
      stats.decided += 1;
      if (decision.blockers.length > 0) stats.blocked += 1;
      if (autoExecute && decision.suggestedMode === 'auto' && decision.a3Eligible) {
        const executor = require('./executor');
        try {
          await executor.startExecution({
            eventId: row.id,
            planCode: decision.planCode,
            mode: 'auto',
            approvedBy: 'policy',
            operatorType: 'system',
            operator,
            idempotencyKey: `auto:${row.id}:${Date.now()}`,
          });
          stats.autoExecuted += 1;
        } catch (error) {
          if (error instanceof OpsError) stats.blocked += 1;
          else throw error;
        }
      }
    } catch (error) {
      if (!(error instanceof OpsError)) throw error;
    }
  }
  return stats;
}

/** 诊断并落决策（可复用：API 与调度器） */
async function diagnoseEvent(eventId, { operator = 'system', persist = true, mode } = {}) {
  const config = getOpsConfig();
  const event = await (async () => {
    const rows = await query('SELECT * FROM ops_event WHERE id = ? AND deleted = 0', [eventId]);
    if (!rows[0]) throw new OpsError('OPS-4107', '事件不存在', 404);
    const detail = await getEventDetail(eventId);
    return { ...detail, assetId: rows[0].asset_id, sceneCode: rows[0].scene_code };
  })();
  const facts = await buildEventFacts(event, { config });
  const runbook = await require('./executor').selectRunbook({ sceneCode: event.sceneCode });
  const evaluation = decisionEngine.evaluateDecision({
    event,
    facts,
    config: config.decision,
    planCode: runbook.code,
  });
  if (persist) {
    await query(
      `INSERT INTO ops_decision
         (event_id, plan_code, candidates, selected_plan, root_cause, root_cause_label, risk_level,
          confidence, score, a3_eligible, block_reasons, accepted, decided_by, decided_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        eventId,
        runbook.code,
        JSON.stringify(evaluation.candidates),
        evaluation.a3Eligible ? runbook.code : null,
        evaluation.rootCause,
        evaluation.rootCauseLabel,
        evaluation.riskLevel,
        evaluation.rootCauseConfidence,
        evaluation.score,
        evaluation.a3Eligible ? 1 : 0,
        JSON.stringify(evaluation.blockers),
        operator || 'system',
        formatNow(),
        formatNow(),
      ],
    );
    if (['open', 'describing', 'diagnosing'].includes(event.status)) {
      await transitionEvent(eventId, 'deciding', {
        action: 'diagnose',
        operator,
        detail: { planCode: runbook.code, score: evaluation.score, a3Eligible: evaluation.a3Eligible },
      });
    }
  }
  return { ...evaluation, eventId, eventNo: event.eventNo, mode: mode || evaluation.suggestedMode };
}

module.exports = {
  EVENT_STATUSES,
  ALLOWED_TRANSITIONS,
  dedupKeyOf,
  genEventNo,
  validateEvidence,
  createEvent,
  transitionEvent,
  listEvents,
  getEventDetail,
  detectEvents,
  runDecisionCycle,
  diagnoseEvent,
};
