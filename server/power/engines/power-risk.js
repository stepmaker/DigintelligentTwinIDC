/**
 * 电源风险聚合（P2-4）
 *
 * 把容量裕度与电池寿命预测整理成带证据的风险项：
 *   - 供 /diagnosis 展示与汇总；
 *   - 电池 SOH 预测写入 ops_part_failure_forecast，容量预测通过
 *     /diagnosis/capacity/forecast 落 ops_capacity_forecast；
 *   - 供 /decision 事件检测读取（S-05 容量 / S-06 部件）。
 */
const { query, round, formatNow, dateTimeText } = require('../common');
const { listCapacity } = require('./power-capacity');

const RISK_LEVELS = ['critical', 'warning'];
const BATTERY_THRESHOLD = 60;
const POWER_CAPACITY_METRICS = [
  { metricCode: 'pw_ups_load_rate', threshold: 90 },
  { metricCode: 'pw_dist_load_rate', threshold: 90 },
];

function batteryAdvice(remainingDays) {
  if (remainingDays === null || remainingDays === undefined) {
    return '样本不足，先补充投运日期/循环次数/容量保持率/内阻';
  }
  if (remainingDays < 90) return `剩余 ${remainingDays} 天，纳入 3 个月内更换计划`;
  if (remainingDays < 180) return `剩余 ${remainingDays} 天，安排核容试验并持续观察压差`;
  return `剩余 ${remainingDays} 天，按季度巡检`;
}

function capacityEvidence(item) {
  return [
    {
      type: 'metric',
      ref: item.circuitCode || item.nodeId,
      value: item.loadRate,
      summary: `负载率 ${item.loadRate ?? '--'}%，裕度 ${item.marginPct ?? '--'}%，额定 ${item.ratedValue ?? '--'}${item.unit || ''}`,
      payload: {
        nodeId: item.nodeId,
        nodeType: item.nodeType,
        ratedValue: item.ratedValue,
        currentValue: item.currentValue,
        loadRate: item.loadRate,
        marginPct: item.marginPct,
      },
    },
    {
      type: 'event',
      ref: item.circuitCode || item.nodeId,
      summary: `容量等级 ${item.level}，采样时间 ${item.status || '--'}`,
    },
  ];
}

function batteryEvidence(row) {
  return [
    {
      type: 'metric',
      ref: 'battery_soh',
      value: row.healthScore,
      summary: `SOH ${row.healthScore ?? '--'}%（阈值 ${BATTERY_THRESHOLD}%），剩余 ${row.remainingDays ?? '--'} 天`,
      payload: {
        batteryCode: row.batteryCode,
        healthScore: row.healthScore,
        remainingDays: row.remainingDays,
        cycleCount: row.cycleCount,
        capacityRate: row.capacityRate,
        internalResistance: row.internalResistance,
        sohVersion: row.sohVersion,
      },
    },
    {
      type: 'event',
      ref: 'battery_life_prediction',
      summary: row.status === 'insufficient' ? '样本不足，未做寿命预测' : batteryAdvice(row.remainingDays),
    },
  ];
}

async function loadBatteryRows(datacenterCode) {
  const where = ['b.deleted = 0'];
  const params = [];
  if (datacenterCode) {
    where.push('r.datacenter_code = ?');
    params.push(String(datacenterCode));
  }
  const rows = await query(
    `SELECT b.*, r.asset_name
       FROM ops_donghuan_battery b
       LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
      WHERE ${where.join(' AND ')}
      ORDER BY FIELD(b.status, 'critical', 'warning', 'insufficient', 'normal'),
               b.remaining_days ASC, b.id ASC`,
    params,
  );
  return rows.map((row) => ({
    id: row.id,
    assetId: row.asset_id,
    assetName: row.asset_name || null,
    batteryCode: row.battery_code,
    batteryName: row.battery_name,
    installTime: row.install_time ? String(row.install_time).slice(0, 10) : null,
    designLifeYears: row.design_life_years === null ? null : Number(row.design_life_years),
    cycleCount: row.cycle_count === null ? null : Number(row.cycle_count),
    capacityRate: row.capacity_rate === null ? null : Number(row.capacity_rate),
    internalResistance:
      row.internal_resistance === null ? null : Number(row.internal_resistance),
    healthScore: row.health_score === null ? null : Number(row.health_score),
    remainingDays: row.remaining_days === null ? null : Number(row.remaining_days),
    sohVersion: row.soh_version || null,
    status: row.status,
    advice: batteryAdvice(row.remaining_days === null ? null : Number(row.remaining_days)),
  }));
}

/** 汇总容量裕度与电池寿命风险（只读，含证据） */
async function collectPowerRisks({ datacenterCode } = {}) {
  let assetIds;
  if (datacenterCode) {
    const rows = await query(
      `SELECT asset_id FROM ops_asset_ref WHERE deleted = 0 AND datacenter_code = ?`,
      [String(datacenterCode)],
    );
    assetIds = rows.map((row) => row.asset_id);
  }
  const [capacity, batteries] = await Promise.all([
    listCapacity({ assetIds }),
    loadBatteryRows(datacenterCode),
  ]);

  const capacityList = (capacity.list || [])
    .filter((item) => RISK_LEVELS.includes(item.level))
    .map((item) => ({
      nodeId: item.nodeId,
      nodeName: item.nodeName,
      nodeType: item.nodeType,
      circuitCode: item.circuitCode || null,
      circuitName: item.circuitName || null,
      unit: item.unit || null,
      ratedValue: item.ratedValue,
      currentValue: item.currentValue,
      loadRate: item.loadRate,
      marginPct: item.marginPct,
      level: item.level,
      status: item.status,
      evidence: capacityEvidence(item),
    }))
    .sort((a, b) => (a.marginPct ?? 999) - (b.marginPct ?? 999));

  const batteryList = batteries
    .filter((item) => ['critical', 'warning', 'insufficient'].includes(item.status))
    .map((item) => ({ ...item, evidence: batteryEvidence(item) }));

  const capacitySummary = {
    total: capacity.summary?.total ?? capacityList.length,
    critical: capacity.summary?.critical ?? 0,
    warning: capacity.summary?.warning ?? 0,
    unconfigured: capacity.summary?.unconfigured ?? 0,
    riskCount: capacityList.length,
  };
  const batterySummary = {
    total: batteries.length,
    critical: batteries.filter((item) => item.status === 'critical').length,
    warning: batteries.filter((item) => item.status === 'warning').length,
    insufficient: batteries.filter((item) => item.status === 'insufficient').length,
    riskCount: batteryList.length,
  };

  return {
    generatedAt: formatNow(),
    sampleTime: capacity.sampleTime || null,
    capacity: { summary: capacitySummary, list: capacityList },
    battery: { summary: batterySummary, list: batteryList },
  };
}

/** 电池 SOH 预测落 ops_part_failure_forecast，供 /diagnosis/part-failure 与决策事件使用 */
async function syncBatteryRisks({ operator = 'system' } = {}) {
  const batteries = await loadBatteryRows();
  let synced = 0;
  const now = formatNow();
  for (const row of batteries) {
    const health = row.healthScore;
    const riskScore =
      health === null ? 0 : Math.min(1, Math.max(0, round((100 - health) / 100, 3)));
    const forecastNo = `PW-BAT-${row.assetId}-${row.batteryCode}`.slice(0, 48);
    await query(
      `INSERT INTO ops_part_failure_forecast
         (forecast_no, asset_id, part_type, metric_code, sample_count, current_value,
          threshold_value, direction, slope, risk_score, eta_days, status, evidence_json,
          computed_at, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, 'battery', 'battery_soh', ?, ?, ?, 'down', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         sample_count = VALUES(sample_count), current_value = VALUES(current_value),
         threshold_value = VALUES(threshold_value), risk_score = VALUES(risk_score),
         eta_days = VALUES(eta_days), status = VALUES(status),
         evidence_json = VALUES(evidence_json), computed_at = VALUES(computed_at),
         update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0`,
      [
        forecastNo,
        row.assetId,
        row.healthScore === null ? 0 : 1,
        row.healthScore,
        BATTERY_THRESHOLD,
        riskScore,
        row.remainingDays,
        row.status,
        JSON.stringify({ batteryCode: row.batteryCode, evidence: batteryEvidence(row) }),
        now,
        now,
        now,
        operator,
        operator,
      ],
    );
    synced += 1;
  }
  return { total: batteries.length, synced, computedAt: now };
}

/** 供 /decision 事件检测读取近期已落库的电源风险预测 */
async function listPersistedRisks({ sinceHours = 24 } = {}) {
  const since = formatNow(new Date(Date.now() - sinceHours * 3600 * 1000));
  const [capacityRows, partRows] = await Promise.all([
    query(
      `SELECT forecast_no, asset_id, metric_code, current_value, threshold_value,
              days_to_cross, confidence, algorithm, status, computed_at
         FROM ops_capacity_forecast
        WHERE deleted = 0 AND metric_code LIKE 'pw\\_%'
          AND days_to_cross IS NOT NULL AND days_to_cross <= 30
          AND computed_at >= ?
        ORDER BY days_to_cross ASC LIMIT 200`,
      [since],
    ),
    query(
      `SELECT forecast_no, asset_id, part_type, metric_code, current_value,
              threshold_value, eta_days, status, computed_at
         FROM ops_part_failure_forecast
        WHERE deleted = 0 AND part_type = 'battery'
          AND status IN ('warning', 'critical')
          AND computed_at >= ?
        ORDER BY eta_days ASC, risk_score DESC LIMIT 200`,
      [since],
    ),
  ]);
  return {
    capacity: capacityRows.map((row) => {
      const daysToCross = row.days_to_cross === null ? null : Number(row.days_to_cross);
      return {
        forecastNo: row.forecast_no,
        assetId: row.asset_id,
        metricCode: row.metric_code,
        currentValue: row.current_value === null ? null : Number(row.current_value),
        thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
        daysToCross,
        // 容量预测的 status 表示模型质量（ok/degraded/insufficient），
        // 事件风险等级按穿越时间推导：≤7 天为 critical，其余为 warning。
        level: daysToCross !== null && daysToCross <= 7 ? 'critical' : 'warning',
        modelStatus: row.status,
        confidence: row.confidence === null ? null : Number(row.confidence),
        algorithm: row.algorithm || null,
        computedAt: dateTimeText(row.computed_at),
      };
    }),
    battery: partRows.map((row) => ({
      forecastNo: row.forecast_no,
      assetId: row.asset_id,
      currentValue: row.current_value === null ? null : Number(row.current_value),
      thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
      etaDays: row.eta_days === null ? null : Number(row.eta_days),
      status: row.status,
      computedAt: dateTimeText(row.computed_at),
    })),
  };
}

module.exports = {
  BATTERY_THRESHOLD,
  POWER_CAPACITY_METRICS,
  collectPowerRisks,
  syncBatteryRisks,
  listPersistedRisks,
  batteryAdvice,
};
