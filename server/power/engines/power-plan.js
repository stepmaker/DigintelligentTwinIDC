/**
 * 容量规划（I2）
 *
 * 基于 ops_metric_rollup 的 UPS/配电负载率日序列，复用 ops 容量预测引擎
 * 外推穿越 90% 阈值的日期，并给出扩容/迁移建议。
 *
 * 无足够样本时 status=insufficient，不填充默认日期冒充规划结论。
 */
const { query, formatNow } = require('../common');
const { forecastCapacity } = require('../../ops/engines/capacity');
const { POWER_CAPACITY_METRICS } = require('./power-risk');

const DEFAULT_WINDOW_DAYS = 365;
const MIN_DAYS = 7;
const MIN_POINTS = 7;
const MAX_HORIZON_DAYS = 3650;

function capacityPlanAdvice(status, daysToCross, horizonDays = 180) {
  if (status === 'insufficient') {
    return '样本不足（至少 7 天日粒度负载率），暂不输出扩容日期';
  }
  if (daysToCross === null || daysToCross === undefined) {
    return `未来 ${horizonDays} 天内不会触及阈值，保持季度复核`;
  }
  if (daysToCross <= 30) {
    return `预计 ${daysToCross} 天后越限，立即安排扩容或负载迁移`;
  }
  if (daysToCross <= 90) {
    return `预计 ${daysToCross} 天后越限，本季度完成扩容设计`;
  }
  return `预计 ${daysToCross} 天后越限，纳入 ${horizonDays} 天滚动规划`;
}

function riskLevelOf(daysToCross) {
  if (daysToCross === null || daysToCross === undefined) return 'none';
  if (daysToCross <= 30) return 'critical';
  if (daysToCross <= 90) return 'warning';
  return 'attention';
}

/** 把容量预测结果整理成规划项（纯函数） */
function buildPlanItem({
  assetId,
  assetName = null,
  metricCode,
  threshold,
  horizonDays = 180,
  forecast = {},
} = {}) {
  const daysToCross =
    forecast.daysToCross === undefined ? null : forecast.daysToCross;
  const status = forecast.status || 'insufficient';
  return {
    assetId,
    assetName,
    metricCode,
    threshold,
    currentValue: forecast.currentValue ?? null,
    slope: forecast.slope ?? null,
    r2: forecast.r2 ?? null,
    daysToCross,
    projectedDate: forecast.crossDate ?? null,
    // 样本不足时不给风险等级，避免把“未知”当成“安全”
    riskLevel: status === 'insufficient' ? 'none' : riskLevelOf(daysToCross),
    status,
    recommendation: capacityPlanAdvice(status, daysToCross, horizonDays),
    evidence: forecast.evidence || {},
  };
}

/** 拉取每个资产/指标最小时间粒度的日序列，避免不同粒度混算 */
async function loadDailySeriesByMetric({ windowDays, assetId } = {}) {
  const metricCodes = POWER_CAPACITY_METRICS.map((item) => item.metricCode);
  const start = formatNow(new Date(Date.now() - windowDays * 86400000));
  const where = [
    `metric_code IN (${metricCodes.map(() => '?').join(', ')})`,
    'avg_value IS NOT NULL',
    'bucket_time >= ?',
  ];
  const params = [...metricCodes, start];
  if (assetId) {
    where.push('asset_id = ?');
    params.push(String(assetId));
  }

  const rows = await query(
    `SELECT asset_id, metric_code, bucket_size,
            DATE_FORMAT(bucket_time, '%Y-%m-%d') AS day,
            AVG(avg_value) AS value
       FROM ops_metric_rollup
      WHERE ${where.join(' AND ')}
      GROUP BY asset_id, metric_code, bucket_size, day
      ORDER BY asset_id, metric_code, bucket_size, day`,
    params,
  );

  const groups = new Map();
  for (const row of rows) {
    const key = `${row.asset_id}||${row.metric_code}`;
    const size = Number(row.bucket_size);
    if (!groups.has(key)) {
      groups.set(key, {
        assetId: row.asset_id,
        metricCode: row.metric_code,
        bucketSize: size,
        points: new Map(),
      });
    }
    const group = groups.get(key);
    // 行按 bucket_size 升序，只用最小粒度覆盖
    if (size < group.bucketSize) {
      group.bucketSize = size;
      group.points = new Map();
    }
    if (size === group.bucketSize) {
      group.points.set(row.day, Number(row.value));
    }
  }

  return [...groups.values()].map((group) => ({
    assetId: group.assetId,
    metricCode: group.metricCode,
    series: [...group.points.entries()]
      .map(([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }));
}

async function listCapacityPlan({
  horizonDays = 180,
  assetId,
  windowDays = DEFAULT_WINDOW_DAYS,
} = {}) {
  const horizon = Math.min(
    MAX_HORIZON_DAYS,
    Math.max(1, Number(horizonDays) || 180),
  );
  const window = Math.min(
    730,
    Math.max(30, Number(windowDays) || DEFAULT_WINDOW_DAYS),
  );
  const groups = await loadDailySeriesByMetric({
    windowDays: window,
    assetId,
  });

  const assetIds = [...new Set(groups.map((group) => group.assetId))];
  const nameMap = new Map();
  if (assetIds.length > 0) {
    const rows = await query(
      `SELECT asset_id, asset_name
         FROM ops_asset_ref
        WHERE deleted = 0
          AND asset_id IN (${assetIds.map(() => '?').join(', ')})`,
      assetIds,
    );
    for (const row of rows) nameMap.set(row.asset_id, row.asset_name);
  }

  const thresholdByMetric = new Map(
    POWER_CAPACITY_METRICS.map((item) => [item.metricCode, item.threshold]),
  );

  const list = groups.map((group) => {
    const threshold = thresholdByMetric.get(group.metricCode) ?? 90;
    const forecast = forecastCapacity({
      series: group.series,
      threshold,
      horizonDays: horizon,
      minDays: MIN_DAYS,
      minPoints: MIN_POINTS,
    });
    return buildPlanItem({
      assetId: group.assetId,
      assetName: nameMap.get(group.assetId) || null,
      metricCode: group.metricCode,
      threshold,
      horizonDays: horizon,
      forecast,
    });
  });

  list.sort((a, b) => {
    const left = a.daysToCross === null ? Number.MAX_SAFE_INTEGER : a.daysToCross;
    const right = b.daysToCross === null ? Number.MAX_SAFE_INTEGER : b.daysToCross;
    if (left !== right) return left - right;
    return String(a.assetId).localeCompare(String(b.assetId));
  });

  const summary = {
    total: list.length,
    insufficient: 0,
    critical: 0,
    warning: 0,
    attention: 0,
    none: 0,
    horizonDays: horizon,
    earliestDate: null,
  };
  for (const item of list) {
    if (item.status === 'insufficient') summary.insufficient += 1;
    else summary[item.riskLevel] = (summary[item.riskLevel] || 0) + 1;
    if (
      item.projectedDate &&
      (summary.earliestDate === null || item.projectedDate < summary.earliestDate)
    ) {
      summary.earliestDate = item.projectedDate;
    }
  }

  return {
    horizonDays: horizon,
    windowDays: window,
    list,
    summary,
    generatedAt: formatNow(),
  };
}

module.exports = { capacityPlanAdvice, riskLevelOf, buildPlanItem, listCapacityPlan };
