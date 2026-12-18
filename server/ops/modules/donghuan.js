/**
 * 动环只读接口（方案 6.1）
 *
 *   GET /donghuan/points  动环点位最新值
 *   GET /donghuan/power   配电链路与电池巡检
 *
 * status 约定：1 正常 / 0 异常。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  paging,
  normalizeKeyword,
  formatNow,
  ensure,
  parseId,
  buildUpdateSets,
} = require('../common/utils');
const { computePueByDatacenter } = require('../../power/engines/power-pue');

const POINT_TYPES = [
  'temperature',
  'humidity',
  'voltage',
  'current',
  'power',
  'water',
  'smoke',
  'door',
];

const BATTERY_STATUS = ['normal', 'warning', 'critical'];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function parseDateOnly(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/**
 * 电池寿命线性外推（P2）：
 *   health = 容量 60% + 循环 20% + 役龄 20% - 内阻惩罚
 *   remainingDays = 设计寿命 × health% - 已服役天数
 */
function predictBattery(input, now = new Date()) {
  const designLifeYears = Number(input.designLifeYears ?? 5);
  ensure(designLifeYears > 0 && designLifeYears <= 20, 'designLifeYears 取值 0~20');
  const cycleCount = Number(input.cycleCount ?? 0);
  ensure(Number.isInteger(cycleCount) && cycleCount >= 0, 'cycleCount 需为非负整数');
  const capacityRate = input.capacityRate === undefined || input.capacityRate === null
    ? 100
    : Number(input.capacityRate);
  ensure(Number.isFinite(capacityRate) && capacityRate >= 0 && capacityRate <= 100, 'capacityRate 取值 0~100');
  const internalResistance =
    input.internalResistance === undefined || input.internalResistance === null
      ? null
      : Number(input.internalResistance);
  if (internalResistance !== null) {
    ensure(Number.isFinite(internalResistance) && internalResistance >= 0, 'internalResistance 需为非负数');
  }

  const installTime = parseDateOnly(input.installTime);
  const designDays = Math.max(365, Math.round(designLifeYears * 365));
  let ageDays = 0;
  if (installTime) {
    const installed = new Date(`${installTime}T00:00:00`);
    if (!Number.isNaN(installed.getTime())) {
      ageDays = Math.max(0, Math.floor((now.getTime() - installed.getTime()) / 86400000));
    }
  }

  const capacityScore = clamp(capacityRate, 0, 100);
  const cycleScore = clamp(100 * (1 - cycleCount / designDays), 0, 100);
  const ageScore = clamp(100 * (1 - ageDays / designDays), 0, 100);
  let resistancePenalty = 0;
  if (internalResistance !== null) {
    if (internalResistance >= 80) resistancePenalty = 10;
    else if (internalResistance >= 50) resistancePenalty = 5;
  }
  const healthScore = Math.max(
    0,
    Math.round(capacityScore * 0.6 + cycleScore * 0.2 + ageScore * 0.2 - resistancePenalty),
  );
  const remainingDays = Math.max(0, Math.round((designDays * healthScore) / 100) - ageDays);
  const status = healthScore >= 80 ? 'normal' : healthScore >= 60 ? 'warning' : 'critical';

  return {
    installTime,
    designLifeYears,
    cycleCount,
    capacityRate,
    internalResistance,
    healthScore,
    remainingDays,
    status,
    predictTime: formatNow(now),
  };
}

const batteryMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  batteryCode: row.battery_code,
  batteryName: row.battery_name,
  installTime: row.install_time,
  designLifeYears: row.design_life_years === null ? null : Number(row.design_life_years),
  cycleCount: row.cycle_count,
  capacityRate: row.capacity_rate === null ? null : Number(row.capacity_rate),
  internalResistance:
    row.internal_resistance === null ? null : Number(row.internal_resistance),
  healthScore: row.health_score === null ? null : Number(row.health_score),
  remainingDays: row.remaining_days,
  predictTime: row.predict_time,
  status: row.status,
  updateTime: row.update_time,
});

const pointMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  datacenterCode: row.datacenter_code,
  pointCode: row.point_code,
  pointName: row.point_name,
  pointType: row.point_type,
  unit: row.unit,
  valueNum: row.value_num === null ? null : Number(row.value_num),
  valueText: row.value_text,
  collectTime: row.collect_time,
  status: row.status,
});

const powerMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  circuitCode: row.circuit_code,
  circuitName: row.circuit_name,
  parentCircuit: row.parent_circuit,
  voltage: row.voltage === null ? null : Number(row.voltage),
  currentValue: row.current_value === null ? null : Number(row.current_value),
  loadRate: row.load_rate === null ? null : Number(row.load_rate),
  batteryCount: row.battery_count,
  batteryHealth: row.battery_health === null ? null : Number(row.battery_health),
  inspectTime: row.inspect_time,
  status: row.status,
});

function createDonghuanRouter() {
  const router = express.Router();

  router.get(
    '/donghuan/points',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['p.deleted = 0'];
      const params = [];
      if (req.query.pointType) {
        where.push('p.point_type = ?');
        params.push(req.query.pointType);
      }
      if (req.query.assetId) {
        where.push('p.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('p.status = ?');
        params.push(Number(req.query.status) === 0 ? 0 : 1);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(p.point_name LIKE ? OR p.point_code LIKE ? OR p.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN p.status = 0 THEN 1 ELSE 0 END) AS abnormal
           FROM ops_donghuan_point p
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT p.*, r.asset_name, r.datacenter_code
           FROM ops_donghuan_point p
           LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY p.status ASC, p.collect_time DESC, p.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(pointMapper),
          total: Number(countRows[0]?.total || 0),
          abnormal: Number(countRows[0]?.abnormal || 0),
          pointTypes: POINT_TYPES,
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/donghuan/power',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['p.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('p.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('p.status = ?');
        params.push(Number(req.query.status) === 0 ? 0 : 1);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(p.circuit_code LIKE ? OR p.circuit_name LIKE ? OR p.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN p.status = 0 THEN 1 ELSE 0 END) AS abnormal,
                MAX(p.load_rate) AS max_load_rate
           FROM ops_donghuan_power p
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT p.*, r.asset_name
           FROM ops_donghuan_power p
           LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY p.status ASC, p.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(powerMapper),
          total: Number(countRows[0]?.total || 0),
          abnormal: Number(countRows[0]?.abnormal || 0),
          maxLoadRate:
            countRows[0]?.max_load_rate === null
              ? null
              : Number(countRows[0].max_load_rate),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // ==================== 电池健康与寿命预测（P2） ====================
  router.get(
    '/donghuan/batteries',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['b.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('b.asset_id = ?');
        params.push(String(req.query.assetId).trim());
      }
      if (req.query.status) {
        const status = String(req.query.status).trim();
        ensure(BATTERY_STATUS.includes(status), 'status 仅支持 normal/warning/critical');
        where.push('b.status = ?');
        params.push(status);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(b.battery_code LIKE ? OR b.battery_name LIKE ? OR b.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const summary = await query(
        `SELECT b.status, COUNT(*) AS cnt FROM ops_donghuan_battery b WHERE ${clause} GROUP BY b.status`,
        params,
      );
      const rows = await query(
        `SELECT b.*, r.asset_name
           FROM ops_donghuan_battery b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(b.status, 'critical', 'warning', 'normal'), b.remaining_days ASC, b.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      const counts = summary.reduce(
        (acc, row) => ({ ...acc, [row.status]: Number(row.cnt) }),
        { normal: 0, warning: 0, critical: 0 },
      );
      success(
        res,
        {
          list: rows.map(batteryMapper),
          total: counts.normal + counts.warning + counts.critical,
          summary: counts,
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/donghuan/batteries',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const assetId = String(body.assetId || '').trim();
      const batteryCode = String(body.batteryCode || '').trim();
      ensure(assetId, 'assetId 必填');
      ensure(/^[A-Za-z0-9_-]{2,64}$/.test(batteryCode), 'batteryCode 需 2~64 位字母数字下划线中划线');

      const predicted = predictBattery(body);
      const now = formatNow();
      await query(
        `INSERT INTO ops_donghuan_battery
           (asset_id, battery_code, battery_name, install_time, design_life_years, cycle_count,
            capacity_rate, internal_resistance, health_score, remaining_days, predict_time, status,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON DUPLICATE KEY UPDATE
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
           update_time = VALUES(update_time),
           update_by = VALUES(update_by),
           deleted = 0`,
        [
          assetId,
          batteryCode,
          body.batteryName || null,
          predicted.installTime,
          predicted.designLifeYears,
          predicted.cycleCount,
          predicted.capacityRate,
          predicted.internalResistance,
          predicted.healthScore,
          predicted.remainingDays,
          predicted.predictTime,
          predicted.status,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query(
        `SELECT b.*, r.asset_name FROM ops_donghuan_battery b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE b.asset_id = ? AND b.battery_code = ? AND b.deleted = 0`,
        [assetId, batteryCode],
      );
      res.status(201).json({ success: true, data: batteryMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.put(
    '/donghuan/batteries/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_donghuan_battery WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '电池记录不存在');
      const current = rows[0];
      const body = req.body || {};
      const merged = {
        installTime: body.installTime !== undefined ? body.installTime : current.install_time,
        designLifeYears:
          body.designLifeYears !== undefined
            ? body.designLifeYears
            : Number(current.design_life_years || 5),
        cycleCount: body.cycleCount !== undefined ? body.cycleCount : current.cycle_count,
        capacityRate:
          body.capacityRate !== undefined
            ? body.capacityRate
            : current.capacity_rate === null
              ? 100
              : Number(current.capacity_rate),
        internalResistance:
          body.internalResistance !== undefined
            ? body.internalResistance
            : current.internal_resistance,
      };
      const predicted = predictBattery(merged);
      const { sets, params } = buildUpdateSets(body, {
        batteryName: 'battery_name',
      });
      sets.push(
        'install_time = ?',
        'design_life_years = ?',
        'cycle_count = ?',
        'capacity_rate = ?',
        'internal_resistance = ?',
        'health_score = ?',
        'remaining_days = ?',
        'predict_time = ?',
        'status = ?',
        'update_time = ?',
        'update_by = ?',
      );
      params.push(
        predicted.installTime,
        predicted.designLifeYears,
        predicted.cycleCount,
        predicted.capacityRate,
        predicted.internalResistance,
        predicted.healthScore,
        predicted.remainingDays,
        predicted.predictTime,
        predicted.status,
        formatNow(),
        req.ctx.operator,
      );
      await query(`UPDATE ops_donghuan_battery SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query(
        `SELECT b.*, r.asset_name FROM ops_donghuan_battery b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE b.id = ?`,
        [id],
      );
      success(res, batteryMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/donghuan/batteries/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_donghuan_battery WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '电池记录不存在');
      await query(
        'UPDATE ops_donghuan_battery SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  // ==================== PUE 汇总（口径统一为 power-pue 引擎） ====================
  router.get(
    '/donghuan/pue',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const data = await computePueByDatacenter({
        assetId: req.query.assetId ? String(req.query.assetId).trim() : undefined,
        datacenterCode: req.query.datacenterCode
          ? String(req.query.datacenterCode).trim()
          : undefined,
      });
      success(
        res,
        {
          list: data.list,
          overall: data.overall,
          note: data.note,
          points: data.points,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createDonghuanRouter };
