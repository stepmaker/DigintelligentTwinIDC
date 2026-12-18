/**
 * 智慧运维模块配置读取
 *
 * 约定：
 *   - OPS_DB_* 优先，未配置时回退治理库 DG_DB_*，库名默认 itop_ops；
 *   - 口令回退链 OPS_DB_PASSWORD → DG_DB_PASSWORD → ITOP_DB_PWD；
 *   - 所有配置只从环境变量读取，禁止硬编码。
 */
function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** 允许 0 的非负整数（如关闭持续时长门槛） */
function toNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function pick(value, fallback) {
  return value === undefined || value === '' ? fallback : value;
}

function getOpsConfig(env = process.env) {
  const snapshotMode = String(pick(env.OPS_SNAPSHOT_MODE, 'latest')).toLowerCase();
  return {
    db: {
      host: pick(env.OPS_DB_HOST, pick(env.DG_DB_HOST, 'itop-db')),
      port: toInt(pick(env.OPS_DB_PORT, env.DG_DB_PORT), 3306),
      user: pick(env.OPS_DB_USER, pick(env.DG_DB_USER, 'itop')),
      password: pick(
        env.OPS_DB_PASSWORD,
        pick(env.DG_DB_PASSWORD, env.ITOP_DB_PWD ?? ''),
      ),
      database: pick(env.OPS_DB_NAME, 'itop_ops'),
      poolSize: toInt(pick(env.OPS_DB_POOL_SIZE, env.DG_DB_POOL_SIZE), 10),
      connectTimeout: toInt(env.OPS_DB_CONNECT_TIMEOUT_MS, 10000),
    },
    scheduler: {
      enabled: toBool(env.OPS_ENABLE_SCHEDULER, true),
      intervalMs: toInt(env.OPS_SCHEDULER_INTERVAL_MS, 60000),
      alertScanMs: toInt(env.OPS_ALERT_SCAN_MS, 60000),
      // P1-5 多副本部署：默认启用行级租约锁，保证同一时刻只有一个副本执行调度
      singleInstance: toBool(env.OPS_SCHEDULER_SINGLE_INSTANCE, true),
      lockTtlSec: toInt(env.OPS_SCHEDULER_LOCK_TTL_SEC, 300),
    },
    alert: {
      escalateMin: toInt(env.OPS_ALERT_ESCALATE_MIN, 15),
    },
    collect: {
      // P0 固定值：单批并发、响应体上限、连续失败熔断阈值
      concurrency: 4,
      maxResponseBytes: 2 * 1024 * 1024,
      // 连续失败达到阈值后熔断：自动暂停采集源（status=0），修复后手动启用
      maxConsecutiveFailures: toInt(env.OPS_COLLECT_FAIL_THRESHOLD, 5),
      autoPause: toBool(env.OPS_COLLECT_AUTO_PAUSE, true),
      // 同类失败日志降采样窗口（秒），避免调度日志刷屏
      logSampleSec: toNonNegativeInt(env.OPS_COLLECT_LOG_SAMPLE_SEC, 60),
    },
    metric: {
      store: pick(env.OPS_METRIC_STORE, 'mysql'),
      snapshotMode: snapshotMode === 'history' ? 'history' : 'latest',
      snapshotRetainDays: toInt(env.OPS_SNAPSHOT_RETAIN_DAYS, 3),
      rollup5mRetainDays: toInt(env.OPS_ROLLUP_5M_RETAIN_DAYS, 30),
      rollup1dRetainDays: toInt(env.OPS_ROLLUP_1D_RETAIN_DAYS, 365),
    },
    security: {
      // 32 字节 base64；缺失时禁止写入凭据（步骤 0.8b）
      secretKey: env.OPS_SECRET_KEY || '',
    },
    itop: {
      // 工单联动（步骤 0.9）：凭据只从环境变量读取，OPS_ITOP_* 优先复用全局 ITOP_*
      baseUrl: pick(env.OPS_ITOP_BASE_URL, pick(env.ITOP_BASE_URL, '')),
      apiUser: pick(env.OPS_ITOP_API_USER, pick(env.ITOP_API_USER, '')),
      apiKey: pick(env.OPS_ITOP_API_KEY, pick(env.ITOP_API_KEY, '')),
      ticketClass: pick(env.OPS_ITOP_TICKET_CLASS, 'UserRequest'),
      orgId: pick(env.OPS_ITOP_ORG_ID, ''),
      callerId: pick(env.OPS_ITOP_CALLER_ID, ''),
      timeoutMs: toInt(env.OPS_ITOP_TIMEOUT_MS, 10000),
      retries: 1,
    },
    migration: {
      skip: toBool(env.OPS_SKIP_MIGRATION, false),
    },
    // P2-4 自监控：四项指标阈值与统计窗口
    monitor: {
      windowHours: toInt(env.OPS_MONITOR_WINDOW_HOURS, 24),
      schedulerDelaySec: toInt(env.OPS_MONITOR_SCHEDULER_DELAY_SEC, 180),
      slowQueryMs: toInt(env.OPS_SLOW_QUERY_MS, 800),
      slowQueryCount: toInt(env.OPS_MONITOR_SLOW_QUERY_COUNT, 10),
      collectFailureRate: Number.isFinite(Number(env.OPS_MONITOR_COLLECT_FAILURE_RATE))
        ? Number(env.OPS_MONITOR_COLLECT_FAILURE_RATE)
        : 0.1,
      executeFailureRate: Number.isFinite(Number(env.OPS_MONITOR_EXECUTE_FAILURE_RATE))
        ? Number(env.OPS_MONITOR_EXECUTE_FAILURE_RATE)
        : 0.1,
    },
    // I1 感知增强：总开关关闭时完全回退规则基线，不读基线、不写异常、不聚合。
    ai: {
      enabled: toBool(env.OPS_AI_ENABLED, true),
      baselineSigma: Number(env.OPS_AI_BASELINE_SIGMA) > 0 ? Number(env.OPS_AI_BASELINE_SIGMA) : 3,
      baselineAlpha: Number(env.OPS_AI_BASELINE_ALPHA) > 0 && Number(env.OPS_AI_BASELINE_ALPHA) <= 1
        ? Number(env.OPS_AI_BASELINE_ALPHA)
        : 0.3,
      baselineMinSamples: toInt(env.OPS_AI_BASELINE_MIN_SAMPLES, 5),
      anomalyGapSec: toNonNegativeInt(env.OPS_AI_ANOMALY_GAP_SEC, 600),
      anomalyMinDurationSec: toNonNegativeInt(env.OPS_AI_ANOMALY_MIN_DURATION_SEC, 300),
      anomalyMinConfidence: Number(env.OPS_AI_ANOMALY_MIN_CONFIDENCE) > 0
        ? Number(env.OPS_AI_ANOMALY_MIN_CONFIDENCE)
        : 0.6,
      aggregateWindowSec: toInt(env.OPS_AI_AGGREGATE_WINDOW_SEC, 300),
      logDedupSec: toNonNegativeInt(env.OPS_AI_LOG_DEDUP_SEC, 60),
      baselineRefreshHours: toInt(env.OPS_AI_BASELINE_REFRESH_HOURS, 6),
    },
    // I2 诊断与预测：RCA、影响面、容量与部件预测的默认口径。
    diagnosis: {
      rcaMaxDepth: toInt(env.OPS_DIAGNOSIS_RCA_DEPTH, 3),
      rcaWindowSec: toInt(env.OPS_DIAGNOSIS_RCA_WINDOW_SEC, 900),
      rcaTopN: toInt(env.OPS_DIAGNOSIS_RCA_TOP_N, 5),
      impactMaxDepth: toInt(env.OPS_DIAGNOSIS_IMPACT_DEPTH, 3),
      capacityWindowDays: toInt(env.OPS_DIAGNOSIS_CAPACITY_WINDOW_DAYS, 90),
      capacityHorizonDays: toInt(env.OPS_DIAGNOSIS_CAPACITY_HORIZON_DAYS, 90),
      capacityThreshold: Number.isFinite(Number(env.OPS_DIAGNOSIS_CAPACITY_THRESHOLD))
        ? Number(env.OPS_DIAGNOSIS_CAPACITY_THRESHOLD)
        : 85,
      capacityMinDays: toInt(env.OPS_DIAGNOSIS_CAPACITY_MIN_DAYS, 7),
      partRiskThreshold: Number.isFinite(Number(env.OPS_DIAGNOSIS_PART_RISK_THRESHOLD))
        ? Number(env.OPS_DIAGNOSIS_PART_RISK_THRESHOLD)
        : 0.6,
    },
    // I3 决策与执行：默认 dry-run，白名单动作才允许真实执行。
    executor: {
      mode: String(pick(env.OPS_EXECUTOR_MODE, 'dry-run')).toLowerCase() === 'live' ? 'live' : 'dry-run',
      whitelist: String(env.OPS_EXECUTOR_WHITELIST || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      stepTimeoutMs: toInt(env.OPS_EXECUTOR_STEP_TIMEOUT_MS, 180000),
      commandTimeoutMs: toInt(env.OPS_EXECUTOR_COMMAND_TIMEOUT_MS, 60000),
      restartCommand: pick(env.OPS_EXECUTOR_RESTART_CMD, ''),
      cleanupCommand: pick(env.OPS_EXECUTOR_CLEANUP_CMD, ''),
      isolateCommand: pick(env.OPS_EXECUTOR_ISOLATE_CMD, ''),
      maxAutoPerAssetHour: toNonNegativeInt(env.OPS_EXECUTOR_MAX_AUTO_PER_ASSET_HOUR, 1),
    },
    decision: {
      autoThreshold: Number.isFinite(Number(env.OPS_DECISION_AUTO_THRESHOLD))
        ? Number(env.OPS_DECISION_AUTO_THRESHOLD)
        : 0.8,
      confirmThreshold: Number.isFinite(Number(env.OPS_DECISION_CONFIRM_THRESHOLD))
        ? Number(env.OPS_DECISION_CONFIRM_THRESHOLD)
        : 0.6,
      minConfidence: Number.isFinite(Number(env.OPS_DECISION_MIN_CONFIDENCE))
        ? Number(env.OPS_DECISION_MIN_CONFIDENCE)
        : 0.7,
      autoFailLookbackDays: toInt(env.OPS_DECISION_AUTO_FAIL_LOOKBACK_DAYS, 7),
      minReplicas: toInt(env.OPS_DECISION_MIN_REPLICAS, 2),
    },
    event: {
      enabled: toBool(env.OPS_EVENT_DETECTOR_ENABLED, true),
      autoExecute: toBool(env.OPS_EVENT_AUTO_EXECUTE, false),
      scanLimit: toInt(env.OPS_EVENT_SCAN_LIMIT, 200),
      dedupWindowMin: toInt(env.OPS_EVENT_DEDUP_WINDOW_MIN, 30),
      decisionBatch: toInt(env.OPS_EVENT_DECISION_BATCH, 5),
    },
    // I4 自适应与运营：漂移阈值、认证观察期与运营目标。
    adaptive: {
      driftThreshold: Number.isFinite(Number(env.OPS_DRIFT_THRESHOLD))
        ? Number(env.OPS_DRIFT_THRESHOLD)
        : 0.1,
      driftWindowDays: toInt(env.OPS_DRIFT_WINDOW_DAYS, 30),
      a3MinEvents: toInt(env.OPS_AUTONOMY_A3_MIN_EVENTS, 20),
      a3MinObservationDays: toInt(env.OPS_AUTONOMY_A3_OBSERVATION_DAYS, 7),
      a4MinObservationDays: toInt(env.OPS_AUTONOMY_A4_OBSERVATION_DAYS, 30),
      nightHoursTarget: Number.isFinite(Number(env.OPS_AUTONOMY_NIGHT_HOURS))
        ? Number(env.OPS_AUTONOMY_NIGHT_HOURS)
        : 8,
      mttrTargetDrop: Number.isFinite(Number(env.OPS_REVIEW_MTTR_DROP))
        ? Number(env.OPS_REVIEW_MTTR_DROP)
        : 0.3,
    },
  };
}

/** 启动日志中脱敏输出配置 */
function describeOpsConfig(config) {
  return {
    db: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      database: config.db.database,
      poolSize: config.db.poolSize,
      password: config.db.password ? '***' : '(empty)',
    },
    scheduler: config.scheduler,
    alert: config.alert,
    metric: config.metric,
    monitor: config.monitor,
    ai: config.ai,
    diagnosis: config.diagnosis,
    executor: {
      mode: config.executor.mode,
      whitelist: config.executor.whitelist,
      stepTimeoutMs: config.executor.stepTimeoutMs,
    },
    decision: config.decision,
    event: config.event,
    adaptive: config.adaptive,
    security: { secretKey: config.security.secretKey ? '***' : '(empty)' },
    itop: {
      baseUrl: config.itop.baseUrl,
      apiUser: config.itop.apiUser,
      apiKey: config.itop.apiKey ? '***' : '(empty)',
      ticketClass: config.itop.ticketClass,
    },
  };
}

module.exports = { getOpsConfig, describeOpsConfig };
