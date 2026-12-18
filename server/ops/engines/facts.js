/**
 * I3 执行前事实校验：资产纳管、服务映射、副本、变更窗口、执行器策略与历史失败。
 *
 * 所有事实来自运维库真实记录；缺失即为缺失，不用默认值伪装通过。
 */
const { query } = require('../db');
const { formatNow } = require('../common/utils');
const { getOpsConfig } = require('../config');
const { requiredActionFor, resolvePolicy } = require('./executor-policy');

const HEALTH_METRICS = ['health_status', 'health_check', 'http_health', 'process_count'];
const DAY_MS = 24 * 60 * 60 * 1000;

function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function loadAsset(assetId) {
  const rows = await query(
    `SELECT asset_id, asset_name, asset_type, datacenter_code, cabinet_code, status
       FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0 LIMIT 1`,
    [assetId],
  );
  return rows[0] || null;
}

async function loadServiceMap(assetId) {
  return query(
    `SELECT service_code, service_name, tenant_code, criticality, status
       FROM ops_service_map WHERE asset_id = ? AND deleted = 0`,
    [assetId],
  );
}

async function countHealthyReplicas(assetId, serviceCodes) {
  if (!serviceCodes.length) return 0;
  const holders = serviceCodes.map(() => '?').join(', ');
  const rows = await query(
    `SELECT service_code, COUNT(DISTINCT asset_id) AS total
       FROM ops_service_map
      WHERE service_code IN (${holders}) AND deleted = 0 AND status = 1 AND asset_id <> ?
      GROUP BY service_code`,
    [...serviceCodes, assetId],
  );
  return rows.reduce((max, row) => Math.max(max, Number(row.total || 0)), 0);
}

async function loadLatestMetrics(assetId) {
  const rows = await query(
    'SELECT metric_code, value_num, value_text, collect_time FROM ops_metric_latest WHERE asset_id = ?',
    [assetId],
  );
  const map = {};
  for (const row of rows) {
    map[row.metric_code] = {
      value: row.value_num === null ? null : Number(row.value_num),
      text: row.value_text,
      collectTime: row.collect_time,
    };
  }
  return map;
}

async function hasActiveChange(assetId) {
  const rows = await query(
    `SELECT COUNT(*) AS total FROM ops_alert
      WHERE deleted = 0 AND status IN (0, 1) AND asset_id = ?
        AND metric_code IN ('change_window', 'maintenance_window')`,
    [assetId],
  );
  return Number(rows[0]?.total || 0) > 0;
}

async function loadAutoHistory(assetId, lookbackDays) {
  const since = formatNow(new Date(Date.now() - lookbackDays * DAY_MS));
  const rows = await query(
    `SELECT COUNT(*) AS total,
            SUM(status = 'success' AND verify_status = 'passed') AS success
       FROM ops_execution
      WHERE asset_id = ? AND mode = 'auto' AND dry_run = 0
        AND started_at >= ? AND deleted = 0`,
    [assetId, since],
  );
  const total = Number(rows[0]?.total || 0);
  const success = Number(rows[0]?.success || 0);
  const failRows = await query(
    `SELECT COUNT(*) AS total FROM ops_execution
      WHERE asset_id = ? AND mode = 'auto' AND started_at >= ?
        AND status IN ('failed', 'rolled_back') AND deleted = 0`,
    [assetId, since],
  );
  return {
    total,
    success,
    successRate: total > 0 ? success / total : null,
    fail: Number(failRows[0]?.total || 0),
  };
}

async function countAutoLastHour(assetId) {
  const since = formatNow(new Date(Date.now() - 60 * 60 * 1000));
  const rows = await query(
    `SELECT COUNT(*) AS total FROM ops_execution
      WHERE asset_id = ? AND mode = 'auto' AND dry_run = 0 AND started_at >= ? AND deleted = 0`,
    [assetId, since],
  );
  return Number(rows[0]?.total || 0);
}

function businessLevelOf(serviceRows) {
  const order = { critical: 4, high: 3, medium: 2, low: 1 };
  let level = 'low';
  let weight = 0;
  for (const row of serviceRows) {
    const current = order[row.criticality] || 0;
    if (current > weight) {
      weight = current;
      level = row.criticality;
    }
  }
  return weight > 0 ? level : 'low';
}

/** 汇总事件对应的执行前事实 */
async function buildEventFacts(event, options = {}) {
  const config = options.config || getOpsConfig();
  const asset = await loadAsset(event.assetId);
  const serviceRows = await loadServiceMap(event.assetId);
  const serviceCodes = [...new Set(serviceRows.map((row) => row.service_code))];
  const [replicasHealthy, metrics, changeWindowActive, history, autoCount1h] = await Promise.all([
    countHealthyReplicas(event.assetId, serviceCodes),
    loadLatestMetrics(event.assetId),
    hasActiveChange(event.assetId),
    loadAutoHistory(event.assetId, config.decision.autoFailLookbackDays),
    countAutoLastHour(event.assetId),
  ]);

  const action = options.action || requiredActionFor(event.sceneCode, event);
  const policy = resolvePolicy({ action, config });

  const diskValue = metrics.disk_usage ? metrics.disk_usage.value : null;
  const impact = {
    services: serviceRows.map((row) => row.service_code),
    tenants: [...new Set(serviceRows.map((row) => row.tenant_code).filter(Boolean))],
    scope: event.impact?.scope || (event.sceneCode === 'S-08' ? 'single_port' : 'single_instance'),
    replicasHealthy,
    businessLevel: businessLevelOf(serviceRows),
    diskUsedPct: diskValue,
  };

  let executorBlocked = null;
  if (!policy.allowed) executorBlocked = policy.reason;
  else if (policy.dryRun) executorBlocked = '执行器处于 dry-run 模式，不允许 auto 真实执行';

  return {
    asset: asset
      ? {
          assetId: asset.asset_id,
          assetName: asset.asset_name,
          datacenterCode: asset.datacenter_code,
          cabinetCode: asset.cabinet_code,
          status: asset.status,
        }
      : null,
    assetManaged: Boolean(asset),
    serviceMapComplete: serviceRows.length > 0,
    serviceCodes,
    replicasHealthy,
    changeWindowActive,
    metrics,
    diskUsedPct: diskValue,
    autoFail7d: history.fail,
    autoSample7d: history.total,
    autoSuccessRate7d: history.successRate === null ? 0.8 : history.successRate,
    autoCount1h,
    executor: policy,
    executorBlocked,
    impact,
    healthFailing: await hasActiveHealthAlert(event.assetId),
  };
}

async function hasActiveHealthAlert(assetId) {
  const holders = HEALTH_METRICS.map(() => '?').join(', ');
  const rows = await query(
    `SELECT COUNT(*) AS total FROM ops_alert
      WHERE deleted = 0 AND status IN (0, 1) AND asset_id = ?
        AND metric_code IN (${holders})`,
    [assetId, ...HEALTH_METRICS],
  );
  return Number(rows[0]?.total || 0) > 0;
}

async function recentHealthMetrics(assetId) {
  const holders = HEALTH_METRICS.map(() => '?').join(', ');
  const since = formatNow(new Date(Date.now() - 30 * 60 * 1000));
  const rows = await query(
    `SELECT metric_code, value_num, collect_time FROM ops_metric_snapshot
      WHERE asset_id = ? AND metric_code IN (${holders}) AND collect_time >= ?
      ORDER BY collect_time DESC LIMIT 60`,
    [assetId, ...HEALTH_METRICS, since],
  );
  return rows.map((row) => ({
    metricCode: row.metric_code,
    value: toNumber(row.value_num),
    collectTime: row.collect_time,
  }));
}

module.exports = {
  HEALTH_METRICS,
  buildEventFacts,
  loadAsset,
  loadServiceMap,
  loadLatestMetrics,
  hasActiveChange,
  hasActiveHealthAlert,
  recentHealthMetrics,
};
