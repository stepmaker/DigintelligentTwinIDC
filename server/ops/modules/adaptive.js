/** I4 自适应与运营 API：模型漂移、再训练、知识沉淀、自治认证、运营复盘与 A4 例外。 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, formatNow, ensure, parseId } = require('../common/utils');
const driftService = require('../engines/drift-service');
const knowledgeClosure = require('../engines/knowledge-closure');
const autonomy = require('../engines/autonomy');
const review = require('../engines/review');

function mapException(row) {
  return {
    id: row.id,
    exceptionNo: row.exception_no,
    sceneCode: row.scene_code,
    eventId: row.event_id,
    executionId: row.execution_id,
    category: row.category,
    description: row.description,
    status: row.status,
    handler: row.handler,
    resolvedAt: row.resolved_at,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function genNo(prefix) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  return `${prefix}${suffix}`.slice(0, 48);
}

function createAdaptiveRouter() {
  const router = express.Router();

  router.get('/adaptive/overview', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const [drift, knowledge, autonomyOverview, reviews, pendingRetrain] = await Promise.all([
      driftService.listDriftReports({ limit: 20 }),
      knowledgeClosure.getKnowledgeClosureReport({}),
      autonomy.getAutonomyOverview(),
      review.listReviews({ limit: 5 }),
      query("SELECT COUNT(*) AS total FROM ops_retrain_request WHERE status = 'pending' AND deleted = 0"),
    ]);
    success(res, {
      drift,
      knowledge,
      autonomy: autonomyOverview,
      reviews,
      pendingRetrain: Number(pendingRetrain[0]?.total || 0),
      generatedAt: formatNow(),
    }, req);
  }));

  /* ------------------------------ 漂移 ------------------------------ */

  router.post('/adaptive/drift/scan', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, await driftService.scanDrift({
      sceneCode: body.sceneCode || undefined,
      modelCode: body.modelCode || undefined,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/adaptive/drift/reports', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await driftService.listDriftReports({
      sceneCode: req.query.sceneCode || undefined,
      status: req.query.status || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  /* ----------------------------- 再训练 ----------------------------- */

  router.get('/adaptive/retrain-requests', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await driftService.listRetrainRequests({
      status: req.query.status || undefined,
      modelCode: req.query.modelCode || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.post('/adaptive/retrain-requests', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.modelCode, 'modelCode 必填');
    const models = await query(
      'SELECT * FROM ops_model WHERE model_code = ? AND deleted = 0 ORDER BY id DESC LIMIT 1',
      [body.modelCode],
    );
    ensure(models[0], '模型不存在');
    const now = formatNow();
    const requestNo = genNo('RT');
    const result = await query(
      `INSERT INTO ops_retrain_request
         (request_no, model_code, scene_code, drift_id, trigger_type, status, dataset_id,
          reason, requested_by, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        requestNo,
        body.modelCode,
        body.sceneCode || models[0].scene_code,
        body.driftId ? parseId(body.driftId) : null,
        ['drift', 'schedule', 'manual'].includes(body.triggerType) ? body.triggerType : 'manual',
        body.datasetId || models[0].dataset_id || null,
        body.reason || null,
        req.ctx.operator,
        now,
        now,
        req.ctx.operator,
        req.ctx.operator,
      ],
    );
    success(res, { id: result.insertId, requestNo, status: 'pending' }, req);
  }));

  router.post('/adaptive/retrain-requests/:id/approve', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await driftService.approveRetrain(id, req.body?.approvedBy || req.ctx.operator, req.ctx.operator), req);
  }));

  router.post('/adaptive/retrain-requests/:id/reject', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await driftService.rejectRetrain(id, req.body?.reason, req.ctx.operator), req);
  }));

  router.post('/adaptive/retrain-requests/:id/publish', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await driftService.publishRetrain(id, {
      version: req.body?.version,
      operator: req.ctx.operator,
    }), req);
  }));

  /* --------------------------- 知识沉淀 --------------------------- */

  router.get('/adaptive/cases', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize } = paging(req, 20);
    success(res, await knowledgeClosure.listCases({
      sceneCode: req.query.sceneCode || undefined,
      status: req.query.status || undefined,
      page,
      pageSize,
    }), req);
  }));

  router.post('/adaptive/cases', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(body.eventId, 'eventId 必填');
    success(res, await knowledgeClosure.closeCaseFromEvent({
      eventId: parseId(body.eventId),
      executionId: body.executionId ? parseId(body.executionId) : undefined,
      resolution: body.resolution,
      operator: req.ctx.operator,
    }), req);
  }));

  router.post('/adaptive/cases/:id/knowledge', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await knowledgeClosure.precipitateKnowledge(id, req.ctx.operator), req);
  }));

  router.get('/adaptive/knowledge/report', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await knowledgeClosure.getKnowledgeClosureReport({
      start: req.query.start || undefined,
      end: req.query.end || undefined,
    }), req);
  }));

  /* --------------------------- 自治认证 --------------------------- */

  router.post('/adaptive/autonomy/certify', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(/^S-\d{2}$/.test(String(body.sceneCode || '')), 'sceneCode 非法');
    ensure(['A3', 'A4'].includes(body.level), 'level 仅支持 A3/A4');
    success(res, await autonomy.certifyScene({
      sceneCode: body.sceneCode,
      level: body.level,
      reviewer: body.reviewer || req.ctx.operator,
      operator: req.ctx.operator,
      start: body.start,
      end: body.end,
    }), req);
  }));

  router.get('/adaptive/autonomy/certs', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await autonomy.listCerts({
      sceneCode: req.query.sceneCode || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.post('/adaptive/autonomy/certs/:id/revoke', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    ensure(String(req.body?.reason || '').trim(), 'reason 必填');
    success(res, await autonomy.revokeCertification(id, req.body.reason, req.ctx.operator), req);
  }));

  /* ----------------------------- 复盘 ----------------------------- */

  router.post('/adaptive/reviews', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, await review.buildReview({
      reviewType: body.reviewType || 'monthly',
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/adaptive/reviews', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const list = await review.listReviews({
      reviewType: req.query.reviewType || undefined,
      limit: req.query.limit,
    });
    success(res, { list, total: list.length }, req);
  }));

  router.get('/adaptive/reviews/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await review.getReview(id), req);
  }));

  router.post('/adaptive/reviews/:id/publish', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await review.publishReview(id, req.ctx.operator), req);
  }));

  /* --------------------------- A4 例外 --------------------------- */

  router.get('/adaptive/a4-exceptions', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const where = ['deleted = 0'];
    const params = [];
    if (req.query.sceneCode) {
      where.push('scene_code = ?');
      params.push(req.query.sceneCode);
    }
    if (req.query.status) {
      where.push('status = ?');
      params.push(req.query.status);
    }
    const rows = await query(
      `SELECT * FROM ops_a4_exception WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 200`,
      params,
    );
    success(res, { list: rows.map(mapException), total: rows.length }, req);
  }));

  router.post('/adaptive/a4-exceptions', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(/^S-\d{2}$/.test(String(body.sceneCode || '')), 'sceneCode 非法');
    ensure(String(body.description || '').trim(), 'description 必填');
    const category = String(body.category || 'manual_intervention');
    ensure(
      ['manual_intervention', 'rollback', 'knowledge_miss', 'other'].includes(category),
      'category 非法',
    );
    const now = formatNow();
    const exceptionNo = genNo('AX');
    const result = await query(
      `INSERT INTO ops_a4_exception
         (exception_no, scene_code, event_id, execution_id, category, description, status,
          handler, resolved_at, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?, ?, ?, 0)`,
      [
        exceptionNo,
        body.sceneCode,
        body.eventId ? parseId(body.eventId) : null,
        body.executionId ? parseId(body.executionId) : null,
        category,
        String(body.description).slice(0, 1000),
        now,
        now,
        req.ctx.operator,
        req.ctx.operator,
      ],
    );
    success(res, { id: result.insertId, exceptionNo, status: 'open' }, req);
  }));

  router.put('/adaptive/a4-exceptions/:id', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    const status = String(body.status || '');
    ensure(['open', 'handled', 'closed'].includes(status), 'status 非法');
    const rows = await query('SELECT * FROM ops_a4_exception WHERE id = ? AND deleted = 0', [id]);
    if (!rows[0]) throw new OpsError('OPS-4115', 'A4 例外不存在', 404);
    await query(
      `UPDATE ops_a4_exception SET status = ?, handler = ?, resolved_at = ?, update_time = ?, update_by = ?
        WHERE id = ?`,
      [
        status,
        body.handler || req.ctx.operator,
        status === 'closed' ? formatNow() : rows[0].resolved_at,
        formatNow(),
        req.ctx.operator,
        id,
      ],
    );
    const fresh = await query('SELECT * FROM ops_a4_exception WHERE id = ?', [id]);
    success(res, mapException(fresh[0]), req);
  }));

  return router;
}

module.exports = { createAdaptiveRouter };
