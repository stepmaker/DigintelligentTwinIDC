/**
 * 运维库访问层（mysql2 连接池，独立 schema itop_ops）
 *
 * 与治理模块同模式：
 *   - mysql2 懒加载，未安装时只在真正访问数据库时报错；
 *   - 所有查询参数化；
 *   - 时间统一以 'YYYY-MM-DD HH:mm:ss' 字符串读写。
 */
const { getOpsConfig } = require('./config');

let pool = null;
let mysql2Module = null;

function loadMysql2() {
  if (mysql2Module) return mysql2Module;
  try {
    // biome-ignore lint/style/noCommonJs: 运行时不经过构建，必须使用 CommonJS
    mysql2Module = require('mysql2/promise');
    return mysql2Module;
  } catch (error) {
    const wrapped = new Error(
      'mysql2 未安装，无法访问运维库。请执行 npm install mysql2@^3（离线镜像已在运行时安装）。',
    );
    wrapped.code = 'OPS_DEP_MISSING';
    wrapped.cause = error;
    throw wrapped;
  }
}

function getOpsPool() {
  if (pool) return pool;
  const { db } = getOpsConfig();
  const mysql = loadMysql2();
  pool = mysql.createPool({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    waitForConnections: true,
    connectionLimit: db.poolSize,
    connectTimeout: db.connectTimeout,
    timezone: '+08:00',
    dateStrings: true,
    charset: 'utf8mb4',
  });
  return pool;
}

async function query(sql, params = []) {
  const startedAt = Date.now();
  const [rows] = await getOpsPool().execute(sql, params);
  recordSlowQuery(sql, Date.now() - startedAt);
  return rows;
}

/* ---------------------------------------------------------------------------
 * P2-4 慢查询采样：超过阈值时异步落库，采集失败不影响业务。
 * 阈值只读一次环境变量，避免每条 SQL 都重新解析配置。
 * ------------------------------------------------------------------------- */
const SLOW_QUERY_MS = (() => {
  const parsed = Number.parseInt(process.env.OPS_SLOW_QUERY_MS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 800;
})();
const SLOW_QUERY_BUFFER_MAX = 20;
let slowQueryBuffer = [];
let slowFlushTimer = null;
let slowFlushing = false;

function recordSlowQuery(sql, costMs) {
  if (!Number.isFinite(costMs) || costMs < SLOW_QUERY_MS) return;
  slowQueryBuffer.push({
    sqlText: String(sql).replace(/\s+/g, ' ').trim().slice(0, 512),
    costMs: Math.round(costMs),
  });
  if (slowQueryBuffer.length >= SLOW_QUERY_BUFFER_MAX) {
    flushSlowQueries();
    return;
  }
  if (slowFlushTimer) return;
  slowFlushTimer = setTimeout(() => {
    slowFlushTimer = null;
    flushSlowQueries();
  }, 1000);
  if (typeof slowFlushTimer.unref === 'function') slowFlushTimer.unref();
}

async function flushSlowQueries() {
  if (slowFlushing || slowQueryBuffer.length === 0) return;
  slowFlushing = true;
  const batch = slowQueryBuffer;
  slowQueryBuffer = [];
  try {
    const placeholders = batch.map(() => '(?, ?, NOW())').join(', ');
    const params = [];
    for (const item of batch) params.push(item.sqlText, item.costMs);
    await getOpsPool().execute(
      `INSERT INTO ops_db_slow_query (sql_text, cost_ms, create_time) VALUES ${placeholders}`,
      params,
    );
  } catch {
    // 表未迁移或数据库短暂不可用时静默丢弃，自监控不得影响主链路
  } finally {
    slowFlushing = false;
  }
}

/** 供测试与诊断读取当前阈值 */
function getSlowQueryThresholdMs() {
  return SLOW_QUERY_MS;
}

/** 事务封装：回调内使用传入的连接执行语句 */
async function withOpsTransaction(handler) {
  const conn = await getOpsPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await handler(conn);
    await conn.commit();
    return result;
  } catch (error) {
    try {
      await conn.rollback();
    } catch {
      // 回滚失败时保留原始异常
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function checkOpsDb() {
  const conn = await getOpsPool().getConnection();
  try {
    await conn.query('SELECT 1');
    return true;
  } finally {
    conn.release();
  }
}

/**
 * 迁移专用连接：库不存在时先创建（engine 与治理库保持一致）。
 */
async function createOpsMigrationConnection() {
  const { db } = getOpsConfig();
  const mysql = loadMysql2();
  const baseOptions = {
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    connectTimeout: db.connectTimeout,
    timezone: '+08:00',
    dateStrings: true,
    charset: 'utf8mb4',
    multipleStatements: true,
  };

  try {
    return await mysql.createConnection({ ...baseOptions, database: db.database });
  } catch (error) {
    if (error.code !== 'ER_BAD_DB_ERROR') throw error;
    const conn = await mysql.createConnection(baseOptions);
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${db.database}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await conn.query(`USE \`${db.database}\``);
    return conn;
  }
}

async function closeOpsPool() {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}

/** 治理库 schema 名：运维侧只读 dg_asset 时使用 */
function getGovernanceSchema(env = process.env) {
  return env.DG_DB_NAME || 'itop_dg';
}

module.exports = {
  getOpsPool,
  query,
  withOpsTransaction,
  checkOpsDb,
  createOpsMigrationConnection,
  closeOpsPool,
  getGovernanceSchema,
  flushSlowQueries,
  getSlowQueryThresholdMs,
};
