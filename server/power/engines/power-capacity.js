/**
 * 电源容量裕度（方案 7.3）
 *
 * 逐级计算：支路/PDU → 列头柜 → UPS → 进线。
 * 额定值缺失时返回 unconfigured，不估算冒充。
 */
const { query, toNumber, round } = require('../common');
const { getPowerConfig } = require('../config');

async function descendantAssetIds(rootId) {
  const rows = await query(
    `WITH RECURSIVE down AS (
       SELECT dst_id AS asset_id, 1 AS depth
         FROM ops_topology_rel
        WHERE deleted = 0 AND rel_type = 'power_feed' AND src_id = ?
       UNION ALL
       SELECT r.dst_id, d.depth + 1
         FROM ops_topology_rel r
         JOIN down d ON r.src_id = d.asset_id
        WHERE r.deleted = 0 AND r.rel_type = 'power_feed' AND d.depth < 20
     )
     SELECT DISTINCT asset_id FROM down`,
    [String(rootId)],
  );
  return rows.map((row) => row.asset_id);
}

function levelOf(loadRate, configured) {
  if (!configured || loadRate === null) return 'unconfigured';
  if (loadRate < 60) return 'ample';
  if (loadRate < 80) return 'attention';
  if (loadRate <= 90) return 'warning';
  return 'critical';
}

async function listCapacity({ nodeId, assetIds } = {}) {
  let filter = '';
  let params = [];
  if (nodeId) {
    const ids = await descendantAssetIds(nodeId);
    ids.push(String(nodeId));
    const unique = [...new Set(ids)];
    filter = ` AND p.asset_id IN (${unique.map(() => '?').join(', ')})`;
    params = unique;
  } else if (Array.isArray(assetIds)) {
    if (assetIds.length === 0) {
      filter = ' AND 1 = 0';
    } else {
      filter = ` AND p.asset_id IN (${assetIds.map(() => '?').join(', ')})`;
      params = assetIds.map(String);
    }
  }

  const rows = await query(
    `SELECT p.asset_id, p.circuit_code, p.circuit_name, p.circuit_type,
            p.rated_current, p.rated_power, p.voltage, p.current_value, p.load_rate,
            p.inspect_time, r.asset_name, r.cabinet_code
       FROM ops_donghuan_power p
       LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
      WHERE p.deleted = 0${filter}
      ORDER BY p.load_rate DESC, p.id DESC`,
    params,
  );

  const { safetyFactor } = getPowerConfig();
  const list = rows.map((row) => {
    const ratedCurrent = toNumber(row.rated_current);
    const ratedPower = toNumber(row.rated_power);
    const current = toNumber(row.current_value);
    const voltage = toNumber(row.voltage);
    const loadRate =
      ratedCurrent && current !== null
        ? (current / ratedCurrent) * 100
        : toNumber(row.load_rate);
    const configured = Boolean(ratedCurrent || ratedPower);
    const marginPct =
      loadRate === null ? null : round(safetyFactor * 100 - loadRate, 2);

    // ratedValue 与 currentValue 必须同单位：优先电流(A)，否则功率(kW)。
    let unit = null;
    let ratedValue = null;
    let currentValue = null;
    if (ratedCurrent) {
      unit = 'A';
      ratedValue = ratedCurrent;
      currentValue = current;
    } else if (ratedPower) {
      unit = 'kW';
      ratedValue = ratedPower;
      currentValue =
        current !== null && voltage
          ? round((current * voltage) / 1000, 2)
          : null;
    }

    return {
      nodeId: row.asset_id,
      nodeName: row.asset_name || row.asset_id,
      nodeType: row.circuit_type || 'dist',
      circuitCode: row.circuit_code,
      circuitName: row.circuit_name,
      unit,
      ratedValue,
      currentValue,
      loadRate: round(loadRate, 2),
      marginPct,
      level: levelOf(loadRate, configured),
      status: configured ? 'ok' : 'unconfigured',
    };
  });

  const summary = {
    total: list.length,
    ample: 0,
    attention: 0,
    warning: 0,
    critical: 0,
    unconfigured: 0,
  };
  for (const item of list) summary[item.level] += 1;

  const sampleTime =
    rows
      .map((row) => row.inspect_time)
      .filter(Boolean)
      .sort()
      .pop() || null;

  return { list, summary, sampleTime };
}

module.exports = { listCapacity, descendantAssetIds, levelOf };
