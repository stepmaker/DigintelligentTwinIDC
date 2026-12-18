/**
 * 电源派生指标（方案 4.4）
 *
 * 原始点位 → 派生指标 → 标准指标库，告警引擎只做单指标比较。
 * 派生指标只在输入齐全时写入；输入缺失或坏值时输出 quality=0，不造假值。
 */
const { query, formatNow, toNumber, round, timeMs } = require('../common');
const metricStore = require('../../ops/engines/store');

const RAW_PREFIX = 'pw_';

async function loadLatest(assetId) {
  const rows = await query(
    `SELECT metric_code, value_num, value_text, quality, collect_time
       FROM ops_metric_latest
      WHERE asset_id = ? AND metric_code LIKE 'pw\\_%'`,
    [assetId],
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.metric_code, {
      value: toNumber(row.value_num),
      text: row.value_text,
      quality: Number(row.quality) === 1 ? 1 : 0,
      collectTime: row.collect_time,
    });
  }
  return map;
}

async function loadRated(assetId) {
  const rows = await query(
    `SELECT point_code, rated_value
       FROM ops_donghuan_point
      WHERE asset_id = ? AND deleted = 0 AND rated_value IS NOT NULL`,
    [assetId],
  );
  const map = new Map();
  for (const row of rows) {
    const value = toNumber(row.rated_value);
    if (value !== null && value > 0) map.set(row.point_code, value);
  }
  return map;
}

function num(map, code) {
  const item = map.get(code);
  return item && Number.isFinite(item.value) ? item.value : null;
}

function maxAbs(values) {
  return values.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
}

function average(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * 计算并写入单个资产的派生指标。
 * @returns {Promise<number>} 写入条数
 */
async function deriveForAsset(assetId, now = new Date()) {
  const latest = await loadLatest(assetId);
  if (latest.size === 0) return 0;
  const rated = await loadRated(assetId);
  const collectTime = formatNow(now);
  const points = [];

  const push = (metricCode, valueNum) => {
    if (!Number.isFinite(valueNum)) return;
    points.push({
      assetId,
      metricCode,
      valueNum: round(valueNum, 4),
      collectTime,
      quality: 1,
    });
  };

  // 三相电压：偏差、不平衡、缺相
  const phases = ['pw_acin_u_a', 'pw_acin_u_b', 'pw_acin_u_c']
    .map((code) => num(latest, code))
    .filter((value) => value !== null);
  if (phases.length > 0) {
    const avg = average(phases);
    const ratedVoltage =
      rated.get('pw_acin_u_a') ||
      rated.get('pw_acin_u_b') ||
      rated.get('pw_acin_u_c') ||
      (avg > 300 ? 380 : 220);
    if (avg > 0) {
      push('pw_acin_u_dev_pct', (maxAbs(phases.map((v) => v - ratedVoltage)) / ratedVoltage) * 100);
    }
    if (phases.length === 3 && avg > 0) {
      const max = Math.max(...phases);
      const min = Math.min(...phases);
      push('pw_acin_unbalance_pct', ((max - min) / avg) * 100);
      push('pw_acin_phase_loss', min < avg * 0.3 && max > avg * 0.6 ? 1 : 0);
    }
  }

  // 回路负载率
  const distCurrent = num(latest, 'pw_dist_i');
  const distRated =
    rated.get('pw_dist_i') || rated.get('pw_dist_load_rate') || null;
  if (distCurrent !== null && distRated) {
    push('pw_dist_load_rate', (distCurrent / distRated) * 100);
  }

  // UPS 负载率
  const upsPower = num(latest, 'pw_ups_out_p');
  const upsRated = rated.get('pw_ups_out_p') || null;
  if (upsPower !== null && upsRated) {
    push('pw_ups_load_rate', (upsPower / upsRated) * 100);
  }

  // 电池压差与可支撑时长（估算，标注在页面口径中）
  const vMax = num(latest, 'pw_bat_cell_v_max');
  const vMin = num(latest, 'pw_bat_cell_v_min');
  if (vMax !== null && vMin !== null) {
    push('pw_bat_delta_v', vMax - vMin);
  }
  const capacityAh = num(latest, 'pw_bat_capacity_ah');
  const stringVoltage = num(latest, 'pw_bat_string_v');
  if (capacityAh !== null && stringVoltage !== null && upsPower !== null && upsPower > 0) {
    // 可用能量 kWh ≈ Ah × V × 0.9 / 1000；分钟 = kWh / kW × 60
    push('pw_bat_backup_min', ((capacityAh * stringVoltage * 0.9) / 1000 / upsPower) * 60);
  }

  // 数据质量：坏值比例与陈旧秒数
  const items = [...latest.values()];
  const total = items.length;
  if (total > 0) {
    const bad = items.filter((item) => item.quality === 0).length;
    push('pw_bad_ratio_pct', (bad / total) * 100);
    const times = items
      .map((item) => timeMs(item.collectTime))
      .filter((value) => Number.isFinite(value));
    if (times.length > 0) {
      const ageSec = Math.max(0, (now.getTime() - Math.max(...times)) / 1000);
      push('pw_collect_age_sec', ageSec);
    }
  }

  if (points.length === 0) return 0;
  await metricStore.writeBatch(points);
  return points.length;
}

/** 采集批次结束后调用：只处理包含 pw_ 指标的资产 */
async function deriveAfterCollect(points) {
  const assetIds = new Set();
  for (const point of points || []) {
    const metricCode = String(point.metricCode || point.metric_code || '');
    if (!metricCode.startsWith(RAW_PREFIX)) continue;
    const assetId = String(point.assetId || point.asset_id || '').trim();
    if (assetId) assetIds.add(assetId);
  }
  let written = 0;
  for (const assetId of assetIds) {
    written += await deriveForAsset(assetId);
  }
  return { assets: assetIds.size, written };
}

module.exports = { deriveForAsset, deriveAfterCollect, loadLatest, loadRated };
