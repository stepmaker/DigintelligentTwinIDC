/**
 * S2 采集调度器
 *
 * 进程内 60s 轮询（不引入 Redis / 消息队列）：
 *   查询 status=1 且 next_run_at 到期的任务，串行执行；单任务执行期间不重复触发。
 */
const { query } = require('./db');
const { runCollectTask } = require('./engines/collector');
const { runCleanJob, validateCleanJob } = require('./engines/cleaner');
const { runQualityJob } = require('./engines/quality');
const { createLogger } = require('../logger');

const schedulerLogger = createLogger({ module: 'scheduler' });

let timer = null;
let ticking = false;
const running = new Set();

// P0-2 日志降采样：同一任务同类错误在窗口内只输出一次
const LOG_SAMPLE_MS = Number(process.env.DG_SCHEDULER_LOG_SAMPLE_MS || 300000);
const logSampledAt = new Map();

function warnSampled(logger, key, message) {
  const now = Date.now();
  const last = logSampledAt.get(key) || 0;
  if (now - last < LOG_SAMPLE_MS) return false;
  logSampledAt.set(key, now);
  logger.warn?.(message);
  return true;
}

function formatNow(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const JOB_RUNNERS = [
  {
    kind: 'collect',
    table: 'dg_collect_task',
    run: (id) => runCollectTask(id, { triggerType: 'schedule', operator: 'scheduler' }),
  },
  {
    kind: 'clean',
    table: 'dg_clean_job',
    run: (id) => runCleanJob(id, { operator: 'scheduler' }),
  },
  {
    kind: 'quality',
    table: 'dg_quality_job',
    run: (id) => runQualityJob(id),
  },
];

function nextRunAfterFailure(task, from = new Date()) {
  const interval = Number(task.interval_min) || (task.kind === 'collect' ? 60 : 0);
  if (interval <= 0) return null;
  return formatNow(new Date(from.getTime() + interval * 60 * 1000));
}

async function markFailure(runner, task) {
  const now = new Date();
  try {
    await query(
      `UPDATE ${runner.table}
          SET last_run_at = ?, last_status = 'failed', next_run_at = ?, update_time = ?
        WHERE id = ?`,
      [formatNow(now), nextRunAfterFailure({ ...task, kind: runner.kind }, now), formatNow(now), task.id],
    );
  } catch (error) {
    // 状态回写失败不覆盖原执行异常，也不阻断其他任务。
  }
}

/** 预检不通过时顺延下次执行，避免同一非法任务每轮重复执行 */
async function deferTask(runner, task) {
  const now = new Date();
  try {
    await query(
      `UPDATE ${runner.table}
          SET last_run_at = ?, last_status = 'failed', next_run_at = ?, update_time = ?
        WHERE id = ?`,
      [formatNow(now), nextRunAfterFailure({ ...task, kind: runner.kind }, now), formatNow(now), task.id],
    );
  } catch {
    // 顺延失败不阻断其他任务
  }
}

async function tick(logger = schedulerLogger) {
  if (ticking) return;
  ticking = true;
  try {
    const now = formatNow();
    for (const runner of JOB_RUNNERS) {
      let tasks;
      try {
        tasks = await query(
          `SELECT id, interval_min FROM ${runner.table}
            WHERE deleted = 0 AND status = 1
              ${runner.kind === 'collect' ? '' : 'AND interval_min > 0'}
              AND (next_run_at IS NULL OR next_run_at <= ?)
            ORDER BY next_run_at ASC
            LIMIT 5`,
          [now],
        );
      } catch (error) {
        logger.warn?.(`[scheduler] ${runner.kind} 到期任务查询失败: ${error.message}`);
        continue;
      }

      for (const task of tasks) {
        const lockKey = `${runner.kind}:${task.id}`;
        if (running.has(lockKey)) continue;
        running.add(lockKey);
        try {
          // P0-2 清洗任务执行前统一预检，非法配置直接跳过并只记录一次
          if (runner.kind === 'clean') {
            const check = await validateCleanJob(task.id);
            if (check.issues.length > 0) {
              warnSampled(
                logger,
                `clean-invalid:${task.id}`,
                `[scheduler] clean 任务 ${task.id} 配置非法已跳过（${check.issues.length} 条）: ${check.issues
                  .slice(0, 2)
                  .join(' | ')}`,
              );
              await deferTask(runner, task);
              continue;
            }
          }
          const result = await runner.run(task.id);
          logger.info?.(`[scheduler] ${runner.kind} 任务 ${task.id} 执行完成 batch=${result.batchId}`);
        } catch (error) {
          warnSampled(
            logger,
            `${runner.kind}-fail:${task.id}`,
            `[scheduler] ${runner.kind} 任务 ${task.id} 执行失败: ${error.message}`,
          );
          await markFailure(runner, task);
        } finally {
          running.delete(lockKey);
        }
      }
    }
  } catch (error) {
    logger.warn?.(`[scheduler] 轮询失败: ${error.message}`);
  } finally {
    ticking = false;
  }
}

function startScheduler(options = {}) {
  if (timer) return timer;
  const intervalMs = options.intervalMs || 60000;
  const logger = options.logger || schedulerLogger;
  timer = setInterval(() => {
    tick(logger);
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  logger.info?.(`[scheduler] 已启动，轮询间隔 ${intervalMs}ms`);
  return timer;
}

function stopScheduler() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

module.exports = { startScheduler, stopScheduler, tick };
