/**
 * I4 模型漂移扫描与再训练流程编排。
 *
 * 数据来源：ops_model（模型登记）与 ops_model_eval（冻结评估结果）。
 * 只有存在至少两次评估时才能计算漂移；否则明确记录 insufficient。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const { computeAccuracyDrift } = require('./drift');

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function genNo(prefix) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  return `${prefix}${suffix}`.slice(0, 48);
}

function mapDrift(row) {
  return {
    id: row.id,
    driftNo: row.drift_no,
    modelCode: row.model_code,
    modelVersion: row.model_version,
    sceneCode: row.scene_code,
    baselineEvalId: row.baseline_eval_id,
    currentEvalId: row.current_eval_id,
    baselineAccuracy: row.baseline_accuracy === null ? null : Number(row.baseline_accuracy),
    currentAccuracy: row.current_accuracy === null ? null : Number(row.current_accuracy),
    driftScore: row.drift_score === null ? null : Number(row.drift_score),
    threshold: Number(row.threshold_value),
    status: row.status,
    triggered: Number(row.triggered) === 1,
    action: row.action,
    sampleCount: Number(row.sample_count),
    windowStart: row.window_start,
    windowEnd: row.window_end,
    evidence: parseJson(row.evidence_json),
    computedAt: row.computed_at,
  };
}

function mapRetrain(row) {
  return {
    id: row.id,
    requestNo: row.request_no,
    modelCode: row.model_code,
    sceneCode: row.scene_code,
    driftId: row.drift_id,
    triggerType: row.trigger_type,
    status: row.status,
    datasetId: row.dataset_id,
    evalNo: row.eval_no,
    reason: row.reason,
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    publishedVersion: row.published_version,
    publishedModelId: row.published_model_id,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

async function findPendingRetrain(modelCode) {
  const rows = await query(
    `SELECT id FROM ops_retrain_request
      WHERE model_code = ? AND status IN ('pending', 'approved') AND deleted = 0
      ORDER BY id DESC LIMIT 1`,
    [modelCode],
  );
  return rows[0] || null;
}

async function ensureRetrainRequest({ model, driftId, driftScore, operator, threshold }) {
  const pending = await findPendingRetrain(model.model_code);
  if (pending) return pending.id;
  const now = formatNow();
  const result = await query(
    `INSERT INTO ops_retrain_request
       (request_no, model_code, scene_code, drift_id, trigger_type, status, dataset_id,
        reason, requested_by, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, 'drift', 'pending', ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      genNo('RT'),
      model.model_code,
      model.scene_code,
      driftId,
      model.dataset_id || null,
      `模型漂移 ${driftScore} 超过阈值 ${threshold}`,
      operator || 'system',
      now,
      now,
      operator || 'system',
      operator || 'system',
    ],
  );
  return result.insertId;
}

async function scanDrift({ sceneCode, modelCode, operator = 'system', persist = true } = {}) {
  const config = getOpsConfig().adaptive;
  const params = [];
  let clause = "deleted = 0 AND status IN ('published', 'gray')";
  if (sceneCode) {
    clause += ' AND scene_code = ?';
    params.push(sceneCode);
  }
  if (modelCode) {
    clause += ' AND model_code = ?';
    params.push(modelCode);
  }
  const models = await query(
    `SELECT * FROM ops_model WHERE ${clause} ORDER BY scene_code, model_code, version`,
    params,
  );
  const list = [];
  const stats = { scanned: models.length, drift: 0, watch: 0, ok: 0, insufficient: 0, requests: 0 };

  for (const model of models) {
    const evals = await query(
      `SELECT id, accuracy, sample_count, create_time FROM ops_model_eval
        WHERE model_id = ? ORDER BY create_time ASC, id ASC`,
      [model.id],
    );
    let report;
    if (evals.length < 2) {
      report = {
        baselineEvalId: evals[0]?.id || null,
        currentEvalId: evals[0]?.id || null,
        baselineAccuracy: evals[0]?.accuracy === undefined ? null : Number(evals[0].accuracy),
        currentAccuracy: evals[0]?.accuracy === undefined ? null : Number(evals[0].accuracy),
        driftScore: null,
        status: 'insufficient',
        triggered: false,
        action: 'none',
        sampleCount: evals.length,
        windowStart: evals[0]?.create_time || null,
        windowEnd: evals[0]?.create_time || null,
        evidence: { reason: '评估次数不足 2 次，无法计算漂移', evalCount: evals.length },
      };
      stats.insufficient += 1;
    } else {
      const baseline = evals[0];
      const current = evals[evals.length - 1];
      const drift = computeAccuracyDrift({
        baseline: baseline.accuracy,
        current: current.accuracy,
        threshold: config.driftThreshold,
      });
      report = {
        baselineEvalId: baseline.id,
        currentEvalId: current.id,
        baselineAccuracy: drift.baseline,
        currentAccuracy: drift.current,
        driftScore: drift.driftScore,
        status: drift.status,
        triggered: drift.status === 'drift',
        action: drift.status === 'drift' ? 'retrain' : 'none',
        sampleCount: evals.length,
        windowStart: baseline.create_time,
        windowEnd: current.create_time,
        evidence: {
          ...drift,
          evalCount: evals.length,
          sampleCount: Number(current.sample_count || 0),
        },
      };
      stats[drift.status === 'drift' ? 'drift' : drift.status === 'watch' ? 'watch' : 'ok'] += 1;
    }

    const now = formatNow();
    let driftId = null;
    if (persist) {
      const result = await query(
        `INSERT INTO ops_model_drift
           (drift_no, model_code, model_version, scene_code, baseline_eval_id, current_eval_id,
            baseline_accuracy, current_accuracy, drift_score, threshold_value, status, triggered,
            action, sample_count, window_start, window_end, evidence_json, computed_at,
            create_time, create_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          genNo('DF'),
          model.model_code,
          model.version,
          model.scene_code,
          report.baselineEvalId,
          report.currentEvalId,
          report.baselineAccuracy,
          report.currentAccuracy,
          report.driftScore,
          config.driftThreshold,
          report.status,
          report.triggered ? 1 : 0,
          report.action,
          report.sampleCount,
          report.windowStart,
          report.windowEnd,
          JSON.stringify(report.evidence),
          now,
          now,
          operator,
        ],
      );
      driftId = result.insertId;
      if (report.triggered) {
        const requestId = await ensureRetrainRequest({
          model,
          driftId,
          driftScore: report.driftScore,
          operator,
          threshold: config.driftThreshold,
        });
        report.retrainRequestId = requestId;
        stats.requests += 1;
      }
    }
    list.push({
      modelCode: model.model_code,
      modelVersion: model.version,
      sceneCode: model.scene_code,
      driftId,
      ...report,
    });
  }

  return { ...stats, threshold: config.driftThreshold, list, generatedAt: formatNow() };
}

async function listDriftReports({ sceneCode, status, limit = 100 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (sceneCode) {
    where.push('scene_code = ?');
    params.push(sceneCode);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const rows = await query(
    `SELECT * FROM ops_model_drift WHERE ${where.join(' AND ')}
      ORDER BY id DESC LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map(mapDrift);
}

async function listRetrainRequests({ status, modelCode, limit = 100 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (modelCode) {
    where.push('model_code = ?');
    params.push(modelCode);
  }
  const rows = await query(
    `SELECT * FROM ops_retrain_request WHERE ${where.join(' AND ')}
      ORDER BY id DESC LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map(mapRetrain);
}

async function approveRetrain(id, approvedBy, operator = 'system') {
  const rows = await query('SELECT * FROM ops_retrain_request WHERE id = ? AND deleted = 0', [id]);
  const request = rows[0];
  if (!request) throw new OpsError('OPS-4113', '再训练申请不存在', 404);
  if (request.status !== 'pending') throw new OpsError('OPS-4098', `当前状态 ${request.status} 不能审批`, 409);
  await query(
    `UPDATE ops_retrain_request SET status = 'approved', approved_by = ?, approved_at = ?,
            update_time = ?, update_by = ? WHERE id = ?`,
    [approvedBy || operator, formatNow(), formatNow(), operator, id],
  );
  return { id, status: 'approved' };
}

async function rejectRetrain(id, reason, operator = 'system') {
  const rows = await query('SELECT * FROM ops_retrain_request WHERE id = ? AND deleted = 0', [id]);
  const request = rows[0];
  if (!request) throw new OpsError('OPS-4113', '再训练申请不存在', 404);
  if (!['pending', 'approved'].includes(request.status)) {
    throw new OpsError('OPS-4098', `当前状态 ${request.status} 不能驳回`, 409);
  }
  await query(
    `UPDATE ops_retrain_request SET status = 'rejected', reason = ?, update_time = ?, update_by = ?
      WHERE id = ?`,
    [String(reason || '人工驳回').slice(0, 500), formatNow(), operator, id],
  );
  return { id, status: 'rejected' };
}

async function publishRetrain(id, { version, operator = 'system' } = {}) {
  const rows = await query('SELECT * FROM ops_retrain_request WHERE id = ? AND deleted = 0', [id]);
  const request = rows[0];
  if (!request) throw new OpsError('OPS-4113', '再训练申请不存在', 404);
  if (request.status !== 'approved') throw new OpsError('OPS-4098', '仅已审批通过的申请可发布', 409);
  const modelRows = await query(
    `SELECT * FROM ops_model WHERE model_code = ? AND deleted = 0
      ORDER BY (status IN ('published', 'gray')) DESC, id DESC LIMIT 1`,
    [request.model_code],
  );
  const source = modelRows[0];
  if (!source) throw new OpsError('OPS-4114', '源模型不存在', 404);
  const versionValue = String(version || `${source.version}.r${Date.now().toString(36).slice(-4)}`).slice(0, 32);
  const now = formatNow();
  let modelId;
  try {
    const result = await query(
      `INSERT INTO ops_model
         (model_code, model_name, scene_code, model_type, version, status, feature_codes,
          training_dataset_ref, dataset_id, owner_name, description, create_time, update_time,
          create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        source.model_code,
        source.model_name,
        source.scene_code,
        source.model_type,
        versionValue,
        source.feature_codes,
        source.training_dataset_ref,
        source.dataset_id,
        source.owner_name,
        `由再训练申请 ${request.request_no} 发布`,
        now,
        now,
        operator,
        operator,
      ],
    );
    modelId = result.insertId;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new OpsError('OPS-4090', `模型版本已存在: ${versionValue}`, 409);
    }
    throw error;
  }
  await query(
    "UPDATE ops_model SET status = 'retired', update_time = ?, update_by = ? WHERE id = ?",
    [now, operator, source.id],
  );
  await query(
    `UPDATE ops_retrain_request
        SET status = 'published', published_version = ?, published_model_id = ?,
            update_time = ?, update_by = ? WHERE id = ?`,
    [versionValue, modelId, now, operator, id],
  );
  return { id, status: 'published', version: versionValue, modelId };
}

module.exports = {
  scanDrift,
  listDriftReports,
  listRetrainRequests,
  approveRetrain,
  rejectRetrain,
  publishRetrain,
  mapDrift,
  mapRetrain,
};
