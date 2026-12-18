/**
 * 蓄电池台账与健康预测接口
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { ensure, paging, normalizeKeyword, toJsonOrNull } = require('../../ops/common/utils');
const {
  query,
  formatNow,
  POWER_READ,
  POWER_WRITE,
} = require('../common');
const { predictBattery, mapBattery, SOH_VERSION } = require('../engines/power-battery');

const router = express.Router();

function validateInput(body, partial = false) {
  if (!partial || body.assetId !== undefined) {
    ensure(String(body.assetId || '').trim().length > 0, 'assetId 不能为空');
  }
  if (!partial || body.batteryCode !== undefined) {
    ensure(
      String(body.batteryCode || '').trim().length > 0,
      'batteryCode 不能为空',
    );
  }
  if (body.installTime) {
    ensure(/^\d{4}-\d{2}-\d{2}$/.test(String(body.installTime)), 'installTime 需为 YYYY-MM-DD');
  }
}

async function fetchById(id) {
  const rows = await query(
    `SELECT b.*, r.asset_name
       FROM ops_donghuan_battery b
       LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
      WHERE b.id = ? AND b.deleted = 0`,
    [id],
  );
  ensure(rows.length > 0, '电池记录不存在', { id });
  return rows[0];
}

router.get(
  '/batteries',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const clauses = ['b.deleted = 0'];
    const params = [];
    if (req.query.assetId) {
      clauses.push('b.asset_id = ?');
      params.push(String(req.query.assetId));
    }
    if (req.query.status) {
      clauses.push('b.status = ?');
      params.push(String(req.query.status));
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      clauses.push('(b.battery_code LIKE ? OR b.battery_name LIKE ? OR r.asset_name LIKE ?)');
      params.push(keyword, keyword, keyword);
    }
    const where = clauses.join(' AND ');

    const [rows, countRows, summaryRows] = await Promise.all([
      query(
        `SELECT b.*, r.asset_name
           FROM ops_donghuan_battery b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE ${where}
          ORDER BY b.health_score ASC, b.id ASC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(
        `SELECT COUNT(*) AS total
           FROM ops_donghuan_battery b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE ${where}`,
        params,
      ),
      query(
        `SELECT
            SUM(status = 'normal') AS normal,
            SUM(status = 'warning') AS warning,
            SUM(status = 'critical') AS critical
           FROM ops_donghuan_battery
          WHERE deleted = 0`,
      ),
    ]);

    success(
      res,
      {
        list: rows.map(mapBattery),
        total: Number(countRows[0]?.total || 0),
        summary: {
          normal: Number(summaryRows[0]?.normal || 0),
          warning: Number(summaryRows[0]?.warning || 0),
          critical: Number(summaryRows[0]?.critical || 0),
        },
        page,
        pageSize,
      },
      req,
    );
  }),
);

router.post(
  '/batteries',
  requireOpsPerm(POWER_WRITE),
  asyncHandler(async (req, res) => {
    validateInput(req.body);
    const predicted = predictBattery(req.body);
    const now = formatNow();
    const operator = req.ctx?.operator || 'system';

    await query(
      `INSERT INTO ops_donghuan_battery
         (asset_id, battery_code, battery_name, install_time, design_life_years,
          cycle_count, capacity_rate, internal_resistance, health_score,
          remaining_days, predict_time, status, soh_version, soh_detail_json,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         battery_name = VALUES(battery_name),
         install_time = VALUES(install_time),
         design_life_years = VALUES(design_life_years),
         cycle_count = VALUES(cycle_count),
         capacity_rate = VALUES(capacity_rate),
         internal_resistance = VALUES(internal_resistance),
         health_score = VALUES(health_score),
         remaining_days = VALUES(remaining_days),
         predict_time = VALUES(predict_time),
         status = VALUES(status),
         soh_version = VALUES(soh_version),
         soh_detail_json = VALUES(soh_detail_json),
         update_time = VALUES(update_time),
         update_by = VALUES(update_by),
         deleted = 0`,
      [
        String(req.body.assetId),
        String(req.body.batteryCode),
        req.body.batteryName || null,
        predicted.installTime,
        predicted.designLifeYears,
        predicted.cycleCount,
        predicted.capacityRate,
        predicted.internalResistance,
        predicted.healthScore,
        predicted.remainingDays,
        predicted.predictTime,
        predicted.status,
        SOH_VERSION,
        toJsonOrNull(predicted.sohDetail),
        now,
        now,
        operator,
        operator,
      ],
    );

    const rows = await query(
      `SELECT b.*, r.asset_name
         FROM ops_donghuan_battery b
         LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
        WHERE b.asset_id = ? AND b.battery_code = ? AND b.deleted = 0`,
      [String(req.body.assetId), String(req.body.batteryCode)],
    );
    success(res, mapBattery(rows[0]), req);
  }),
);

router.put(
  '/batteries/:id',
  requireOpsPerm(POWER_WRITE),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    validateInput(req.body, true);
    const existing = await fetchById(Number(req.params.id));
    const merged = {
      assetId: req.body.assetId ?? existing.asset_id,
      batteryCode: req.body.batteryCode ?? existing.battery_code,
      batteryName: req.body.batteryName ?? existing.battery_name,
      installTime:
        req.body.installTime !== undefined
          ? req.body.installTime
          : existing.install_time,
      designLifeYears:
        req.body.designLifeYears ?? existing.design_life_years,
      cycleCount: req.body.cycleCount ?? existing.cycle_count,
      capacityRate: req.body.capacityRate ?? existing.capacity_rate,
      internalResistance:
        req.body.internalResistance ?? existing.internal_resistance,
    };
    const predicted = predictBattery(merged);
    const now = formatNow();
    const operator = req.ctx?.operator || 'system';

    await query(
      `UPDATE ops_donghuan_battery
          SET battery_name = ?, install_time = ?, design_life_years = ?,
              cycle_count = ?, capacity_rate = ?, internal_resistance = ?,
              health_score = ?, remaining_days = ?, predict_time = ?, status = ?,
              soh_version = ?, soh_detail_json = ?, update_time = ?, update_by = ?
        WHERE id = ? AND deleted = 0`,
      [
        merged.batteryName || null,
        predicted.installTime,
        predicted.designLifeYears,
        predicted.cycleCount,
        predicted.capacityRate,
        predicted.internalResistance,
        predicted.healthScore,
        predicted.remainingDays,
        predicted.predictTime,
        predicted.status,
        SOH_VERSION,
        toJsonOrNull(predicted.sohDetail),
        now,
        operator,
        Number(req.params.id),
      ],
    );

    const row = await fetchById(Number(req.params.id));
    success(res, mapBattery(row), req);
  }),
);

module.exports = { router };
