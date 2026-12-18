/**
 * 运维总览接口（方案 6.1）
 *
 *   GET /overview/summary
 *
 * 汇总设备、告警、采集、动环、存储与大屏分布数据。
 * 15 秒内存缓存 + 并发合并，避免多终端轮询重复聚合。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');

const CACHE_TTL_MS = 15000;
// includeDemo 与默认口径分别缓存，避免演示数据污染真实统计
const cache = new Map();
const inflightMap = new Map();

/**
 * P0-3 演示数据隔离：demo 种子使用 `demo_` / `demo-` 编码前缀，
 * 默认统计排除，显式 includeDemo=1 时包含。
 */
function demoClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) <> 'demo_' AND LEFT(${column}, 5) <> 'demo-'`;
}

async function loadSummary(includeDemo = false) {
  const [
    deviceRows,
    alertLevelRows,
    alertStatusRows,
    alertAssetRows,
    sourceRows,
    taskRows,
    logRows,
    pointRows,
    powerRows,
    storageRows,
    domainRows,
    datacenterRows,
    recentAlertRows,
  ] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total FROM ops_asset_ref
        WHERE deleted = 0 AND asset_type = 'device'${demoClause('asset_id', includeDemo)}`,
    ),
    query(
      `SELECT level, COUNT(*) AS total FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1)${demoClause('asset_id', includeDemo)} GROUP BY level`,
    ),
    query(
      `SELECT status, COUNT(*) AS total FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1)${demoClause('asset_id', includeDemo)} GROUP BY status`,
    ),
    query(
      `SELECT COUNT(DISTINCT asset_id) AS alerting,
              COUNT(DISTINCT CASE WHEN level = 'critical' THEN asset_id END) AS critical
         FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1) AND asset_id IS NOT NULL${demoClause('asset_id', includeDemo)}`,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(status = 1) AS enabled,
              SUM(last_test_result = 'fail') AS failed
         FROM ops_collect_source
        WHERE deleted = 0${demoClause('source_code', includeDemo)}`,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(status = 1) AS enabled,
              SUM(last_status = 'running') AS running,
              SUM(last_status = 'failed') AS failed
         FROM ops_collect_task
        WHERE deleted = 0${demoClause('task_code', includeDemo)}`,
    ),
    query(
      includeDemo
        ? 'SELECT MAX(start_time) AS last_time FROM ops_collect_log'
        : `SELECT MAX(l.start_time) AS last_time
             FROM ops_collect_log l
            WHERE NOT EXISTS (
              SELECT 1 FROM ops_collect_task t
               WHERE t.id = l.task_id
                 AND (LEFT(t.task_code, 5) = 'demo_' OR LEFT(t.task_code, 5) = 'demo-')
            )`,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(status = 0) AS abnormal, MAX(collect_time) AS last_time
         FROM ops_donghuan_point WHERE deleted = 0`,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(status = 0) AS abnormal, MAX(load_rate) AS max_load_rate
         FROM ops_donghuan_power WHERE deleted = 0`,
    ),
    query(
      `SELECT COUNT(*) AS pools, SUM(total_gb) AS total_gb, SUM(used_gb) AS used_gb,
              AVG(used_rate) AS avg_used_rate
         FROM ops_storage_pool WHERE deleted = 0`,
    ),
    query(
      `SELECT domain_code, COUNT(*) AS total FROM ops_asset_ref
        WHERE deleted = 0 AND asset_type = 'device'${demoClause('asset_id', includeDemo)}
        GROUP BY domain_code ORDER BY total DESC`,
    ),
    query(
      `SELECT datacenter_code, COUNT(*) AS total FROM ops_asset_ref
        WHERE deleted = 0 AND asset_type = 'device' AND datacenter_code IS NOT NULL${demoClause('asset_id', includeDemo)}
        GROUP BY datacenter_code ORDER BY total DESC LIMIT 10`,
    ),
    query(
      `SELECT id, alert_no, asset_id, asset_name, level, metric_code, last_time
         FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1)${demoClause('asset_id', includeDemo)}
        ORDER BY last_time DESC, id DESC LIMIT 5`,
    ),
  ]);

  const byLevel = { critical: 0, major: 0, warning: 0, info: 0 };
  alertLevelRows.forEach((row) => {
    if (row.level in byLevel) byLevel[row.level] = Number(row.total);
  });
  const alertStatus = { 0: 0, 1: 0 };
  alertStatusRows.forEach((row) => {
    alertStatus[Number(row.status)] = Number(row.total);
  });
  const pick = (rows, key = 'total') => Number(rows[0]?.[key] || 0);
  const nullableNumber = (value) =>
    value === null || value === undefined ? null : Number(value);

  return {
    includeDemo,
    devices: {
      total: pick(deviceRows),
      alerting: pick(alertAssetRows, 'alerting'),
      critical: pick(alertAssetRows, 'critical'),
    },
    alerts: {
      active: alertStatus[0] + alertStatus[1],
      pending: alertStatus[0],
      acknowledged: alertStatus[1],
      byLevel,
    },
    collect: {
      sources: pick(sourceRows),
      enabledSources: pick(sourceRows, 'enabled'),
      failedSources: pick(sourceRows, 'failed'),
      tasks: pick(taskRows),
      enabledTasks: pick(taskRows, 'enabled'),
      runningTasks: pick(taskRows, 'running'),
      failedTasks: pick(taskRows, 'failed'),
      lastLogTime: logRows[0]?.last_time || null,
    },
    donghuan: {
      points: pick(pointRows),
      abnormalPoints: pick(pointRows, 'abnormal'),
      lastCollectTime: pointRows[0]?.last_time || null,
      powerCircuits: pick(powerRows),
      abnormalPowerCircuits: pick(powerRows, 'abnormal'),
      maxLoadRate: nullableNumber(powerRows[0]?.max_load_rate),
    },
    storage: {
      pools: pick(storageRows, 'pools'),
      totalGb: nullableNumber(storageRows[0]?.total_gb),
      usedGb: nullableNumber(storageRows[0]?.used_gb),
      avgUsedRate: nullableNumber(storageRows[0]?.avg_used_rate),
    },
    domains: domainRows.map((row) => ({
      domainCode: row.domain_code || 'unknown',
      total: Number(row.total),
    })),
    datacenters: datacenterRows.map((row) => ({
      datacenterCode: row.datacenter_code,
      total: Number(row.total),
    })),
    recentAlerts: recentAlertRows.map((row) => ({
      id: row.id,
      alertNo: row.alert_no,
      assetId: row.asset_id,
      assetName: row.asset_name,
      level: row.level,
      metricCode: row.metric_code,
      lastTime: row.last_time,
    })),
  };
}

async function getSummary(options = {}) {
  const includeDemo = Boolean(options.includeDemo);
  const cacheKey = includeDemo ? 'demo' : 'default';
  const now = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ...cached.payload, cached: true };
  }
  let inflight = inflightMap.get(cacheKey);
  if (!inflight) {
    inflight = loadSummary(includeDemo)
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

/** 统一解析 includeDemo 查询参数，仅显式真值才包含演示数据 */
function parseIncludeDemo(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

function createOverviewRouter() {
  const router = express.Router();

  router.get(
    '/overview/summary',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const payload = await getSummary({ includeDemo });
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

module.exports = { createOverviewRouter, CACHE_TTL_MS };
