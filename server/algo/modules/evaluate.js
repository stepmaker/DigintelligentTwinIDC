/**
 * 评估与漂移聚合（方案 10.6 A4-F1 / A4-F4 / A4-F5）
 *
 *   GET /evaluate/summary   近 N 天评估、漂移、再训练汇总
 *   GET /evaluate/history   评估历史（分页，含最新漂移结论与跳转链接）
 *
 * 约束：
 *   - 只读聚合 ops_model_eval / ops_model_drift / ops_retrain_request，不落副本表；
 *   - 响应携带 sourceTable 与 computedAt，便于与 /ops 页面逐条核对；
 *   - 无样本一律返回 null / 空数组，不使用默认值伪造结论。
 */
const express = require('express');
const { query } = require('../db');
const { getAlgoConfig } = require('../config');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging } = require('../../ops/common/utils');
const {
  SOURCE_TABLES,
  formatDateTime,
  windowStartText,
  summarizeEvaluations,
  summarizeDrift,
  summarizeRetrain,
  mapDriftRow,
  mapRetrainRow,
  pickLatestDriftByModelVersion,
  buildOpsLinks,
} = require('../engines/evaluate');
const { parseIncludeDemo } = require('./overview');

const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 365;
const RECENT_LIMIT = 10;

function demoModelClause(modelAlias, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${modelAlias}.model_code, 5) NOT IN ('demo_', 'demo-')`;
}

function demoCodeClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) NOT IN ('demo_', 'demo-')`;
}

/** 窗口天数：默认 30，限制 1～365，非法值回退默认 */
function resolveWindowDays(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_WINDOW_DAYS;
  return Math.min(MAX_WINDOW_DAYS, parsed);
}

function buildModelFilters({ sceneCode, algoCode, includeDemo }, alias = 'm') {
  const where = [];
  const params = [];
  if (sceneCode) {
    where.push(`${alias}.scene_code = ?`);
    params.push(sceneCode);
  }
  if (algoCode) {
    where.push(`${alias}.model_code = ?`);
    params.push(algoCode);
  }
  const demo = demoModelClause(alias, includeDemo);
  if (demo) where.push(demo.replace(/^ AND /, ''));
  return { where, params };
}

async function loadSummary({ sceneCode, algoCode, includeDemo, windowDays }) {
  const startText = windowStartText(windowDays);
  const { where, params } = buildModelFilters({ sceneCode, algoCode, includeDemo }, 'm');
  const modelWhereSql = where.length > 0 ? ` AND ${where.join(' AND ')}` : '';

  const driftWhere = ['deleted = 0', 'computed_at >= ?'];
  const driftParams = [startText];
  if (sceneCode) {
    driftWhere.push('scene_code = ?');
    driftParams.push(sceneCode);
  }
  if (algoCode) {
    driftWhere.push('model_code = ?');
    driftParams.push(algoCode);
  }
  if (!includeDemo) driftWhere.push("LEFT(model_code, 5) NOT IN ('demo_', 'demo-')");

  const retrainWhere = ['deleted = 0', 'create_time >= ?'];
  const retrainParams = [startText];
  if (sceneCode) {
    retrainWhere.push('scene_code = ?');
    retrainParams.push(sceneCode);
  }
  if (algoCode) {
    retrainWhere.push('model_code = ?');
    retrainParams.push(algoCode);
  }
  if (!includeDemo) retrainWhere.push("LEFT(model_code, 5) NOT IN ('demo_', 'demo-')");

  const [
    evalRows,
    latestEvalRows,
    driftSummaryRows,
    recentDriftRows,
    retrainSummaryRows,
    recentRetrainRows,
    sceneEvalRows,
    sceneDriftRows,
  ] = await Promise.all([
    query(
      `SELECT e.id, e.model_id, e.accuracy, e.recall, e.false_positive_rate,
              e.latency_ms, e.sample_count, e.create_time
         FROM ops_model_eval e
         JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
        WHERE e.create_time >= ?${modelWhereSql}`,
      [startText, ...params],
    ),
    query(
      `SELECT * FROM (
         SELECT e.id, e.model_id, e.accuracy, e.recall, e.false_positive_rate,
                e.latency_ms, e.sample_count, e.create_time,
                ROW_NUMBER() OVER (PARTITION BY e.model_id ORDER BY e.create_time DESC, e.id DESC) AS row_num
           FROM ops_model_eval e
           JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
          WHERE e.create_time >= ?${modelWhereSql}
       ) ranked WHERE ranked.row_num = 1`,
      [startText, ...params],
    ),
    query(
      `SELECT status, COUNT(*) AS total, MAX(computed_at) AS computed_at
         FROM ops_model_drift
        WHERE ${driftWhere.join(' AND ')}
        GROUP BY status`,
      driftParams,
    ),
    query(
      `SELECT * FROM ops_model_drift
        WHERE deleted = 0${sceneCode ? ' AND scene_code = ?' : ''}${algoCode ? ' AND model_code = ?' : ''}${
          includeDemo ? '' : " AND LEFT(model_code, 5) NOT IN ('demo_', 'demo-')"
        }
        ORDER BY computed_at DESC, id DESC LIMIT ?`,
      [
        ...(sceneCode ? [sceneCode] : []),
        ...(algoCode ? [algoCode] : []),
        RECENT_LIMIT,
      ],
    ),
    query(
      `SELECT status, COUNT(*) AS total
         FROM ops_retrain_request
        WHERE ${retrainWhere.join(' AND ')}
        GROUP BY status`,
      retrainParams,
    ),
    query(
      `SELECT * FROM ops_retrain_request
        WHERE deleted = 0${sceneCode ? ' AND scene_code = ?' : ''}${algoCode ? ' AND model_code = ?' : ''}${
          includeDemo ? '' : " AND LEFT(model_code, 5) NOT IN ('demo_', 'demo-')"
        }
        ORDER BY id DESC LIMIT ?`,
      [
        ...(sceneCode ? [sceneCode] : []),
        ...(algoCode ? [algoCode] : []),
        RECENT_LIMIT,
      ],
    ),
    query(
      `SELECT m.scene_code,
              MAX(s.scene_name) AS scene_name,
              COUNT(*) AS eval_count,
              COUNT(DISTINCT e.model_id) AS model_count,
              AVG(e.accuracy) AS avg_accuracy,
              SUM(e.sample_count) AS sample_count
         FROM ops_model_eval e
         JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
         LEFT JOIN ops_scene s ON s.scene_code = m.scene_code AND s.deleted = 0
        WHERE e.create_time >= ?${modelWhereSql}
        GROUP BY m.scene_code`,
      [startText, ...params],
    ),
    query(
      `SELECT scene_code,
              COUNT(*) AS total,
              SUM(status = 'drift') AS drift_count,
              SUM(status = 'watch') AS watch_count
         FROM ops_model_drift
        WHERE ${driftWhere.join(' AND ')}
        GROUP BY scene_code`,
      driftParams,
    ),
  ]);

  const windowSummary = summarizeEvaluations(evalRows);
  const latestSummary = summarizeEvaluations(latestEvalRows);
  const drift = summarizeDrift(driftSummaryRows);
  const retrain = summarizeRetrain(retrainSummaryRows);

  const driftByScene = new Map(
    sceneDriftRows.map((row) => [
      row.scene_code,
      {
        driftCount: Number(row.drift_count || 0),
        watchCount: Number(row.watch_count || 0),
        driftTotal: Number(row.total || 0),
      },
    ]),
  );
  const scenes = sceneEvalRows.map((row) => {
    const driftScene = driftByScene.get(row.scene_code) || {};
    return {
      sceneCode: row.scene_code,
      sceneName: row.scene_name || null,
      evalCount: Number(row.eval_count || 0),
      modelCount: Number(row.model_count || 0),
      sampleCount: Number(row.sample_count || 0),
      avgAccuracy: row.avg_accuracy === null ? null : Number(row.avg_accuracy),
      driftCount: driftScene.driftCount || 0,
      watchCount: driftScene.watchCount || 0,
    };
  });

  return {
    sourceTable: `${SOURCE_TABLES.evaluate} | ${SOURCE_TABLES.drift} | ${SOURCE_TABLES.retrain}`,
    computedAt: formatDateTime(),
    windowDays,
    windowStart: startText,
    filters: { sceneCode: sceneCode || null, algoCode: algoCode || null, includeDemo },
    totals: {
      evalCount: windowSummary.evalCount,
      modelCount: windowSummary.modelCount,
      sampleCount: windowSummary.sampleCount,
      latestAt: windowSummary.latestAt,
      hasData: windowSummary.hasData,
    },
    metrics: windowSummary.metrics,
    latestMetrics: {
      modelCount: latestSummary.modelCount,
      sampleCount: latestSummary.sampleCount,
      latestAt: latestSummary.latestAt,
      metrics: latestSummary.metrics,
    },
    drift,
    driftList: recentDriftRows.map(mapDriftRow),
    retrain,
    retrainList: recentRetrainRows.map(mapRetrainRow),
    scenes,
    empty: windowSummary.evalCount === 0 && drift.total === 0 && retrain.total === 0,
  };
}

async function loadHistory({ sceneCode, algoCode, includeDemo, windowDays, page, pageSize, offset }) {
  const startText = windowStartText(windowDays);
  const { where, params } = buildModelFilters({ sceneCode, algoCode, includeDemo }, 'm');
  const whereSql = ['e.create_time >= ?', ...where].join(' AND ');

  const [countRows, rows] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total
         FROM ops_model_eval e
         JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
        WHERE ${whereSql}`,
      [startText, ...params],
    ),
    query(
      `SELECT e.id, e.eval_no, e.model_id, e.dataset_id, e.accuracy, e.recall,
              e.false_positive_rate, e.latency_ms, e.sample_count, e.eval_checksum,
              e.evaluated_by, e.create_time,
              m.model_code, m.model_name, m.scene_code, m.version AS model_version
         FROM ops_model_eval e
         JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
        WHERE ${whereSql}
        ORDER BY e.create_time DESC, e.id DESC
        LIMIT ? OFFSET ?`,
      [startText, ...params, pageSize, offset],
    ),
  ]);

  const modelCodes = [...new Set(rows.map((row) => row.model_code))];
  let driftByKey = new Map();
  if (modelCodes.length > 0) {
    const driftRows = await query(
      `SELECT * FROM ops_model_drift
        WHERE deleted = 0 AND model_code IN (${modelCodes.map(() => '?').join(', ')})
        ORDER BY computed_at DESC, id DESC LIMIT 500`,
      modelCodes,
    );
    driftByKey = pickLatestDriftByModelVersion(driftRows);
  }

  const list = rows.map((row) => {
    const driftRow = driftByKey.get(`${row.model_code}::${row.model_version}`);
    const drift = driftRow ? mapDriftRow(driftRow) : null;
    return {
      id: row.id,
      evalNo: row.eval_no,
      modelId: row.model_id,
      algoCode: row.model_code,
      modelName: row.model_name,
      sceneCode: row.scene_code,
      modelVersion: row.model_version,
      datasetId: row.dataset_id,
      accuracy: row.accuracy === null ? null : Number(row.accuracy),
      recall: row.recall === null ? null : Number(row.recall),
      falsePositiveRate:
        row.false_positive_rate === null ? null : Number(row.false_positive_rate),
      latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
      sampleCount: Number(row.sample_count || 0),
      evalChecksum: row.eval_checksum,
      evaluatedBy: row.evaluated_by,
      createTime: row.create_time,
      drift,
      links: buildOpsLinks({ algoCode: row.model_code }),
    };
  });

  return {
    sourceTable: `${SOURCE_TABLES.evaluate} | ${SOURCE_TABLES.drift}`,
    computedAt: formatDateTime(),
    windowDays,
    windowStart: startText,
    list,
    total: Number(countRows[0]?.total || 0),
    page,
    pageSize,
  };
}

function createEvaluateRouter() {
  const router = express.Router();
  const config = getAlgoConfig();

  router.get(
    '/evaluate/summary',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const windowDays = resolveWindowDays(
        req.query.windowDays || config.evaluate?.windowDays,
      );
      const payload = await loadSummary({
        sceneCode: req.query.sceneCode ? String(req.query.sceneCode) : null,
        algoCode: req.query.algoCode ? String(req.query.algoCode) : null,
        includeDemo: parseIncludeDemo(req.query.includeDemo),
        windowDays,
      });
      success(res, payload, req);
    }),
  );

  router.get(
    '/evaluate/history',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const windowDays = resolveWindowDays(
        req.query.windowDays || config.evaluate?.windowDays,
      );
      const payload = await loadHistory({
        sceneCode: req.query.sceneCode ? String(req.query.sceneCode) : null,
        algoCode: req.query.algoCode ? String(req.query.algoCode) : null,
        includeDemo: parseIncludeDemo(req.query.includeDemo),
        windowDays,
        page,
        pageSize,
        offset,
      });
      success(res, payload, req);
    }),
  );

  return router;
}

module.exports = {
  createEvaluateRouter,
  loadSummary,
  loadHistory,
  resolveWindowDays,
  DEFAULT_WINDOW_DAYS,
};
