/**
 * 治理模块配置读取与环境校验
 *
 * 所有配置来自环境变量，禁止在代码中硬编码口令。
 */
function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function getConfig(env = process.env) {
  const dbPassword = env.DG_DB_PASSWORD ?? env.ITOP_DB_PWD ?? '';
  return {
    db: {
      host: env.DG_DB_HOST || 'itop-db',
      port: toInt(env.DG_DB_PORT, 3306),
      user: env.DG_DB_USER || 'itop',
      password: dbPassword,
      database: env.DG_DB_NAME || 'itop_dg',
      poolSize: toInt(env.DG_DB_POOL_SIZE, 10),
      connectTimeout: toInt(env.DG_DB_CONNECT_TIMEOUT_MS, 10000),
    },
    scheduler: {
      enabled: toBool(env.DG_ENABLE_SCHEDULER, true),
      intervalMs: toInt(env.DG_SCHEDULER_INTERVAL_MS, 60000),
    },
    collect: {
      pageSize: toInt(env.DG_COLLECT_PAGE_SIZE, 500),
      timeoutMs: toInt(env.DG_COLLECT_TIMEOUT_MS, 15000),
    },
    import: {
      maxSizeMb: toInt(env.DG_IMPORT_MAX_SIZE_MB, 10),
      maxRows: toInt(env.DG_IMPORT_MAX_ROWS, 5000),
      batchSize: toInt(env.DG_IMPORT_BATCH_SIZE, 500),
    },
    migration: {
      skip: toBool(env.DG_SKIP_MIGRATION, false),
    },
  };
}

/** 启动日志中脱敏输出配置，便于排障 */
function describeConfig(config) {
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
    collect: config.collect,
    import: config.import,
  };
}

module.exports = { getConfig, describeConfig };
