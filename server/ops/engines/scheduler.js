/**
 * 运维调度器（进程内轮询，方案 0.6）
 *
 * 职责：
 *   1. 每轮扫描到期采集任务（status=1 且 next_run_at <= now）；
 *   2. 先推进 next_run_at，避免多轮重复拾取；
 *   3. 单批并发受 collect.concurrency 限制，同一任务不会并发执行；
 *   4. 单源连续失败达到阈值后熔断跳过，成功一次即恢复；
 *   5. 采集结果交给 MetricStore，成功/失败写 ops_collect_log；
 *   6. 每轮落 5 分钟聚合（latest 模式冲内存缓冲，history 模式重算最近桶）。
 */
const { createHash, randomUUID } = require('node:crypto');
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { getAdapter } = require('./adapters/base');
const metricStore = require('./store');
const { runAlertEvaluation } = require('./alert');
const { runPerceptionCycle } = require('./perception');
const { markSchedulerTick, runSelfMonitorCycle } = require('./self-monitor');
const { projectAssetsFromGovernance } = require('../modules/assets');
const { formatNow } = require('../common/utils');
const { createLogger } = require('../../logger');
const {
  acquireSchedulerLock,
  releaseSchedulerLock,
  OWNER,
} = require('./scheduler-lock');

const schedulerLogger = createLogger({ module: 'ops-scheduler' });

let timer = null;
let running = false;
let warned = false;
let lockWarned = false;
const runningTasks = new Set();
const failureCounts = new Map();
// E6-7 absence 离线告警：{ sourceId: true } 记录已触发过 offline 告警的源，避免重复写
const offlineMarks = new Map();
// P0-1 熔断：记录已被自动暂停的源，避免重复写库与重复告警
const pausedSources = new Set();
// P0-1 日志降采样：key → 最近一次输出时间戳
const logSampledAt = new Map();
// P0-1 自监控越线日志：记录上次越线签名与输出时间
let monitorBreachSignature = '';
let monitorBreachLoggedAt = 0;

/** 同一 key 在 ttlMs 内只输出一次，返回是否应输出 */
function shouldLog(key, ttlMs) {
  const now = Date.now();
  const last = logSampledAt.get(key) || 0;
  if (now - last < Math.max(0, ttlMs)) return false;
  logSampledAt.set(key, now);
  return true;
}

function addMinutes(minutes) {
  const value = Number(minutes) > 0 ? Number(minutes) : 5;
  return formatNow(new Date(Date.now() + value * 60 * 1000));
}

function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** absence 告警指纹：按数据源唯一，避免多源串台 */
function absenceFingerprint(source) {
  return sha256(`absence|${source.id}`);
}

function absenceAssetKey(source) {
  return String(source.asset_id || source.source_code || `source-${source.id}`).slice(0, 64);
}

function makeAlertNo() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `AL${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${randomUUID().slice(0, 6)}`.slice(
    0,
    32,
  );
}

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** 到期任务查询（显式列名，避免 t.id/s.id 覆盖） */
const DUE_TASK_SQL = `
  SELECT t.id, t.task_code, t.task_name, t.source_id, t.adapter, t.interval_min,
         t.metric_codes, t.timeout_ms, t.retry_times,
         s.source_code, s.source_name, s.domain_code, s.asset_id, s.host, s.port, s.config_json,
         s.protocol AS source_protocol, s.status AS source_status
    FROM ops_collect_task t
    JOIN ops_collect_source s ON s.id = t.source_id AND s.deleted = 0
   WHERE t.deleted = 0 AND t.status = 1
     AND (t.next_run_at IS NULL OR t.next_run_at <= ?)
   ORDER BY t.next_run_at IS NULL DESC, t.next_run_at ASC
   LIMIT 50`;

function toSource(row) {
  return {
    id: row.source_id,
    source_code: row.source_code,
    source_name: row.source_name,
    domain_code: row.domain_code,
    asset_id: row.asset_id,
    host: row.host,
    port: row.port,
    config_json: row.config_json,
  };
}

function toTask(row) {
  return {
    id: row.id,
    task_code: row.task_code,
    task_name: row.task_name,
    adapter: row.adapter,
    metric_codes: parseJson(row.metric_codes),
    timeout_ms: row.timeout_ms,
    retry_times: row.retry_times,
  };
}

async function loadTemplates(metricCodes) {
  const codes = Array.isArray(metricCodes) ? metricCodes.filter(Boolean) : [];
  if (codes.length === 0) {
    return query(
      'SELECT metric_code, metric_name, data_type FROM ops_metric_template WHERE deleted = 0 AND status = 1',
    );
  }
  return query(
    `SELECT metric_code, metric_name, data_type
       FROM ops_metric_template
      WHERE deleted = 0 AND status = 1
        AND metric_code IN (${codes.map(() => '?').join(', ')})`,
    codes,
  );
}

async function writeLog(payload) {
  await query(
    `INSERT INTO ops_collect_log
       (task_id, source_id, start_time, end_time, cost_ms, success_count, fail_count, status, error_summary, create_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.taskId,
      payload.sourceId,
      payload.startTime,
      payload.endTime,
      payload.costMs,
      payload.successCount,
      payload.failCount,
      payload.status,
      payload.errorSummary ? String(payload.errorSummary).slice(0, 1000) : null,
      formatNow(),
    ],
  );
}

/** 执行单个任务（手动触发与调度共用） */
async function runTask(row, logger = schedulerLogger) {
  if (runningTasks.has(row.id)) {
    return { taskId: row.id, skipped: true, reason: '任务正在执行' };
  }
  runningTasks.add(row.id);
  const source = toSource(row);
  const task = toTask(row);
  const startedAt = Date.now();
  const startTime = formatNow();
  let status = 'success';
  let successCount = 0;
  let errorSummary = null;

  try {
    const templates = await loadTemplates(task.metric_codes);
    if (templates.length === 0) throw new Error('没有启用的指标模板');
    const adapter = getAdapter(task.adapter || row.source_protocol);
    const points = await adapter.collect(source, task, templates);
    const result = await metricStore.writeBatch(
      points.map((point) => ({ ...point, sourceId: source.id, taskId: task.id })),
    );
    successCount = result.written;
    failureCounts.delete(source.id);
    pausedSources.delete(source.id);

    // 电源派生指标：采集批次结束后计算负载率、不平衡、压差、质量等
    try {
      const { deriveAfterCollect } = require('../../power/engines/power-derive');
      await deriveAfterCollect(points);
    } catch (error) {
      schedulerLogger.warn(`[power] 派生指标计算失败: ${error.message}`);
    }

    // E6-7 absence 恢复：之前标记 offline 的源，成功一次后清除标记 + 清除告警
    if (offlineMarks.get(source.id)) {
      offlineMarks.delete(source.id);
      await query(
        `UPDATE ops_alert SET status = 2, clear_time = ?, update_time = ?
          WHERE fingerprint = ? AND status IN (0, 1) AND deleted = 0`,
        [formatNow(), formatNow(), absenceFingerprint(source)],
      ).catch(() => {});
      logger.info?.(`[ops-scheduler] 数据源 ${source.source_code || source.id} 离线恢复，absence 告警已清除`);
    }

    await query(
      `UPDATE ops_collect_task
          SET last_run_at = ?, last_status = 'success', last_error = NULL, update_time = ?
        WHERE id = ?`,
      [startTime, formatNow(), task.id],
    );
  } catch (error) {
    status = 'failed';
    errorSummary = error.message;
    failureCounts.set(source.id, (failureCounts.get(source.id) || 0) + 1);

    // E6-7 absence 离线告警：连续失败 >= 阈值 且 未触发过 → 写入 ops_alert
    const consecutive = failureCounts.get(source.id) || 0;
    const threshold = getOpsConfig().collect.maxConsecutiveFailures;
    if (consecutive >= threshold && !offlineMarks.get(source.id)) {
      offlineMarks.set(source.id, true);
      try {
        await query(
          `INSERT INTO ops_alert
             (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
              rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
              auto_clear, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, 'device', '', ?, 0, 'absence', 'critical', ?, NULL, 0, ?, ?, 1, ?, ?, 'system', 'system', 0)
           ON DUPLICATE KEY UPDATE last_time = VALUES(last_time), alert_value = VALUES(alert_value), update_time = VALUES(update_time)`,
          [
            makeAlertNo(),
            absenceFingerprint(source),
            absenceAssetKey(source),
            `设备离线: ${source.source_name || source.source_code || source.id}`.slice(0, 128),
            source.domain_code || 'device',
            `连续 ${consecutive} 次采集失败，最后错误: ${String(errorSummary)}`.slice(0, 64),
            formatNow(),
            formatNow(),
            formatNow(),
            formatNow(),
          ],
        );
        logger.warn?.(
          `[ops-scheduler] absence 告警触发：${source.source_code || source.id}（连续 ${consecutive} 次失败）`,
        );
      } catch (insertErr) {
        logger.warn?.(`[ops-scheduler] absence 告警写入失败: ${insertErr.message}`);
      }
    }
    await query(
      `UPDATE ops_collect_task
          SET last_run_at = ?, last_status = 'failed', last_error = ?, update_time = ?
        WHERE id = ?`,
      [startTime, String(error.message).slice(0, 500), formatNow(), task.id],
    ).catch(() => {});

    // P0-1 熔断：连续失败达到阈值后自动暂停采集源，避免无限重试与日志刷屏
    const collectConfig = getOpsConfig().collect;
    if (
      collectConfig.autoPause &&
      consecutive >= threshold &&
      !pausedSources.has(source.id)
    ) {
      pausedSources.add(source.id);
      failureCounts.delete(source.id);
      try {
        await query(
          `UPDATE ops_collect_source
              SET status = 0, last_test_result = 'fail', update_time = ?
            WHERE id = ?`,
          [formatNow(), source.id],
        );
        logger.warn?.(
          `[ops-scheduler] 数据源 ${source.source_code || source.id} 连续 ${consecutive} 次采集失败，已自动暂停（熔断），修复后请手动启用`,
        );
      } catch (pauseErr) {
        logger.warn?.(`[ops-scheduler] 数据源暂停写入失败: ${pauseErr.message}`);
      }
    }
    if (shouldLog(`task-fail:${source.id}:${task.id}`, collectConfig.logSampleSec * 1000)) {
      logger.warn?.(`[ops-scheduler] 任务 ${task.task_code || task.id} 采集失败: ${error.message}`);
    }
  } finally {
    const costMs = Date.now() - startedAt;
    await writeLog({
      taskId: task.id,
      sourceId: source.id,
      startTime,
      endTime: formatNow(),
      costMs,
      successCount,
      failCount: status === 'success' ? 0 : 1,
      status,
      errorSummary,
    }).catch((error) => {
      logger.warn?.(`[ops-scheduler] 采集日志写入失败: ${error.message}`);
    });
    runningTasks.delete(task.id);
  }

  return { taskId: task.id, status, successCount };
}

async function runPool(items, limit, worker) {
  let index = 0;
  const size = Math.max(1, Number(limit) || 1);
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

/** 手动触发一次任务 */
async function runTaskById(id, logger = schedulerLogger) {
  const rows = await query(`${DUE_TASK_SQL.replace('AND (t.next_run_at IS NULL OR t.next_run_at <= ?)', 'AND t.id = ?')}`, [
    id,
  ]);
  const row = rows[0];
  if (!row) throw new Error('采集任务不存在或数据源已删除');
  return runTask(row, logger);
}

async function tick(logger = schedulerLogger) {
  if (running) return;
  running = true;
  const config = getOpsConfig();
  try {
    // P1-5 多副本：只有持有租约锁的副本执行调度，持有者崩溃后租约到期自动接管
    if (config.scheduler.singleInstance) {
      const { acquired } = await acquireSchedulerLock({
        ttlSec: config.scheduler.lockTtlSec,
      });
      if (!acquired) {
        if (!lockWarned) {
          lockWarned = true;
          logger.warn?.('[ops-scheduler] 其他副本持有调度锁，本轮跳过');
        }
        return;
      }
      lockWarned = false;
    }

    const due = await query(DUE_TASK_SQL, [formatNow()]);
    const limit = config.collect.maxConsecutiveFailures;
    // 已暂停（熔断）的采集源不再拾取；连续失败达到阈值的源在内存中跳过
    const runnable = due.filter(
      (row) =>
        Number(row.source_status) === 1 && (failureCounts.get(row.source_id) || 0) < limit,
    );
    const skipped = due.length - runnable.length;
    if (skipped > 0 && !warned) {
      warned = true;
      logger.warn?.(
        `[ops-scheduler] ${skipped} 个任务因数据源暂停或连续失败被熔断，等待手动重试或配置修复`,
      );
    } else if (skipped === 0) {
      warned = false;
    }

    for (const row of runnable) {
      await query(
        'UPDATE ops_collect_task SET next_run_at = ?, update_time = ? WHERE id = ?',
        [addMinutes(row.interval_min), formatNow(), row.id],
      );
    }
    await runPool(runnable, config.collect.concurrency, (row) => runTask(row, logger));
  } catch (error) {
    logger.error?.(`[ops-scheduler] 轮询失败: ${error.message}`);
  } finally {
    running = false;
  }

  try {
    await metricStore.aggregateRollup();
  } catch (error) {
    logger.warn?.(`[ops-scheduler] 指标聚合失败: ${error.message}`);
  }

  // 告警评估失败不影响采集与聚合
  try {
    const result = await runAlertEvaluation();
    if (result.evaluated > 0) {
      logger.info?.(
        `[ops-scheduler] 告警评估完成，评估 ${result.evaluated} 项，升级 ${result.upgraded} 条`,
      );
    }
  } catch (error) {
    logger.warn?.(`[ops-scheduler] 告警评估失败: ${error.message}`);
  }

  // I1 感知增强：异常扫描 + 拓扑聚合；关闭时完全跳过，规则链路不受影响
  try {
    const result = await runPerceptionCycle({ now: new Date() });
    if (result?.anomalies?.produced > 0 || result?.aggregation?.suppressed > 0) {
      logger.info?.(
        `[ops-perception] 异常 ${result.anomalies?.produced || 0} 条，聚合静默 ${result.aggregation?.suppressed || 0} 条`,
      );
    }
  } catch (error) {
    logger.warn?.(`[ops-perception] 感知周期失败: ${error.message}`);
  }

  // I3 事件检测与决策：默认开启检测；自动执行需显式开启且通过 A3 准入
  try {
    const config = getOpsConfig();
    if (config.event.enabled) {
      const events = require('./events');
      const detected = await events.detectEvents({});
      if (detected.created || detected.merged) {
        logger.info?.(`[ops-event] 新增事件 ${detected.created} 条，合并 ${detected.merged} 条`);
      }
      const decided = await events.runDecisionCycle({ autoExecute: config.event.autoExecute });
      if (decided.decided > 0) {
        logger.info?.(
          `[ops-event] 决策 ${decided.decided} 条，阻断 ${decided.blocked} 条，自动执行 ${decided.autoExecuted} 条`,
        );
      }
    }
  } catch (error) {
    logger.warn?.(`[ops-event] 事件检测/决策周期失败: ${error.message}`);
  }

  // P2-4 自监控：本轮结束后计算四项指标并落告警记录（失败不影响主链路）
  try {
    const monitorResult = await runSelfMonitorCycle();
    if (monitorResult.status === 'breach') {
      // P0-1 降采样：越线指标集合不变时，按窗口合并输出，避免每轮刷屏
      const signature = monitorResult.breaches
        .map((item) => item.metricCode)
        .sort()
        .join(',');
      const ttlMs = Math.max(60, config.collect.logSampleSec) * 5 * 1000;
      const now = Date.now();
      if (signature !== monitorBreachSignature || now - monitorBreachLoggedAt >= ttlMs) {
        monitorBreachSignature = signature;
        monitorBreachLoggedAt = now;
        logger.warn?.(
          `[ops-monitor] ${monitorResult.breaches.map((item) => item.label).join('；')}`,
        );
      }
    } else {
      monitorBreachSignature = '';
    }
  } catch (error) {
    logger.warn?.(`[ops-monitor] 自监控周期失败: ${error.message}`);
  }

  // A5 算法治理每日任务：审批过期 + 一致性巡检（ALGO_ENABLED=false 时内部跳过）
  try {
    const { runDueTasks } = require('../../algo/engines/scheduler-tasks');
    const algoResult = await runDueTasks();
    if (algoResult?.executed?.length) {
      logger.info?.(
        `[algo-scheduler] 每日任务完成：${algoResult.executed.map((item) => item.task).join('、')}`,
      );
    }
  } catch (error) {
    logger.warn?.(`[algo-scheduler] 每日任务失败: ${error.message}`);
  }

  markSchedulerTick(new Date());
}

function startOpsScheduler(options = {}) {
  const intervalMs = Number(options.intervalMs || 60000);
  if (timer) return timer;
  warned = false;
  const logger = options.logger || schedulerLogger;
  timer = setInterval(() => {
    tick(logger);
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  // 启动后异步投影一次资产（dg_asset → ops_asset_ref），失败不阻塞服务
  setTimeout(() => {
    projectAssetsFromGovernance(logger).catch((error) => {
      logger.warn?.(`[ops-asset] 启动资产投影失败（不阻塞服务）: ${error.message}`);
    });
  }, 5000);
  const singleInstance = getOpsConfig().scheduler.singleInstance;
  logger.info(
    `[ops-scheduler] 已启动，轮询间隔 ${intervalMs}ms，单实例锁 ${singleInstance ? '开启' : '关闭'}`,
  );
  return timer;
}

function stopOpsScheduler() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  // 优雅停机主动释放租约，缩短副本切换空窗
  releaseSchedulerLock(OWNER).catch((error) => {
    schedulerLogger.warn(`[ops-scheduler] 释放调度锁失败（等待租约过期）: ${error.message}`);
  });
  schedulerLogger.info('[ops-scheduler] 已停止');
}

module.exports = {
  startOpsScheduler,
  stopOpsScheduler,
  tick,
  runTask,
  runTaskById,
};
