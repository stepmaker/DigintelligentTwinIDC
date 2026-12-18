/**
 * T4 技术治理每日任务（方案 §10.5）
 *
 * 三类任务：
 *   1. 基线偏离：统计生产在用版本偏离基线的资产（证据供 T3 与看板使用）；
 *   2. 漏洞到期：统计已过到期日仍未闭环的 high/critical 漏洞；
 *   3. 例外过期：把已过 expire_at 的 active 例外置为 expired。
 *
 * 并发控制：使用 MySQL 命名锁（GET_LOCK/RELEASE_LOCK）实现跨实例租约，
 * 同一时刻只允许一个实例执行；拿不到锁直接跳过，不重复写入。
 */
const { query, withTransaction } = require('../db');
const { formatNow } = require('../../ops/common/utils');

const LOCK_NAME = 'tech-daily-tasks';
const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

async function collectBaselineDrift(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_asset a
      WHERE a.deleted = 0
        AND a.lifecycle_status = 'in_use'
        AND a.current_version IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM tech_baseline b
           WHERE b.asset_id = a.id
             AND b.environment = 'prod'
             AND b.baseline_version = a.current_version
        )`,
  );
  return { driftAssets: Number(rows[0]?.total || 0) };
}

async function collectOverdueVulnerabilities(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_vulnerability
      WHERE deleted = 0
        AND status IN ('open', 'mitigating')
        AND due_date IS NOT NULL
        AND due_date < CURDATE()`,
  );
  return { overdueVulns: Number(rows[0]?.total || 0) };
}

async function expireExceptions(queryFn = query) {
  const result = await queryFn(
    `UPDATE tech_exception
        SET status = 'expired', update_time = ?
      WHERE status = 'active' AND deleted = 0 AND expire_at <= NOW()`,
    [formatNow()],
  );
  return { expiredExceptions: Number(result?.affectedRows || 0) };
}

/**
 * 执行每日任务（依赖可注入，测试无需 MySQL）。
 * @returns {Promise<object>} 任务结果；拿不到租约时返回 skipped
 */
async function runDailyTasks(options = {}) {
  const queryFn = options.query || query;
  const tx = options.withTransaction || withTransaction;
  const log = options.logger || console;

  return tx(async (conn) => {
    const [lockRows] = await conn.query('SELECT GET_LOCK(?, 0) AS ok', [LOCK_NAME]);
    const acquired = Number(lockRows?.[0]?.ok) === 1;
    if (!acquired) {
      return { skipped: true, reason: 'lock_held', ranAt: formatNow() };
    }
    try {
      const baselineDrift = await collectBaselineDrift(queryFn);
      const vulnOverdue = await collectOverdueVulnerabilities(queryFn);
      const exceptions = await expireExceptions(queryFn);
      const result = {
        skipped: false,
        ranAt: formatNow(),
        baselineDrift,
        vulnOverdue,
        exceptions,
      };
      log.info?.('[tech-daily] 每日任务完成', result);
      return result;
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
    }
  });
}

let timer = null;

function startTechDailyScheduler(options = {}) {
  if (timer) return timer;
  const intervalMs = Number(options.intervalMs) > 0
    ? Number(options.intervalMs)
    : DEFAULT_INTERVAL_MS;
  const logger = options.logger || console;
  const tick = () => {
    runDailyTasks({ logger }).catch((error) => {
      logger.warn?.(`[tech-daily] 每日任务执行失败: ${error.message}`);
    });
  };
  if (options.runOnStart) {
    const warmup = setTimeout(tick, 5000);
    warmup.unref?.();
  }
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return timer;
}

function stopTechDailyScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  LOCK_NAME,
  runDailyTasks,
  collectBaselineDrift,
  collectOverdueVulnerabilities,
  expireExceptions,
  startTechDailyScheduler,
  stopTechDailyScheduler,
};
