/**
 * P0-2 iTop 联调冒烟（真实 iTop 实例）
 *
 * 用法（在 3d-datacenter 下执行，需 iTop 已启动）：
 *   node scripts/itop-live-smoke.mjs
 *   node scripts/itop-live-smoke.mjs --ops-db=itop_ops_test
 *
 * 覆盖：
 *   1. UserRequest / Incident / Change 三类工单建单（core/create）；
 *   2. 建单后按 ref 回读（core/get），确认工单真实存在；
 *   3. 告警转单链路：平台写入合成告警 → createTicketForAlert → 关联表与告警回填；
 *   4. 生成 report/itop-live-<ts>.{json,md}。
 *
 * 说明：SLA 与流转依赖 iTop 组织/服务/触发器配置，本脚本只验证 REST 建单与回读，
 *       不伪造 SLA 达标；相关结论以 iTop 配置就绪情况标注。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const REPORT_DIR = path.join(ROOT, 'testdata', 'acceptance-10', 'report');

/** 读取 .env（只补缺失变量，不覆盖已有环境） */
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function parseArgs(argv) {
  const result = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const body = item.slice(2);
    const index = body.indexOf('=');
    if (index >= 0) result[body.slice(0, index)] = body.slice(index + 1);
    else result[body] = true;
  }
  return result;
}

loadDotEnv();
const args = parseArgs(process.argv.slice(2));
const OPS_DB = String(args['ops-db'] || process.env.OPS_DB_NAME || 'itop_ops_test');
if (!OPS_DB.endsWith('_test')) {
  console.error(`拒绝执行：运维库名必须以 _test 结尾（当前 ${OPS_DB}）`);
  process.exit(2);
}
Object.assign(process.env, {
  OPS_DB_HOST: process.env.OPS_DB_HOST || '127.0.0.1',
  OPS_DB_PORT: process.env.OPS_DB_PORT || '13306',
  OPS_DB_USER: process.env.OPS_DB_USER || 'itop',
  OPS_DB_PASSWORD: process.env.OPS_DB_PASSWORD || 'itop_pass',
  OPS_DB_NAME: OPS_DB,
  OPS_ENABLE_SCHEDULER: 'false',
  OPS_EVENT_DETECTOR_ENABLED: 'false',
  OPS_ITOP_BASE_URL: process.env.OPS_ITOP_BASE_URL || process.env.ITOP_BASE_URL || 'http://127.0.0.1:8080',
  OPS_ITOP_API_USER: process.env.OPS_ITOP_API_USER || process.env.ITOP_API_USER || '',
  OPS_ITOP_API_KEY: process.env.OPS_ITOP_API_KEY || process.env.ITOP_API_KEY || '',
  OPS_ITOP_ORG_ID: process.env.OPS_ITOP_ORG_ID || '1',
});

const { runOpsMigrations } = require('../server/ops/migrate.js');
const { query, closeOpsPool } = require('../server/ops/db.js');
const { itopRequest, createTicketForAlert, resolveItopConfig } = require('../server/ops/linkage/itop.js');
const { formatNow } = require('../server/ops/common/utils.js');

const TIMESTAMP = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const TAG = `SMOKE-${Date.now().toString(36).toUpperCase()}`;
const results = [];

function record(name, detail, pass, note = '') {
  results.push({ name, detail, pass, note });
  console.log(`[itop] ${name}: ${pass ? 'PASS' : 'FAIL'}${note ? ` (${note})` : ''}`);
}

async function createTicketForClass(ticketClass) {
  const config = resolveItopConfig();
  const fields = {
    title: `[${TAG}] ${ticketClass} 联调工单`,
    description: `平台 P0-2 联调：${ticketClass} 建单与回读，时间 ${formatNow()}`,
  };
  if (config.orgId) fields.org_id = String(config.orgId);
  if (config.callerId) fields.caller_id = String(config.callerId);

  const parsed = await itopRequest(
    'core/create',
    {
      class: ticketClass,
      fields,
      comment: `${TAG} 自动创建 ${ticketClass}`,
      output_fields: 'id,ref,status',
    },
    { config, retries: 0 },
  );
  const objects = parsed.objects || {};
  const key = Object.keys(objects)[0];
  if (!key) throw new Error(`未返回对象: ${JSON.stringify(parsed).slice(0, 300)}`);
  const created = objects[key].fields || {};
  const ref = created.ref || objects[key].key;
  const readBack = await itopRequest(
    'core/get',
    {
      class: ticketClass,
      key: `SELECT ${ticketClass} WHERE ref = '${ref}'`,
      output_fields: 'id,ref,title,status',
    },
    { config, retries: 0 },
  );
  const readObjects = readBack.objects || {};
  const readKey = Object.keys(readObjects)[0];
  return {
    ref,
    id: created.id || null,
    status: readKey ? readObjects[readKey].fields?.status ?? null : null,
    readBack: Boolean(readKey),
  };
}

async function alertToTicket() {
  const now = formatNow();
  const alertNo = `SMOKE${Date.now().toString(36).toUpperCase()}`.slice(0, 32);
  const fingerprint = createHash('sha256').update(`${TAG}-alert`).digest('hex');
  const inserted = await query(
    `INSERT INTO ops_alert
       (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
        rule_id, metric_code, level, alert_value, threshold, status, auto_clear,
        first_time, last_time, create_time, update_time, deleted)
     VALUES (?, ?, 'smoke-asset-01', '联调设备', 'device', '', 'device', 0, 'smoke_metric',
             'warning', '95', '90', 0, 1, ?, ?, ?, ?, 0)`,
    [alertNo, fingerprint, now, now, now, now],
  );
  const alertId = inserted.insertId;
  try {
    const result = await createTicketForAlert(alertId, { operator: 'itop-smoke' });
    const rel = await query(
      'SELECT ticket_id, ticket_class FROM ops_itop_ticket_rel WHERE alert_id = ?',
      [alertId],
    );
    const alertRow = await query('SELECT ticket_id FROM ops_alert WHERE id = ?', [alertId]);
    return {
      alertId,
      ticketId: result.ticketId,
      ticketClass: result.ticketClass,
      relCreated: rel.length === 1,
      alertUpdated: alertRow[0]?.ticket_id === result.ticketId,
      duplicated: Boolean(result.duplicated),
    };
  } finally {
    await query('DELETE FROM ops_itop_ticket_rel WHERE alert_id = ?', [alertId]).catch(() => {});
    await query('DELETE FROM ops_alert WHERE id = ?', [alertId]).catch(() => {});
  }
}

async function main() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const config = resolveItopConfig();
  console.log(`[itop] baseUrl=${config.baseUrl} user=${config.apiUser || '(empty)'} db=${OPS_DB}`);
  if (!config.baseUrl || !config.apiUser || !config.apiKey) {
    throw new Error('未配置 iTop 连接（OPS_ITOP_BASE_URL / OPS_ITOP_API_USER / OPS_ITOP_API_KEY）');
  }
  await runOpsMigrations({ info() {}, warn() {}, error() {} });

  for (const ticketClass of ['UserRequest', 'Incident', 'Change']) {
    try {
      const created = await createTicketForClass(ticketClass);
      record(
        `${ticketClass} 建单与回读`,
        created,
        Boolean(created.ref && created.readBack),
        created.ref ? `ref=${created.ref} status=${created.status ?? '-'}` : '',
      );
    } catch (error) {
      record(`${ticketClass} 建单与回读`, { error: error.message }, false, error.message.slice(0, 160));
    }
  }

  try {
    const linkage = await alertToTicket();
    record(
      '告警转工单（createTicketForAlert）',
      linkage,
      Boolean(linkage.ticketId && linkage.relCreated && linkage.alertUpdated),
      `ticket=${linkage.ticketId}`,
    );
  } catch (error) {
    record('告警转工单（createTicketForAlert）', { error: error.message }, false, error.message.slice(0, 200));
  }

  const pass = results.every((item) => item.pass);
  const report = {
    timestamp: new Date().toISOString(),
    tag: TAG,
    itop: { baseUrl: config.baseUrl, apiUser: config.apiUser, orgId: config.orgId },
    opsDb: OPS_DB,
    results,
    pass,
    note: 'SLA/流转需 iTop 组织、服务与触发器配置就绪后补测；本报告仅验证 REST 建单、回读与平台告警转单链路。',
  };
  const jsonFile = path.join(REPORT_DIR, `itop-live-${TIMESTAMP}.json`);
  fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const lines = [
    '# iTop 联调冒烟报告（P0-2）',
    '',
    `- 时间：${report.timestamp}`,
    `- iTop：${config.baseUrl}（用户 ${config.apiUser}）`,
    `- 运维库：${OPS_DB}`,
    '',
    '| 项目 | 结果 | 明细 |',
    '|---|---|---|',
    ...results.map(
      (item) =>
        `| ${item.name} | ${item.pass ? 'PASS' : 'FAIL'} | ${JSON.stringify(item.detail).slice(0, 240)} |`,
    ),
    '',
    `- 结论：${pass ? '建单、回读与告警转单链路通过' : '存在未通过项，见上表'}`,
    `- 边界：${report.note}`,
  ];
  const mdFile = path.join(REPORT_DIR, `itop-live-${TIMESTAMP}.md`);
  fs.writeFileSync(mdFile, `${lines.join('\n')}\n`, 'utf8');
  console.log(`[itop] 报告：${path.relative(ROOT, jsonFile)} / ${path.relative(ROOT, mdFile)}`);

  await closeOpsPool().catch(() => {});
  if (!pass) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error('[itop] 失败:', error.message);
  await closeOpsPool().catch(() => {});
  process.exitCode = 1;
});
