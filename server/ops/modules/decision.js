/** I3 决策与执行 API：事件、决策、Runbook、受控执行、接管回退、灰度与 L 指标。 */
const express = require('express');
const { query, withOpsTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, formatNow, ensure, parseId, normalizeKeyword } = require('../common/utils');
const runbookDsl = require('../engines/runbook');
const events = require('../engines/events');
const executor = require('../engines/executor');
const { computeOperationsMetrics } = require('../engines/operations-metrics');

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function mapRunbook(row) {
  return {
    id: row.id,
    code: row.runbook_code,
    name: row.runbook_name,
    version: Number(row.version),
    sceneCode: row.scene_code,
    riskLevel: row.risk_level,
    modes: parseJson(row.modes) || [],
    preconditions: parseJson(row.preconditions) || [],
    steps: runbookDsl.normalizeSteps(parseJson(row.steps) || []),
    status: row.status,
    description: row.description,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function mapGrayRule(row) {
  return {
    id: row.id,
    sceneCode: row.scene_code,
    datacenterCode: row.datacenter_code,
    mode: row.mode,
    ratio: Number(row.ratio),
    status: row.status,
    note: row.note,
    updateTime: row.update_time,
  };
}

function createDecisionRouter() {
  const router = express.Router();

  /* ------------------------------ 事件 ------------------------------ */

  router.get('/events', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize } = paging(req, 20);
    const result = await events.listEvents({
      sceneCode: req.query.sceneCode || undefined,
      status: req.query.status || undefined,
      assetId: req.query.assetId || undefined,
      keyword: req.query.keyword || undefined,
      page,
      pageSize,
    });
    success(res, result, req);
  }));

  router.post('/events', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const result = await events.createEvent(req.body || {}, req.ctx.operator);
    success(res, result, req);
  }));

  router.post('/events/detect', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const stats = await events.detectEvents({ limit: body.limit, operator: req.ctx.operator });
    const decisionStats = body.decide === false
      ? null
      : await events.runDecisionCycle({ limit: body.limit, operator: req.ctx.operator });
    success(res, { detected: stats, decisions: decisionStats }, req);
  }));

  router.post('/events/decide', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, await events.runDecisionCycle({
      limit: body.limit,
      autoExecute: body.autoExecute === true,
      operator: req.ctx.operator,
    }), req);
  }));

  router.get('/events/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await events.getEventDetail(id), req);
  }));

  router.post('/events/:id/transition', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    ensure(body.toStatus, 'toStatus 必填');
    success(res, await events.transitionEvent(id, body.toStatus, {
      action: body.action || 'manual_transition',
      operator: req.ctx.operator,
      detail: body.detail,
    }), req);
  }));

  router.post('/events/:id/diagnose', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await events.diagnoseEvent(id, {
      operator: req.ctx.operator,
      persist: true,
      mode: req.body?.mode,
    }), req);
  }));

  /* ----------------------------- Runbook ----------------------------- */

  router.get('/runbooks', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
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
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      where.push('(runbook_code LIKE ? OR runbook_name LIKE ?)');
      params.push(keyword, keyword);
    }
    const rows = await query(
      `SELECT * FROM ops_runbook WHERE ${where.join(' AND ')}
        ORDER BY scene_code, runbook_code, version DESC LIMIT 200`,
      params,
    );
    success(res, { list: rows.map(mapRunbook), total: rows.length }, req);
  }));

  router.post('/runbooks', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const definition = {
      code: body.code,
      name: body.name,
      version: Number(body.version || 1),
      scene: body.sceneCode || body.scene,
      risk: body.riskLevel || body.risk,
      modes: body.modes,
      preconditions: body.preconditions,
      steps: body.steps,
    };
    const validation = runbookDsl.validateRunbook(definition);
    if (!validation.valid) {
      throw new OpsError('OPS-4001', 'Runbook DSL 校验失败', 400, { errors: validation.errors });
    }
    const now = formatNow();
    const id = await withOpsTransaction(async (conn) => {
      const [result] = await conn.execute(
        `INSERT INTO ops_runbook
           (runbook_code, runbook_name, version, scene_code, risk_level, modes, preconditions,
            steps, status, description, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON DUPLICATE KEY UPDATE
           runbook_name = VALUES(runbook_name), scene_code = VALUES(scene_code),
           risk_level = VALUES(risk_level), modes = VALUES(modes),
           preconditions = VALUES(preconditions), steps = VALUES(steps),
           status = VALUES(status), description = VALUES(description),
           update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0`,
        [
          definition.code,
          definition.name,
          definition.version,
          definition.scene,
          definition.risk || 'medium',
          JSON.stringify(definition.modes || []),
          JSON.stringify(definition.preconditions || []),
          JSON.stringify(definition.steps || []),
          body.status === 'disabled' ? 'disabled' : 'enabled',
          body.description || null,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      let runbookId = result.insertId;
      if (!runbookId) {
        const [existing] = await conn.execute(
          'SELECT id FROM ops_runbook WHERE runbook_code = ? AND version = ? AND deleted = 0',
          [definition.code, definition.version],
        );
        runbookId = existing[0]?.id;
      }
      if (runbookId) {
        await conn.execute('DELETE FROM ops_runbook_step WHERE runbook_id = ?', [runbookId]);
        for (const step of runbookDsl.normalizeSteps(definition.steps)) {
          await conn.execute(
            `INSERT INTO ops_runbook_step
               (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec,
                on_fail, idempotency, create_time)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              runbookId,
              step.order,
              step.id,
              step.name,
              step.action,
              JSON.stringify(step.params || {}),
              step.timeout,
              step.onFail,
              step.idempotency,
              now,
            ],
          );
        }
      }
      return runbookId;
    });
    const rows = await query('SELECT * FROM ops_runbook WHERE id = ?', [id]);
    success(res, mapRunbook(rows[0]), req);
  }));

  router.post('/runbooks/validate', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    success(res, runbookDsl.validateRunbook({
      code: body.code,
      name: body.name,
      scene: body.sceneCode || body.scene,
      risk: body.riskLevel || body.risk,
      modes: body.modes,
      preconditions: body.preconditions,
      steps: body.steps,
    }), req);
  }));

  router.get('/runbooks/:code', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const rows = await query(
      `SELECT * FROM ops_runbook WHERE runbook_code = ? AND deleted = 0
        ORDER BY version DESC LIMIT 1`,
      [req.params.code],
    );
    ensure(rows[0], 'Runbook 不存在');
    const runbook = mapRunbook(rows[0]);
    runbook.validation = runbookDsl.validateRunbook({
      code: runbook.code,
      name: runbook.name,
      scene: runbook.sceneCode,
      risk: runbook.riskLevel,
      modes: runbook.modes,
      preconditions: runbook.preconditions,
      steps: runbook.steps,
    });
    success(res, runbook, req);
  }));

  router.put('/runbooks/:id/status', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const status = String(req.body?.status || '');
    ensure(['enabled', 'disabled'].includes(status), 'status 仅支持 enabled/disabled');
    const result = await query(
      'UPDATE ops_runbook SET status = ?, update_time = ?, update_by = ? WHERE id = ? AND deleted = 0',
      [status, formatNow(), req.ctx.operator, id],
    );
    ensure(result.affectedRows > 0, 'Runbook 不存在');
    success(res, { id, status }, req);
  }));

  /* ------------------------------ 灰度 ------------------------------ */

  router.get('/gray-rules', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const params = [];
    let clause = 'deleted = 0';
    if (req.query.sceneCode) {
      clause += ' AND scene_code = ?';
      params.push(req.query.sceneCode);
    }
    const rows = await query(
      `SELECT * FROM ops_gray_rule WHERE ${clause} ORDER BY scene_code, datacenter_code`,
      params,
    );
    success(res, { list: rows.map(mapGrayRule), total: rows.length }, req);
  }));

  router.post('/gray-rules', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(/^S-\d{2}$/.test(String(body.sceneCode || '')), 'sceneCode 非法');
    ensure(runbookDsl.MODES.includes(body.mode), 'mode 仅支持 suggest/confirm/auto');
    const ratio = Number(body.ratio === undefined ? 1 : body.ratio);
    ensure(Number.isFinite(ratio) && ratio >= 0 && ratio <= 1, 'ratio 必须在 0-1 之间');
    const status = String(body.status || 'enabled');
    ensure(['enabled', 'disabled', 'paused'].includes(status), 'status 非法');
    const datacenter = String(body.datacenterCode || '*');
    const now = formatNow();
    await query(
      `INSERT INTO ops_gray_rule
         (scene_code, datacenter_code, mode, ratio, status, note, create_time, update_time,
          create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE mode = VALUES(mode), ratio = VALUES(ratio), status = VALUES(status),
         note = VALUES(note), update_time = VALUES(update_time), update_by = VALUES(update_by),
         deleted = 0`,
      [
        body.sceneCode,
        datacenter,
        body.mode,
        ratio,
        status,
        body.note || null,
        now,
        now,
        req.ctx.operator,
        req.ctx.operator,
      ],
    );
    const rows = await query(
      'SELECT * FROM ops_gray_rule WHERE scene_code = ? AND datacenter_code = ? AND deleted = 0',
      [body.sceneCode, datacenter],
    );
    success(res, mapGrayRule(rows[0]), req);
  }));

  /* ------------------------------ 执行 ------------------------------ */

  router.get('/executions', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize } = paging(req, 20);
    const filters = {
      sceneCode: req.query.sceneCode || undefined,
      status: req.query.status || undefined,
      assetId: req.query.assetId || undefined,
    };
    const [list, total] = await Promise.all([
      executor.listExecutions({ ...filters, limit: page * pageSize }),
      executor.countExecutions(filters),
    ]);
    success(res, { list: list.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize }, req);
  }));

  router.get('/executions/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await executor.getExecutionDetail(id), req);
  }));

  router.post('/scenes/:sceneCode/execute', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const sceneCode = req.params.sceneCode;
    ensure(/^S-\d{2}$/.test(sceneCode), 'sceneCode 非法');
    const body = req.body || {};
    ensure(body.eventId, 'eventId 必填');
    const eventId = parseId(body.eventId);
    const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;
    const result = await executor.startExecution({
      eventId,
      planCode: body.planCode || undefined,
      mode: body.mode || 'confirm',
      approvedBy: body.approvedBy || undefined,
      operatorType: req.ctx.operator ? 'human' : 'system',
      operator: req.ctx.operator,
      idempotencyKey,
    });
    success(res, result, req);
  }));

  router.post('/executions/:id/rollback', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await executor.rollbackExecution(id, req.ctx.operator), req);
  }));

  router.post('/executions/:id/takeover', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    success(res, await executor.takeoverExecution(id, req.ctx.operator), req);
  }));

  router.post('/executions/:id/flag', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    ensure(['none', 'wrong', 'correct'].includes(req.body?.flag), 'flag 仅支持 none/wrong/correct');
    success(res, await executor.flagExecution(id, req.body.flag, req.ctx.operator), req);
  }));

  /* ------------------------------ 指标 ------------------------------ */

  router.get('/operations/metrics', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    success(res, await computeOperationsMetrics({
      sceneCode: req.query.sceneCode || undefined,
      start: req.query.start || undefined,
      end: req.query.end || undefined,
    }), req);
  }));

  return router;
}

module.exports = { createDecisionRouter, mapRunbook, mapGrayRule };
