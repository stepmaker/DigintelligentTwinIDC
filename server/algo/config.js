/**
 * 算法治理模块配置（接口域 /api/algo/v1）
 *
 * 约定：
 *   - 只从环境变量读取，禁止硬编码；
 *   - 数据库连接完全复用运维库（同一 schema itop_ops），不新建连接池；
 *   - 门禁/审批/目录的默认值均可在部署时覆盖。
 */
const { getOpsConfig } = require('../ops/config');

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function pick(value, fallback) {
  return value === undefined || value === '' ? fallback : value;
}

function getAlgoConfig(env = process.env) {
  const ops = getOpsConfig(env);
  return {
    // 关闭后不挂载 /api/algo/v1，用于功能回退
    enabled: toBool(env.ALGO_ENABLED, true),
    db: ops.db,
    gate: {
      // 门禁结果有效期：超期后审批与提升必须重跑
      expireHours: toInt(env.ALGO_GATE_EXPIRE_HOURS, 72),
      // 门禁明细 JSON 上限，超限拒绝写入
      maxChecksBytes: toInt(env.ALGO_GATE_MAX_CHECKS_BYTES, 64 * 1024),
    },
    approval: {
      // 双人复核最小人数，一级风险强制不低于 2
      minReviewers: toInt(env.ALGO_APPROVAL_MIN_REVIEWERS, 2),
    },
    catalog: {
      cacheSec: toInt(env.ALGO_CATALOG_CACHE_SEC, 15),
      maxIds: toInt(env.ALGO_CATALOG_MAX_IDS, 2000),
    },
    release: {
      shadowChannel: 'shadow',
      canaryChannel: 'canary',
      activeChannel: 'active',
      /** 影子对比允许的最短窗口（分钟） */
      shadowMinWindowMin: toInt(env.ALGO_SHADOW_MIN_WINDOW_MIN, 15),
      /** 差异率判定阈值（> 视为 drift） */
      shadowDriftRate: Number.parseFloat(env.ALGO_SHADOW_DRIFT_RATE) >= 0
        ? Number.parseFloat(env.ALGO_SHADOW_DRIFT_RATE)
        : 0.15,
      /** auto 模式算法必须具备的自治等级 A2 起 */
      autoMinAutonomy: pick(env.ALGO_AUTO_MIN_AUTONOMY, 'A2'),
    },
    overview: {
      cacheSec: toInt(env.ALGO_OVERVIEW_CACHE_SEC, 15),
      windowDays: toInt(env.ALGO_OVERVIEW_WINDOW_DAYS, 30),
    },
    evaluate: {
      // A4 评估漂移聚合默认窗口（天）
      windowDays: toInt(env.ALGO_EVALUATE_WINDOW_DAYS, 30),
    },
    audit: {
      // A4 CSV 导出单次最大行数，避免大表导出拖垮进程
      maxExportRows: toInt(env.ALGO_AUDIT_EXPORT_MAX_ROWS, 20000),
    },
    runtime: {
      // 算法运行时契约调用（healthz/predict/explain）
      timeoutMs: toInt(env.ALGO_RUNTIME_TIMEOUT_MS, 5000),
      retries: Number.parseInt(env.ALGO_RUNTIME_RETRIES, 10) >= 0
        ? Number.parseInt(env.ALGO_RUNTIME_RETRIES, 10)
        : 2,
    },
    consistency: {
      cacheSec: toInt(env.ALGO_CONSISTENCY_CACHE_SEC, 60),
    },
  };
}

/** 启动日志脱敏输出 */
function describeAlgoConfig(config) {
  return {
    enabled: config.enabled,
    db: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      database: config.db.database,
      password: config.db.password ? '***' : '(empty)',
    },
    gate: config.gate,
    approval: config.approval,
    catalog: config.catalog,
    overview: config.overview,
    evaluate: config.evaluate,
    audit: config.audit,
    runtime: config.runtime,
    consistency: config.consistency,
  };
}

module.exports = { getAlgoConfig, describeAlgoConfig };
