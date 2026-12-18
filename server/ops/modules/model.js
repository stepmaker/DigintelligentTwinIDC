/** I0 模型版本注册与冻结评估集上的效果评估。 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, formatNow, ensure, parseId, toJsonOrNull } = require('../common/utils');
const { parseJson, checksumPayload } = require('../engines/i0');

const MODEL_TYPES = ['rule', 'statistical', 'ml', 'external'];
const REGISTER_STATUS = ['draft', 'baseline'];

const modelMapper = (row) => ({
  id: row.id,
  modelCode: row.model_code,
  modelName: row.model_name,
  sceneCode: row.scene_code,
  modelType: row.model_type,
  version: row.version,
  status: row.status,
  featureCodes: parseJson(row.feature_codes) || [],
  trainingDatasetRef: row.training_dataset_ref,
  datasetId: row.dataset_id,
  ownerName: row.owner_name,
  description: row.description,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const evalMapper = (row) => ({
  id: row.id,
  evalNo: row.eval_no,
  modelId: row.model_id,
  datasetId: row.dataset_id,
  accuracy: row.accuracy === null ? null : Number(row.accuracy),
  recall: row.recall === null ? null : Number(row.recall),
  falsePositiveRate: row.false_positive_rate === null ? null : Number(row.false_positive_rate),
  latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
  baselineMetrics: parseJson(row.baseline_metrics),
  sampleCount: Number(row.sample_count),
  evalChecksum: row.eval_checksum,
  evaluatedBy: row.evaluated_by,
  createTime: row.create_time,
});

function validateMetric(value, name) {
  const number = Number(value);
  ensure(Number.isFinite(number) && number >= 0 && number <= 1, `${name} 必须在 0～1 之间`);
  return number;
}

function createModelRouter() {
  const router = express.Router();

  router.get('/models', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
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
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_model WHERE ${clause}`, params),
      query(`SELECT * FROM ops_model WHERE ${clause} ORDER BY scene_code, model_code, version DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
    ]);
    success(res, { list: rows.map(modelMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/models', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(/^[A-Za-z0-9_.-]{2,64}$/.test(String(body.modelCode || '')), 'modelCode 格式非法');
    ensure(String(body.modelName || '').trim().length > 0, 'modelName 必填');
    ensure(MODEL_TYPES.includes(body.modelType), 'modelType 非法');
    ensure(/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(String(body.version || '')), 'version 必须符合语义化版本格式');
    ensure(REGISTER_STATUS.includes(body.status || 'draft'), 'I0 仅允许登记 draft/baseline 状态');
    ensure(Array.isArray(body.featureCodes) && body.featureCodes.length > 0, 'featureCodes 至少包含一个特征');
    const featureCodes = [...new Set(body.featureCodes.map(String))];
    const [sceneRows, datasetRows] = await Promise.all([
      query('SELECT id FROM ops_scene WHERE scene_code = ? AND deleted = 0', [body.sceneCode]),
      query('SELECT * FROM ops_scene_dataset WHERE id = ? AND scene_code = ? AND deleted = 0', [parseId(body.datasetId), body.sceneCode]),
    ]);
    ensure(sceneRows.length > 0, '场景不存在');
    ensure(datasetRows.length > 0, '评估集不存在或不属于该场景');
    const placeholders = featureCodes.map(() => '?').join(',');
    const features = await query(
      `SELECT DISTINCT feature_code FROM ops_feature
        WHERE deleted = 0 AND status = 1 AND feature_code IN (${placeholders})
          AND (scene_code IS NULL OR scene_code = ?)`,
      [...featureCodes, body.sceneCode],
    );
    ensure(features.length === featureCodes.length, '包含不存在、停用或不适用于该场景的特征');

    const now = formatNow();
    const result = await query(
      `INSERT INTO ops_model
         (model_code, model_name, scene_code, model_type, version, status, feature_codes,
          training_dataset_ref, dataset_id, owner_name, description,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [body.modelCode, body.modelName, body.sceneCode, body.modelType, body.version,
        body.status || 'draft', JSON.stringify(featureCodes), body.trainingDatasetRef || null,
        Number(body.datasetId), body.ownerName || req.ctx.operator, body.description || null,
        now, now, req.ctx.operator, req.ctx.operator],
    );
    success(res, { id: result.insertId }, req);
  }));

  router.get('/models/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_model WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '模型不存在');
    const evaluations = await query('SELECT * FROM ops_model_eval WHERE model_id = ? ORDER BY create_time DESC, id DESC', [id]);
    success(res, { model: modelMapper(rows[0]), evaluations: evaluations.map(evalMapper) }, req);
  }));

  router.post('/models/:id/evaluations', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const models = await query('SELECT * FROM ops_model WHERE id = ? AND deleted = 0', [id]);
    ensure(models[0], '模型不存在');
    const model = models[0];
    const datasetId = parseId(req.body?.datasetId);
    const datasets = await query(
      "SELECT * FROM ops_scene_dataset WHERE id = ? AND scene_code = ? AND status = 'frozen' AND deleted = 0",
      [datasetId, model.scene_code],
    );
    ensure(datasets[0], '模型评估必须使用本场景已冻结的评估集');
    const dataset = datasets[0];
    const metrics = {
      accuracy: validateMetric(req.body?.accuracy, 'accuracy'),
      recall: validateMetric(req.body?.recall, 'recall'),
      falsePositiveRate: validateMetric(req.body?.falsePositiveRate, 'falsePositiveRate'),
    };
    const latencyMs = Number(req.body?.latencyMs);
    ensure(Number.isFinite(latencyMs) && latencyMs >= 0, 'latencyMs 必须为非负数字');
    const evalNo = `EV${Date.now()}${randomBytes(3).toString('hex').toUpperCase()}`;
    const evalChecksum = checksumPayload({
      modelId: id,
      modelVersion: model.version,
      datasetId,
      datasetChecksum: dataset.checksum,
      ...metrics,
      latencyMs,
      baselineMetrics: req.body?.baselineMetrics || null,
      sampleCount: Number(dataset.sample_count),
    });
    const result = await query(
      `INSERT INTO ops_model_eval
         (eval_no, model_id, dataset_id, accuracy, recall, false_positive_rate, latency_ms,
          baseline_metrics, sample_count, eval_checksum, evaluated_by, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [evalNo, id, datasetId, metrics.accuracy, metrics.recall, metrics.falsePositiveRate,
        latencyMs, toJsonOrNull(req.body?.baselineMetrics), Number(dataset.sample_count),
        evalChecksum, req.ctx.operator, formatNow()],
    );
    success(res, { id: result.insertId, evalNo, evalChecksum }, req);
  }));

  return router;
}

module.exports = { createModelRouter, modelMapper, evalMapper, validateMetric };
