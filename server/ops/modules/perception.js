/** I1 感知增强 API：基线、异常、日志、灰度与告警证据。 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, normalizeKeyword, ensure, parseId } = require('../common/utils');
const perception = require('../engines/perception');
const { MODES } = require('../engines/perception');

const baselineMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  metricCode: row.metric_code,
  granularity: row.granularity,
  bucketKey: row.bucket_key,
  windowDays: Number(row.window_days),
  sampleCount: Number(row.sample_count),
  median: row.median_value === null ? null : Number(row.median_value),
  ewma: row.ewma_value === null ? null : Number(row.ewma_value),
  mean: row.mean_value === null ? null : Number(row.mean_value),
  std: row.std_value === null ? null : Number(row.std_value),
  sigma: Number(row.sigma),
  upper: row.upper_bound === null ? null : Number(row.upper_bound),
  lower: row.lower_bound === null ? null : Number(row.lower_bound),
  confidence: Number(row.confidence),
  computedAt: row.computed_at,
});

const anomalyMapper = (row) => ({
  id: row.id,
  anomalyNo: row.anomaly_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  datacenterCode: row.datacenter_code,
  metricCode: row.metric_code,
  bucketKey: row.bucket_key,
  severity: row.severity,
  observedValue: Number(row.observed_value),
  baselineValue: row.baseline_value === null ? null : Number(row.baseline_value),
  upper: row.upper_bound === null ? null : Number(row.upper_bound),
  lower: row.lower_bound === null ? null : Number(row.lower_bound),
  zScore: row.z_score === null ? null : Number(row.z_score),
  deviationRatio: row.deviation_ratio === null ? null : Number(row.deviation_ratio),
  confidence: Number(row.confidence),
  durationSec: Number(row.duration_sec),
  firstTime: row.first_time,
  lastTime: row.last_time,
  recoverTime: row.recover_time,
  detectLatencyMs: Number(row.detect_latency_ms),
  evidence: row.evidence_json,
  status: row.status,
  alertId: row.alert_id,
  runMode: row.run_mode,
});

function createPerceptionRouter() {
  const router = express.Router();

  router.get('/perception/summary', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await perception.getPerceptionSummary(), req);
  }));

  router.get('/perception/baselines', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const where = ['deleted = 0'];
    const params = [];
    for (const [key, column] of [['assetId', 'asset_id'], ['metricCode', 'metric_code'], ['granularity', 'granularity']]) {
      if (req.query[key]) {
        where.push(`${column} = ?`);
        params.push(req.query[key]);
      }
    }
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_ai_baseline WHERE ${clause}`, params),
      query(
        `SELECT * FROM ops_ai_baseline WHERE ${clause}
          ORDER BY asset_id, metric_code, granularity, bucket_key LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
    ]);
    success(res, { list: rows.map(baselineMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/perception/baselines/compute', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.assetId || body.metricCode, 'assetId 与 metricCode 至少提供一个');
    const result = await perception.computeBaselinesFor({
      assetId: body.assetId,
      metricCode: body.metricCode,
      days: body.days,
      granularity: body.granularity || 'hour',
    });
    success(res, result, req);
  }));

  router.get('/perception/anomalies', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const where = ['deleted = 0'];
    const params = [];
    for (const [key, column] of [['status', 'status'], ['severity', 'severity'], ['assetId', 'asset_id'], ['metricCode', 'metric_code'], ['runMode', 'run_mode']]) {
      if (req.query[key]) {
        where.push(`${column} = ?`);
        params.push(req.query[key]);
      }
    }
    if (req.query.active === '1') where.push("status IN ('open', 'acknowledged')");
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_anomaly WHERE ${clause}`, params),
      query(
        `SELECT * FROM ops_anomaly WHERE ${clause} ORDER BY last_time DESC, id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
    ]);
    success(res, { list: rows.map(anomalyMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/perception/anomalies/scan', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const result = await perception.scanAnomalies({ now: new Date() });
    success(res, result, req);
  }));

  router.post('/perception/anomalies/:id/ack', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await perception.acknowledgeAnomaly(id, req.ctx.operator), req);
  }));

  router.post('/perception/alerts/aggregate', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const result = await perception.aggregateAlerts({
      now: new Date(),
      windowSec: req.body?.windowSec,
    });
    success(res, result, req);
  }));

  router.get('/perception/log-templates', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const [countRows, rows] = await Promise.all([
      query('SELECT COUNT(*) AS total FROM ops_log_template WHERE deleted = 0'),
      query(
        `SELECT id, template_key, template_text, sample_text, category, keyword, level, match_count,
                first_time, last_time
           FROM ops_log_template WHERE deleted = 0
          ORDER BY match_count DESC, last_time DESC LIMIT ? OFFSET ?`,
        [pageSize, offset],
      ),
    ]);
    success(res, {
      list: rows.map((row) => ({
        id: row.id,
        templateKey: row.template_key,
        template: row.template_text,
        sample: row.sample_text,
        category: row.category,
        keyword: row.keyword,
        level: row.level,
        matchCount: Number(row.match_count),
        firstTime: row.first_time,
        lastTime: row.last_time,
      })),
      total: Number(countRows[0]?.total || 0),
      page,
      pageSize,
    }, req);
  }));

  router.get('/perception/logs', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const where = ['e.id IS NOT NULL'];
    const params = [];
    if (req.query.assetId) {
      where.push('e.asset_id = ?');
      params.push(req.query.assetId);
    }
    if (req.query.level) {
      where.push('e.level = ?');
      params.push(req.query.level);
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      where.push('(e.message LIKE ? OR e.keyword LIKE ?)');
      params.push(keyword, keyword);
    }
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_log_event e WHERE ${clause}`, params),
      query(
        `SELECT e.*, t.template_text FROM ops_log_event e
           LEFT JOIN ops_log_template t ON t.id = e.template_id
          WHERE ${clause} ORDER BY e.event_time DESC, e.id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
    ]);
    success(res, {
      list: rows.map((row) => ({
        id: row.id,
        eventNo: row.event_no,
        sourceType: row.source_type,
        templateId: row.template_id,
        template: row.template_text,
        assetId: row.asset_id,
        datacenterCode: row.datacenter_code,
        host: row.host,
        appName: row.app_name,
        level: row.level,
        keyword: row.keyword,
        message: row.message,
        eventTime: row.event_time,
        collectedTime: row.collected_time,
      })),
      total: Number(countRows[0]?.total || 0),
      page,
      pageSize,
    }, req);
  }));

  router.post('/perception/logs/ingest', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(Array.isArray(body.lines), 'lines 必须是字符串数组');
    const result = await perception.ingestLogs({
      lines: body.lines,
      sourceType: body.sourceType || 'manual',
      operator: req.ctx.operator,
    });
    success(res, result, req);
  }));

  router.get('/perception/rollout', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const [list, rollout] = await Promise.all([perception.listRollout(), perception.loadRollout()]);
    success(res, {
      list,
      global: rollout.global,
      datacenters: [...rollout.datacenters.entries()].map(([value, item]) => ({ scopeValue: value, ...item })),
      modes: MODES,
    }, req);
  }));

  router.put('/perception/rollout', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(MODES.includes(body.mode), 'mode 仅支持 off/shadow/on');
    const result = await perception.setRollout({
      scopeType: body.scopeType || 'global',
      scopeValue: body.scopeValue || '',
      mode: body.mode,
      minConfidence: body.minConfidence,
      operator: req.ctx.operator,
    });
    success(res, result, req);
  }));

  router.get('/perception/runs', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const rows = await query(
      `SELECT id, run_type, scanned, produced, suppressed, cost_ms, status, detail, create_time
         FROM ops_perception_run ORDER BY id DESC LIMIT 50`,
    );
    success(res, {
      list: rows.map((row) => ({
        id: row.id,
        runType: row.run_type,
        scanned: Number(row.scanned),
        produced: Number(row.produced),
        suppressed: Number(row.suppressed),
        costMs: Number(row.cost_ms),
        status: row.status,
        detail: row.detail,
        createTime: row.create_time,
      })),
    }, req);
  }));

  router.get('/alerts/:id/evidence', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await perception.getAlertEvidence(id), req);
  }));

  return router;
}

module.exports = { createPerceptionRouter, baselineMapper, anomalyMapper };
