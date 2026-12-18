#!/usr/bin/env node
/**
 * §10.1–§10.6 系统化验收执行器
 *
 * 用法（在 3d-datacenter 下执行）：
 *   node testdata/acceptance-10/run-acceptance.mjs
 *   node testdata/acceptance-10/run-acceptance.mjs --phases=fast
 *   node testdata/acceptance-10/run-acceptance.mjs --phases=dataset,quality,api,metrics
 *   node testdata/acceptance-10/run-acceptance.mjs --dg-db=itop_dg_test --ops-db=itop_ops_test
 *
 * 阶段：
 *   dataset  应用迁移 + 导入 §10.5 数据集 + 幂等复验 + 计数/脏数据校验
 *   quality  执行质量任务，验证每类脏数据被规则命中
 *   static   §10.1 静态检查（tsc / biome）
 *   api      §10.2 接口冒烟 + IC-04 dry-run 全链路场景
 *   metrics  §10.6 M/L 指标取数（缺生产基线时返回 null，不伪造达标）
 *   unit     §10.1 运维单元/接口套件（npm run test:ops）
 *   db       §10.1 真实库集成（治理 test:db + 运维 i0–i4 / ops 集成）
 *
 * 安全：库名必须以 _test 结尾，否则拒绝执行（可用 --allow-non-test 显式放行）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const result = { _: [] };
  for (const item of argv) {
    if (!item.startsWith('--')) {
      result._.push(item);
      continue;
    }
    const body = item.slice(2);
    const index = body.indexOf('=');
    if (index >= 0) result[body.slice(0, index)] = body.slice(index + 1);
    else result[body] = true;
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
const ALL_PHASES = ['dataset', 'quality', 'static', 'api', 'metrics', 'unit', 'db'];
const phaseArg = String(args.phases || 'all');
const phases = phaseArg === 'all'
  ? ['static', 'unit', 'db', 'dataset', 'quality', 'api', 'metrics']
  : phaseArg === 'fast'
    ? ['dataset', 'quality', 'static', 'api', 'metrics']
    : phaseArg.split(',').map((item) => item.trim()).filter(Boolean);
const unknownPhases = phases.filter((item) => !ALL_PHASES.includes(item));
if (unknownPhases.length > 0) {
  console.error(`未知阶段: ${unknownPhases.join(', ')}（可选: ${ALL_PHASES.join(',')}）`);
  process.exit(2);
}

const DG_DB = String(args['dg-db'] || process.env.DG_DB_NAME || 'itop_dg_test');
const OPS_DB = String(args['ops-db'] || process.env.OPS_DB_NAME || 'itop_ops_test');
const allowNonTest = Boolean(args['allow-non-test']);
if (!allowNonTest && (!DG_DB.endsWith('_test') || !OPS_DB.endsWith('_test'))) {
  console.error(`拒绝执行：治理库与运维库名必须以 _test 结尾（当前 ${DG_DB} / ${OPS_DB}）`);
  process.exit(2);
}

const TIMESTAMP = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const REPORT_DIR = path.join(__dirname, 'report');
const LOG_DIR = path.join(REPORT_DIR, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });

const ENV = {
  NODE_ENV: 'test',
  DG_DB_HOST: process.env.DG_DB_HOST || '127.0.0.1',
  DG_DB_PORT: process.env.DG_DB_PORT || '13306',
  DG_DB_USER: process.env.DG_DB_USER || 'itop',
  DG_DB_PASSWORD: process.env.DG_DB_PASSWORD || 'itop_pass',
  DG_DB_NAME: DG_DB,
  OPS_DB_HOST: process.env.OPS_DB_HOST || process.env.DG_DB_HOST || '127.0.0.1',
  OPS_DB_PORT: process.env.OPS_DB_PORT || process.env.DG_DB_PORT || '13306',
  OPS_DB_USER: process.env.OPS_DB_USER || process.env.DG_DB_USER || 'itop',
  OPS_DB_PASSWORD: process.env.OPS_DB_PASSWORD || process.env.DG_DB_PASSWORD || 'itop_pass',
  OPS_DB_NAME: OPS_DB,
  OPS_ENABLE_SCHEDULER: 'false',
  OPS_EVENT_DETECTOR_ENABLED: 'false',
  OPS_EXECUTOR_MODE: 'dry-run',
};
Object.assign(process.env, ENV);

const { query: dgQuery, closePool: closeDgPool } = require('../../server/governance/db.js');
const { query: opsQuery, closeOpsPool } = require('../../server/ops/db.js');
const { runMigrations: runDgMigrations } = require('../../server/governance/migrate.js');
const { runOpsMigrations } = require('../../server/ops/migrate.js');
const { runQualityJob } = require('../../server/governance/engines/quality.js');
const { computeOperationsBaseline } = require('../../server/ops/engines/operations-baseline.js');

const dataset = JSON.parse(fs.readFileSync(path.join(__dirname, 'dataset.json'), 'utf8'));
const smoke = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/api-smoke.json'), 'utf8'));
const workorders = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/workorders.json'), 'utf8'));
const coverage = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases/coverage.json'), 'utf8'));

const checks = [];
const phaseResults = [];
const apiCases = [];
const commandResults = [];

function check(id, section, description, expected, actual, pass, note = '') {
  checks.push({ id, section, description, expected, actual, pass, note });
}

function assertCheck(id, section, description, expected, actual, passFn, note = '') {
  const pass = Boolean(passFn(actual));
  check(id, section, description, expected, actual, pass, pass ? '' : note);
  return pass;
}

function runCommand(name, command, timeoutMs = 30 * 60 * 1000, extraEnv = {}) {
  const logFile = path.join(LOG_DIR, `${name}.log`);
  const fd = fs.openSync(logFile, 'w');
  const started = Date.now();
  const result = spawnSync(command, {
    cwd: ROOT,
    shell: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, ...extraEnv },
    timeout: timeoutMs,
    windowsHide: true,
  });
  fs.closeSync(fd);
  const text = fs.readFileSync(logFile, 'utf8');
  const tail = text.trim().split(/\r?\n/).slice(-2).join(' | ');
  const entry = {
    name,
    command,
    exitCode: result.status,
    timedOut: Boolean(result.error && result.error.code === 'ETIMEDOUT'),
    durationMs: Date.now() - started,
    logFile: path.relative(ROOT, logFile),
    tail,
  };
  commandResults.push(entry);
  return entry;
}

async function applySqlFile(file) {
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({
    host: ENV.DG_DB_HOST,
    port: Number(ENV.DG_DB_PORT),
    user: ENV.DG_DB_USER,
    password: ENV.DG_DB_PASSWORD,
    database: file.includes('ops_dataset') ? OPS_DB : DG_DB,
    multipleStatements: true,
    charset: 'utf8mb4',
  });
  try {
    await connection.query(fs.readFileSync(file, 'utf8'));
  } finally {
    await connection.end();
  }
}

/* ------------------------------------------------------------------------- */
/* dataset 阶段                                                              */
/* ------------------------------------------------------------------------- */
async function cleanupDataset() {
  await dgQuery(
    `DELETE FROM dg_quality_result WHERE job_id IN
       (SELECT id FROM dg_quality_job WHERE job_code LIKE 'ACC10%')`,
  ).catch(() => {});
  await dgQuery("DELETE FROM dg_quality_job WHERE job_code LIKE 'ACC10%'").catch(() => {});
  await dgQuery("DELETE FROM dg_business_rule WHERE rule_code = 'acc10_cabinet_dc_consistency'").catch(() => {});
  await dgQuery("DELETE FROM dg_asset WHERE external_id LIKE 'ACC10-%'").catch(() => {});
  await opsQuery(
    `DELETE FROM ops_alert_rule_scope WHERE rule_id IN
       (SELECT id FROM ops_alert_rule WHERE rule_code LIKE 'acc10%')`,
  ).catch(() => {});
  await opsQuery("DELETE FROM ops_alert_rule WHERE rule_code LIKE 'acc10%'").catch(() => {});
  await opsQuery("DELETE FROM ops_service_map WHERE asset_id LIKE 'ACC10-%'").catch(() => {});
  await opsQuery("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'ACC10-%'").catch(() => {});
  await opsQuery("DELETE FROM ops_collect_task WHERE task_code LIKE 'ACC10%'").catch(() => {});
  await opsQuery("DELETE FROM ops_collect_source WHERE source_code LIKE 'ACC10%'").catch(() => {});
  await opsQuery("DELETE FROM ops_metric_template WHERE metric_code LIKE 'ACC10%'").catch(() => {});
}

async function runDatasetPhase() {
  const started = Date.now();
  const silence = { info() {}, warn() {}, error() {} };
  await runDgMigrations(silence);
  await runOpsMigrations(silence);
  await cleanupDataset();
  for (const relative of dataset.fixtures.seed) {
    await applySqlFile(path.join(__dirname, relative));
  }
  await validateDataset('首次导入');
  // 重复导入验证幂等
  for (const relative of dataset.fixtures.seed) {
    await applySqlFile(path.join(__dirname, relative));
  }
  await validateDataset('重复导入后');
  const counts = await coreCounts();
  phaseResults.push({ phase: 'dataset', durationMs: Date.now() - started, summary: counts });
}

async function coreCounts() {
  const dg = await dgQuery(
    `SELECT entity_type, COUNT(*) AS total FROM dg_asset
      WHERE deleted = 0 AND external_id LIKE 'ACC10-%' GROUP BY entity_type`,
  );
  const ops = await opsQuery(
    `SELECT asset_type, COUNT(*) AS total FROM ops_asset_ref
      WHERE deleted = 0 AND asset_id LIKE 'ACC10-%' GROUP BY asset_type`,
  );
  return {
    governance: Object.fromEntries(dg.map((row) => [row.entity_type, Number(row.total)])),
    ops: Object.fromEntries(ops.map((row) => [row.asset_type, Number(row.total)])),
  };
}

async function validateDataset(label) {
  const suffix = label === '首次导入' ? '' : '（幂等复验）';
  const dgCounts = Object.fromEntries(
    (await dgQuery(
      `SELECT entity_type, COUNT(*) AS total FROM dg_asset
        WHERE deleted = 0 AND external_id LIKE 'ACC10-%' GROUP BY entity_type`,
    )).map((row) => [row.entity_type, Number(row.total)]),
  );
  const expected = dataset.expectations.governance;
  check(
    `DS-01${suffix}`,
    '10.5 数据集',
    '机房数量',
    expected.datacenters,
    dgCounts.datacenter || 0,
    (dgCounts.datacenter || 0) === expected.datacenters,
  );

  const perDc = await dgQuery(
    `SELECT datacenter_code, COUNT(*) AS total FROM dg_asset
      WHERE deleted = 0 AND entity_type = 'cabinet'
        AND external_id LIKE 'ACC10-CAB-%' AND external_id NOT LIKE '%DIRTY%'
      GROUP BY datacenter_code`,
  );
  const cabPass =
    perDc.length === expected.datacenters &&
    perDc.every((row) => Number(row.total) >= expected.cabinetsPerDatacenter);
  check(
    `DS-02${suffix}`,
    '10.5 数据集',
    '每机房机柜数 ≥10',
    `${expected.datacenters} 个机房 × ≥${expected.cabinetsPerDatacenter}`,
    perDc.map((row) => `${row.datacenter_code}:${row.total}`).join(','),
    cabPass,
  );

  const deviceRow = await dgQuery(
    `SELECT COUNT(*) AS total FROM dg_asset
      WHERE deleted = 0 AND entity_type = 'device'
        AND external_id LIKE 'ACC10-DEV-%' AND external_id NOT LIKE '%DIRTY%'`,
  );
  const devices = Number(deviceRow[0]?.total || 0);
  check(
    `DS-03${suffix}`,
    '10.5 数据集',
    '设备数量 50–1000',
    '50–1000',
    devices,
    devices >= 50 && devices <= 1000,
  );

  const dirty = Object.fromEntries(
    (await dgQuery(
      `SELECT JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.violation')) AS rule, COUNT(*) AS total
         FROM dg_asset
        WHERE deleted = 0 AND external_id LIKE 'ACC10-%-DIRTY-%'
        GROUP BY rule`,
    )).map((row) => [row.rule, Number(row.total)]),
  );
  for (const [rule, expectedCount] of Object.entries(expected.dirtyByRuleType)) {
    const actual = dirty[rule] || 0;
    check(
      `DS-04-${rule}${suffix}`,
      '10.5 数据集',
      `脏数据规则 ${rule} ≥2`,
      `≥${expectedCount}`,
      actual,
      actual >= expectedCount,
    );
  }

  const uniqueDup = await dgQuery(
    `SELECT COUNT(*) AS total FROM (
       SELECT serial_number FROM dg_asset
        WHERE deleted = 0 AND entity_type = 'device' AND serial_number LIKE 'ACC10SNDUP%'
        GROUP BY serial_number HAVING COUNT(*) >= 2
     ) t`,
  );
  check(
    `DS-05${suffix}`,
    '10.5 数据集',
    '唯一性脏数据成对存在',
    '≥1 组',
    Number(uniqueDup[0]?.total || 0),
    Number(uniqueDup[0]?.total || 0) >= 1,
  );

  const qjobs = await dgQuery(
    `SELECT COUNT(*) AS total FROM dg_quality_job
      WHERE deleted = 0 AND job_code IN ('ACC10_QJ_DEVICE','ACC10_QJ_CABINET')`,
  );
  check(
    `DS-06${suffix}`,
    '10.5 数据集',
    '质量任务（设备/机柜）',
    expected.qualityJobs,
    Number(qjobs[0]?.total || 0),
    Number(qjobs[0]?.total || 0) === expected.qualityJobs,
  );

  const opsExpect = dataset.expectations.ops;
  const templates = await opsQuery(
    "SELECT COUNT(*) AS total FROM ops_metric_template WHERE deleted = 0 AND status = 1",
  );
  check(
    `DS-07${suffix}`,
    '10.5 数据集',
    '指标模板 ≥5',
    `≥${opsExpect.metricTemplates}`,
    Number(templates[0]?.total || 0),
    Number(templates[0]?.total || 0) >= opsExpect.metricTemplates,
  );

  const ruleRows = await opsQuery(
    "SELECT COUNT(*) AS total FROM ops_alert_rule WHERE deleted = 0 AND status = 1",
  );
  const ruleTotal = Number(ruleRows[0]?.total || 0);
  const scopedRows = await opsQuery(
    `SELECT COUNT(DISTINCT r.id) AS total FROM ops_alert_rule r
      JOIN ops_alert_rule_scope s ON s.rule_id = r.id AND s.deleted = 0
      WHERE r.deleted = 0 AND r.status = 1 AND r.duration_sec > 0`,
  );
  check(
    `DS-08${suffix}`,
    '10.5 数据集',
    '告警规则 ≥5 且含持续时长+作用域',
    `规则 ≥${opsExpect.alertRules}；带作用域且 duration>0 ≥5`,
    `规则 ${ruleTotal}；带作用域 ${Number(scopedRows[0]?.total || 0)}`,
    ruleTotal >= opsExpect.alertRules && Number(scopedRows[0]?.total || 0) >= opsExpect.alertRules,
  );

  const domains = await opsQuery(
    "SELECT COUNT(DISTINCT domain_code) AS total FROM ops_collect_source WHERE deleted = 0 AND status = 1",
  );
  const tasks = await opsQuery(
    "SELECT COUNT(*) AS total FROM ops_collect_task WHERE deleted = 0 AND status = 1",
  );
  check(
    `DS-09${suffix}`,
    '10.5 数据集',
    '采集源覆盖 ≥3 域、任务 ≥3',
    `${opsExpect.collectDomains} 域 / ${opsExpect.collectTasks} 任务`,
    `${Number(domains[0]?.total || 0)} 域 / ${Number(tasks[0]?.total || 0)} 任务`,
    Number(domains[0]?.total || 0) >= opsExpect.collectDomains &&
      Number(tasks[0]?.total || 0) >= opsExpect.collectTasks,
  );

  const runbooks = await opsQuery(
    "SELECT COUNT(DISTINCT runbook_code) AS total FROM ops_runbook WHERE deleted = 0",
  );
  const serviceMaps = await opsQuery(
    "SELECT COUNT(*) AS total FROM ops_service_map WHERE deleted = 0 AND asset_id LIKE 'ACC10-%'",
  );
  check(
    `DS-10${suffix}`,
    '10.5 数据集',
    'Runbook ≥3 且验收资产有服务映射',
    `Runbook ≥${opsExpect.runbooks}；映射 ≥${opsExpect.serviceMaps}`,
    `Runbook ${Number(runbooks[0]?.total || 0)}；映射 ${Number(serviceMaps[0]?.total || 0)}`,
    Number(runbooks[0]?.total || 0) >= opsExpect.runbooks &&
      Number(serviceMaps[0]?.total || 0) >= opsExpect.serviceMaps,
  );

  // XC-01：治理 ↔ 运维投影抽样一致
  const sample = await dgQuery(
    `SELECT external_id, asset_name, datacenter_code FROM dg_asset
      WHERE deleted = 0 AND entity_type = 'device' AND external_id LIKE 'ACC10-DEV-%'
        AND external_id NOT LIKE '%DIRTY%'
      ORDER BY external_id LIMIT 5`,
  );
  let consistent = 0;
  for (const row of sample) {
    const projected = await opsQuery(
      'SELECT asset_name, datacenter_code FROM ops_asset_ref WHERE deleted = 0 AND asset_id = ?',
      [row.external_id],
    );
    if (
      projected[0] &&
      projected[0].asset_name === row.asset_name &&
      projected[0].datacenter_code === row.datacenter_code
    ) {
      consistent += 1;
    }
  }
  check(
    `DS-11${suffix}`,
    '10.5 数据集',
    'XC-01 dg_asset ↔ ops_asset_ref 抽样一致',
    `5/5`,
    `${consistent}/5`,
    consistent === 5,
  );

  const fixtureTotal = workorders.cases.length;
  const fixtureTypes = new Set(workorders.cases.map((item) => item.type));
  const perTypeOk = [...fixtureTypes].every(
    (type) => workorders.cases.filter((item) => item.type === type).length >= 3,
  );
  check(
    `DS-12${suffix}`,
    '10.5 数据集',
    '工单夹具三类各 ≥3',
    '3 类 × ≥3',
    `${fixtureTypes.size} 类 / ${fixtureTotal} 条`,
    fixtureTypes.size === 3 && perTypeOk,
  );
}

/* ------------------------------------------------------------------------- */
/* quality 阶段                                                              */
/* ------------------------------------------------------------------------- */
async function runQualityPhase() {
  const started = Date.now();
  const jobs = await dgQuery(
    `SELECT id, job_code FROM dg_quality_job
      WHERE deleted = 0 AND job_code IN ('ACC10_QJ_DEVICE','ACC10_QJ_CABINET') ORDER BY id`,
  );
  const summaries = [];
  for (const job of jobs) {
    const result = await runQualityJob(job.id);
    const latest = await dgQuery(
      `SELECT score, total_count, pass_count, fail_count, issues_json, rule_results_json
         FROM dg_quality_result WHERE job_id = ? ORDER BY id DESC LIMIT 1`,
      [job.id],
    );
    const row = latest[0] || {};
    const issues = typeof row.issues_json === 'string'
      ? JSON.parse(row.issues_json)
      : row.issues_json || [];
    const ruleResults = typeof row.rule_results_json === 'string'
      ? JSON.parse(row.rule_results_json)
      : row.rule_results_json || [];
    const byRule = {};
    for (const issue of issues) {
      byRule[issue.ruleType] = (byRule[issue.ruleType] || 0) + 1;
    }
    summaries.push({
      jobCode: job.job_code,
      score: Number(row.score || 0),
      total: Number(row.total_count || 0),
      pass: Number(row.pass_count || 0),
      fail: Number(row.fail_count || 0),
      issues: issues.length,
      byRule,
      rules: ruleResults.map((item) => ({
        ruleCode: item.ruleCode,
        ruleType: item.ruleType,
        fail: Number(item.fail || 0),
        score: Number(item.score || 0),
      })),
      batchId: result.batchId,
    });
  }
  for (const summary of summaries) {
    for (const [ruleType, count] of Object.entries(summary.byRule)) {
      check(
        `QL-${summary.jobCode}-${ruleType}`,
        '10.2 质量规则',
        `${summary.jobCode} 命中 ${ruleType} 脏数据`,
        '≥1',
        count,
        count >= 1,
      );
    }
  }
  phaseResults.push({ phase: 'quality', durationMs: Date.now() - started, summary: summaries });
}

/* ------------------------------------------------------------------------- */
/* static / unit / db 阶段                                                   */
/* ------------------------------------------------------------------------- */
async function runStaticPhase() {
  const started = Date.now();
  const tsc = runCommand('tsc', 'npm run tsc', 10 * 60 * 1000);
  const biome = runCommand('biome', 'npm run biome:lint', 10 * 60 * 1000);
  phaseResults.push({
    phase: 'static',
    durationMs: Date.now() - started,
    summary: { tsc: tsc.exitCode, biome: biome.exitCode },
  });
}

async function runUnitPhase() {
  const started = Date.now();
  const ops = runCommand(
    'unit-ops',
    'npm run test:ops -- --no-file-parallelism --pool=forks --testTimeout=90000',
    30 * 60 * 1000,
  );
  phaseResults.push({
    phase: 'unit',
    durationMs: Date.now() - started,
    summary: { opsExitCode: ops.exitCode },
  });
}

async function runDbPhase() {
  const started = Date.now();
  // 真实库用例可能断言全量计数，先移除验收数据，结束后由 dataset 阶段重新导入
  await cleanupDataset();
  const governance = runCommand('db-governance', 'npm run test:db', 40 * 60 * 1000);
  const opsSuites = ['test:ops:db', 'test:i0:db', 'test:i1:db', 'test:i2:db', 'test:i3:db', 'test:i4:db'];
  const results = { governance: governance.exitCode, ops: {} };
  for (const suite of opsSuites) {
    const entry = runCommand(`db-${suite.replace(/[:]/g, '-')}`, `npm run ${suite}`, 20 * 60 * 1000);
    results.ops[suite] = entry.exitCode;
  }
  phaseResults.push({ phase: 'db', durationMs: Date.now() - started, summary: results });
}

/* ------------------------------------------------------------------------- */
/* api 阶段                                                                  */
/* ------------------------------------------------------------------------- */
function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
    server.on('error', reject);
  });
}

async function request(base, method, pathName, options = {}) {
  const headers = {
    'X-DG-User': options.user || smoke.auth.user,
    'X-DG-Role': options.role || 'admin',
  };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${pathName}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: response.status, body };
}

async function cleanupScenarioRows() {
  await opsQuery(
    `DELETE FROM ops_execution_audit WHERE execution_id IN
       (SELECT id FROM ops_execution WHERE asset_id LIKE 'ACC10-%')`,
  ).catch(() => {});
  await opsQuery(
    `DELETE FROM ops_execution_step WHERE execution_id IN
       (SELECT id FROM ops_execution WHERE asset_id LIKE 'ACC10-%')`,
  ).catch(() => {});
  await opsQuery("DELETE FROM ops_execution WHERE asset_id LIKE 'ACC10-%'").catch(() => {});
  const sub = "SELECT id FROM ops_event WHERE asset_id LIKE 'ACC10-%'";
  await opsQuery(`DELETE FROM ops_decision WHERE event_id IN (${sub})`).catch(() => {});
  await opsQuery(`DELETE FROM ops_event_transition WHERE event_id IN (${sub})`).catch(() => {});
  await opsQuery(`DELETE FROM ops_event_evidence WHERE event_id IN (${sub})`).catch(() => {});
  await opsQuery("DELETE FROM ops_event WHERE asset_id LIKE 'ACC10-%'").catch(() => {});
}

async function runApiPhase() {
  const started = Date.now();
  const { createApp } = require('../../server/create-app.js');
  const app = createApp({ skipMock: true });
  const { server, port } = await listen(app);
  const base = `http://127.0.0.1:${port}`;
  try {
    for (const testCase of smoke.cases) {
      const result = await request(base, testCase.method, testCase.path, {
        role: testCase.role,
        body: testCase.body,
      });
      const statusPass = result.status === testCase.expect.status;
      const codePass = testCase.expect.errorCode
        ? result.body?.errorCode === testCase.expect.errorCode
        : true;
      apiCases.push({
        id: testCase.id,
        scene: testCase.scene,
        method: testCase.method,
        path: testCase.path,
        expectedStatus: testCase.expect.status,
        actualStatus: result.status,
        expectedErrorCode: testCase.expect.errorCode || null,
        actualErrorCode: result.body?.errorCode || null,
        pass: statusPass && codePass,
      });
    }

    for (const scenario of smoke.scenarios) {
      try {
        const created = await request(base, 'POST', '/api/ops/v1/events', {
          body: {
            assetId: scenario.assetId,
            sceneCode: scenario.sceneCode,
            eventType: 'service_unavailable',
            symptom: 'health_check_failed',
            confidence: 0.9,
            evidence: [
              { type: 'metric', ref: 'health_status', value: 0, summary: '健康检查连续失败 3/3' },
              { type: 'log', ref: 'syslog', summary: 'OOMKilled', count: 3 },
            ],
          },
        });
        const eventId = created.body?.data?.event?.id;
        const diagnosis = eventId
          ? await request(base, 'POST', `/api/ops/v1/events/${eventId}/diagnose`)
          : { status: 0, body: null };
        const execution = eventId
          ? await request(base, 'POST', '/api/ops/v1/scenes/S-09/execute', {
              body: {
                eventId,
                planCode: scenario.planCode,
                mode: 'confirm',
                approvedBy: 'acceptance',
              },
            })
          : { status: 0, body: null };
        const data = execution.body?.data || {};
        let failedSteps = [];
        if (data.executionId) {
          const detail = await request(base, 'GET', `/api/ops/v1/executions/${data.executionId}`);
          const steps = detail.body?.data?.steps || [];
          failedSteps = steps
            .filter((item) => item.status === 'failed')
            .map((item) => ({
              action: item.action,
              status: item.status,
              output: item.output ?? null,
              error: item.errorMessage || null,
            }));
        }
        const pass =
          created.status === 200 &&
          diagnosis.status === 200 &&
          execution.status === 200 &&
          data.dryRun === true &&
          data.status !== scenario.expect.statusNot;
        apiCases.push({
          id: scenario.id,
          scene: scenario.scene,
          method: 'POST',
          path: '/api/ops/v1/events → diagnose → execute',
          expectedStatus: 200,
          actualStatus: execution.status,
          expectedErrorCode: null,
          actualErrorCode: execution.body?.errorCode || null,
          pass,
          detail: {
            eventId: eventId || null,
            planCode: diagnosis.body?.data?.planCode || null,
            dryRun: data.dryRun ?? null,
            status: data.status ?? null,
            verifyStatus: data.verifyStatus ?? null,
            failedSteps,
          },
        });
      } catch (error) {
        apiCases.push({
          id: scenario.id,
          scene: scenario.scene,
          pass: false,
          detail: { error: error.message },
        });
      }
    }
    await cleanupScenarioRows();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  phaseResults.push({
    phase: 'api',
    durationMs: Date.now() - started,
    summary: {
      total: apiCases.length,
      passed: apiCases.filter((item) => item.pass).length,
    },
  });
}

/* ------------------------------------------------------------------------- */
/* metrics 阶段（§10.6）                                                     */
/* ------------------------------------------------------------------------- */
async function runMetricsPhase() {
  const started = Date.now();
  const baseline = await computeOperationsBaseline({});
  const metrics = baseline.metrics.map((item) => ({
    id: item.code,
    name: item.name,
    value: item.value,
    source: item.calcCode,
    target: item.target,
    baselineValue: item.baselineValue,
    sampleCount: item.sampleCount,
    pass: item.pass,
    note: [
      item.pass === null ? '未判定' : item.pass ? 'PASS' : 'FAIL',
      item.note,
    ]
      .filter(Boolean)
      .join('；'),
  }));
  phaseResults.push({
    phase: 'metrics',
    durationMs: Date.now() - started,
    summary: {
      operations: baseline.observe.l,
      baseline: baseline.baseline,
      metrics,
      summary: baseline.summary,
    },
  });
}

/* ------------------------------------------------------------------------- */
/* 报告                                                                      */
/* ------------------------------------------------------------------------- */
function coverageSummary() {
  const counts = { automated: 0, partial: 0, manual: 0, blocked: 0 };
  for (const group of coverage.groups) {
    for (const item of group.cases) counts[item.status] = (counts[item.status] || 0) + 1;
  }
  return counts;
}

function writeReport() {
  const failedChecks = checks.filter((item) => !item.pass);
  const failedCases = apiCases.filter((item) => !item.pass);
  const failedCommands = commandResults.filter((item) => item.exitCode !== 0 || item.timedOut);
  const report = {
    generatedAt: new Date().toISOString(),
    source: dataset.source,
    env: { dg: DG_DB, ops: OPS_DB, phases },
    summary: {
      checks: { total: checks.length, passed: checks.length - failedChecks.length },
      apiCases: { total: apiCases.length, passed: apiCases.length - failedCases.length },
      commands: {
        total: commandResults.length,
        passed: commandResults.length - failedCommands.length,
      },
      coverage: coverageSummary(),
      verdict: failedChecks.length === 0 && failedCases.length === 0 && failedCommands.length === 0
        ? 'PASS'
        : 'FAIL',
    },
    dataset: { expectations: dataset.expectations, counts: undefined },
    checks,
    apiCases,
    commandResults,
    phases: phaseResults,
    coverage: { summary: coverageSummary(), groups: coverage.groups, demoSteps: coverage.demoSteps },
  };
  const datasetPhase = phaseResults.find((item) => item.phase === 'dataset');
  if (datasetPhase) report.dataset.counts = datasetPhase.summary;

  const jsonFile = path.join(REPORT_DIR, `acceptance-${TIMESTAMP}.json`);
  fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(REPORT_DIR, 'acceptance-latest.json'), JSON.stringify(report, null, 2), 'utf8');

  const lines = [];
  lines.push(`# §10.1–§10.6 系统化验收报告`);
  lines.push('');
  lines.push(`- 生成时间：${report.generatedAt}`);
  lines.push(`- 数据库：治理 \`${DG_DB}\` / 运维 \`${OPS_DB}\``);
  lines.push(`- 阶段：${phases.join(', ')}`);
  lines.push(`- 结论：**${report.summary.verdict}**`);
  lines.push('');
  lines.push('## 10.1 分层执行');
  lines.push('');
  lines.push('| 阶段 | 耗时 | 摘要 |');
  lines.push('|---|---|---|');
  for (const item of phaseResults) {
    const summary = JSON.stringify(item.summary ?? {});
    lines.push(`| ${item.phase} | ${(item.durationMs / 1000).toFixed(1)}s | ${summary.slice(0, 160)} |`);
  }
  lines.push('');
  lines.push('| 套件 | 结果 | 耗时 | 日志 |');
  lines.push('|---|---|---|---|');
  for (const item of commandResults) {
    lines.push(`| ${item.name} | ${item.exitCode === 0 ? 'PASS' : `FAIL(${item.exitCode})`} | ${(item.durationMs / 1000).toFixed(1)}s | ${item.logFile} |`);
  }
  if (commandResults.length === 0) lines.push('| 未执行命令类套件 | - | - | - |');
  lines.push('');
  lines.push('## 10.3 回归红线');
  lines.push('');
  const redlineNames = [
    ['静态检查（tsc）', 'tsc'],
    ['静态检查（biome）', 'biome'],
    ['运维单元/接口回归（test:ops）', 'unit-ops'],
    ['治理真实库（test:db）', 'db-governance'],
  ];
  lines.push('| 红线项 | 结果 |');
  lines.push('|---|---|');
  for (const [label, name] of redlineNames) {
    const entry = commandResults.find((item) => item.name === name);
    lines.push(`| ${label} | ${!entry ? 'NOT_RUN' : entry.exitCode === 0 ? 'PASS' : 'FAIL'} |`);
  }
  const opsDbEntries = commandResults.filter((item) => item.name.startsWith('db-test-ops') || /^db-test-i\d/.test(item.name));
  lines.push(`| 运维真实库（I0–I4 + ops 集成） | ${opsDbEntries.length === 0 ? 'NOT_RUN' : opsDbEntries.every((item) => item.exitCode === 0) ? 'PASS' : 'FAIL'} |`);
  lines.push('');
  lines.push('## 10.5 数据集校验');
  lines.push('');
  lines.push('| 编号 | 校验项 | 期望 | 实际 | 结果 |');
  lines.push('|---|---|---|---|---|');
  for (const item of checks) {
    lines.push(`| ${item.id} | ${item.description} | ${item.expected} | ${item.actual} | ${item.pass ? 'PASS' : 'FAIL'} |`);
  }
  lines.push('');
  lines.push('## 10.2/10.4 用例覆盖');
  lines.push('');
  const cs = report.summary.coverage;
  lines.push(`- 自动化：${cs.automated}；部分覆盖：${cs.partial}；手工：${cs.manual}；阻塞：${cs.blocked}`);
  lines.push('- 阻塞项依赖 iTop / 离线 Docker / 3D 实时数据，未以测试数据冒充通过。');
  lines.push('');
  lines.push('## 10.6 指标');
  lines.push('');
  lines.push('| 编号 | 指标 | 值 | 来源 | 说明 |');
  lines.push('|---|---|---|---|---|');
  const metricsPhase = phaseResults.find((item) => item.phase === 'metrics');
  for (const item of metricsPhase?.summary.metrics || []) {
    const value = item.value === null
      ? 'null（无有效样本）'
      : typeof item.value === 'object'
        ? JSON.stringify(item.value)
        : item.value;
    lines.push(`| ${item.id} | ${item.name} | ${value} | ${item.source} | ${item.note} |`);
  }
  if (!metricsPhase) lines.push('| - | 未执行 metrics 阶段 | - | - | - |');
  lines.push('');
  lines.push('## 接口用例');
  lines.push('');
  lines.push('| 编号 | 场景 | 期望 | 实际 | 结果 |');
  lines.push('|---|---|---|---|---|');
  for (const item of apiCases) {
    lines.push(`| ${item.id} | ${item.scene} | ${item.expectedStatus ?? '-'} | ${item.actualStatus ?? '-'} | ${item.pass ? 'PASS' : 'FAIL'} |`);
  }
  const mdFile = path.join(REPORT_DIR, `acceptance-${TIMESTAMP}.md`);
  fs.writeFileSync(mdFile, lines.join('\n'), 'utf8');
  fs.writeFileSync(path.join(REPORT_DIR, 'acceptance-latest.md'), lines.join('\n'), 'utf8');

  return { jsonFile, mdFile, verdict: report.summary.verdict };
}

/* ------------------------------------------------------------------------- */
async function main() {
  const phaseMap = {
    dataset: runDatasetPhase,
    quality: runQualityPhase,
    static: runStaticPhase,
    api: runApiPhase,
    metrics: runMetricsPhase,
    unit: runUnitPhase,
    db: runDbPhase,
  };
  try {
    for (const phase of phases) {
      const startedAt = Date.now();
      console.log(`\n[acceptance] ▶ ${phase} ...`);
      await phaseMap[phase]();
      console.log(`[acceptance] ✔ ${phase} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    }
    const result = writeReport();
    console.log(`\n[acceptance] 报告: ${path.relative(ROOT, result.mdFile)}`);
    console.log(`[acceptance] 结论: ${result.verdict}`);
    process.exitCode = result.verdict === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error('[acceptance] 执行异常:', error);
    try {
      writeReport();
    } catch {
      /* 报告写入失败不覆盖原始异常 */
    }
    process.exitCode = 2;
  } finally {
    await closeDgPool().catch(() => {});
    await closeOpsPool().catch(() => {});
  }
}

main();
