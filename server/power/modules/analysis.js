/**
 * 电源健康度与能耗分析接口
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { ensure } = require('../../ops/common/utils');
const { query, formatNow, dateOnlyText, round, toNumber, POWER_READ } = require('../common');
const { computePowerHealth } = require('../engines/power-health');
const { computePue, computePueTrend } = require('../engines/power-pue');

const router = express.Router();

const ENERGY_DIMS = ['datacenter', 'pod', 'cabinet', 'circuit', 'asset'];

function normalizeTime(value, fallback) {
  if (!value) return fallback;
  const text = String(value).trim();
  ensure(
    /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(text),
    '时间格式需为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss',
  );
  return text.length === 10 ? `${text} 00:00:00` : text;
}

router.get(
  '/analysis/health',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const data = await computePowerHealth({ assetId: req.query.assetId });
    success(res, data, req);
  }),
);

router.get(
  '/analysis/energy',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const dim = String(req.query.dim || 'datacenter');
    ensure(ENERGY_DIMS.includes(dim), `dim 取值 ${ENERGY_DIMS.join('/')}`);
    const from = normalizeTime(
      req.query.from,
      `${formatNow(new Date(Date.now() - 6 * 86400000)).slice(0, 10)} 00:00:00`,
    );
    const to = normalizeTime(
      req.query.to,
      `${formatNow(new Date()).slice(0, 10)} 23:59:59`,
    );
    const metricCode = String(req.query.metricCode || 'pw_acin_p_total');

    const rows = await query(
      `SELECT DATE(r.bucket_time) AS date,
              r.asset_id,
              a.asset_name,
              a.datacenter_code,
              SUM(r.avg_value * r.bucket_size / 3600) AS energy_kwh
         FROM ops_metric_rollup r
         LEFT JOIN ops_asset_ref a ON a.asset_id = r.asset_id AND a.deleted = 0
        WHERE r.metric_code = ? AND r.bucket_size = 300
          AND r.bucket_time >= ? AND r.bucket_time < ?
        GROUP BY DATE(r.bucket_time), r.asset_id, a.asset_name, a.datacenter_code
        ORDER BY date ASC`,
      [metricCode, from, to],
    );

    let list = [];
    if (dim === 'asset' || dim === 'circuit') {
      list = rows.map((row) => ({
        dimKey: row.asset_id,
        dimName: row.asset_name || row.asset_id,
        date: dateOnlyText(row.date),
        energyKwh: round(toNumber(row.energy_kwh), 3) || 0,
      }));
    } else if (dim === 'cabinet') {
      list = rows.map((row) => ({
        dimKey: row.asset_id,
        dimName: row.asset_name || row.asset_id,
        date: dateOnlyText(row.date),
        energyKwh: round(toNumber(row.energy_kwh), 3) || 0,
      }));
    } else {
      const byDate = new Map();
      for (const row of rows) {
        const date = dateOnlyText(row.date);
        byDate.set(date, (byDate.get(date) || 0) + (toNumber(row.energy_kwh) || 0));
      }
      list = [...byDate.entries()].map(([date, energy]) => ({
        dimKey: dim,
        dimName: dim === 'datacenter' ? '全站' : dim,
        date,
        energyKwh: round(energy, 3) || 0,
      }));
    }

    const totalKwh = list.reduce((sum, item) => sum + item.energyKwh, 0);
    success(
      res,
      {
        dim,
        from,
        to,
        metricCode,
        list,
        totalKwh: round(totalKwh, 3) || 0,
      },
      req,
    );
  }),
);

router.get(
  '/analysis/pue',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const from = normalizeTime(
      req.query.from,
      `${formatNow(new Date(Date.now() - 6 * 86400000)).slice(0, 10)} 00:00:00`,
    );
    const to = normalizeTime(
      req.query.to,
      `${formatNow(new Date()).slice(0, 10)} 23:59:59`,
    );
    const [trend, current] = await Promise.all([
      computePueTrend({ from, to, assetId: req.query.assetId }),
      computePue({ assetId: req.query.assetId }),
    ]);
    success(res, { from, to, list: trend.list, current }, req);
  }),
);

module.exports = { router };
