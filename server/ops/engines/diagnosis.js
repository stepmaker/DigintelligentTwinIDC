/**
 * I2 诊断与预测编排：拓扑图加载、RCA、影响面、容量/部件预测、服务映射与评估。
 *
 * 原则：
 *   - 计算引擎保持纯函数（topology-graph / rca / impact / capacity / evaluation）；
 *   - 本文件只负责取数、参数校验、落库与证据组装；
 *   - 数据不足时返回 status=insufficient，不用默认值伪造结论。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const { buildGraph, qualityReport, traverse } = require('./topology-graph');
const { rankCandidates } = require('./rca');
const { analyzeImpact } = require('./impact');
const {
  PART_RULES,
  forecastCapacity,
  predictPartFailure,
  dayDiff,
  normalizeSeries,
} = require('./capacity');
const evaluation = require('./evaluation');
const { collectPowerRisks } = require('../../power/engines/power-risk');

const MAX_ASSETS = 5000;
const MAX_EDGES = 10000;
const MAX_SERIES = 50;
const MAX_EVAL_SAMPLES = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const CRITICALITY = ['critical', 'high', 'medium', 'low'];

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (value === undefined || value === null || value === '') return new Date();
  const text = String(value).replace(' ', 'T');
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function genNo(prefix) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  return `${prefix}${suffix}`.slice(0, 48);
}

function chunk(list, size = 200) {
  const groups = [];
  for (let index = 0; index < list.length; index += size) {
    groups.push(list.slice(index, index + size));
  }
  return groups;
}

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

async function loadAssets({ datacenterCode } = {}) {
  const params = [];
  let clause = 'deleted = 0';
  if (datacenterCode) {
    clause += ' AND datacenter_code = ?';
    params.push(datacenterCode);
  }
  const rows = await query(
    `SELECT asset_id, asset_name, asset_type, domain_code, datacenter_code, cabinet_code, status
       FROM ops_asset_ref WHERE ${clause} ORDER BY asset_id LIMIT ${MAX_ASSETS}`,
    params,
  );
  return rows.map((row) => ({
    assetId: row.asset_id,
    assetName: row.asset_name || row.asset_id,
    assetType: row.asset_type,
    domainCode: row.domain_code,
    datacenterCode: row.datacenter_code,
    cabinetCode: row.cabinet_code,
    status: row.status,
  }));
}

async function loadGraph({ datacenterCode } = {}) {
  const assets = await loadAssets({ datacenterCode });
  const [relRows, linkRows] = await Promise.all([
    query(
      `SELECT src_type, src_id, dst_type, dst_id, rel_type, source
         FROM ops_topology_rel WHERE deleted = 0 LIMIT ${MAX_EDGES}`,
    ),
    query(
      `SELECT link_key, a_asset_id, b_asset_id, link_type, status
         FROM ops_network_link WHERE deleted = 0 LIMIT ${MAX_EDGES}`,
    ),
  ]);
  const graph = buildGraph({
    assets,
    relations: relRows.map((row) => ({
      srcType: row.src_type,
      srcId: row.src_id,
      dstType: row.dst_type,
      dstId: row.dst_id,
      relType: row.rel_type,
      source: row.source,
    })),
    links: linkRows.map((row) => ({
      aAssetId: row.a_asset_id,
      bAssetId: row.b_asset_id,
      linkType: row.link_type,
      status: row.status,
    })),
  });
  return { assets, graph };
}

async function loadServiceMap() {
  const rows = await query(
    `SELECT id, service_code, service_name, asset_id, tenant_code, criticality,
            status, owner_name
       FROM ops_service_map WHERE deleted = 0 LIMIT ${MAX_ASSETS}`,
  );
  return rows.map((row) => ({
    id: row.id,
    serviceCode: row.service_code,
    serviceName: row.service_name,
    assetId: row.asset_id,
    tenantCode: row.tenant_code,
    criticality: row.criticality,
    status: Number(row.status),
    ownerName: row.owner_name,
  }));
}

async function loadAlertSignals({ assetIds, at, windowSec }) {
  const signals = new Map();
  if (assetIds.length === 0) return signals;
  const end = formatNow(toDate(at));
  const startMs = toDate(at).getTime() - windowSec * 1000;
  const start = formatNow(new Date(startMs));
  const ids = [...new Set(assetIds)];
  for (const group of chunk(ids)) {
    const [alertRows, anomalyRows] = await Promise.all([
      query(
        `SELECT asset_id, level, COUNT(*) AS total
           FROM ops_alert
          WHERE deleted = 0 AND status IN (0, 1)
            AND asset_id IN (${placeholders(group.length)})
            AND last_time >= ? AND first_time <= ?
          GROUP BY asset_id, level`,
        [...group, start, end],
      ),
      query(
        `SELECT asset_id, severity, confidence
           FROM ops_anomaly
          WHERE deleted = 0
            AND asset_id IN (${placeholders(group.length)})
            AND last_time >= ? AND first_time <= ?`,
        [...group, start, end],
      ),
    ]);
    const levelWeight = { critical: 4, major: 3, warning: 2, info: 1 };
    for (const row of alertRows) {
      const current = signals.get(row.asset_id) || {};
      const level = String(row.level || 'info');
      if ((levelWeight[level] || 0) > (levelWeight[current.alertLevel] || 0)) {
        current.alertLevel = level;
      }
      current.count = Number(current.count || 0) + Number(row.total || 0);
      signals.set(row.asset_id, current);
    }
    for (const row of anomalyRows) {
      const current = signals.get(row.asset_id) || {};
      const severity = String(row.severity || 'info');
      if ((levelWeight[severity] || 0) > (levelWeight[current.anomalySeverity] || 0)) {
        current.anomalySeverity = severity;
        current.anomalyConfidence = Number(row.confidence || 0);
      }
      current.count = Number(current.count || 0) + 1;
      signals.set(row.asset_id, current);
    }
  }
  return signals;
}

async function loadTrigger({ alertId, assetId }) {
  if (alertId) {
    const rows = await query(
      `SELECT a.id, a.alert_no, a.asset_id, a.asset_name, a.metric_code, a.level,
              a.first_time, a.last_time, f.datacenter_code, f.domain_code
         FROM ops_alert a
         LEFT JOIN ops_asset_ref f ON f.asset_id = a.asset_id AND f.deleted = 0
        WHERE a.id = ? AND a.deleted = 0`,
      [alertId],
    );
    if (!rows[0]) throw new OpsError('OPS-4105', '告警不存在', 404);
    const row = rows[0];
    return {
      triggerType: 'alert',
      triggerRef: String(row.id),
      alertId: Number(row.id),
      assetId: row.asset_id,
      assetName: row.asset_name || row.asset_id,
      level: row.level,
      metricCode: row.metric_code,
      at: row.first_time,
      datacenterCode: row.datacenter_code || null,
      domainCode: row.domain_code || null,
      alertNo: row.alert_no,
    };
  }
  if (!assetId) throw new OpsError('OPS-4001', 'alertId 与 assetId 至少提供一个', 400);
  const rows = await query(
    `SELECT asset_id, asset_name, domain_code, datacenter_code
       FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0 LIMIT 1`,
    [assetId],
  );
  if (!rows[0]) throw new OpsError('OPS-4104', '资产不存在', 404);
  const row = rows[0];
  return {
    triggerType: 'asset',
    triggerRef: row.asset_id,
    assetId: row.asset_id,
    assetName: row.asset_name || row.asset_id,
    level: null,
    metricCode: null,
    at: new Date(),
    datacenterCode: row.datacenter_code || null,
    domainCode: row.domain_code || null,
  };
}

async function insertRun({
  runType,
  triggerType,
  triggerRef,
  assetId,
  datacenterCode,
  scanned,
  produced,
  costMs,
  status,
  detail,
  operator,
}) {
  const runNo = genNo(runType.slice(0, 2).toUpperCase());
  const result = await query(
    `INSERT INTO ops_diagnosis_run
       (run_no, run_type, trigger_type, trigger_ref, asset_id, datacenter_code,
        scanned, produced, cost_ms, status, detail, create_time, create_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      runNo,
      runType,
      triggerType || 'manual',
      triggerRef || null,
      assetId || null,
      datacenterCode || null,
      Number(scanned || 0),
      Number(produced || 0),
      Number(costMs || 0),
      status || 'success',
      detail === undefined ? null : JSON.stringify(detail),
      formatNow(),
      operator || 'system',
    ],
  );
  return { id: result.insertId, runNo };
}

/** RCA：返回 Top-N 根因与证据链；persist=true 时落运行记录与候选明细 */
async function runRca({ alertId, assetId, at, topN, persist = true, operator } = {}) {
  const startedAt = Date.now();
  const config = getOpsConfig().diagnosis;
  const trigger = await loadTrigger({ alertId, assetId });
  const when = at || trigger.at || new Date();
  const { graph } = await loadGraph({ datacenterCode: trigger.datacenterCode });
  const candidateScope = [...graph.nodes.keys()];
  const signals = await loadAlertSignals({
    assetIds: candidateScope,
    at: when,
    windowSec: config.rcaWindowSec,
  });
  if (trigger.level && !signals.has(trigger.assetId)) {
    signals.set(trigger.assetId, { alertLevel: trigger.level, count: 1 });
  }
  const ranked = rankCandidates({
    trigger,
    graph,
    signals,
    maxDepth: config.rcaMaxDepth,
    topN: topN || config.rcaTopN,
  });
  const costMs = Date.now() - startedAt;
  const status = ranked.candidates.length === 0 ? 'insufficient' : 'success';

  let run = null;
  if (persist) {
    run = await insertRun({
      runType: 'rca',
      triggerType: trigger.triggerType,
      triggerRef: trigger.triggerRef,
      assetId: trigger.assetId,
      datacenterCode: trigger.datacenterCode,
      scanned: ranked.evaluated,
      produced: ranked.candidates.length,
      costMs,
      status,
      detail: {
        alertId: trigger.alertId || null,
        windowSec: config.rcaWindowSec,
        maxDepth: config.rcaMaxDepth,
        evidenceCompleteRate: ranked.evidenceCompleteRate,
        top1: ranked.candidates[0]?.assetId || null,
      },
      operator,
    });
    for (const [index, candidate] of ranked.candidates.entries()) {
      await query(
        `INSERT INTO ops_rca_result
           (run_id, rank_no, asset_id, asset_name, score, confidence, hops, cause_type,
            reason, path_json, signals_json, create_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          run.id,
          index + 1,
          candidate.assetId,
          candidate.assetName,
          candidate.score,
          candidate.confidence,
          candidate.hops,
          candidate.causeType,
          candidate.reason,
          JSON.stringify(candidate.path),
          JSON.stringify(candidate.signals),
          formatNow(),
        ],
      );
    }
  }

  return {
    runNo: run?.runNo || null,
    status,
    trigger: {
      type: trigger.triggerType,
      alertId: trigger.alertId || null,
      alertNo: trigger.alertNo || null,
      assetId: trigger.assetId,
      assetName: trigger.assetName,
      datacenterCode: trigger.datacenterCode,
      at: formatNow(toDate(when)),
      level: trigger.level,
      metricCode: trigger.metricCode,
    },
    candidates: ranked.candidates.map((candidate, index) => ({
      rank: index + 1,
      ...candidate,
    })),
    top3: ranked.candidates.slice(0, 3).map((candidate) => candidate.assetId),
    evaluated: ranked.evaluated,
    evidenceCompleteRate: ranked.evidenceCompleteRate,
    costMs,
    generatedAt: formatNow(),
  };
}

/** 影响分析：CI → 下游资产 → 业务服务/租户 */
async function runImpact({ assetId, maxDepth, persist = true, operator } = {}) {
  const startedAt = Date.now();
  const config = getOpsConfig().diagnosis;
  if (!assetId) throw new OpsError('OPS-4001', 'assetId 必填', 400);
  const trigger = await loadTrigger({ assetId });
  const [{ graph }, serviceMap, alertRows] = await Promise.all([
    loadGraph({ datacenterCode: trigger.datacenterCode }),
    loadServiceMap(),
    query(
      `SELECT asset_id, level FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1)
          AND last_time >= ?`,
      [formatNow(new Date(Date.now() - 24 * 60 * 60 * 1000))],
    ),
  ]);
  const levelWeight = { critical: 4, major: 3, warning: 2, info: 1 };
  const alertLevelByAsset = {};
  for (const row of alertRows) {
    if ((levelWeight[row.level] || 0) > (levelWeight[alertLevelByAsset[row.asset_id]] || 0)) {
      alertLevelByAsset[row.asset_id] = row.level;
    }
  }
  const depth = maxDepth || config.impactMaxDepth;
  const impact = analyzeImpact({
    rootAssetId: assetId,
    graph,
    serviceMap,
    maxDepth: depth,
    alertLevelByAsset,
  });
  const costMs = Date.now() - startedAt;
  const status = impact.affectedCount === 0 ? 'insufficient' : 'success';

  let run = null;
  if (persist) {
    run = await insertRun({
      runType: 'impact',
      triggerType: 'asset',
      triggerRef: assetId,
      assetId,
      datacenterCode: trigger.datacenterCode,
      scanned: impact.affectedCount,
      produced: impact.serviceCount,
      costMs,
      status,
      detail: { level: impact.level, tenants: impact.tenants },
      operator,
    });
    await query(
      `INSERT INTO ops_impact_run
         (run_no, asset_id, datacenter_code, depth, affected_count, service_count, tenant_count,
          level, affected_json, services_json, evidence_json, cost_ms, create_time, create_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.runNo,
        assetId,
        trigger.datacenterCode,
        impact.evidence.depth || depth,
        impact.affectedCount,
        impact.serviceCount,
        impact.tenantCount,
        impact.level,
        JSON.stringify(impact.affected),
        JSON.stringify(impact.services),
        JSON.stringify(impact.evidence),
        costMs,
        formatNow(),
        operator || 'system',
      ],
    );
  }

  return {
    runNo: run?.runNo || null,
    assetId,
    assetName: trigger.assetName,
    datacenterCode: trigger.datacenterCode,
    status,
    depth,
    ...impact,
    costMs,
    generatedAt: formatNow(),
  };
}

async function loadDailySeries({ assetId, metricCode, at, days = 90 }) {
  const endDate = toDate(at);
  const startDate = new Date(endDate.getTime() - days * DAY_MS);
  const end = formatNow(endDate);
  const start = formatNow(startDate);
  const sizes = [300, 3600, 86400];
  for (const size of sizes) {
    const rows = await query(
      `SELECT DATE_FORMAT(bucket_time, '%Y-%m-%d') AS day, AVG(avg_value) AS value
         FROM ops_metric_rollup
        WHERE asset_id = ? AND metric_code = ? AND bucket_size = ?
          AND bucket_time >= ? AND bucket_time <= ? AND avg_value IS NOT NULL
        GROUP BY day ORDER BY day`,
      [assetId, metricCode, size, start, end],
    );
    if (rows.length >= 2) return rows.map((row) => ({ date: row.day, value: Number(row.value) }));
  }
  const fallback = await query(
    `SELECT DATE_FORMAT(collect_time, '%Y-%m-%d') AS day, AVG(value_num) AS value
       FROM ops_metric_snapshot
      WHERE asset_id = ? AND metric_code = ?
        AND collect_time >= ? AND collect_time <= ? AND value_num IS NOT NULL
      GROUP BY day ORDER BY day`,
    [assetId, metricCode, start, end],
  );
  return fallback.map((row) => ({ date: row.day, value: Number(row.value) }));
}

async function upsertCapacity({
  assetId,
  metricCode,
  forecast,
  windowDays,
  operator,
}) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_capacity_forecast
       (forecast_no, asset_id, metric_code, window_days, sample_count, current_value,
        threshold_value, algorithm, slope, intercept, r2, cross_date, days_to_cross,
        ci_low, ci_high, confidence, status, evidence_json, computed_at, create_time,
        update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       forecast_no = VALUES(forecast_no), window_days = VALUES(window_days),
       sample_count = VALUES(sample_count), current_value = VALUES(current_value),
       threshold_value = VALUES(threshold_value), algorithm = VALUES(algorithm),
       slope = VALUES(slope), intercept = VALUES(intercept), r2 = VALUES(r2),
       cross_date = VALUES(cross_date), days_to_cross = VALUES(days_to_cross),
       ci_low = VALUES(ci_low), ci_high = VALUES(ci_high), confidence = VALUES(confidence),
       status = VALUES(status), evidence_json = VALUES(evidence_json),
       computed_at = VALUES(computed_at), update_time = VALUES(update_time),
       update_by = VALUES(update_by), deleted = 0`,
    [
      genNo('CF'),
      assetId,
      metricCode,
      windowDays,
      forecast.sampleCount,
      forecast.currentValue,
      forecast.thresholdValue,
      forecast.algorithm,
      forecast.slope,
      forecast.intercept,
      forecast.r2,
      forecast.crossDate,
      forecast.daysToCross,
      forecast.ciLow,
      forecast.ciHigh,
      forecast.confidence,
      forecast.status,
      JSON.stringify(forecast.evidence || {}),
      now,
      now,
      now,
      operator || 'system',
      operator || 'system',
    ],
  );
}

async function listCapacitySeries({ assetId, metricCode } = {}) {
  const where = [];
  const params = [];
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  if (metricCode) {
    where.push('metric_code = ?');
    params.push(metricCode);
  }
  return query(
    `SELECT asset_id, metric_code FROM ops_metric_rollup
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      GROUP BY asset_id, metric_code ORDER BY asset_id, metric_code LIMIT ${MAX_SERIES}`,
    params,
  );
}

/** 容量预测：按资产/指标聚合日序列，线性/指数外推并落库 */
async function runCapacityForecast({
  assetId,
  metricCode,
  days,
  horizonDays,
  threshold,
  at,
  persist = true,
  operator,
} = {}) {
  const startedAt = Date.now();
  const config = getOpsConfig().diagnosis;
  if (!assetId && !metricCode) {
    throw new OpsError('OPS-4001', 'assetId 与 metricCode 至少提供一个', 400);
  }
  const windowDays = Number(days) > 0 ? Number(days) : config.capacityWindowDays;
  const horizon = Number(horizonDays) > 0 ? Number(horizonDays) : config.capacityHorizonDays;
  const cutoff = threshold === undefined || threshold === null || threshold === ''
    ? config.capacityThreshold
    : Number(threshold);
  if (!Number.isFinite(cutoff)) throw new OpsError('OPS-4001', 'threshold 必须为数字', 400);

  const seriesRows = await listCapacitySeries({ assetId, metricCode });
  if (seriesRows.length === 0) {
    return {
      status: 'insufficient',
      series: 0,
      produced: 0,
      reason: '没有可用的指标历史',
      list: [],
      costMs: Date.now() - startedAt,
    };
  }

  const list = [];
  for (const row of seriesRows) {
    const points = await loadDailySeries({
      assetId: row.asset_id,
      metricCode: row.metric_code,
      at,
      days: windowDays,
    });
    const forecast = forecastCapacity({
      series: points,
      threshold: cutoff,
      horizonDays: horizon,
      minDays: config.capacityMinDays,
      minPoints: config.capacityMinDays,
    });
    if (persist) {
      await upsertCapacity({
        assetId: row.asset_id,
        metricCode: row.metric_code,
        forecast,
        windowDays,
        operator,
      });
    }
    list.push({
      assetId: row.asset_id,
      metricCode: row.metric_code,
      windowDays,
      horizonDays: horizon,
      ...forecast,
      generatedAt: formatNow(),
    });
  }

  const produced = list.filter((item) => item.status !== 'insufficient').length;
  const costMs = Date.now() - startedAt;
  const status = produced === 0 ? 'insufficient' : 'success';
  if (persist) {
    await insertRun({
      runType: 'capacity',
      triggerType: 'manual',
      triggerRef: assetId || metricCode,
      assetId: assetId || null,
      scanned: list.length,
      produced,
      costMs,
      status,
      detail: { threshold: cutoff, horizonDays: horizon, series: seriesRows.length },
      operator,
    });
  }
  return {
    status,
    series: list.length,
    produced,
    threshold: cutoff,
    horizonDays: horizon,
    list,
    costMs,
  };
}

async function listCapacityForecasts({ assetId, status, limit = 100 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const rows = await query(
    `SELECT * FROM ops_capacity_forecast WHERE ${where.join(' AND ')}
      ORDER BY (days_to_cross IS NULL), days_to_cross ASC, computed_at DESC
      LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map((row) => ({
    id: row.id,
    forecastNo: row.forecast_no,
    assetId: row.asset_id,
    metricCode: row.metric_code,
    windowDays: Number(row.window_days),
    sampleCount: Number(row.sample_count),
    currentValue: row.current_value === null ? null : Number(row.current_value),
    thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
    algorithm: row.algorithm,
    slope: row.slope === null ? null : Number(row.slope),
    r2: row.r2 === null ? null : Number(row.r2),
    crossDate: row.cross_date,
    daysToCross: row.days_to_cross === null ? null : Number(row.days_to_cross),
    ciLow: row.ci_low === null ? null : Number(row.ci_low),
    ciHigh: row.ci_high === null ? null : Number(row.ci_high),
    confidence: Number(row.confidence),
    status: row.status,
    evidence: parseJson(row.evidence_json),
    computedAt: row.computed_at,
  }));
}

async function upsertPartForecast({ assetId, rule, forecast, evidenceExtra, operator }) {
  const now = formatNow();
  const risk = Math.min(1, round(Number(forecast.riskScore || 0) + Number(evidenceExtra?.riskBump || 0), 3));
  const status = risk >= 0.8 ? 'critical' : risk >= 0.6 ? 'warning' : risk >= 0.4 ? 'watch' : forecast.status;
  await query(
    `INSERT INTO ops_part_failure_forecast
       (forecast_no, asset_id, part_type, metric_code, sample_count, current_value,
        threshold_value, direction, slope, risk_score, eta_days, status, evidence_json,
        computed_at, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       forecast_no = VALUES(forecast_no), sample_count = VALUES(sample_count),
       current_value = VALUES(current_value), threshold_value = VALUES(threshold_value),
       direction = VALUES(direction), slope = VALUES(slope), risk_score = VALUES(risk_score),
       eta_days = VALUES(eta_days), status = VALUES(status), evidence_json = VALUES(evidence_json),
       computed_at = VALUES(computed_at), update_time = VALUES(update_time),
       update_by = VALUES(update_by), deleted = 0`,
    [
      genNo('PF'),
      assetId,
      rule.partType,
      rule.metricCode,
      forecast.sampleCount,
      forecast.currentValue,
      forecast.thresholdValue,
      forecast.direction,
      forecast.slope,
      risk,
      forecast.etaDays,
      status,
      JSON.stringify({ ...(forecast.evidence || {}), ...(evidenceExtra || {}) }),
      now,
      now,
      now,
      operator || 'system',
      operator || 'system',
    ],
  );
  return { ...forecast, riskScore: risk, status };
}

async function listPartAssets() {
  const codes = PART_RULES.map((rule) => rule.metricCode);
  const rows = await query(
    `SELECT DISTINCT asset_id FROM ops_metric_rollup
      WHERE metric_code IN (${placeholders(codes.length)}) LIMIT 200`,
    codes,
  );
  return rows.map((row) => row.asset_id);
}

/** 部件故障预测：磁盘/电源/光模块劣化趋势 */
async function runPartFailureForecast({ assetId, at, persist = true, operator } = {}) {
  const startedAt = Date.now();
  const config = getOpsConfig().diagnosis;
  const assetIds = assetId ? [assetId] : await listPartAssets();
  const list = [];
  for (const id of assetIds) {
    for (const rule of PART_RULES) {
      const points = await loadDailySeries({
        assetId: id,
        metricCode: rule.metricCode,
        at,
        days: config.capacityWindowDays,
      });
      const forecast = predictPartFailure({
        series: points,
        rule,
        minPoints: config.capacityMinDays,
      });
      let riskBump = 0;
      let eventEvidence = null;
      if (rule.partType === 'disk') {
        const events = await query(
          `SELECT event_type, severity, event_time, description
             FROM ops_storage_disk_event
            WHERE asset_id = ? AND deleted = 0 AND event_type IN ('predict_fail', 'bad_disk')
            ORDER BY event_time DESC LIMIT 3`,
          [id],
        );
        if (events.length > 0) {
          riskBump = events.some((row) => row.event_type === 'bad_disk') ? 0.3 : 0.2;
          eventEvidence = {
            diskEvents: events.map((row) => ({
              eventType: row.event_type,
              severity: row.severity,
              eventTime: row.event_time,
              description: row.description,
            })),
          };
        }
      }
      if (forecast.status === 'insufficient' && riskBump === 0) {
        list.push({ assetId: id, ...forecast, evidence: { ...(forecast.evidence || {}), eventEvidence } });
        continue;
      }
      const extra = { riskBump, ...(eventEvidence || {}) };
      const item = persist
        ? await upsertPartForecast({ assetId: id, rule, forecast, evidenceExtra: extra, operator })
        : { ...forecast };
      list.push({
        assetId: id,
        ...item,
        evidence: { ...(item.evidence || forecast.evidence || {}), ...extra },
      });
    }
  }
  const produced = list.filter((item) => item.status !== 'insufficient').length;
  const costMs = Date.now() - startedAt;
  const status = produced === 0 ? 'insufficient' : 'success';
  if (persist) {
    await insertRun({
      runType: 'part',
      triggerType: 'manual',
      triggerRef: assetId || 'all',
      assetId: assetId || null,
      scanned: list.length,
      produced,
      costMs,
      status,
      detail: { rules: PART_RULES.length, assets: assetIds.length },
      operator,
    });
  }
  return { status, assets: assetIds.length, rules: PART_RULES.length, produced, list, costMs };
}

async function listPartForecasts({ assetId, status, limit = 100 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const rows = await query(
    `SELECT * FROM ops_part_failure_forecast WHERE ${where.join(' AND ')}
      ORDER BY risk_score DESC, eta_days ASC LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map((row) => ({
    id: row.id,
    forecastNo: row.forecast_no,
    assetId: row.asset_id,
    partType: row.part_type,
    metricCode: row.metric_code,
    sampleCount: Number(row.sample_count),
    currentValue: row.current_value === null ? null : Number(row.current_value),
    thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
    direction: row.direction,
    slope: row.slope === null ? null : Number(row.slope),
    riskScore: Number(row.risk_score),
    etaDays: row.eta_days === null ? null : Number(row.eta_days),
    status: row.status,
    evidence: parseJson(row.evidence_json),
    computedAt: row.computed_at,
  }));
}

async function runTopologyQuality({ persist = true, operator } = {}) {
  const startedAt = Date.now();
  const { assets, graph } = await loadGraph();
  const report = qualityReport({ assets, graph });
  const costMs = Date.now() - startedAt;
  if (persist) {
    await query(
      `INSERT INTO ops_topology_quality
         (snapshot_time, asset_count, node_count, edge_count, contained_assets, linked_assets,
          orphan_count, loop_count, coverage, score, status, orphan_json, loop_json,
          evidence_json, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        formatNow(),
        report.assetCount,
        report.nodeCount,
        report.edgeCount,
        report.containedAssets,
        report.linkedAssets,
        report.orphanCount,
        report.loopCount,
        report.coverage,
        report.score,
        report.status,
        JSON.stringify(report.orphans.slice(0, 200)),
        JSON.stringify(report.loops.slice(0, 50)),
        JSON.stringify(report.evidence),
        formatNow(),
      ],
    );
    await insertRun({
      runType: 'topology',
      triggerType: 'manual',
      triggerRef: 'topology',
      scanned: report.assetCount,
      produced: report.loopCount + report.orphanCount,
      costMs,
      status: report.status === 'insufficient' ? 'insufficient' : 'success',
      detail: { score: report.score, coverage: report.coverage, loopCount: report.loopCount },
      operator,
    });
  }
  return { ...report, costMs, generatedAt: formatNow() };
}

async function getTopologyQuality() {
  const rows = await query(
    'SELECT * FROM ops_topology_quality ORDER BY id DESC LIMIT 1',
  );
  if (!rows[0]) {
    const report = await runTopologyQuality({ persist: false });
    return { ...report, persisted: false };
  }
  const row = rows[0];
  const loops = parseJson(row.loop_json) || [];
  const orphans = parseJson(row.orphan_json) || [];
  return {
    assetCount: Number(row.asset_count),
    nodeCount: Number(row.node_count),
    edgeCount: Number(row.edge_count),
    containedAssets: Number(row.contained_assets),
    linkedAssets: Number(row.linked_assets),
    orphanCount: Number(row.orphan_count),
    loopCount: Number(row.loop_count),
    coverage: Number(row.coverage),
    score: Number(row.score),
    status: row.status,
    loops,
    orphans,
    evidence: parseJson(row.evidence_json),
    snapshotTime: row.snapshot_time,
    persisted: true,
  };
}

async function listServiceMap({ assetId, serviceCode, keyword } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  if (serviceCode) {
    where.push('service_code = ?');
    params.push(serviceCode);
  }
  if (keyword) {
    where.push('(service_code LIKE ? OR service_name LIKE ? OR asset_id LIKE ?)');
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const rows = await query(
    `SELECT * FROM ops_service_map WHERE ${where.join(' AND ')}
      ORDER BY service_code, asset_id LIMIT 1000`,
    params,
  );
  return rows.map((row) => ({
    id: row.id,
    serviceCode: row.service_code,
    serviceName: row.service_name,
    assetId: row.asset_id,
    tenantCode: row.tenant_code,
    criticality: row.criticality,
    status: Number(row.status),
    ownerName: row.owner_name,
    createTime: row.create_time,
    updateTime: row.update_time,
  }));
}

async function upsertServiceMap(entries, operator) {
  const list = Array.isArray(entries) ? entries : [entries];
  if (list.length === 0) throw new OpsError('OPS-4001', '至少提供一条服务映射', 400);
  const now = formatNow();
  let written = 0;
  for (const entry of list) {
    if (!/^[A-Za-z0-9_.:-]{2,64}$/.test(String(entry.serviceCode || ''))) {
      throw new OpsError('OPS-4001', 'serviceCode 格式非法', 400);
    }
    if (!String(entry.serviceName || '').trim()) {
      throw new OpsError('OPS-4001', 'serviceName 必填', 400);
    }
    if (!String(entry.assetId || '').trim()) {
      throw new OpsError('OPS-4001', 'assetId 必填', 400);
    }
    const criticality = String(entry.criticality || 'medium').toLowerCase();
    if (!CRITICALITY.includes(criticality)) {
      throw new OpsError('OPS-4001', 'criticality 仅支持 critical/high/medium/low', 400);
    }
    await query(
      `INSERT INTO ops_service_map
         (service_code, service_name, asset_id, tenant_code, criticality, status, owner_name,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         service_name = VALUES(service_name), tenant_code = VALUES(tenant_code),
         criticality = VALUES(criticality), status = VALUES(status),
         owner_name = VALUES(owner_name), update_time = VALUES(update_time),
         update_by = VALUES(update_by), deleted = 0`,
      [
        entry.serviceCode,
        entry.serviceName,
        entry.assetId,
        entry.tenantCode || null,
        criticality,
        entry.status === 0 ? 0 : 1,
        entry.ownerName || operator || 'system',
        now,
        now,
        operator || 'system',
        operator || 'system',
      ],
    );
    written += 1;
  }
  return { written };
}

async function deleteServiceMap(id, operator) {
  const result = await query(
    'UPDATE ops_service_map SET deleted = 1, update_time = ?, update_by = ? WHERE id = ? AND deleted = 0',
    [formatNow(), operator || 'system', id],
  );
  if (result.affectedRows === 0) throw new OpsError('OPS-4104', '服务映射不存在', 404);
  return { id };
}

function mapServiceRow(row) {
  return {
    id: row.id,
    serviceCode: row.service_code,
    serviceName: row.service_name,
    assetId: row.asset_id,
    tenantCode: row.tenant_code,
    criticality: row.criticality,
    status: Number(row.status),
    ownerName: row.owner_name,
  };
}

function mapSample(row) {
  return {
    id: row.id,
    sampleKey: row.sample_key,
    sampleTime: row.sample_time,
    label: Number(row.label),
    assetId: row.asset_id,
    featureValues: parseJson(row.feature_values),
    evidence: parseJson(row.evidence_json) || {},
  };
}

async function findDataset({ datasetCode, sceneCode }) {
  if (datasetCode) {
    const rows = await query(
      `SELECT * FROM ops_scene_dataset WHERE dataset_code = ? AND deleted = 0
        ORDER BY version DESC LIMIT 1`,
      [datasetCode],
    );
    return rows[0] || null;
  }
  const rows = await query(
    `SELECT * FROM ops_scene_dataset WHERE scene_code = ? AND deleted = 0 AND status = 'frozen'
      ORDER BY version DESC LIMIT 1`,
    [sceneCode],
  );
  return rows[0] || null;
}

async function loadDatasetSamples(datasetId) {
  const rows = await query(
    `SELECT * FROM ops_scene_eval_sample WHERE dataset_id = ?
      ORDER BY sample_time ASC, sample_key ASC LIMIT ${MAX_EVAL_SAMPLES}`,
    [datasetId],
  );
  return rows.map(mapSample);
}

async function evaluateRcaDataset(dataset) {
  const samples = (await loadDatasetSamples(dataset.id)).filter((sample) => {
    const root = sample.evidence.rootAssetId || sample.evidence.root_asset_id || sample.evidence.rootCauseAssetId;
    return sample.label === 1 && sample.assetId && root;
  });
  const rows = [];
  for (const sample of samples) {
    const root = String(
      sample.evidence.rootAssetId || sample.evidence.root_asset_id || sample.evidence.rootCauseAssetId,
    );
    const result = await runRca({
      assetId: sample.assetId,
      at: sample.sampleTime,
      persist: false,
    });
    const top3 = result.candidates.slice(0, 3).map((candidate) => candidate.assetId);
    rows.push({
      hit: top3.includes(root),
      evidenceComplete: result.candidates.length > 0 && result.candidates.every((item) => item.evidenceComplete),
      sampleKey: sample.sampleKey,
      expected: root,
      top3,
    });
  }
  return { ...evaluation.summarizeRca(rows), rows };
}

async function evaluateImpactDataset(dataset) {
  const samples = (await loadDatasetSamples(dataset.id)).filter((sample) => {
    const expected = sample.evidence.services || sample.evidence.serviceCodes || sample.evidence.affectedServices;
    return sample.label === 1 && sample.assetId && Array.isArray(expected) && expected.length > 0;
  });
  const rows = [];
  for (const sample of samples) {
    const expected = sample.evidence.services || sample.evidence.serviceCodes || sample.evidence.affectedServices;
    const result = await runImpact({ assetId: sample.assetId, persist: false });
    rows.push({
      expected,
      actual: result.services.map((service) => service.serviceCode),
      evidenceComplete: true,
      sampleKey: sample.sampleKey,
    });
  }
  return { ...evaluation.summarizeImpact(rows), rows };
}

async function evaluateCapacityDataset(dataset) {
  const config = getOpsConfig().diagnosis;
  const samples = (await loadDatasetSamples(dataset.id)).filter((sample) => {
    const evidence = sample.evidence;
    return sample.label === 1 && sample.assetId && evidence.metricCode
      && (evidence.crossDate || evidence.cross_date);
  });
  const rows = [];
  for (const sample of samples) {
    const evidence = sample.evidence;
    const crossDate = evidence.crossDate || evidence.cross_date;
    const leadDays = dayDiff(crossDate, sample.sampleTime);
    const threshold = Number(evidence.threshold ?? config.capacityThreshold);
    const points = await loadDailySeries({
      assetId: sample.assetId,
      metricCode: evidence.metricCode,
      at: sample.sampleTime,
      days: config.capacityWindowDays,
    });
    const forecast = forecastCapacity({
      series: normalizeSeries(points),
      threshold,
      horizonDays: config.capacityHorizonDays,
      minDays: config.capacityMinDays,
      minPoints: config.capacityMinDays,
    });
    rows.push({
      sampleKey: sample.sampleKey,
      leadDays,
      predictedDays: forecast.daysToCross,
      status: forecast.status,
      evidenceComplete: Boolean(forecast.evidence && forecast.evidence.sampleCount > 0),
    });
  }
  return { ...evaluation.summarizeCapacity(rows), rows };
}

async function evaluatePartDataset(dataset) {
  const config = getOpsConfig().diagnosis;
  const samples = (await loadDatasetSamples(dataset.id)).filter((sample) => {
    const evidence = sample.evidence;
    return sample.assetId && evidence.partType && evidence.metricCode;
  });
  const rows = [];
  for (const sample of samples) {
    const evidence = sample.evidence;
    const rule = PART_RULES.find((item) => item.partType === evidence.partType) || {
      partType: evidence.partType,
      metricCode: evidence.metricCode,
      direction: evidence.direction || 'down',
      threshold: Number(evidence.threshold ?? config.capacityThreshold),
    };
    const points = await loadDailySeries({
      assetId: sample.assetId,
      metricCode: evidence.metricCode,
      at: sample.sampleTime,
      days: config.capacityWindowDays,
    });
    const forecast = predictPartFailure({
      series: points,
      rule,
      minPoints: config.capacityMinDays,
    });
    const failureDate = evidence.failureDate || evidence.failure_date;
    rows.push({
      sampleKey: sample.sampleKey,
      label: sample.label,
      riskScore: forecast.riskScore,
      etaDays: forecast.etaDays,
      riskThreshold: Number(evidence.riskThreshold ?? config.partRiskThreshold),
      failureLeadDays: failureDate ? dayDiff(failureDate, sample.sampleTime) : null,
      evidenceComplete: Boolean(forecast.evidence && forecast.evidence.sampleCount > 0),
    });
  }
  return { ...evaluation.summarizePartFailure(rows, config.partRiskThreshold), rows };
}

/** 依据冻结评估集计算 I2 验收指标；无样本时明确标记 insufficient */
async function evaluateDiagnosis({ datasetCode, operator } = {}) {
  const startedAt = Date.now();
  const targets = datasetCode
    ? [{ dataset: await findDataset({ datasetCode }) }]
    : [
        { sceneCode: 'S-03', dataset: await findDataset({ sceneCode: 'S-03' }) },
        { sceneCode: 'S-04', dataset: await findDataset({ sceneCode: 'S-04' }) },
        { sceneCode: 'S-05', dataset: await findDataset({ sceneCode: 'S-05' }) },
        { sceneCode: 'S-06', dataset: await findDataset({ sceneCode: 'S-06' }) },
      ];
  const result = { rca: null, impact: null, capacity: null, part: null, datasets: [] };
  for (const target of targets) {
    const dataset = target.dataset;
    if (!dataset) {
      const key = { 'S-03': 'rca', 'S-04': 'impact', 'S-05': 'capacity', 'S-06': 'part' }[target.sceneCode];
      if (key) result[key] = { metric: null, sampleCount: 0, pass: false, insufficient: true, reason: '评估集不存在或未冻结' };
      continue;
    }
    const sceneCode = dataset.scene_code;
    let metric = null;
    if (sceneCode === 'S-03') metric = await evaluateRcaDataset(dataset);
    else if (sceneCode === 'S-04') metric = await evaluateImpactDataset(dataset);
    else if (sceneCode === 'S-05') metric = await evaluateCapacityDataset(dataset);
    else if (sceneCode === 'S-06') metric = await evaluatePartDataset(dataset);
    else continue;
    const key = { 'S-03': 'rca', 'S-04': 'impact', 'S-05': 'capacity', 'S-06': 'part' }[sceneCode];
    metric.insufficient = metric.denominator === 0;
    result[key] = metric;
    result.datasets.push({
      datasetCode: dataset.dataset_code,
      datasetName: dataset.dataset_name,
      sceneCode,
      version: Number(dataset.version),
      status: dataset.status,
    });
  }

  const evidenceRows = [];
  for (const key of ['rca', 'impact', 'capacity', 'part']) {
    const item = result[key];
    if (!item || item.sampleCount === 0 || !Array.isArray(item.rows)) continue;
    for (const row of item.rows) {
      if (row.evidenceComplete !== undefined) evidenceRows.push(row);
    }
  }
  result.evidence = evaluation.evidenceResult(evidenceRows);
  result.metrics = [result.rca, result.impact, result.capacity, result.part, result.evidence].filter(Boolean);
  result.passed = result.metrics.length > 0 && result.metrics.every((item) => item.pass && !item.insufficient);
  result.costMs = Date.now() - startedAt;
  result.generatedAt = formatNow();

  await insertRun({
    runType: 'evaluate',
    triggerType: 'dataset',
    triggerRef: datasetCode || 'S-03..S-06',
    datacenterCode: null,
    scanned: result.datasets.length,
    produced: result.metrics.filter((item) => item.pass).length,
    costMs: result.costMs,
    status: result.passed ? 'success' : 'insufficient',
    detail: {
      passed: result.passed,
      metrics: result.metrics.map((item) => ({
        name: item.name,
        metric: item.metric,
        threshold: item.threshold,
        pass: item.pass,
        sampleCount: item.sampleCount,
      })),
    },
    operator,
  });
  return result;
}

async function getDiagnosisSummary() {
  const config = getOpsConfig().diagnosis;
  const [runRows, topology, capacityRows, partRows, serviceRows, alertRows, anomalyRows, evalRows, powerRisk] = await Promise.all([
    query('SELECT run_no, run_type, asset_id, status, cost_ms, detail, create_time FROM ops_diagnosis_run ORDER BY id DESC LIMIT 8'),
    getTopologyQuality().catch(() => null),
    query(
      `SELECT COUNT(*) AS total,
              SUM(status = 'ok' AND days_to_cross IS NOT NULL AND days_to_cross <= 30) AS urgent
         FROM ops_capacity_forecast WHERE deleted = 0`,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(risk_score >= ?) AS risky
         FROM ops_part_failure_forecast WHERE deleted = 0`,
      [config.partRiskThreshold],
    ),
    query('SELECT COUNT(*) AS total FROM ops_service_map WHERE deleted = 0 AND status = 1'),
    query("SELECT COUNT(*) AS total FROM ops_alert WHERE deleted = 0 AND status IN (0, 1)"),
    query("SELECT COUNT(*) AS total FROM ops_anomaly WHERE deleted = 0 AND status IN ('open', 'acknowledged')"),
    query("SELECT detail, create_time FROM ops_diagnosis_run WHERE run_type = 'evaluate' ORDER BY id DESC LIMIT 1"),
    collectPowerRisks().catch(() => null),
  ]);
  const latestEvaluation = evalRows[0]
    ? { ...parseJson(evalRows[0].detail), createTime: evalRows[0].create_time }
    : null;
  return {
    topology: topology
      ? { score: topology.score, status: topology.status, coverage: topology.coverage, loopCount: topology.loopCount, orphanCount: topology.orphanCount, snapshotTime: topology.snapshotTime || null }
      : null,
    capacity: { total: Number(capacityRows[0]?.total || 0), urgent: Number(capacityRows[0]?.urgent || 0) },
    part: { total: Number(partRows[0]?.total || 0), risky: Number(partRows[0]?.risky || 0) },
    power: powerRisk
      ? {
          capacity: powerRisk.capacity.summary,
          battery: powerRisk.battery.summary,
          sampleTime: powerRisk.sampleTime,
          generatedAt: powerRisk.generatedAt,
        }
      : null,
    serviceMap: Number(serviceRows[0]?.total || 0),
    activeAlerts: Number(alertRows[0]?.total || 0),
    activeAnomalies: Number(anomalyRows[0]?.total || 0),
    evaluation: latestEvaluation,
    thresholds: {
      rcaTop3: 0.8,
      impactRecall: 0.9,
      capacityLeadDays: 30,
      capacityError: 0.15,
      partAccuracy: 0.8,
      partLeadDays: 7,
      evidenceRate: 1,
    },
    runs: runRows.map((row) => ({
      runNo: row.run_no,
      runType: row.run_type,
      assetId: row.asset_id,
      status: row.status,
      costMs: Number(row.cost_ms),
      detail: parseJson(row.detail),
      createTime: row.create_time,
    })),
    generatedAt: formatNow(),
  };
}

async function getSpaceOverlay({ datacenterCode } = {}) {
  const dcClause = datacenterCode ? 'AND f.datacenter_code = ?' : '';
  const dcParams = datacenterCode ? [datacenterCode] : [];
  const since = formatNow(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const [alertRows, anomalyRows, capacityRows, impactRows] = await Promise.all([
    query(
      `SELECT f.cabinet_code, a.level, COUNT(*) AS total
         FROM ops_alert a
         JOIN ops_asset_ref f ON f.asset_id = a.asset_id AND f.deleted = 0
        WHERE a.deleted = 0 AND a.status IN (0, 1) AND a.last_time >= ?
          AND f.cabinet_code IS NOT NULL ${dcClause}
        GROUP BY f.cabinet_code, a.level`,
      [since, ...dcParams],
    ),
    query(
      `SELECT f.cabinet_code, n.severity, COUNT(*) AS total
         FROM ops_anomaly n
         JOIN ops_asset_ref f ON f.asset_id = n.asset_id AND f.deleted = 0
        WHERE n.deleted = 0 AND n.status IN ('open', 'acknowledged')
          AND f.cabinet_code IS NOT NULL ${dcClause}
        GROUP BY f.cabinet_code, n.severity`,
      dcParams,
    ),
    query(
      `SELECT f.cabinet_code, c.asset_id, c.metric_code, c.days_to_cross, c.current_value,
              c.threshold_value, c.confidence
         FROM ops_capacity_forecast c
         JOIN ops_asset_ref f ON f.asset_id = c.asset_id AND f.deleted = 0
        WHERE c.deleted = 0 AND c.status <> 'insufficient' AND f.cabinet_code IS NOT NULL ${dcClause}
        ORDER BY (c.days_to_cross IS NULL), c.days_to_cross ASC LIMIT 200`,
      dcParams,
    ),
    query(
      `SELECT i.run_no, i.asset_id, i.level, i.affected_json, i.create_time
         FROM ops_impact_run i
        WHERE i.level IN ('major', 'critical')
        ORDER BY i.id DESC LIMIT 10`,
    ),
  ]);

  const levelWeight = { critical: 4, major: 3, warning: 2, info: 1 };
  const clusters = new Map();
  for (const row of alertRows) {
    const item = clusters.get(row.cabinet_code) || {
      cabinetCode: row.cabinet_code,
      alertCount: 0,
      maxLevel: 'info',
      anomalies: 0,
      anomalyLevel: 'info',
    };
    item.alertCount += Number(row.total || 0);
    if ((levelWeight[row.level] || 0) > (levelWeight[item.maxLevel] || 0)) item.maxLevel = row.level;
    clusters.set(row.cabinet_code, item);
  }
  for (const row of anomalyRows) {
    const item = clusters.get(row.cabinet_code) || {
      cabinetCode: row.cabinet_code,
      alertCount: 0,
      maxLevel: 'info',
      anomalies: 0,
      anomalyLevel: 'info',
    };
    item.anomalies += Number(row.total || 0);
    if ((levelWeight[row.severity] || 0) > (levelWeight[item.anomalyLevel] || 0)) item.anomalyLevel = row.severity;
    clusters.set(row.cabinet_code, item);
  }

  const capacity = capacityRows.map((row) => {
    const days = row.days_to_cross === null ? null : Number(row.days_to_cross);
    const pressure = days === null ? 0.2 : Math.max(0, Math.min(1, 1 - days / 90));
    return {
      cabinetCode: row.cabinet_code,
      assetId: row.asset_id,
      metricCode: row.metric_code,
      daysToCross: days,
      currentValue: row.current_value === null ? null : Number(row.current_value),
      thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
      pressure: round(pressure),
      confidence: Number(row.confidence),
    };
  });

  const impacted = [];
  for (const row of impactRows) {
    const affected = parseJson(row.affected_json) || [];
    for (const asset of affected) {
      if (!asset?.cabinetCode) continue;
      const existing = impacted.find((item) => item.cabinetCode === asset.cabinetCode);
      if (existing) {
        existing.assets += 1;
        if ((levelWeight[row.level] || 0) > (levelWeight[existing.level] || 0)) existing.level = row.level;
      } else {
        impacted.push({ cabinetCode: asset.cabinetCode, assets: 1, level: row.level, rootAssetId: row.asset_id, runNo: row.run_no });
      }
    }
  }

  return {
    datacenterCode: datacenterCode || null,
    clusters: [...clusters.values()],
    capacity,
    impacted,
    generatedAt: formatNow(),
  };
}

async function evidenceForAlert(alertId) {
  const alerts = await query(
    'SELECT id, asset_id FROM ops_alert WHERE id = ? AND deleted = 0',
    [alertId],
  );
  if (!alerts[0]) return { rca: null, impact: null };
  const [rca, impact] = await Promise.all([
    runRca({ alertId, persist: false }).catch(() => null),
    runImpact({ assetId: alerts[0].asset_id, persist: false }).catch(() => null),
  ]);
  return {
    rca: rca
      ? {
          top3: rca.candidates.slice(0, 3),
          evaluated: rca.evaluated,
          evidenceCompleteRate: rca.evidenceCompleteRate,
          generatedAt: rca.generatedAt,
        }
      : null,
    impact: impact
      ? {
          level: impact.level,
          affectedCount: impact.affectedCount,
          serviceCount: impact.serviceCount,
          tenantCount: impact.tenantCount,
          services: impact.services.slice(0, 10),
          tenants: impact.tenants,
          generatedAt: impact.generatedAt,
        }
      : null,
  };
}

module.exports = {
  PART_RULES,
  loadGraph,
  loadServiceMap,
  runRca,
  runImpact,
  runCapacityForecast,
  listCapacityForecasts,
  runPartFailureForecast,
  listPartForecasts,
  runTopologyQuality,
  getTopologyQuality,
  listServiceMap,
  upsertServiceMap,
  deleteServiceMap,
  evaluateDiagnosis,
  getDiagnosisSummary,
  getSpaceOverlay,
  evidenceForAlert,
  mapServiceRow,
  round,
};
