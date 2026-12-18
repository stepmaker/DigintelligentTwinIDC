/**
 * P2-4 平台自监控
 *
 * 四项指标（阈值来自 OPS_MONITOR_* 环境变量）：
 *   1. scheduler_delay        调度器距上次完成轮询的秒数
 *   2. slow_query             统计窗口内慢查询采样条数（ops_db_slow_query）
 *   3. collect_failure_rate   采集批次失败率（ops_collect_log）
 *   4. execute_failure_rate   执行失败率（ops_execution）
 *
 * 约束：
 *   - 无样本时返回 null，不用 0 冒充健康；
 *   - 告警记录写 ops_self_monitor_alert，同一指标活动期间只保留一条，恢复后置 status=1；
 *   - 自监控失败不得抛出到调度主链路。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');

/** 进程内调度心跳（重启后为空，延迟按 unknown 处理） */
let lastTickAt = null;

function markSchedulerTick(at = new Date()) {
  lastTickAt = at instanceof Date ? at : new Date(at);
}

function getSchedulerTick() {
  return lastTickAt ? lastTickAt.toISOString() : null;
}

function resetSchedulerTick() {
  lastTickAt = null;
}

function ratio(numerator, denominator) {
  const total = Number(denominator || 0);
  if (total <= 0) return null;
  return Math.round((Number(numerator || 0) / total) * 10000) / 10000;
}

/**
 * 纯函数：阈值判定，便于单测覆盖边界。
 * @returns {Array<{metricCode:string, value:number, threshold:number, level:string, label:string}>}
 */
function evaluateThresholds(metrics, thresholds) {
  const rules = [
    {
      metricCode: 'scheduler_delay',
      value: metrics.schedulerDelaySec,
      threshold: thresholds.schedulerDelaySec,
      label: '调度延迟',
      unit: 's',
    },
    {
      metricCode: 'slow_query',
      value: metrics.slowQueryCount,
      threshold: thresholds.slowQueryCount,
      label: '慢查询条数',
      unit: '条',
    },
    {
      metricCode: 'collect_failure_rate',
      value: metrics.collectFailureRate,
      threshold: thresholds.collectFailureRate,
      label: '采集失败率',
      unit: '',
    },
    {
      metricCode: 'execute_failure_rate',
      value: metrics.executeFailureRate,
      threshold: thresholds.executeFailureRate,
      label: '执行失败率',
      unit: '',
    },
  ];

  return rules
    .filter((rule) => rule.value !== null && rule.value !== undefined)
    .filter((rule) => Number(rule.value) > Number(rule.threshold))
    .map((rule) => ({
      metricCode: rule.metricCode,
      value: Number(rule.value),
      threshold: Number(rule.threshold),
      level: Number(rule.value) >= Number(rule.threshold) * 2 ? 'critical' : 'warning',
      label: `${rule.label} ${Number(rule.value)}${rule.unit} 超过阈值 ${Number(rule.threshold)}${rule.unit}`,
    }));
}

/** 读取四项指标；任何单项查询失败返回 null，不阻断其余指标 */
async function computeSelfMetrics(options = {}) {
  const { monitor } = getOpsConfig();
  const windowHours = Number(options.windowHours || monitor.windowHours || 24);
  const since = formatNow(new Date(Date.now() - windowHours * 3600 * 1000));

  const safe = async (fn, fallback) => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };

  const [slowRows, collectRows, executionRows, overdueRows] = await Promise.all([
    safe(
      () =>
        query('SELECT COUNT(*) AS c FROM ops_db_slow_query WHERE create_time >= ?', [since]),
      [{ c: null }],
    ),
    safe(
      () =>
        query(
          `SELECT COUNT(*) AS total, SUM(status <> 'success') AS failed
             FROM ops_collect_log WHERE start_time >= ?`,
          [since],
        ),
      [{ total: null, failed: null }],
    ),
    safe(
      () =>
        query(
          `SELECT COUNT(*) AS total, SUM(status IN ('failed', 'rolled_back')) AS failed
             FROM ops_execution WHERE deleted = 0 AND started_at >= ?`,
          [since],
        ),
      [{ total: null, failed: null }],
    ),
    safe(
      () =>
        query(
          `SELECT COUNT(*) AS c FROM ops_collect_task
            WHERE deleted = 0 AND status = 1 AND next_run_at IS NOT NULL
              AND TIMESTAMPDIFF(SECOND, next_run_at, NOW()) > GREATEST(interval_min, 1) * 120`,
        ),
      [{ c: null }],
    ),
  ]);

  const delaySec = lastTickAt
    ? Math.max(0, Math.round((Date.now() - lastTickAt.getTime()) / 1000))
    : null;

  return {
    windowHours,
    windowStart: since,
    generatedAt: formatNow(),
    schedulerLastTick: lastTickAt ? formatNow(lastTickAt) : null,
    schedulerDelaySec: delaySec,
    schedulerOverdueTasks: overdueRows[0]?.c === null ? null : Number(overdueRows[0]?.c || 0),
    slowQueryCount: slowRows[0]?.c === null ? null : Number(slowRows[0]?.c || 0),
    collectTotal: collectRows[0]?.total === null ? null : Number(collectRows[0]?.total || 0),
    collectFailureRate: ratio(collectRows[0]?.failed, collectRows[0]?.total),
    executeTotal: executionRows[0]?.total === null ? null : Number(executionRows[0]?.total || 0),
    executeFailureRate: ratio(executionRows[0]?.failed, executionRows[0]?.total),
  };
}

/** 指标编码 → computeSelfMetrics 字段，用于区分“正常”与“无样本” */
const METRIC_FIELDS = Object.freeze({
  scheduler_delay: 'schedulerDelaySec',
  slow_query: 'slowQueryCount',
  collect_failure_rate: 'collectFailureRate',
  execute_failure_rate: 'executeFailureRate',
});

/** 写入/恢复自监控告警；失败只告警不抛出 */
async function persistBreaches(breaches, metrics) {
  const now = formatNow();

  for (const [code, field] of Object.entries(METRIC_FIELDS)) {
    const breach = breaches.find((item) => item.metricCode === code);
    if (!breach && metrics[field] === null) continue; // 无样本时不改变既有告警状态
    const activeRows = await query(
      'SELECT id FROM ops_self_monitor_alert WHERE metric_code = ? AND status = 0 ORDER BY id DESC LIMIT 1',
      [code],
    );
    if (!breach) {
      if (activeRows[0]) {
        await query(
          'UPDATE ops_self_monitor_alert SET status = 1, clear_time = ?, update_time = ? WHERE id = ?',
          [now, now, activeRows[0].id],
        );
      }
      continue;
    }
    if (activeRows[0]) {
      await query(
        `UPDATE ops_self_monitor_alert
            SET metric_value = ?, threshold_value = ?, level = ?, hit_count = hit_count + 1,
                last_time = ?, update_time = ?, detail = ?
          WHERE id = ?`,
        [
          breach.value,
          breach.threshold,
          breach.level,
          now,
          now,
          breach.label,
          activeRows[0].id,
        ],
      );
    } else {
      await query(
        `INSERT INTO ops_self_monitor_alert
           (metric_code, metric_value, threshold_value, level, status, hit_count,
            first_time, last_time, detail, create_time, update_time)
         VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?, ?, ?)`,
        [
          breach.metricCode,
          breach.value,
          breach.threshold,
          breach.level,
          now,
          now,
          breach.label,
          now,
          now,
        ],
      );
    }
  }
  return metrics;
}

/**
 * 执行一次自监控：计算 → 判定 → 落告警记录。
 * 供调度器每轮调用与接口手动触发。
 */
async function runSelfMonitorCycle(options = {}) {
  const { monitor } = getOpsConfig();
  const metrics = await computeSelfMetrics(options);
  const breaches = evaluateThresholds(metrics, monitor);
  try {
    await persistBreaches(breaches, metrics);
  } catch (error) {
    console.warn(`[ops-monitor] 自监控告警落库失败: ${error.message}`);
  }
  return { metrics, thresholds: monitor, breaches, status: breaches.length > 0 ? 'breach' : 'ok' };
}

/** 查询自监控告警记录 */
async function listSelfAlerts({ status, limit = 50 } = {}) {
  const where = ['1 = 1'];
  const params = [];
  if (status === 0 || status === '0' || status === 'active') {
    where.push('status = 0');
  } else if (status === 1 || status === '1' || status === 'cleared') {
    where.push('status = 1');
  }
  const rows = await query(
    `SELECT id, metric_code, metric_value, threshold_value, level, status, hit_count,
            first_time, last_time, clear_time, detail
       FROM ops_self_monitor_alert
      WHERE ${where.join(' AND ')}
      ORDER BY id DESC
      LIMIT ?`,
    [...params, Math.min(200, Math.max(1, Number(limit) || 50))],
  );
  return rows.map((row) => ({
    id: row.id,
    metricCode: row.metric_code,
    metricValue: row.metric_value === null ? null : Number(row.metric_value),
    thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
    level: row.level,
    status: row.status,
    hitCount: Number(row.hit_count || 0),
    firstTime: row.first_time,
    lastTime: row.last_time,
    clearTime: row.clear_time,
    detail: row.detail,
  }));
}

module.exports = {
  markSchedulerTick,
  getSchedulerTick,
  resetSchedulerTick,
  evaluateThresholds,
  computeSelfMetrics,
  runSelfMonitorCycle,
  listSelfAlerts,
};
