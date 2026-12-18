/**
 * I0 智能场景、特征/标签与版本化评估集。
 *
 * 常量路径均声明在 /scenes/:id 之前，避免被参数路由吞掉。
 */
const express = require('express');
const { query, withOpsTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  paging,
  normalizeKeyword,
  formatNow,
  ensure,
  parseId,
  toJsonOrNull,
  buildUpdateSets,
} = require('../common/utils');
const {
  DATASET_SOURCE_TYPES,
  calculatePriority,
  parseDateTime,
  windowDays,
  validateDataset,
  parseJson,
  checksumSamples,
  computeEffectMetric,
  effectChecksum,
} = require('../engines/i0');

const SCENE_CATEGORIES = ['perception', 'description', 'analysis', 'decision', 'execute'];
const AUTONOMY_LEVELS = ['A0', 'A1', 'A2', 'A3', 'A4'];
const CLOSED_LOOP_LEVELS = ['C0', 'C1', 'C2', 'C3', 'C4'];
const SCENE_STATUS = ['planning', 'building', 'running', 'paused', 'closed'];
const FEATURE_TYPES = ['metric', 'time', 'business', 'topology', 'alarm', 'label'];
const MAX_SAMPLES_PER_IMPORT = 2000;

const sceneMapper = (row) => ({
  id: row.id,
  sceneCode: row.scene_code,
  sceneName: row.scene_name,
  category: row.category,
  inputData: row.input_data,
  capabilityCombo: row.capability_combo,
  targetAutonomy: row.target_autonomy,
  currentAutonomy: row.current_autonomy,
  targetClosedLoop: row.target_closed_loop,
  currentClosedLoop: row.current_closed_loop,
  valueScore: Number(row.value_score),
  feasibilityScore: Number(row.feasibility_score),
  riskScore: Number(row.risk_score),
  priorityScore: Number(row.priority_score),
  keyMetric: row.key_metric,
  evalDataset: row.eval_dataset,
  rollbackPlan: row.rollback_plan,
  ownerName: row.owner_name,
  dataOwner: row.data_owner,
  modelOwner: row.model_owner,
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const featureMapper = (row) => ({
  id: row.id,
  featureCode: row.feature_code,
  featureName: row.feature_name,
  sceneCode: row.scene_code,
  featureType: row.feature_type,
  calcNormal: row.calc_normal,
  dimensionJson: parseJson(row.dimension_json),
  windowSec: Number(row.window_sec),
  version: Number(row.version),
  status: Number(row.status),
  updateTime: row.update_time,
});

const datasetMapper = (row) => ({
  id: row.id,
  datasetCode: row.dataset_code,
  datasetName: row.dataset_name,
  sceneCode: row.scene_code,
  version: Number(row.version),
  windowStart: row.window_start,
  windowEnd: row.window_end,
  requiredPositive: Number(row.required_positive),
  requiredNegative: Number(row.required_negative),
  positiveCount: Number(row.positive_count),
  negativeCount: Number(row.negative_count),
  sampleCount: Number(row.sample_count),
  labelDefinition: row.label_definition,
  sourceType: row.source_type,
  sourceRef: row.source_ref,
  confidence: Number(row.confidence),
  status: row.status,
  checksum: row.checksum,
  ownerName: row.owner_name,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const sampleMapper = (row) => ({
  id: row.id,
  datasetId: row.dataset_id,
  sampleKey: row.sample_key,
  sampleTime: row.sample_time,
  label: Number(row.label),
  assetId: row.asset_id,
  featureValues: parseJson(row.feature_values),
  evidence: parseJson(row.evidence_json),
  createTime: row.create_time,
});

function validateScenePayload(body, creating = false) {
  if (creating) {
    ensure(/^[A-Za-z0-9_.-]{2,32}$/.test(String(body.sceneCode || '')), 'sceneCode 格式非法');
    ensure(String(body.sceneName || '').trim().length > 0, 'sceneName 必填');
    ensure(String(body.rollbackPlan || '').trim().length > 0, 'rollbackPlan 必填');
    ensure(String(body.ownerName || '').trim().length > 0, 'ownerName 必填');
    ensure(String(body.dataOwner || '').trim().length > 0, 'dataOwner 必填');
    ensure(String(body.modelOwner || '').trim().length > 0, 'modelOwner 必填');
  }
  if (body.category !== undefined) ensure(SCENE_CATEGORIES.includes(body.category), 'category 非法');
  for (const key of ['targetAutonomy', 'currentAutonomy']) {
    if (body[key] !== undefined) ensure(AUTONOMY_LEVELS.includes(body[key]), `${key} 非法`);
  }
  for (const key of ['targetClosedLoop', 'currentClosedLoop']) {
    if (body[key] !== undefined) ensure(CLOSED_LOOP_LEVELS.includes(body[key]), `${key} 非法`);
  }
  if (body.status !== undefined) ensure(SCENE_STATUS.includes(body.status), 'status 非法');
  for (const key of ['valueScore', 'feasibilityScore', 'riskScore']) {
    if (body[key] !== undefined) {
      const value = Number(body[key]);
      ensure(Number.isFinite(value) && value >= 0 && value <= 10, `${key} 必须在 0～10 之间`);
    }
  }
}

function validateDatasetDefinition(body) {
  ensure(/^[A-Za-z0-9_.-]{2,64}$/.test(String(body.datasetCode || '')), 'datasetCode 格式非法');
  ensure(String(body.datasetName || '').trim().length > 0, 'datasetName 必填');
  ensure(String(body.labelDefinition || '').trim().length > 0, 'labelDefinition 必填');
  ensure(Number.isInteger(Number(body.version)) && Number(body.version) > 0, 'version 必须为正整数');
  ensure(Number.isInteger(Number(body.requiredPositive)) && Number(body.requiredPositive) > 0, 'requiredPositive 必须为正整数');
  ensure(Number.isInteger(Number(body.requiredNegative)) && Number(body.requiredNegative) > 0, 'requiredNegative 必须为正整数');
  ensure(DATASET_SOURCE_TYPES.includes(body.sourceType || 'history'), 'sourceType 非法');
  const confidence = Number(body.confidence);
  ensure(confidence > 0 && confidence <= 1, 'confidence 必须在 0～1 之间');
  const days = windowDays(body.windowStart, body.windowEnd);
  ensure(days > 0 && days <= 90, '评估窗口必须为 1～90 天');
  ensure(parseDateTime(body.windowEnd, 'windowEnd').getTime() <= Date.now(), '评估窗口不得包含未来时间');
  if (days < 30) ensure(confidence < 0.7, '评估窗口不足 30 天时，置信度必须小于 0.7');
}

async function requireScene(sceneCode) {
  const rows = await query('SELECT id FROM ops_scene WHERE scene_code = ? AND deleted = 0', [sceneCode]);
  ensure(rows.length > 0, `场景不存在: ${sceneCode}`);
}

async function getReadiness() {
  const [sceneRows] = await query(
    `SELECT COUNT(*) AS total,
            SUM(owner_name IS NOT NULL AND owner_name <> ''
                AND data_owner IS NOT NULL AND data_owner <> ''
                AND model_owner IS NOT NULL AND model_owner <> '') AS owned
       FROM ops_scene WHERE deleted = 0`,
  );
  const sceneCount = Number(sceneRows?.total || 0);
  const [datasetRows] = await query(
    `SELECT COUNT(DISTINCT scene_code) AS covered
       FROM ops_scene_dataset
      WHERE deleted = 0 AND status = 'frozen' AND source_type <> 'synthetic'
        AND positive_count >= required_positive AND negative_count >= required_negative`,
  );
  const [modelRows] = await query(
    `SELECT COUNT(DISTINCT scene_code) AS covered
       FROM ops_model
      WHERE deleted = 0 AND owner_name <> '' AND version <> '' AND JSON_LENGTH(feature_codes) > 0`,
  );
  const [featureRows] = await query(
    `SELECT COUNT(*) AS total, SUM(feature_type = 'label') AS labels
       FROM ops_feature WHERE deleted = 0 AND status = 1`,
  );
  const [knowledgeRows] = await query(
    "SELECT COUNT(*) AS total FROM ops_knowledge WHERE deleted = 0 AND status = 'published'",
  );
  const [metricRows] = await query(
    'SELECT COUNT(*) AS total FROM ops_effect_metric WHERE deleted = 0',
  );
  const frozenMetrics = await query(
    "SELECT * FROM ops_effect_metric WHERE deleted = 0 AND status = 'frozen'",
  );
  const reproducibleMetrics = frozenMetrics.filter((row) => {
    try {
      const computed = computeEffectMetric(row.calc_code, parseJson(row.baseline_input) || {});
      return (
        computed.value !== null &&
        computed.value === Number(row.baseline_value) &&
        effectChecksum(row) === row.checksum
      );
    } catch {
      return false;
    }
  }).length;

  const checks = [
    { code: 'I0-SCENE', label: '至少 8 个场景且三类责任人完整', actual: sceneCount, required: 8, passed: sceneCount >= 8 && Number(sceneRows?.owned || 0) === sceneCount },
    { code: 'I0-DATASET', label: '每个场景均有正式冻结评估集且样本达标', actual: Number(datasetRows?.covered || 0), required: sceneCount, passed: sceneCount > 0 && Number(datasetRows?.covered || 0) === sceneCount },
    { code: 'I0-FEATURE', label: '设备/时段/业务/拓扑特征及标签已启用', actual: Number(featureRows?.total || 0), required: 5, passed: Number(featureRows?.total || 0) >= 5 && Number(featureRows?.labels || 0) > 0 },
    { code: 'I0-MODEL', label: '每个场景均有版本化模型或规则基线', actual: Number(modelRows?.covered || 0), required: sceneCount, passed: sceneCount > 0 && Number(modelRows?.covered || 0) === sceneCount },
    { code: 'I0-KNOWLEDGE', label: '已发布知识不少于 20 条', actual: Number(knowledgeRows?.total || 0), required: 20, passed: Number(knowledgeRows?.total || 0) >= 20 },
    { code: 'I0-METRIC', label: 'M-01～M-12 指标定义完整', actual: Number(metricRows?.total || 0), required: 12, passed: Number(metricRows?.total || 0) >= 12 },
    { code: 'I0-BASELINE', label: '全部效果基线已冻结且重放一致', actual: reproducibleMetrics, required: Number(metricRows?.total || 0), passed: Number(metricRows?.total || 0) >= 12 && reproducibleMetrics === Number(metricRows?.total || 0) },
  ];
  return { passed: checks.every((check) => check.passed), checks };
}

function createSceneRouter() {
  const router = express.Router();

  router.get('/scenes/readiness', requireOpsPerm('ops:read'), asyncHandler(async (_req, res) => {
    success(res, await getReadiness(), _req);
  }));

  router.get('/scenes/features', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const where = ['deleted = 0'];
    const params = [];
    if (req.query.sceneCode) {
      where.push('scene_code = ?');
      params.push(req.query.sceneCode);
    }
    if (req.query.featureType) {
      where.push('feature_type = ?');
      params.push(req.query.featureType);
    }
    const rows = await query(
      `SELECT * FROM ops_feature WHERE ${where.join(' AND ')} ORDER BY feature_code, version DESC`,
      params,
    );
    success(res, { list: rows.map(featureMapper) }, req);
  }));

  router.post('/scenes/features', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    ensure(/^[A-Za-z0-9_.-]{2,64}$/.test(String(body.featureCode || '')), 'featureCode 格式非法');
    ensure(String(body.featureName || '').trim().length > 0, 'featureName 必填');
    ensure(FEATURE_TYPES.includes(body.featureType), 'featureType 非法');
    ensure(String(body.calcNormal || '').trim().length > 0, 'calcNormal 必填');
    ensure(Number.isInteger(Number(body.version)) && Number(body.version) > 0, 'version 必须为正整数');
    ensure(Number.isInteger(Number(body.windowSec)) && Number(body.windowSec) >= 0, 'windowSec 必须为非负整数');
    if (body.sceneCode) await requireScene(body.sceneCode);
    const now = formatNow();
    const result = await query(
      `INSERT INTO ops_feature
         (feature_code, feature_name, scene_code, feature_type, calc_normal, dimension_json,
          window_sec, version, status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0)`,
      [body.featureCode, body.featureName, body.sceneCode || null, body.featureType, body.calcNormal,
        toJsonOrNull(body.dimensionJson), Number(body.windowSec), Number(body.version), now, now,
        req.ctx.operator, req.ctx.operator],
    );
    success(res, { id: result.insertId }, req);
  }));

  router.get('/scenes/datasets', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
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
      query(`SELECT COUNT(*) AS total FROM ops_scene_dataset WHERE ${clause}`, params),
      query(`SELECT * FROM ops_scene_dataset WHERE ${clause} ORDER BY scene_code, version DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
    ]);
    success(res, { list: rows.map(datasetMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/scenes/datasets', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = { requiredPositive: 30, requiredNegative: 100, sourceType: 'history', ...req.body };
    validateDatasetDefinition(body);
    await requireScene(body.sceneCode);
    const now = formatNow();
    const result = await query(
      `INSERT INTO ops_scene_dataset
         (dataset_code, dataset_name, scene_code, version, window_start, window_end,
          required_positive, required_negative, label_definition, source_type, source_ref,
          confidence, status, owner_name, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, 0)`,
      [body.datasetCode, body.datasetName, body.sceneCode, Number(body.version), body.windowStart,
        body.windowEnd, Number(body.requiredPositive), Number(body.requiredNegative), body.labelDefinition,
        body.sourceType, body.sourceRef || null, Number(body.confidence), body.ownerName || req.ctx.operator,
        now, now, req.ctx.operator, req.ctx.operator],
    );
    success(res, { id: result.insertId }, req);
  }));

  router.get('/scenes/datasets/:id/samples', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { page, pageSize, offset } = paging(req, 100);
    const [countRows, rows] = await Promise.all([
      query('SELECT COUNT(*) AS total FROM ops_scene_eval_sample WHERE dataset_id = ?', [id]),
      query('SELECT * FROM ops_scene_eval_sample WHERE dataset_id = ? ORDER BY sample_time, sample_key LIMIT ? OFFSET ?', [id, pageSize, offset]),
    ]);
    success(res, { list: rows.map(sampleMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/scenes/datasets/:id/samples', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const samples = req.body?.samples;
    ensure(Array.isArray(samples) && samples.length > 0 && samples.length <= MAX_SAMPLES_PER_IMPORT, `samples 数量必须为 1～${MAX_SAMPLES_PER_IMPORT}`);

    const result = await withOpsTransaction(async (conn) => {
      const [datasetRows] = await conn.execute('SELECT * FROM ops_scene_dataset WHERE id = ? AND deleted = 0 FOR UPDATE', [id]);
      const dataset = datasetRows[0];
      ensure(dataset, '评估集不存在');
      if (!['draft', 'ready'].includes(dataset.status)) {
        throw new OpsError('OPS-4090', '冻结或归档评估集禁止修改样本', 409);
      }

      const [existingRows] = await conn.execute('SELECT * FROM ops_scene_eval_sample WHERE dataset_id = ? FOR UPDATE', [id]);
      const existing = new Map(existingRows.map((row) => [row.sample_key, row]));
      const batchKeys = new Set();
      let inserted = 0;

      for (const sample of samples) {
        ensure(/^[A-Za-z0-9_.:-]{1,128}$/.test(String(sample.sampleKey || '')), 'sampleKey 格式非法');
        ensure(!batchKeys.has(sample.sampleKey), `本批次 sampleKey 重复: ${sample.sampleKey}`);
        batchKeys.add(sample.sampleKey);
        ensure([0, 1].includes(Number(sample.label)), 'label 仅支持 0/1');
        parseDateTime(sample.sampleTime, 'sampleTime');
        ensure(sample.sampleTime >= dataset.window_start && sample.sampleTime < dataset.window_end, `样本 ${sample.sampleKey} 不在评估窗口内`);
        const old = existing.get(sample.sampleKey);
        if (old) {
          const same = checksumSamples([old]) === checksumSamples([sample]);
          if (!same) {
            throw new OpsError('OPS-4090', `sampleKey 已存在但内容不同: ${sample.sampleKey}`, 409);
          }
          continue;
        }
        await conn.execute(
          `INSERT INTO ops_scene_eval_sample
             (dataset_id, sample_key, sample_time, label, asset_id, feature_values, evidence_json, create_time, create_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, sample.sampleKey, sample.sampleTime, Number(sample.label), sample.assetId || null,
            toJsonOrNull(sample.featureValues), toJsonOrNull(sample.evidence), formatNow(), req.ctx.operator],
        );
        inserted += 1;
      }

      const [countRows] = await conn.execute(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN label = 1 THEN 1 ELSE 0 END) AS positive,
                SUM(CASE WHEN label = 0 THEN 1 ELSE 0 END) AS negative
           FROM ops_scene_eval_sample WHERE dataset_id = ?`,
        [id],
      );
      const counts = {
        sampleCount: Number(countRows[0]?.total || 0),
        positiveCount: Number(countRows[0]?.positive || 0),
        negativeCount: Number(countRows[0]?.negative || 0),
      };
      const validation = validateDataset({ ...datasetMapper(dataset), ...counts });
      await conn.execute(
        `UPDATE ops_scene_dataset
            SET sample_count = ?, positive_count = ?, negative_count = ?, status = ?,
                update_time = ?, update_by = ?
          WHERE id = ?`,
        [counts.sampleCount, counts.positiveCount, counts.negativeCount,
          validation.errors.length === 0 ? 'ready' : 'draft', formatNow(), req.ctx.operator, id],
      );
      return { inserted, ...counts };
    });
    success(res, result, req);
  }));

  router.post('/scenes/datasets/:id/freeze', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const result = await withOpsTransaction(async (conn) => {
      const [rows] = await conn.execute('SELECT * FROM ops_scene_dataset WHERE id = ? AND deleted = 0 FOR UPDATE', [id]);
      ensure(rows[0], '评估集不存在');
      const dataset = rows[0];
      if (dataset.status === 'frozen') return datasetMapper(dataset);
      ensure(dataset.status !== 'archived', '归档评估集不可冻结');
      const [samples] = await conn.execute('SELECT * FROM ops_scene_eval_sample WHERE dataset_id = ? ORDER BY sample_key, sample_time', [id]);
      const counts = {
        sampleCount: samples.length,
        positiveCount: samples.filter((sample) => Number(sample.label) === 1).length,
        negativeCount: samples.filter((sample) => Number(sample.label) === 0).length,
      };
      const mapped = { ...datasetMapper(dataset), ...counts };
      const validation = validateDataset(mapped);
      ensure(validation.errors.length === 0, '评估集未达到冻结门禁', { errors: validation.errors, warnings: validation.warnings });
      const checksum = checksumSamples(samples);
      const now = formatNow();
      await conn.execute(
        `UPDATE ops_scene_dataset
            SET sample_count = ?, positive_count = ?, negative_count = ?, status = 'frozen',
                checksum = ?, update_time = ?, update_by = ?
          WHERE id = ?`,
        [counts.sampleCount, counts.positiveCount, counts.negativeCount, checksum, now, req.ctx.operator, id],
      );
      await conn.execute(
        'UPDATE ops_scene SET eval_dataset = ?, update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0',
        [`${dataset.dataset_code}:v${dataset.version}，样本 ${samples.length} 条，checksum=${checksum}`, now, req.ctx.operator, dataset.scene_code],
      );
      return { ...mapped, status: 'frozen', checksum };
    });
    success(res, result, req);
  }));

  router.get('/scenes', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const where = ['deleted = 0'];
    const params = [];
    if (req.query.category) {
      where.push('category = ?');
      params.push(req.query.category);
    }
    if (req.query.status) {
      where.push('status = ?');
      params.push(req.query.status);
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      where.push('(scene_code LIKE ? OR scene_name LIKE ? OR owner_name LIKE ?)');
      params.push(keyword, keyword, keyword);
    }
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_scene WHERE ${clause}`, params),
      query(`SELECT * FROM ops_scene WHERE ${clause} ORDER BY priority_score DESC, id ASC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
    ]);
    success(res, { list: rows.map(sceneMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/scenes', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = {
      category: 'analysis', targetAutonomy: 'A2', valueScore: 0, feasibilityScore: 0, riskScore: 0,
      ...req.body,
    };
    validateScenePayload(body, true);
    const priority = calculatePriority(body.valueScore, body.feasibilityScore, body.riskScore);
    const now = formatNow();
    const result = await query(
      `INSERT INTO ops_scene
         (scene_code, scene_name, category, input_data, capability_combo, target_autonomy,
          current_autonomy, target_closed_loop, current_closed_loop, value_score, feasibility_score,
          risk_score, priority_score, key_metric, eval_dataset, rollback_plan, owner_name,
          data_owner, model_owner, status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 'A0', ?, 'C0', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planning', ?, ?, ?, ?, 0)`,
      [body.sceneCode, body.sceneName, body.category, body.inputData || null, body.capabilityCombo || null,
        body.targetAutonomy, body.targetClosedLoop || 'C2', Number(body.valueScore), Number(body.feasibilityScore),
        Number(body.riskScore), priority, body.keyMetric || null, body.evalDataset || null, body.rollbackPlan,
        body.ownerName, body.dataOwner, body.modelOwner, now, now, req.ctx.operator, req.ctx.operator],
    );
    success(res, { id: result.insertId, priorityScore: priority }, req);
  }));

  router.get('/scenes/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_scene WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '场景不存在');
    const [features, datasets, models] = await Promise.all([
      query('SELECT * FROM ops_feature WHERE scene_code = ? AND deleted = 0 ORDER BY feature_code, version DESC', [rows[0].scene_code]),
      query('SELECT * FROM ops_scene_dataset WHERE scene_code = ? AND deleted = 0 ORDER BY version DESC', [rows[0].scene_code]),
      query('SELECT id, model_code, model_name, version, status, owner_name FROM ops_model WHERE scene_code = ? AND deleted = 0 ORDER BY model_code, version DESC', [rows[0].scene_code]),
    ]);
    success(res, { scene: sceneMapper(rows[0]), features: features.map(featureMapper), datasets: datasets.map(datasetMapper), models }, req);
  }));

  router.put('/scenes/:id', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    validateScenePayload(body);
    const rows = await query('SELECT * FROM ops_scene WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '场景不存在');
    const current = rows[0];
    const mapping = {
      sceneName: 'scene_name', category: 'category', inputData: 'input_data', capabilityCombo: 'capability_combo',
      targetAutonomy: 'target_autonomy', currentAutonomy: 'current_autonomy', targetClosedLoop: 'target_closed_loop',
      currentClosedLoop: 'current_closed_loop', valueScore: 'value_score', feasibilityScore: 'feasibility_score',
      riskScore: 'risk_score', keyMetric: 'key_metric', evalDataset: 'eval_dataset', rollbackPlan: 'rollback_plan',
      ownerName: 'owner_name', dataOwner: 'data_owner', modelOwner: 'model_owner', status: 'status',
    };
    const { sets, params } = buildUpdateSets(body, mapping);
    if (['valueScore', 'feasibilityScore', 'riskScore'].some((key) => body[key] !== undefined)) {
      sets.push('priority_score = ?');
      params.push(calculatePriority(
        body.valueScore ?? current.value_score,
        body.feasibilityScore ?? current.feasibility_score,
        body.riskScore ?? current.risk_score,
      ));
    }
    ensure(sets.length > 0, '没有可更新字段');
    sets.push('update_time = ?', 'update_by = ?');
    params.push(formatNow(), req.ctx.operator, id);
    await query(`UPDATE ops_scene SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, params);
    success(res, { id }, req);
  }));

  return router;
}

module.exports = {
  createSceneRouter,
  sceneMapper,
  datasetMapper,
  featureMapper,
  validateScenePayload,
  validateDatasetDefinition,
  getReadiness,
};
