/**
 * 算法治理总览（方案 10.2 A0-F5）
 *
 *   GET /overview
 *
 * 只读聚合治理域统计，15 秒内存缓存 + 并发合并；
 * 所有计数来自真实表，空库返回 0 并由前端展示“暂无数据”，不使用默认值伪造。
 */
const express = require('express');
const { query } = require('../db');
const { getAlgoConfig } = require('../config');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { runConsistencyCheck } = require('../engines/consistency');

const { overview: overviewConfig } = getAlgoConfig();
const CACHE_TTL_MS = overviewConfig.cacheSec * 1000;
const cache = new Map();
const inflightMap = new Map();

function parseIncludeDemo(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

/** 演示数据隔离：algo_code 前缀过滤（与平台既有口径一致） */
function demoClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) <> 'demo_' AND LEFT(${column}, 5) <> 'demo-'`;
}

/** 通过 model_id 关联的治理表，演示隔离需回查 ops_model */
function demoByModelClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND ${column} NOT IN (
             SELECT id FROM ops_model
              WHERE LEFT(model_code, 5) IN ('demo_', 'demo-')
           )`;
}

function toBoolNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

async function loadOverview({ includeDemo, windowDays }) {
  const cutoff = new Date(Date.now() - windowDays * 24 * 3600 * 1000);
  const pad = (value) => String(value).padStart(2, '0');
  const cutoffText = `${cutoff.getFullYear()}-${pad(cutoff.getMonth() + 1)}-${pad(cutoff.getDate())} ${pad(cutoff.getHours())}:${pad(cutoff.getMinutes())}:${pad(cutoff.getSeconds())}`;

  const [assetRows, approvalRows, gateRows, driftRows, releaseRows, consistency] =
    await Promise.all([
      query(
        `SELECT risk_level, lifecycle_status, exec_mode, COUNT(*) AS total
           FROM algo_asset
          WHERE deleted = 0${demoClause('algo_code', includeDemo)}
          GROUP BY risk_level, lifecycle_status, exec_mode`,
      ),
      query(
        `SELECT COUNT(*) AS total
           FROM algo_approval
          WHERE deleted = 0 AND conclusion = 'pending'${demoByModelClause('model_id', includeDemo)}`,
      ),
      query(
        `SELECT result, COUNT(*) AS total
           FROM algo_gate_run
          WHERE deleted = 0 AND executed_at >= ?${demoByModelClause('model_id', includeDemo)}
          GROUP BY result`,
        [cutoffText],
      ),
      query(
        `SELECT status, COUNT(*) AS total, MAX(computed_at) AS latest_at
           FROM ops_model_drift
          WHERE deleted = 0${demoClause('model_code', includeDemo)}
          GROUP BY status`,
      ),
      query(
        `SELECT channel, COUNT(*) AS total
           FROM algo_release
          WHERE deleted = 0 AND ended_at IS NULL${demoByModelClause('model_id', includeDemo)}
          GROUP BY channel`,
      ),
      runConsistencyCheck({ includeDemo }),
    ]);

  const assets = {
    total: 0,
    byRisk: { high: 0, medium: 0, low: 0 },
    byLifecycle: {},
    byExecMode: {},
  };
  for (const row of assetRows) {
    const total = toBoolNumber(row.total);
    assets.total += total;
    const risk = Number(row.risk_level);
    if (risk === 1) assets.byRisk.high += total;
    else if (risk === 2) assets.byRisk.medium += total;
    else if (risk === 3) assets.byRisk.low += total;
    assets.byLifecycle[row.lifecycle_status] =
      (assets.byLifecycle[row.lifecycle_status] || 0) + total;
    assets.byExecMode[row.exec_mode] = (assets.byExecMode[row.exec_mode] || 0) + total;
  }

  const gates = { total: 0, pass: 0, blocked: 0, insufficient: 0, passRate: null };
  for (const row of gateRows) {
    const total = toBoolNumber(row.total);
    gates.total += total;
    if (row.result in gates && typeof gates[row.result] === 'number') {
      gates[row.result] = total;
    }
  }
  // 样本不足不计入分母，避免通过率被 insufficient 稀释
  const decided = gates.pass + gates.blocked;
  gates.passRate = decided > 0 ? Number((gates.pass / decided).toFixed(4)) : null;

  const drift = { ok: 0, watch: 0, drift: 0, insufficient: 0, latestAt: null };
  for (const row of driftRows) {
    const total = toBoolNumber(row.total);
    if (row.status in drift && typeof drift[row.status] === 'number') {
      drift[row.status] = total;
    }
    if (row.latest_at && (!drift.latestAt || row.latest_at > drift.latestAt)) {
      drift.latestAt = row.latest_at;
    }
  }

  const releases = { shadow: 0, canary: 0, active: 0 };
  for (const row of releaseRows) {
    if (row.channel in releases) releases[row.channel] = toBoolNumber(row.total);
  }

  return {
    includeDemo,
    windowDays,
    assets,
    approvals: { pending: toBoolNumber(approvalRows[0]?.total) },
    gates,
    drift,
    releases,
    consistency: consistency.summary,
  };
}

async function getOverview(options = {}) {
  const includeDemo = Boolean(options.includeDemo);
  const windowDays = options.windowDays || overviewConfig.windowDays;
  const cacheKey = `${includeDemo ? 'demo' : 'default'}:${windowDays}`;
  const now = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ...cached.payload, cached: true };
  }
  let inflight = inflightMap.get(cacheKey);
  if (!inflight) {
    inflight = loadOverview({ includeDemo, windowDays })
      .then((payload) => {
        cache.set(cacheKey, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
        return payload;
      })
      .finally(() => {
        inflightMap.delete(cacheKey);
      });
    inflightMap.set(cacheKey, inflight);
  }
  const payload = await inflight;
  return { ...payload, cached: false };
}

function createOverviewRouter() {
  const router = express.Router();

  router.get(
    '/overview',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const payload = await getOverview({ includeDemo });
      success(
        res,
        {
          ...payload,
          generatedAt: new Date().toISOString(),
          cacheTtlSec: CACHE_TTL_MS / 1000,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createOverviewRouter, getOverview, parseIncludeDemo, CACHE_TTL_MS };
