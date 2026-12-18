/**
 * 平台一键健康诊断（P3-3）
 *
 * GET /api/_diagnose 返回结构化自检结果：
 *   - 治理库 / 运维库连通性（含耗时）
 *   - 调度器心跳与延迟（无心跳时标记 unknown，不用 0 冒充健康）
 *   - 采集源 / 任务 / 24h 采集失败率
 *   - 活动告警积压与最长未处理时长
 *   - 指标存储最新数据新鲜度
 *   - iTop 外部依赖配置状态（不发起网络请求，避免诊断本身拖慢）
 *
 * 约定：单项检查失败不抛出，整体状态 fail/degraded/ok 由失败项与阈值共同决定。
 */
const { createLogger } = require('./logger');

const logger = createLogger({ module: 'diagnose' });

function nowText(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 执行单项检查：超时/异常都转成结构化失败，不影响其他检查 */
async function check(name, handler) {
  const startedAt = Date.now();
  try {
    const detail = await handler();
    return { name, ok: true, costMs: Date.now() - startedAt, ...detail };
  } catch (error) {
    return {
      name,
      ok: false,
      costMs: Date.now() - startedAt,
      error: error.message,
    };
  }
}

function safeRequire(modulePath) {
  try {
    return require(modulePath);
  } catch {
    return null;
  }
}

async function diagnoseDb(checkFn) {
  if (typeof checkFn !== 'function') {
    return { ok: false, skipped: true, reason: '模块未启用' };
  }
  await checkFn();
  return { ok: true };
}

async function collectDiagnosis() {
  const governanceDb = safeRequire('./governance/db');
  const opsDb = safeRequire('./ops/db');
  const opsConfig =
    safeRequire('./ops/config')?.getOpsConfig?.() || null;
  const selfMonitor = safeRequire('./ops/engines/self-monitor');
  const powerConfig = safeRequire('./power/config')?.getPowerConfig?.() || null;

  const checks = {};

  // 1. 数据库连通性（并行，单项 10s 连接超时由连接池控制）
  const [governanceResult, opsResult] = await Promise.all([
    check('governanceDb', () => diagnoseDb(governanceDb?.checkDb)),
    check('opsDb', () => diagnoseDb(opsDb?.checkOpsDb)),
  ]);
  checks.governanceDb = governanceResult;
  checks.opsDb = opsResult;

  const opsQuery = opsDb?.query;
  const windowStart = nowText(new Date(Date.now() - 24 * 3600 * 1000));

  // 2. 调度器心跳
  checks.scheduler = await check('scheduler', async () => {
    const enabled = opsConfig ? opsConfig.scheduler.enabled : null;
    const lastTick = selfMonitor?.getSchedulerTick?.() || null;
    const threshold = opsConfig ? opsConfig.scheduler.intervalMs / 1000 : null;
    let delaySec = null;
    if (lastTick) {
      delaySec = Math.max(0, Math.round((Date.now() - new Date(lastTick).getTime()) / 1000));
    }
    const overdue = delaySec !== null && threshold !== null && delaySec > threshold * 3;
    return {
      enabled,
      lastTick,
      delaySec,
      thresholdSec: threshold,
      status: lastTick ? (overdue ? 'overdue' : 'ok') : 'unknown',
    };
  });

  // 3. 采集源 / 任务 / 失败率
  checks.collect = await check('collect', async () => {
    if (!opsQuery) throw new Error('运维库未启用');
    const [sourceRows, taskRows, logRows] = await Promise.all([
      opsQuery(
        `SELECT COUNT(*) AS total,
                SUM(status = 1) AS active,
                SUM(status = 0) AS paused
           FROM ops_collect_source WHERE deleted = 0`,
      ),
      opsQuery('SELECT COUNT(*) AS total FROM ops_collect_task WHERE deleted = 0 AND status = 1'),
      opsQuery(
        `SELECT COUNT(*) AS total, SUM(status <> 'success') AS failed
           FROM ops_collect_log WHERE start_time >= ?`,
        [windowStart],
      ),
    ]);
    const total = Number(logRows[0]?.total || 0);
    const failed = Number(logRows[0]?.failed || 0);
    return {
      sources: Number(sourceRows[0]?.total || 0),
      activeSources: Number(sourceRows[0]?.active || 0),
      pausedSources: Number(sourceRows[0]?.paused || 0),
      activeTasks: Number(taskRows[0]?.total || 0),
      collectTotal24h: total,
      collectFailed24h: failed,
      failureRate24h: total > 0 ? Math.round((failed / total) * 10000) / 10000 : null,
    };
  });

  // 4. 告警积压
  checks.alertBacklog = await check('alertBacklog', async () => {
    if (!opsQuery) throw new Error('运维库未启用');
    const rows = await opsQuery(
      `SELECT SUM(status IN (0, 1)) AS active,
              SUM(status IN (0, 1) AND level = 'critical') AS critical,
              MIN(CASE WHEN status IN (0, 1) THEN first_time END) AS oldest_active
         FROM ops_alert WHERE deleted = 0`,
    );
    const oldest = rows[0]?.oldest_active || null;
    return {
      active: Number(rows[0]?.active || 0),
      critical: Number(rows[0]?.critical || 0),
      oldestActiveTime: oldest,
      oldestActiveMinutes: oldest
        ? Math.max(0, Math.round((Date.now() - new Date(String(oldest).replace(' ', 'T')).getTime()) / 60000))
        : null,
    };
  });

  // 5. 指标存储新鲜度
  checks.metricStore = await check('metricStore', async () => {
    if (!opsQuery) throw new Error('运维库未启用');
    const metric = opsConfig?.metric || {};
    const rows = await opsQuery('SELECT MAX(update_time) AS last_time FROM ops_metric_latest');
    const lastTime = rows[0]?.last_time || null;
    return {
      store: metric.store || null,
      snapshotMode: metric.snapshotMode || null,
      latestMetricTime: lastTime,
      stale: lastTime
        ? Date.now() - new Date(String(lastTime).replace(' ', 'T')).getTime() > 15 * 60 * 1000
        : true,
    };
  });

  // 6. iTop 外部依赖（只读配置，不发起请求）
  checks.dependency = await check('dependency', async () => ({
    itop: {
      configured: Boolean(opsConfig?.itop?.baseUrl && opsConfig?.itop?.apiKey),
      baseUrl: opsConfig?.itop?.baseUrl || null,
    },
    powerControl: {
      enabled: Boolean(powerConfig?.controlEnabled),
    },
  }));

  // 汇总
  const failures = Object.entries(checks)
    .filter(([, item]) => item.ok === false && !item.skipped)
    .map(([key]) => key);

  const warnings = [];
  if (checks.scheduler.status === 'overdue') warnings.push('scheduler');
  if (checks.collect.failureRate24h !== null && checks.collect.failureRate24h > 0.1) {
    warnings.push('collectFailureRate');
  }
  if (checks.scheduler.status === 'unknown' && checks.scheduler.enabled) {
    warnings.push('schedulerNoHeartbeat');
  }

  const status =
    failures.length > 0 ? 'fail' : warnings.length > 0 ? 'degraded' : 'ok';

  return {
    status,
    generatedAt: nowText(),
    summary: { failures, warnings },
    checks,
  };
}

/** Express handler：GET /api/_diagnose */
function createDiagnoseHandler() {
  return async (req, res) => {
    try {
      const data = await collectDiagnosis();
      res.json({ success: true, data, traceId: req.traceId });
    } catch (error) {
      logger.exception('诊断执行失败', error, { traceId: req.traceId });
      res.status(500).json({
        success: false,
        errorCode: 'SYS-5000',
        errorMessage: error.message,
        traceId: req.traceId,
      });
    }
  };
}

module.exports = { createDiagnoseHandler, collectDiagnosis };
