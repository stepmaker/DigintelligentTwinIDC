/**
 * MySQL 访问层（mysql2 连接池）
 *
 * 说明：
 *   - mysql2 采用懒加载，未安装时只在真正访问数据库时报错，
 *     保证前端构建、mock 路由与单测不受影响。
 *   - 所有查询必须参数化。
 */
const { getConfig } = require('./config');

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
      'mysql2 未安装，无法访问治理库。请执行 npm install mysql2@^3（离线镜像已在运行时安装）。',
    );
    wrapped.code = 'DG_DEP_MISSING';
    wrapped.cause = error;
    throw wrapped;
  }
}

function getPool() {
  if (pool) return pool;
  const { db } = getConfig();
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

/** 执行查询，返回结果行 */
async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

/** 事务封装：回调内使用传入的连接执行语句 */
async function withTransaction(handler) {
  const conn = await getPool().getConnection();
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

/** 数据库健康检查 */
async function checkDb() {
  const conn = await getPool().getConnection();
  try {
    await conn.query('SELECT 1');
    return true;
  } finally {
    conn.release();
  }
}

/**
 * 迁移专用连接：
 *   1. 先尝试带库名连接；
 *   2. 若库不存在（ER_BAD_DB_ERROR），用无库名连接创建后再切换。
 * 返回的 connection 需要调用 end() 释放。
 */
async function createMigrationConnection() {
  const { db } = getConfig();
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

async function closePool() {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}

module.exports = {
  getPool,
  query,
  withTransaction,
  checkDb,
  createMigrationConnection,
  closePool,
};
