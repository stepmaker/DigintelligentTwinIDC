/**
 * 可解释归因留存（方案 5.5 / 10.5 A3-F7）
 *
 *   POST   /explain                     提交归因：校验 Top-N 结构，生成 checksum
 *   GET    /explain/audit               全算法归因健康度（精确路径优先注册）
 *   GET    /explain/:algoCode           查看算法归因历史（按版本倒序）
 *   GET    /explain/:algoCode/latest    一级风险快速校验：是否存在归因
 *
 * 约束：
 *   - topk 必须按贡献绝对值降序；
 *   - checksum 由平台计算并落库，调用方不得覆盖；
 *   - sample_ref 允许为空；重复上报同一版本同一 sample_ref 会新增一条（不覆盖）；
 *   - 归因留存 180 天（设计文档 5.7 节）。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { formatNow, ensure } = require('../../ops/common/utils');
const explainEngine = require('../engines/explain');
const { loadAssetRow } = require('./assets');
const { withIdempotency } = require('./idempotency');

const SAMPLE_REF_MAX = 128;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function explainMapper(row) {
  return {
    id: row.id,
    algoCode: row.model_code,
    modelVersion: row.model_version,
    riskLevel: row.risk_level === null ? null : Number(row.risk_level),
    lifecycleStatus: row.lifecycle_status,
    method: row.method,
    sampleRef: row.sample_ref,
    topk: parseJson(row.topk_json) || [],
    checksum: row.checksum,
    explainTime: row.explain_time,
    createTime: row.create_time,
    createBy: row.create_by,
  };
}

// 计算归因留存剩余天数（设计文档 5.7：180 天留存）
function computeRetentionDaysLeft(explainTime) {
  if (!explainTime) return null;
  const t = new Date(explainTime.replace(' ', 'T')).getTime();
  return Math.max(0, 180 - Math.floor((Date.now() - t) / 86400000));
}

function createExplainsRouter() {
  const router = express.Router();

  router.post(
    '/explain',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const algoCode = String(body.algoCode || body.modelCode || '').trim();
      ensure(Boolean(algoCode), 'algoCode 必填');
      const method = String(body.method || 'feature_importance').trim();
      ensure(explainEngine.EXPLAIN_METHODS.includes(method), `method 必须为 ${explainEngine.EXPLAIN_METHODS.join('/')}`);
      const topk = Array.isArray(body.topk) ? body.topk : (body.topK || []);
      const sampleRef = body.sampleRef ? String(body.sampleRef).trim() : null;
      ensure(!sampleRef || sampleRef.length <= SAMPLE_REF_MAX, `sampleRef 不超过 ${SAMPLE_REF_MAX} 字符`);
      const explainTime = String(body.explainTime || '').trim() || formatNow();
      const topkValidated = explainEngine.validateTopK(topk);
      if (!topkValidated.ok) {
        throw new OpsError('OPS-4001', topkValidated.error, 400);
      }

      const { data, replayed } = await withIdempotency(
        req,
        `explain:${algoCode}:${method}:${sampleRef || 'all'}`,
        async () => {
          const asset = await loadAssetRow(algoCode);
          const checksum = explainEngine.computeExplainChecksum({
            algoCode,
            method,
            topk: topkValidated.normalized,
            sampleRef,
          });
          const now = formatNow();
          const result = await query(
            `INSERT INTO algo_explain
               (model_id, model_version, method, sample_ref, topk_json, checksum,
                explain_time, create_time, update_time, create_by, update_by, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              asset.model_id,
              asset.version,
              method,
              sampleRef,
              JSON.stringify(topkValidated.normalized),
              checksum,
              explainTime,
              now,
              now,
              req.ctx.operator,
              req.ctx.operator,
            ],
          );
          const rows = await query(
            `SELECT e.*, m.model_code,
                    a.risk_level, a.lifecycle_status
               FROM algo_explain e
               JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
               LEFT JOIN algo_asset a ON a.model_id = e.model_id AND a.deleted = 0
              WHERE e.id = ?`,
            [result.insertId],
          );
          return explainMapper(rows[0]);
        },
      );

      success(res, { ...data, replayed }, req);
    }),
  );

  // === 精确路径优先（audit 必须在 :algoCode 参数路由前注册）===
  router.get(
    '/explain/audit',
    requireOpsPerm('algo:read'),
    asyncHandler(async (_req, res) => {
      const assets = await query(
        `SELECT a.algo_code, a.model_id, a.risk_level, a.lifecycle_status,
                m.model_name, m.version
           FROM algo_asset a
           JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
          WHERE a.deleted = 0
          ORDER BY a.risk_level ASC, a.algo_code ASC`,
      );
      const audit = [];
      for (const a of assets) {
        const rows = await query(
          `SELECT id, explain_time, topk_json, checksum, method
             FROM algo_explain
            WHERE model_id = ? AND model_version = ? AND deleted = 0
            ORDER BY explain_time DESC, id DESC LIMIT 1`,
          [a.model_id, a.version],
        );
        const latest = rows[0] || null;
        const risk = Number(a.risk_level) || 3;
        const hasExplain = Boolean(latest);
        const requiresExplain = explainEngine.requiresExplainForLevel(risk);
        audit.push({
          assetCode: a.algo_code,
          modelName: a.model_name,
          version: a.version,
          riskLevel: risk,
          lifecycleStatus: a.lifecycle_status,
          requiresExplain,
          hasExplain,
          explainTime: latest?.explain_time || null,
          method: latest?.method || null,
          checksum: latest?.checksum || null,
          topkCount: latest ? (parseJson(latest.topk_json)?.length || 0) : 0,
          retentionDaysLeft: computeRetentionDaysLeft(latest?.explain_time),
          blocker: requiresExplain && !hasExplain,  // 一级风险缺归因 → 阻断 active
        });
      }
      const missing = audit.filter((x) => x.blocker).length;
      success(
        res,
        { total: audit.length, withExplain: audit.filter((x) => x.hasExplain).length, missing, items: audit },
        _req,
      );
    }),
  );

  router.get(
    '/explain/:algoCode',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const rows = await query(
        `SELECT e.*, m.model_code,
                a.risk_level, a.lifecycle_status
           FROM algo_explain e
           JOIN ops_model m ON m.id = e.model_id AND m.deleted = 0
           LEFT JOIN algo_asset a ON a.model_id = e.model_id AND a.deleted = 0
          WHERE e.model_id = ? AND e.deleted = 0
          ORDER BY e.explain_time DESC, e.id DESC
          LIMIT 50`,
        [asset.model_id],
      );
      success(
        res,
        { list: rows.map(explainMapper), total: rows.length, riskLevel: Number(asset.risk_level) },
        req,
      );
    }),
  );

  router.get(
    '/explain/:algoCode/latest',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const rows = await query(
        `SELECT * FROM algo_explain
          WHERE model_id = ? AND model_version = ? AND deleted = 0
          ORDER BY explain_time DESC, id DESC LIMIT 1`,
        [asset.model_id, asset.version],
      );
      success(
        res,
        {
          exists: Boolean(rows[0]),
          requiresExplain: explainEngine.requiresExplainForLevel(asset.risk_level),
          riskLevel: Number(asset.risk_level),
          retentionDaysLeft: computeRetentionDaysLeft(rows[0]?.explain_time),
          latest: rows[0] ? explainMapper([rows[0]])[0] : null,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createExplainsRouter };
