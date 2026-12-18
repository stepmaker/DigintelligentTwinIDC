/** I2 诊断与预测 API：拓扑质量、RCA、影响分析、容量/部件预测、服务映射与评估。 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, ensure, parseId } = require('../common/utils');
const diagnosis = require('../engines/diagnosis');
const {
  collectPowerRisks,
  syncBatteryRisks,
  POWER_CAPACITY_METRICS,
} = require('../../power/engines/power-risk');

function parseOptionalId(value) {
  if (value === undefined || value === null || value === '') return undefined;
  return parseId(value);
}

function createDiagnosisRouter() {
  const router = express.Router();

  router.get('/diagnosis/summary', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await diagnosis.getDiagnosisSummary(), req);
  }));

  router.get('/diagnosis/power-risk', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const data = await collectPowerRisks({
      datacenterCode: req.query.datacenterCode ? String(req.query.datacenterCode) : undefined,
    });
    success(res, data, req);
  }));

  router.post('/diagnosis/power-risk/sync', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const operator = req.ctx.operator;
    const capacity = [];
    for (const rule of POWER_CAPACITY_METRICS) {
      const result = await diagnosis.runCapacityForecast({
        metricCode: rule.metricCode,
        threshold: rule.threshold,
        persist: true,
        operator,
      });
      capacity.push({
        metricCode: rule.metricCode,
        threshold: rule.threshold,
        status: result.status,
        series: result.series,
        produced: result.produced,
      });
    }
    const battery = await syncBatteryRisks({ operator });
    success(res, { capacity, battery, generatedAt: new Date().toISOString() }, req);
  }));

  router.get('/diagnosis/topology-quality', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await diagnosis.getTopologyQuality(), req);
  }));

  router.post('/diagnosis/topology-quality/check', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    success(res, await diagnosis.runTopologyQuality({ operator: req.ctx.operator }), req);
  }));

  router.get('/diagnosis/rca', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const alertId = parseOptionalId(req.query.alertId);
    const assetId = req.query.assetId || undefined;
    ensure(alertId || assetId, 'alertId 与 assetId 至少提供一个');
    success(res, await diagnosis.runRca({
      alertId,
      assetId,
      topN: req.query.topN ? Number(req.query.topN) : undefined,
      persist: false,
    }), req);
  }));

  router.post('/diagnosis/rca/run', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.alertId || body.assetId, 'alertId 与 assetId 至少提供一个');
    success(res, await diagnosis.runRca({
      alertId: body.alertId ? parseId(body.alertId) : undefined,
      assetId: body.assetId || undefined,
      at: body.at,
      topN: body.topN,
      persist: true,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/diagnosis/impact', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    ensure(req.query.assetId, 'assetId 必填');
    success(res, await diagnosis.runImpact({
      assetId: req.query.assetId,
      maxDepth: req.query.depth ? Number(req.query.depth) : undefined,
      persist: false,
    }), req);
  }));

  router.post('/diagnosis/impact/run', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.assetId, 'assetId 必填');
    success(res, await diagnosis.runImpact({
      assetId: body.assetId,
      maxDepth: body.depth,
      persist: true,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/diagnosis/capacity', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await diagnosis.listCapacityForecasts({
      assetId: req.query.assetId || undefined,
      status: req.query.status || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.post('/diagnosis/capacity/forecast', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.assetId || body.metricCode, 'assetId 与 metricCode 至少提供一个');
    success(res, await diagnosis.runCapacityForecast({
      assetId: body.assetId || undefined,
      metricCode: body.metricCode || undefined,
      days: body.days,
      horizonDays: body.horizonDays,
      threshold: body.threshold,
      at: body.at,
      persist: true,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/diagnosis/part-failure', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await diagnosis.listPartForecasts({
      assetId: req.query.assetId || undefined,
      status: req.query.status || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.post('/diagnosis/part-failure/predict', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, await diagnosis.runPartFailureForecast({
      assetId: body.assetId || undefined,
      at: body.at,
      persist: true,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/diagnosis/service-map', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await diagnosis.listServiceMap({
      assetId: req.query.assetId || undefined,
      serviceCode: req.query.serviceCode || undefined,
      keyword: req.query.keyword || undefined,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.post('/diagnosis/service-map', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const entries = body.entries || body;
    success(res, await diagnosis.upsertServiceMap(entries, req.ctx.operator), req);
  }));

  router.delete('/diagnosis/service-map/:id', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await diagnosis.deleteServiceMap(id, req.ctx.operator), req);
  }));

  router.post('/diagnosis/evaluate', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, await diagnosis.evaluateDiagnosis({
      datasetCode: body.datasetCode || undefined,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/diagnosis/runs', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { pageSize } = paging(req, 20);
    const rows = await query(
      `SELECT id, run_no, run_type, trigger_type, trigger_ref, asset_id, datacenter_code,
              scanned, produced, cost_ms, status, detail, create_time
         FROM ops_diagnosis_run ORDER BY id DESC LIMIT ?`,
      [pageSize],
    );
    success(res, {
      list: rows.map((row) => ({
        id: row.id,
        runNo: row.run_no,
        runType: row.run_type,
        triggerType: row.trigger_type,
        triggerRef: row.trigger_ref,
        assetId: row.asset_id,
        datacenterCode: row.datacenter_code,
        scanned: Number(row.scanned),
        produced: Number(row.produced),
        costMs: Number(row.cost_ms),
        status: row.status,
        detail: row.detail,
        createTime: row.create_time,
      })),
    }, req);
  }));

  router.get('/diagnosis/space-overlay', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await diagnosis.getSpaceOverlay({
      datacenterCode: req.query.datacenterCode || undefined,
    }), req);
  }));

  return router;
}

module.exports = { createDiagnosisRouter };
