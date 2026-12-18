/**
 * 回路、测点与电源事件接口
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { ensure, paging, normalizeKeyword } = require('../../ops/common/utils');
const {
  query,
  toNumber,
  round,
  qualityOf,
  dateTimeText,
  POWER_READ,
} = require('../common');

const router = express.Router();

/**
 * 存量测点命名未统一带 circuit_code 前缀（如 UPS_INPUT_V），
 * 因此按 asset_id + point_type 取该资产最新值，不再做前缀匹配。
 * 功率优先取 meter_role='total' 的计量点，避免总表与分路重复累加。
 */
const CIRCUIT_SELECT = `
  SELECT p.*, r.asset_name, r.cabinet_code, r.datacenter_code,
         (SELECT MAX(pt.value_num)
            FROM ops_donghuan_point pt
           WHERE pt.asset_id = p.asset_id AND pt.deleted = 0
             AND pt.point_type = 'voltage') AS voltage_latest,
         (SELECT MAX(pt.value_num)
            FROM ops_donghuan_point pt
           WHERE pt.asset_id = p.asset_id AND pt.deleted = 0
             AND pt.point_type = 'current') AS current_latest,
         (SELECT COALESCE(
                   (SELECT SUM(pt.value_num)
                      FROM ops_donghuan_point pt
                     WHERE pt.asset_id = p.asset_id AND pt.deleted = 0
                       AND pt.point_type = 'power' AND pt.meter_role = 'total'),
                   (SELECT SUM(pt.value_num)
                      FROM ops_donghuan_point pt
                     WHERE pt.asset_id = p.asset_id AND pt.deleted = 0
                       AND pt.point_type = 'power')
                 )) AS power_latest,
         (SELECT MAX(pt.collect_time)
            FROM ops_donghuan_point pt
           WHERE pt.asset_id = p.asset_id AND pt.deleted = 0) AS point_time
    FROM ops_donghuan_power p
    LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
`;

function buildFilter(req) {
  const clauses = ['p.deleted = 0'];
  const params = [];
  if (req.query.circuitType) {
    clauses.push('p.circuit_type = ?');
    params.push(String(req.query.circuitType));
  }
  if (req.query.assetId) {
    clauses.push('p.asset_id = ?');
    params.push(String(req.query.assetId));
  }
  if (req.query.status !== undefined && req.query.status !== '') {
    clauses.push('p.status = ?');
    params.push(Number(req.query.status));
  }
  const keyword = normalizeKeyword(req.query.keyword);
  if (keyword) {
    clauses.push('(p.circuit_code LIKE ? OR p.circuit_name LIKE ? OR r.asset_name LIKE ?)');
    params.push(keyword, keyword, keyword);
  }
  return { where: clauses.join(' AND '), params };
}

function mapCircuit(row) {
  const ratedCurrent = toNumber(row.rated_current);
  const currentValue = toNumber(row.current_latest) ?? toNumber(row.current_value);
  const voltage = toNumber(row.voltage_latest) ?? toNumber(row.voltage);
  const powerKw =
    toNumber(row.power_latest) ??
    (currentValue !== null && voltage !== null
      ? (currentValue * voltage) / 1000
      : null);
  const loadRate =
    ratedCurrent && currentValue !== null
      ? (currentValue / ratedCurrent) * 100
      : toNumber(row.load_rate);
  return {
    id: row.id,
    assetId: row.asset_id,
    assetName: row.asset_name || null,
    circuitCode: row.circuit_code,
    circuitName: row.circuit_name,
    circuitType: row.circuit_type || 'dist',
    parentAssetId: row.parent_asset_id,
    parentCircuit: row.parent_circuit,
    redundancyGroup: row.redundancy_group,
    phase: row.phase,
    locationCabinet: row.location_cabinet || row.cabinet_code || null,
    ratedCurrent,
    ratedPower: toNumber(row.rated_power),
    voltage: round(voltage, 2),
    currentValue: round(currentValue, 2),
    powerKw: round(powerKw, 2),
    loadRate: round(loadRate, 2),
    status: Number(row.status) === 0 ? 0 : 1,
    sampleTime: dateTimeText(row.point_time || row.inspect_time),
  };
}

function mapPoint(row) {
  return {
    pointCode: row.point_code,
    pointName: row.point_name,
    pointType: row.point_type,
    unit: row.unit,
    valueNum: toNumber(row.value_num),
    valueText: row.value_text,
    quality: qualityOf(row.quality ?? (Number(row.status) === 0 ? 0 : 1)),
    meterRole: row.meter_role || null,
    loadClass: row.load_class || null,
    collectTime: dateTimeText(row.collect_time),
  };
}

function mapEvent(row) {
  return {
    id: row.id,
    eventNo: row.event_no,
    assetId: row.asset_id,
    circuitCode: row.circuit_code,
    pointCode: row.point_code,
    eventType: row.event_type,
    eventLevel: row.event_level,
    beforeValue: row.before_value,
    afterValue: row.after_value,
    eventTime: dateTimeText(row.event_time),
    recvTime: dateTimeText(row.recv_time),
    source: row.source,
    content: row.content,
  };
}

async function getCircuitRow(id) {
  const rows = await query(`${CIRCUIT_SELECT} WHERE p.deleted = 0 AND p.id = ?`, [id]);
  ensure(rows.length > 0, '回路不存在', { id });
  return rows[0];
}

router.get(
  '/circuits',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const { where, params } = buildFilter(req);
    const { page, pageSize, offset } = paging(req, 20);

    const [rows, summaryRows] = await Promise.all([
      query(
        `${CIRCUIT_SELECT} WHERE ${where} ORDER BY p.id ASC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(
        `SELECT COUNT(*) AS total,
                SUM(p.status = 0) AS abnormal,
                MAX(CASE
                      WHEN p.rated_current > 0 AND p.current_value IS NOT NULL
                        THEN p.current_value / p.rated_current * 100
                      ELSE p.load_rate
                    END) AS max_load_rate
           FROM ops_donghuan_power p
           LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
          WHERE ${where}`,
        params,
      ),
    ]);

    success(
      res,
      {
        list: rows.map(mapCircuit),
        total: Number(summaryRows[0]?.total || 0),
        page,
        pageSize,
        abnormal: Number(summaryRows[0]?.abnormal || 0),
        maxLoadRate: round(summaryRows[0]?.max_load_rate, 2),
      },
      req,
    );
  }),
);

router.get(
  '/circuits/:id',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    const row = await getCircuitRow(Number(req.params.id));
    success(res, mapCircuit(row), req);
  }),
);

router.get(
  '/circuits/:id/points',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    const circuit = await getCircuitRow(Number(req.params.id));
    const clauses = ['p.asset_id = ?', 'p.deleted = 0'];
    const params = [circuit.asset_id];
    if (req.query.pointType) {
      clauses.push('p.point_type = ?');
      params.push(String(req.query.pointType));
    }
    const rows = await query(
      `SELECT p.point_code, p.point_name, p.point_type, p.unit, p.status,
              p.meter_role, p.load_class,
              m.value_num, m.value_text, m.quality, m.collect_time
         FROM ops_donghuan_point p
         LEFT JOIN ops_metric_latest m
           ON m.asset_id = p.asset_id AND m.metric_code = p.point_code
        WHERE ${clauses.join(' AND ')}
        ORDER BY p.point_type ASC, p.point_code ASC`,
      params,
    );
    success(
      res,
      {
        circuitId: circuit.id,
        list: rows.map(mapPoint),
        sampleTime:
          rows
            .map((row) => row.collect_time)
            .filter(Boolean)
            .sort()
            .pop() || null,
      },
      req,
    );
  }),
);

router.get(
  '/circuits/:id/events',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    const circuit = await getCircuitRow(Number(req.params.id));
    const { page, pageSize, offset } = paging(req, 20);
    const clauses = ['deleted = 0', 'asset_id = ?', 'circuit_code = ?'];
    const params = [circuit.asset_id, circuit.circuit_code];

    if (req.query.eventType) {
      clauses.push('event_type = ?');
      params.push(String(req.query.eventType));
    }
    if (req.query.from) {
      ensure(/^\d{4}-\d{2}-\d{2}/.test(String(req.query.from)), 'from 时间格式非法');
      clauses.push('event_time >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      ensure(/^\d{4}-\d{2}-\d{2}/.test(String(req.query.to)), 'to 时间格式非法');
      clauses.push('event_time <= ?');
      params.push(String(req.query.to));
    }
    const where = clauses.join(' AND ');

    const [rows, countRows] = await Promise.all([
      query(
        `SELECT * FROM ops_power_event
          WHERE ${where}
          ORDER BY event_time DESC, id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(`SELECT COUNT(*) AS total FROM ops_power_event WHERE ${where}`, params),
    ]);

    success(
      res,
      {
        list: rows.map(mapEvent),
        total: Number(countRows[0]?.total || 0),
        page,
        pageSize,
      },
      req,
    );
  }),
);

router.get(
  '/events',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const clauses = ['e.deleted = 0'];
    const params = [];
    if (req.query.assetId) {
      clauses.push('e.asset_id = ?');
      params.push(String(req.query.assetId));
    }
    if (req.query.circuitCode) {
      clauses.push('e.circuit_code = ?');
      params.push(String(req.query.circuitCode));
    }
    if (req.query.eventType) {
      clauses.push('e.event_type = ?');
      params.push(String(req.query.eventType));
    }
    if (req.query.eventLevel) {
      clauses.push('e.event_level = ?');
      params.push(String(req.query.eventLevel));
    }
    if (req.query.from) {
      ensure(/^\d{4}-\d{2}-\d{2}/.test(String(req.query.from)), 'from 时间格式非法');
      clauses.push('e.event_time >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      ensure(/^\d{4}-\d{2}-\d{2}/.test(String(req.query.to)), 'to 时间格式非法');
      clauses.push('e.event_time <= ?');
      params.push(String(req.query.to));
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      clauses.push('(e.content LIKE ? OR e.asset_id LIKE ? OR e.circuit_code LIKE ?)');
      params.push(keyword, keyword, keyword);
    }
    const where = clauses.join(' AND ');

    const [rows, countRows] = await Promise.all([
      query(
        `SELECT e.*, r.asset_name
           FROM ops_power_event e
           LEFT JOIN ops_asset_ref r ON r.asset_id = e.asset_id AND r.deleted = 0
          WHERE ${where}
          ORDER BY e.event_time DESC, e.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(`SELECT COUNT(*) AS total FROM ops_power_event e WHERE ${where}`, params),
    ]);

    success(
      res,
      {
        list: rows.map((row) => ({ ...mapEvent(row), assetName: row.asset_name || null })),
        total: Number(countRows[0]?.total || 0),
        page,
        pageSize,
      },
      req,
    );
  }),
);

module.exports = { router };
