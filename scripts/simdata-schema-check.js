#!/usr/bin/env node
/**
 * 仿真数据集 Schema 契约校验（P1-1）
 *
 * 目的：避免仿真 SQL 按设计文档写、实际 DDL 已演进导致的 Unknown column 失败。
 *
 * 用法：
 *   node scripts/simdata-schema-check.js --dump    # 导出当前 DDL 快照到 simdata/.schema-snapshot.json
 *   node scripts/simdata-schema-check.js --check   # 用快照校验 simdata/*.sql（默认行为）
 *   node scripts/simdata-schema-check.js --check --live  # 直接读实时库校验（不依赖快照）
 *
 * 退出码：0 通过；1 存在字段不匹配或数据库不可用。
 *
 * 连接信息复用治理/运维环境变量（OPS_DB_* 优先，回退 DG_DB_*）。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIMDATA_DIR = path.join(ROOT, 'simdata');
const SNAPSHOT_FILE = path.join(SIMDATA_DIR, '.schema-snapshot.json');

const SCHEMAS = {
  itop_dg: process.env.DG_DB_NAME || 'itop_dg',
  itop_ops: process.env.OPS_DB_NAME || 'itop_ops',
};

/** 仿真文件默认所属 schema；未列出的文件按 itop_ops 处理 */
const FILE_SCHEMA = {
  '02-governance-foundation.sql': 'itop_dg',
  '03-ops-collect-metrics.sql': 'itop_ops',
  '04-ops-alert-topology.sql': 'itop_ops',
  '05-power-foundation.sql': 'itop_ops',
  '06-power-events-control.sql': 'itop_ops',
  '07-scenario-anomaly.sql': 'itop_ops',
  '08-benchmark-scale.sql': 'itop_ops',
};

function serverOptions() {
  return {
    host: process.env.OPS_DB_HOST || process.env.DG_DB_HOST || '127.0.0.1',
    port: Number(process.env.OPS_DB_PORT || process.env.DG_DB_PORT || 3306),
    user: process.env.OPS_DB_USER || process.env.DG_DB_USER || 'root',
    password: process.env.OPS_DB_PASSWORD || process.env.DG_DB_PASSWORD || '',
    connectTimeout: 10000,
  };
}

function loadMysql2() {
  try {
    return require('mysql2/promise');
  } catch {
    throw new Error('mysql2 未安装，请先在项目根目录执行 npm install');
  }
}

/** 未显式配置连接信息时，额外尝试 Docker 映射端口 13306 / itop 账号 */
async function connect(mysql) {
  const configured = serverOptions();
  const attempts = [configured];
  if (!process.env.OPS_DB_HOST && !process.env.DG_DB_HOST) {
    attempts.push({ ...configured, port: 13306, user: 'itop', password: 'itop_pass' });
  }
  let lastError;
  for (const options of attempts) {
    try {
      return await mysql.createConnection(options);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function introspect(conn) {
  const snapshot = { generatedAt: new Date().toISOString(), schemas: {} };
  for (const [key, name] of Object.entries(SCHEMAS)) {
    const [rows] = await conn.query(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ?
        ORDER BY TABLE_NAME, ORDINAL_POSITION`,
      [name],
    );
    const tables = {};
    for (const row of rows) {
      if (!tables[row.t]) tables[row.t] = [];
      tables[row.t].push(row.c);
    }
    snapshot.schemas[key] = tables;
  }
  return snapshot;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[\s;])--[^\n]*/g, '$1 ');
}

/** 提取带显式列清单的 INSERT 语句：INSERT [IGNORE] INTO t (a, b, c) */
function extractInserts(text) {
  const out = [];
  const re = /INSERT\s+(?:IGNORE\s+)?INTO\s+([`\w.]+)\s*\(([^)]*)\)/gi;
  let match = re.exec(text);
  while (match) {
    const table = match[1].replace(/`/g, '');
    const columns = match[2]
      .split(',')
      .map((item) => item.trim().replace(/`/g, ''))
      .filter(Boolean);
    if (columns.length > 0) {
      out.push({ table, columns, index: match.index });
    }
    match = re.exec(text);
  }
  return out;
}

function logicalSchema(name) {
  if (name === SCHEMAS.itop_dg || name === 'itop_dg') return 'itop_dg';
  if (name === SCHEMAS.itop_ops || name === 'itop_ops') return 'itop_ops';
  if (name.startsWith('itop_dg')) return 'itop_dg';
  return 'itop_ops';
}

function resolveTable(snapshot, rawTable, defaultSchema) {
  const table = rawTable.replace(/`/g, '');
  if (table.includes('.')) {
    const [schemaName, tableName] = table.split('.');
    const key = logicalSchema(schemaName);
    const columns = snapshot.schemas[key]?.[tableName];
    return columns ? { schema: key, table: tableName, columns } : null;
  }
  const inDefault = snapshot.schemas[defaultSchema]?.[table];
  if (inDefault) return { schema: defaultSchema, table, columns: inDefault };
  for (const key of Object.keys(snapshot.schemas)) {
    const columns = snapshot.schemas[key]?.[table];
    if (columns) return { schema: key, table, columns };
  }
  return null;
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

/** 临时表：CREATE TEMPORARY TABLE xxx 声明，不在 information_schema 中，需跳过列校验 */
function tempTables(text) {
  const names = new Set();
  for (const match of text.matchAll(/CREATE\s+TEMPORARY\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`\w.]+)/gi)) {
    names.add(match[1].replace(/`/g, ''));
  }
  return names;
}

function checkFiles(snapshot) {
  const files = fs
    .readdirSync(SIMDATA_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const errors = [];
  let statementCount = 0;

  for (const file of files) {
    const defaultSchema = FILE_SCHEMA[file] || 'itop_ops';
    const raw = fs.readFileSync(path.join(SIMDATA_DIR, file), 'utf8');
    const text = stripComments(raw);
    const temps = tempTables(text);

    for (const item of extractInserts(text)) {
      const bareTable = item.table.replace(/`/g, '').split('.').pop();
      if (temps.has(bareTable) || /^tmp_/i.test(bareTable)) continue;
      statementCount += 1;
      const resolved = resolveTable(snapshot, item.table, defaultSchema);
      if (!resolved) {
        errors.push(`${file}:${lineOf(text, item.index)} 表不存在: ${item.table}`);
        continue;
      }
      const allowed = new Set(resolved.columns);
      const missing = item.columns.filter((column) => !allowed.has(column));
      if (missing.length > 0) {
        errors.push(
          `${file}:${lineOf(text, item.index)} ${resolved.schema}.${resolved.table} 缺少字段: ${missing.join(', ')}`,
        );
      }
    }
  }

  return { files: files.length, statements: statementCount, errors };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const wantDump = args.has('--dump');
  const forceLive = args.has('--live');

  const mysql = loadMysql2();
  const conn = await connect(mysql);
  let snapshot;
  try {
    if (!wantDump && !forceLive && fs.existsSync(SNAPSHOT_FILE)) {
      snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      console.log(`[schema-check] 使用快照 ${path.relative(ROOT, SNAPSHOT_FILE)}`);
    } else {
      snapshot = await introspect(conn);
      console.log('[schema-check] 已从数据库读取实时 DDL');
    }
    if (wantDump) {
      fs.writeFileSync(SNAPSHOT_FILE, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
      console.log(
        `[schema-check] 快照已写入 ${path.relative(ROOT, SNAPSHOT_FILE)}（schema: ${Object.keys(snapshot.schemas).join(', ')}）`,
      );
    }
  } finally {
    await conn.end();
  }

  const result = checkFiles(snapshot);
  console.log(
    `[schema-check] 扫描 ${result.files} 个 SQL 文件、${result.statements} 条 INSERT 语句`,
  );
  if (result.errors.length === 0) {
    console.log('[schema-check] 字段校验通过');
    return;
  }
  console.error(`[schema-check] 发现 ${result.errors.length} 处不匹配：`);
  for (const error of result.errors) console.error(`  - ${error}`);
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[schema-check] 执行失败: ${error.message}`);
  process.exitCode = 1;
});
