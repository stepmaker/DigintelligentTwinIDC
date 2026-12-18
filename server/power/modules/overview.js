/**
 * 电源总览接口
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { query, round, POWER_READ } = require('../common');
const { listCapacity } = require('../engines/power-capacity');
const { computePowerHealth } = require('../engines/power-health');
const { computePue } = require('../engines/power-pue');

const router = express.Router();

async function assetIdsOfDatacenter(datacenterCode) {
  if (!datacenterCode) return null;
  const rows = await query(
    `SELECT asset_id FROM ops_asset_ref
      WHERE deleted = 0 AND datacenter_code = ?`,
    [String(datacenterCode)],
  );
  return rows.map((row) => row.asset_id);
}

function assetFilter(ids, alias = '') {
  if (!ids) return { sql: '', params: [] };
  if (ids.length === 0) return { sql: ' AND 1 = 0', params: [] };
  const prefix = alias ? `${alias}.` : '';
  return {
    sql: ` AND ${prefix}asset_id IN (${ids.map(() => '?').join(', ')})`,
    params: ids,
  };
}

async function loadOverview(datacenterCode) {
  const ids = await assetIdsOfDatacenter(datacenterCode);
  const filter = assetFilter(ids);

  const [qualityRows, alertRows, capacity, health, pueDetail] = await Promise.all([
    query(
      `SELECT
          SUM(quality = 1) AS ok_count,
          SUM(quality = 0) AS bad_count,
          SUM(collect_time < DATE_SUB(NOW(), INTERVAL 120 SECOND)) AS stale_count,
          COUNT(*) AS total_count,
          MAX(collect_time) AS sample_time
         FROM ops_metric_latest
        WHERE metric_code LIKE 'pw\\_%'${filter.sql}`,
      filter.params,
    ),
    query(
      `SELECT level, COUNT(*) AS cnt, SUM(status = 0) AS unconfirmed
         FROM ops_alert
        WHERE deleted = 0 AND status IN (0, 1) AND domain_code = 'power'${filter.sql}
        GROUP BY level`,
      filter.params,
    ),
    listCapacity({ assetIds: ids || undefined }),
    computePowerHealth({ assetIds: ids || undefined }),
    computePue({ assetIds: ids || undefined }),
  ]);

  const totalKw = pueDetail.totalPowerKw;
  const itKw = pueDetail.itPowerKw;
  const pue = pueDetail.pue;

  const alerts = { critical: 0, major: 0, warning: 0, info: 0, unconfirmed: 0 };
  for (const row of alertRows) {
    const level = String(row.level || 'info');
    if (alerts[level] !== undefined) alerts[level] = Number(row.cnt);
    alerts.unconfirmed += Number(row.unconfirmed || 0);
  }

  const severity = ['critical', 'warning', 'attention', 'ample', 'unconfigured'];
  const capacityLevel =
    severity.find((level) => capacity.summary[level] > 0) || 'unconfigured';
  const margins = capacity.list
    .map((item) => item.marginPct)
    .filter((value) => value !== null);
  const marginPct = margins.length > 0 ? Math.min(...margins) : null;

  return {
    datacenterCode: datacenterCode || 'ALL',
    loadKw: round(totalKw, 2),
    itLoadKw: round(itKw, 2),
    pue,
    pueDetail: {
      source: pueDetail.source,
      breakdown: pueDetail.breakdown,
      totalPointCount: pueDetail.totalPointCount,
      pointCount: pueDetail.pointCount,
      note: pueDetail.note,
      points: pueDetail.points,
    },
    capacity: {
      level: capacityLevel,
      marginPct: round(marginPct, 2),
      unconfigured: capacity.summary.unconfigured,
    },
    health,
    alerts,
    sampleTime: qualityRows[0]?.sample_time || capacity.sampleTime || null,
    quality: {
      ok: Number(qualityRows[0]?.ok_count || 0),
      bad: Number(qualityRows[0]?.bad_count || 0),
      stale: Number(qualityRows[0]?.stale_count || 0),
    },
  };
}

router.get(
  '/overview',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const data = await loadOverview(req.query.datacenterCode);
    success(res, data, req);
  }),
);

module.exports = { router, loadOverview };
