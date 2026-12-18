/**
 * PUE 计算引擎（方案 7.4）
 *
 * 口径：
 *   P_it    = Σ value_num（point_type='power' 且 load_class='it'）
 *   P_total = 优先取 meter_role='total' 的计量点；其中优先 circuit_type='acinput'
 *             的进线总表，没有进线总表时取全部 total 计量点。
 *             完全没有 total 计量点时，取 load_class IN ('it','cooling','loss') 之和。
 *   PUE     = P_total / P_it；P_it<=0 或 P_total<=0 返回 null，不用 0 或默认值冒充。
 *
 * 同时返回计量点清单与分项汇总，便于页面追溯与核对（P0-5 / P2-3）。
 */
const { query, toNumber, round, dateTimeText, dateOnlyText } = require('../common');

const LOSS_CLASSES = ['it', 'cooling', 'loss'];
const BREAKDOWN_CLASSES = ['it', 'cooling', 'loss', 'other'];

function numOf(value) {
  return toNumber(value);
}

/** 选择用于 P_total 的总计量点：优先进线总表，其次任意 total */
function pickTotalPoints(points) {
  const totals = points.filter((point) => point.meterRole === 'total');
  if (totals.length === 0) return null;
  const acinput = totals.filter((point) => point.circuitType === 'acinput');
  return acinput.length > 0 ? acinput : totals;
}

function sampleTimeOf(points) {
  return (
    points
      .map((point) => point.collectTime)
      .filter(Boolean)
      .sort()
      .pop() || null
  );
}

/**
 * 纯函数：由测点清单汇总 PUE 口径。
 * @param {Array<{valueNum:number|null,meterRole?:string,loadClass?:string,circuitType?:string,sampleTime?:string,collectTime?:string}>} points
 */
function summarizePue(points) {
  const list = Array.isArray(points) ? points : [];
  const breakdown = { it: 0, cooling: 0, loss: 0, other: 0 };
  let itPowerKw = 0;

  for (const point of list) {
    const value = numOf(point.valueNum);
    if (value === null) continue;
    // 父级总表只参与 P_total，不再计入 load_class 分项，避免上下级重复累加
    if (point.meterRole === 'total') continue;
    const loadClass = point.loadClass || 'other';
    if (breakdown[loadClass] === undefined) breakdown.other += value;
    else breakdown[loadClass] += value;
    if (loadClass === 'it') itPowerKw += value;
  }

  const totalPoints = pickTotalPoints(list);
  let totalPowerKw = 0;
  let source = 'none';
  if (totalPoints) {
    totalPowerKw = totalPoints.reduce((sum, point) => sum + (numOf(point.valueNum) || 0), 0);
    source = 'total';
  } else {
    const lossPoints = list.filter((point) =>
      LOSS_CLASSES.includes(point.loadClass || 'other'),
    );
    if (lossPoints.length > 0) {
      totalPowerKw = lossPoints.reduce((sum, point) => sum + (numOf(point.valueNum) || 0), 0);
      source = 'sum';
    }
  }

  for (const key of BREAKDOWN_CLASSES) breakdown[key] = round(breakdown[key], 3);

  return {
    totalPowerKw: round(totalPowerKw, 3),
    itPowerKw: round(itPowerKw, 3),
    pue:
      totalPowerKw > 0 && itPowerKw > 0
        ? round(totalPowerKw / itPowerKw, 2)
        : null,
    source,
    totalPointCount: totalPoints ? totalPoints.length : 0,
    pointCount: list.length,
    breakdown,
    sampleTime: sampleTimeOf(list),
  };
}

function buildNote(summary, itSource, totalSource) {
  const parts = [];
  if (summary.source === 'total') {
    parts.push(`P_total 取 ${summary.totalPointCount} 个 total 计量点${totalSource ? `（${totalSource}）` : ''}`);
  } else if (summary.source === 'sum') {
    parts.push('P_total 无 total 计量点，按 load_class=it/cooling/loss 求和');
  } else {
    parts.push('缺少可用功率计量点，PUE 返回 null');
  }
  parts.push(
    `P_it=${summary.itPowerKw}kW${itSource ? `（${itSource}）` : '（load_class=it）'}`,
  );
  if (summary.pue === null) parts.push('PUE=--');
  return parts.join('；');
}

function assetScope(ids) {
  if (!Array.isArray(ids)) return { sql: '', params: [] };
  if (ids.length === 0) return { sql: ' AND 1 = 0', params: [] };
  return {
    sql: ` AND m.asset_id IN (${ids.map(() => '?').join(', ')})`,
    params: ids.map(String),
  };
}

async function loadPuePoints({ datacenterCode, assetId, assetIds } = {}) {
  const clauses = [
    "p.deleted = 0",
    "p.point_type = 'power'",
    "m.metric_code LIKE 'pw\\_%'",
  ];
  const params = [];
  if (assetId) {
    clauses.push('p.asset_id = ?');
    params.push(String(assetId));
  }
  if (datacenterCode) {
    clauses.push("COALESCE(r.datacenter_code, '未分组') = ?");
    params.push(String(datacenterCode));
  }
  const scope = assetScope(assetIds);
  const where = `${clauses.join(' AND ')}${scope.sql}`;

  const rows = await query(
    `SELECT p.asset_id, p.point_code, p.point_name, p.meter_role, p.load_class,
            pw.circuit_type, m.value_num, m.collect_time,
            COALESCE(r.datacenter_code, '未分组') AS datacenter_code
       FROM ops_metric_latest m
       JOIN ops_donghuan_point p
         ON p.asset_id = m.asset_id AND p.point_code = m.metric_code AND p.deleted = 0
       LEFT JOIN (
         SELECT asset_id,
                COALESCE(
                  MAX(CASE WHEN circuit_type = 'acinput' THEN 'acinput' END),
                  MAX(circuit_type)
                ) AS circuit_type
           FROM ops_donghuan_power
          WHERE deleted = 0
          GROUP BY asset_id
       ) pw ON pw.asset_id = p.asset_id
       LEFT JOIN ops_asset_ref r
         ON r.asset_id = p.asset_id AND r.deleted = 0
      WHERE ${where}
      ORDER BY p.asset_id ASC, p.point_code ASC`,
    [...params, ...scope.params],
  );

  return rows.map((row) => ({
    assetId: row.asset_id,
    pointCode: row.point_code,
    pointName: row.point_name,
    meterRole: row.meter_role || 'branch',
    loadClass: row.load_class || 'other',
    circuitType: row.circuit_type || null,
    valueNum: toNumber(row.value_num),
    collectTime: dateTimeText(row.collect_time),
    datacenterCode: row.datacenter_code,
  }));
}

/** 无显式口径时的指标兜底：仅使用编码明确的总表 / 机柜功率，不做名称猜测 */
async function loadMetricFallback({ datacenterCode, assetId, assetIds } = {}) {
  const clauses = [
    "m.metric_code IN ('pw_acin_p_total', 'pw_pdu_cabinet_power')",
  ];
  const params = [];
  if (assetId) {
    clauses.push('m.asset_id = ?');
    params.push(String(assetId));
  }
  if (datacenterCode) {
    clauses.push("COALESCE(r.datacenter_code, '未分组') = ?");
    params.push(String(datacenterCode));
  }
  const scope = assetScope(assetIds);
  const rows = await query(
    `SELECT COALESCE(r.datacenter_code, '未分组') AS datacenter_code,
            SUM(CASE WHEN m.metric_code = 'pw_acin_p_total' THEN m.value_num END) AS total_kw,
            SUM(CASE WHEN m.metric_code = 'pw_pdu_cabinet_power' THEN m.value_num END) AS it_kw,
            MAX(m.collect_time) AS sample_time
       FROM ops_metric_latest m
       LEFT JOIN ops_asset_ref r ON r.asset_id = m.asset_id AND r.deleted = 0
      WHERE ${clauses.join(' AND ')}${scope.sql}
      GROUP BY COALESCE(r.datacenter_code, '未分组')`,
    [...params, ...scope.params],
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.datacenter_code, {
      totalKw: toNumber(row.total_kw) || 0,
      itKw: toNumber(row.it_kw) || 0,
      sampleTime: dateTimeText(row.sample_time),
    });
  }
  return map;
}

function applyFallback(summary, fallback) {
  if (!fallback) return { summary, itSource: null, totalSource: null };
  let itSource = null;
  let totalSource = null;
  let itPowerKw = summary.itPowerKw;
  let totalPowerKw = summary.totalPowerKw;

  if (!(itPowerKw > 0) && fallback.itKw > 0) {
    itPowerKw = fallback.itKw;
    itSource = 'metric:pw_pdu_cabinet_power';
  }
  if (!(totalPowerKw > 0) && fallback.totalKw > 0) {
    totalPowerKw = fallback.totalKw;
    totalSource = 'metric:pw_acin_p_total';
  }
  if (itPowerKw !== summary.itPowerKw || totalPowerKw !== summary.totalPowerKw) {
    return {
      summary: {
        ...summary,
        itPowerKw: round(itPowerKw, 3),
        totalPowerKw: round(totalPowerKw, 3),
        pue:
          totalPowerKw > 0 && itPowerKw > 0
            ? round(totalPowerKw / itPowerKw, 2)
            : null,
        sampleTime: summary.sampleTime || fallback.sampleTime || null,
      },
      itSource,
      totalSource,
    };
  }
  return { summary, itSource, totalSource: null };
}

/** 汇总 PUE（全站或指定机房/资产） */
async function computePue(options = {}) {
  const [points, fallbackMap] = await Promise.all([
    loadPuePoints(options),
    loadMetricFallback(options),
  ]);
  const fallback = options.datacenterCode
    ? fallbackMap.get(options.datacenterCode) || null
    : mergeFallback(fallbackMap, undefined);
  const { summary, itSource, totalSource } = applyFallback(
    summarizePue(points),
    fallback,
  );
  return {
    ...summary,
    note: buildNote(summary, itSource, totalSource),
    points,
  };
}

/** 按机房分组汇总（动环 PUE 汇总接口保持原响应结构，并补充可追溯信息） */
async function computePueByDatacenter(options = {}) {
  const [points, fallbackMap] = await Promise.all([
    loadPuePoints(options),
    loadMetricFallback(options),
  ]);

  const groups = new Map();
  for (const point of points) {
    const code = point.datacenterCode || '未分组';
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(point);
  }
  if (groups.size === 0) {
    for (const code of fallbackMap.keys()) groups.set(code, []);
  }

  const list = [];
  for (const [code, groupPoints] of groups.entries()) {
    const fallback = fallbackMap.get(code) || null;
    const { summary } = applyFallback(summarizePue(groupPoints), fallback);
    list.push({
      datacenterCode: code,
      itPowerKw: summary.itPowerKw,
      totalPowerKw: summary.totalPowerKw,
      pue: summary.pue,
      pointCount: summary.pointCount,
      sampleTime: summary.sampleTime,
      breakdown: summary.breakdown,
      source: summary.source,
    });
  }
  list.sort((a, b) => a.datacenterCode.localeCompare(b.datacenterCode));

  const fallbackAll = mergeFallback(fallbackMap, options.datacenterCode);
  const applied = applyFallback(summarizePue(points), fallbackAll);

  return {
    list,
    overall: {
      itPowerKw: applied.summary.itPowerKw,
      totalPowerKw: applied.summary.totalPowerKw,
      pue: applied.summary.pue,
      pointCount: list.reduce((sum, item) => sum + item.pointCount, 0),
      breakdown: applied.summary.breakdown,
      sampleTime: applied.summary.sampleTime,
    },
    note: buildNote(applied.summary, applied.itSource, applied.totalSource),
    points,
  };
}

function mergeFallback(fallbackMap, datacenterCode) {
  if (datacenterCode) return fallbackMap.get(datacenterCode) || null;
  let totalKw = 0;
  let itKw = 0;
  let sampleTime = null;
  for (const item of fallbackMap.values()) {
    totalKw += item.totalKw || 0;
    itKw += item.itKw || 0;
    if (item.sampleTime && (!sampleTime || item.sampleTime > sampleTime)) {
      sampleTime = item.sampleTime;
    }
  }
  if (totalKw <= 0 && itKw <= 0) return null;
  return { totalKw, itKw, sampleTime };
}

/**
 * 纯函数：按日期汇总 PUE 趋势。
 * rows: [{ date, valueNum, meterRole, loadClass, circuitType }]
 */
function buildPueTrend(rows) {
  const byDate = new Map();
  for (const row of rows || []) {
    const date = dateOnlyText(row.date);
    if (!date) continue;
    const value = toNumber(row.valueNum);
    if (value === null) continue;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push({
      valueNum: value,
      meterRole: row.meterRole || 'branch',
      loadClass: row.loadClass || 'other',
      circuitType: row.circuitType || null,
    });
  }
  return [...byDate.entries()]
    .map(([date, points]) => {
      const summary = summarizePue(points);
      return {
        date,
        totalPowerKw: summary.totalPowerKw,
        itPowerKw: summary.itPowerKw,
        pue: summary.pue,
        source: summary.source,
        breakdown: summary.breakdown,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function computePueTrend({ from, to, assetId } = {}) {
  const start = from || `${dateOnlyText(new Date(Date.now() - 6 * 86400000))} 00:00:00`;
  const end = to || `${dateOnlyText(new Date())} 23:59:59`;

  const clauses = [
    'r.bucket_size = 300',
    'r.bucket_time >= ?',
    'r.bucket_time < ?',
    "r.metric_code LIKE 'pw\\_%'",
  ];
  const params = [start, end];
  if (assetId) {
    clauses.push('r.asset_id = ?');
    params.push(String(assetId));
  }

  const [rollupRows, pointRows] = await Promise.all([
    query(
      `SELECT DATE(r.bucket_time) AS date, r.asset_id, r.metric_code,
              AVG(r.avg_value) AS value_num
         FROM ops_metric_rollup r
        WHERE ${clauses.join(' AND ')}
        GROUP BY DATE(r.bucket_time), r.asset_id, r.metric_code
        ORDER BY date ASC`,
      params,
    ),
    query(
      `SELECT p.asset_id, p.point_code, p.meter_role, p.load_class,
              pw.circuit_type
         FROM ops_donghuan_point p
         LEFT JOIN (
           SELECT asset_id,
                  COALESCE(
                    MAX(CASE WHEN circuit_type = 'acinput' THEN 'acinput' END),
                    MAX(circuit_type)
                  ) AS circuit_type
             FROM ops_donghuan_power
            WHERE deleted = 0
            GROUP BY asset_id
         ) pw ON pw.asset_id = p.asset_id
        WHERE p.deleted = 0 AND p.point_type = 'power'`,
    ),
  ]);

  const metaByPoint = new Map();
  for (const row of pointRows) {
    metaByPoint.set(`${row.asset_id}|${row.point_code}`, row);
  }

  const trendRows = rollupRows.map((row) => {
    const meta = metaByPoint.get(`${row.asset_id}|${row.metric_code}`) || {};
    return {
      date: row.date,
      valueNum: row.value_num,
      meterRole: meta.meter_role,
      loadClass: meta.load_class,
      circuitType: meta.circuit_type,
    };
  });

  return { from: start, to: end, list: buildPueTrend(trendRows) };
}

module.exports = {
  computePue,
  computePueByDatacenter,
  computePueTrend,
  summarizePue,
  pickTotalPoints,
  buildPueTrend,
};
