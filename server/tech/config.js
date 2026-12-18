/**
 * 技术治理模块配置（接口域 /api/tech/v1）
 *
 * 约定：
 *   - 只从环境变量读取，禁止硬编码；
 *   - 数据库连接完全复用运维库（同一 schema itop_ops），不新建连接池；
 *   - 扫描导入、导出上限、看板缓存均可在部署时覆盖。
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

function getTechConfig(env = process.env) {
  const ops = getOpsConfig(env);
  return {
    // 关闭后不挂载 /api/tech/v1，用于功能回退
    enabled: toBool(env.TECH_ENABLED, true),
    db: ops.db,
    scan: {
      // 单段扫描明细 JSON 上限（sbom/licenses/cves 各自）
      maxBytes: toInt(env.TECH_SCAN_MAX_BYTES, 64 * 1024),
      // 单批导入文件上限
      maxBatchBytes: toInt(env.TECH_SCAN_MAX_BATCH_BYTES, 5 * 1024 * 1024),
      // 扫描结果有效期，超期判 insufficient
      validDays: toInt(env.TECH_SCAN_VALID_DAYS, 90),
    },
    export: {
      maxRows: toInt(env.TECH_EXPORT_MAX_ROWS, 20000),
    },
    overview: {
      cacheSec: toInt(env.TECH_OVERVIEW_CACHE_SEC, 15),
      windowDays: toInt(env.TECH_OVERVIEW_WINDOW_DAYS, 30),
    },
    consistency: {
      cacheSec: toInt(env.TECH_CONSISTENCY_CACHE_SEC, 60),
    },
    dependency: {
      // 技术依赖写入 dg_lineage，节点类型新增 component
      nodeType: 'component',
      jobType: 'tech-dependency',
    },
    ticket: {
      // iTop 建单超时与重试；未配置时降级为审计标记 not_configured
      timeoutMs: toInt(env.TECH_TICKET_TIMEOUT_MS, 5000),
      retries: Number.parseInt(env.TECH_TICKET_RETRIES, 10) >= 0
        ? Number.parseInt(env.TECH_TICKET_RETRIES, 10)
        : 2,
    },
  };
}

/** 启动日志脱敏输出 */
function describeTechConfig(config) {
  return {
    enabled: config.enabled,
    db: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      database: config.db.database,
      password: config.db.password ? '***' : '(empty)',
    },
    scan: config.scan,
    export: config.export,
    overview: config.overview,
    consistency: config.consistency,
    dependency: config.dependency,
  };
}

module.exports = { getTechConfig, describeTechConfig };
