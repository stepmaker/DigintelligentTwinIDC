/** I0 效果指标：冻结聚合输入、计算口径和证据，支持确定性重放。 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, formatNow, ensure, parseId, toJsonOrNull } = require('../common/utils');
const {
  parseDateTime,
  parseJson,
  computeEffectMetric,
  effectChecksum,
} = require('../engines/i0');
const { computeOperationsBaseline } = require('../engines/operations-baseline');

const metricMapper = (row) => ({
  id: row.id,
  metricCode: row.metric_code,
  metricName: row.metric_name,
  sceneCode: row.scene_code,
  formula: row.formula,
  calcCode: row.calc_code,
  target: row.target_text,
  sourceTables: row.source_tables,
  frequency: row.frequency,
  baselineValue: row.baseline_value === null ? null : Number(row.baseline_value),
  baselineDetail: parseJson(row.baseline_detail),
  baselineInput: parseJson(row.baseline_input),
  baselineWindowStart: row.baseline_window_start,
  baselineWindowEnd: row.baseline_window_end,
  sampleCount: Number(row.sample_count),
  sourceEvidence: row.source_evidence,
  checksum: row.checksum,
  status: row.status,
  version: Number(row.version),
  ownerName: row.owner_name,
  updateTime: row.update_time,
});

function replayRow(row) {
  const computed = computeEffectMetric(row.calc_code, parseJson(row.baseline_input) || {});
  return {
    metricCode: row.metric_code,
    expected: row.baseline_value === null ? null : Number(row.baseline_value),
    actual: computed.value,
    matched: computed.value !== null && computed.value === Number(row.baseline_value) && effectChecksum(row) === row.checksum,
    checksum: row.checksum,
    actualChecksum: row.status === 'frozen' ? effectChecksum(row) : null,
  };
}

function createEffectRouter() {
  const router = express.Router();

  router.get('/effects/metrics', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 50);
    const where = ['deleted = 0'];
    const params = [];
    if (req.query.sceneCode) {
      where.push('(scene_code = ? OR scene_code IS NULL)');
      params.push(req.query.sceneCode);
    }
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_effect_metric WHERE ${clause}`, params),
      query(`SELECT * FROM ops_effect_metric WHERE ${clause} ORDER BY metric_code, version DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
    ]);
    success(res, { list: rows.map(metricMapper), total: Number(countRows[0]?.total || 0) }, req);
  }));

  // §10.6 基线期/观察期对照：按真实表取数，无样本或缺少基线时 value/pass 为 null
  router.get('/effects/operations-baseline', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const result = await computeOperationsBaseline({
      sceneCode: req.query.sceneCode || null,
      operatorCount: req.query.operatorCount || process.env.OPS_OPERATOR_COUNT,
      baselineStart: req.query.baselineStart,
      baselineEnd: req.query.baselineEnd,
      observeStart: req.query.observeStart,
      observeEnd: req.query.observeEnd,
    });
    success(res, result, req);
  }));

  router.put('/effects/metrics/:id/baseline', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_effect_metric WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '效果指标不存在');
    ensure(rows[0].status !== 'frozen', '冻结基线不可修改，请登记新版本');
    const { windowStart, windowEnd, input, sourceEvidence } = req.body || {};
    ensure(input && typeof input === 'object' && !Array.isArray(input), 'input 必须是聚合输入对象');
    ensure(String(sourceEvidence || '').trim().length > 0, 'sourceEvidence 必填，需记录来源查询或导出批次');
    ensure(parseDateTime(windowEnd, 'windowEnd').getTime() > parseDateTime(windowStart, 'windowStart').getTime(), '基线窗口无效');
    ensure(parseDateTime(windowEnd, 'windowEnd').getTime() <= Date.now(), '基线窗口不得包含未来时间');
    const computed = computeEffectMetric(rows[0].calc_code, input);
    ensure(computed.value !== null && computed.sampleCount > 0, '基线分母必须大于 0');
    await query(
      `UPDATE ops_effect_metric
          SET baseline_value = ?, baseline_detail = ?, baseline_input = ?,
              baseline_window_start = ?, baseline_window_end = ?, sample_count = ?,
              source_evidence = ?, checksum = NULL, status = 'draft', update_time = ?, update_by = ?
        WHERE id = ?`,
      [computed.value, toJsonOrNull(computed.detail), toJsonOrNull(input), windowStart, windowEnd,
        computed.sampleCount, sourceEvidence, formatNow(), req.ctx.operator, id],
    );
    success(res, { id, baselineValue: computed.value, baselineDetail: computed.detail, sampleCount: computed.sampleCount }, req);
  }));

  router.post('/effects/metrics/:id/freeze', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_effect_metric WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '效果指标不存在');
    if (rows[0].status === 'frozen') {
      success(res, metricMapper(rows[0]), req);
      return;
    }
    ensure(rows[0].baseline_input && rows[0].baseline_value !== null && rows[0].source_evidence, '请先登记完整基线输入与来源证据');
    const replay = replayRow({ ...rows[0], status: 'frozen' });
    ensure(replay.actual !== null, '基线无法重放');
    const checksum = effectChecksum(rows[0]);
    await query(
      "UPDATE ops_effect_metric SET status = 'frozen', checksum = ?, update_time = ?, update_by = ? WHERE id = ?",
      [checksum, formatNow(), req.ctx.operator, id],
    );
    success(res, { ...metricMapper(rows[0]), status: 'frozen', checksum }, req);
  }));

  router.post('/effects/metrics/:id/replay', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_effect_metric WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '效果指标不存在');
    ensure(rows[0].status === 'frozen', '仅冻结基线可执行验收重放');
    success(res, replayRow(rows[0]), req);
  }));

  return router;
}

module.exports = { createEffectRouter, metricMapper, replayRow };
