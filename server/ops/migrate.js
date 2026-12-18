/**
 * 运维库迁移执行器
 *
 * 规则（对应方案 5.1）：
 *   - 扫描 server/ops/sql/*.sql，按文件名升序执行；
 *   - 版本记录在 ops_schema_version（version/script_name/checksum/status/error_message）；
 *   - 已成功执行的脚本若 checksum 变化：告警并跳过，不重复执行；
 *   - 状态为 failed 的脚本下次启动重跑；
 *   - DDL 使用 IF NOT EXISTS、种子使用 INSERT IGNORE / ON DUPLICATE KEY UPDATE，保证重跑安全。
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createOpsMigrationConnection } = require('./db');

const SQL_DIR = path.join(__dirname, 'sql');
const ERROR_MESSAGE_LIMIT = 1024;

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function checksumOf(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function ensureVersionTable(conn) {
  return conn.query(`
    CREATE TABLE IF NOT EXISTS ops_schema_version (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      version VARCHAR(64) NOT NULL,
      script_name VARCHAR(255) NOT NULL,
      checksum CHAR(64) NOT NULL DEFAULT '' COMMENT '脚本 SHA-256，用于发现已执行脚本被改动',
      status VARCHAR(16) NOT NULL DEFAULT 'success' COMMENT 'success/failed',
      error_message VARCHAR(1024) NULL,
      applied_time DATETIME NOT NULL,
      UNIQUE KEY uk_version (version)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='运维库迁移版本'
  `);
}

function listSqlFiles() {
  if (!fs.existsSync(SQL_DIR)) return [];
  return fs
    .readdirSync(SQL_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

function truncate(text) {
  const value = String(text || '');
  return value.length > ERROR_MESSAGE_LIMIT
    ? value.slice(0, ERROR_MESSAGE_LIMIT)
    : value;
}

async function recordApplied(conn, version, file, checksum) {
  await conn.query(
    `INSERT INTO ops_schema_version
       (version, script_name, checksum, status, error_message, applied_time)
     VALUES (?, ?, ?, 'success', NULL, ?)
     ON DUPLICATE KEY UPDATE
       script_name = VALUES(script_name),
       checksum = VALUES(checksum),
       status = 'success',
       error_message = NULL,
       applied_time = VALUES(applied_time)`,
    [version, file, checksum, formatNow()],
  );
}

async function recordFailed(conn, version, file, checksum, error) {
  await conn.query(
    `INSERT INTO ops_schema_version
       (version, script_name, checksum, status, error_message, applied_time)
     VALUES (?, ?, ?, 'failed', ?, ?)
     ON DUPLICATE KEY UPDATE
       script_name = VALUES(script_name),
       checksum = VALUES(checksum),
       status = 'failed',
       error_message = VALUES(error_message),
       applied_time = VALUES(applied_time)`,
    [version, file, checksum, truncate(error.message), formatNow()],
  );
}

async function runOpsMigrations(logger = console) {
  const conn = await createOpsMigrationConnection();
  try {
    await ensureVersionTable(conn);
    const [rows] = await conn.query(
      'SELECT version, checksum, status FROM ops_schema_version',
    );
    const history = new Map(rows.map((row) => [row.version, row]));

    const appliedNow = [];
    for (const file of listSqlFiles()) {
      const version = file.replace(/\.sql$/, '');
      const content = fs.readFileSync(path.join(SQL_DIR, file), 'utf8');
      const checksum = checksumOf(content);
      const record = history.get(version);

      if (record && record.status === 'success') {
        if (record.checksum && record.checksum !== checksum) {
          logger.warn?.(
            `[ops-migrate] ${file} 已执行但内容发生变化（checksum 不一致），为保证线上结构一致已跳过；请新增更高版本脚本。`,
          );
        }
        continue;
      }

      logger.info?.(`[ops-migrate] applying ${file}`);
      try {
        // 025 等跨域脚本通过 @dg_schema 变量定位治理库，避免硬编码 schema 名
        await conn.query('SET @dg_schema = ?', [process.env.DG_DB_NAME || 'itop_dg']);
        await conn.query(content);
        await recordApplied(conn, version, file, checksum);
        appliedNow.push(file);
      } catch (error) {
        await recordFailed(conn, version, file, checksum, error);
        const wrapped = new Error(`运维库迁移失败（${file}）：${error.message}`);
        wrapped.cause = error;
        throw wrapped;
      }
    }

    if (appliedNow.length === 0) {
      logger.info?.('[ops-migrate] 数据库结构已是最新');
    } else {
      logger.info?.(`[ops-migrate] 已应用 ${appliedNow.length} 个脚本`);
    }
    return appliedNow;
  } finally {
    await conn.end();
  }
}

module.exports = { runOpsMigrations, listSqlFiles, checksumOf, SQL_DIR };
