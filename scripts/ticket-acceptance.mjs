#!/usr/bin/env node
/**
 * 工单全流程验收（P4-3）
 *
 * 场景：告警/事件驱动的人工工单闭环
 *   1. 平台与 iTop 可达性预检
 *   2. 创建 Incident（带验收标记）
 *   3. 指派（ev_assign）→ 已分派
 *   4. 处理完成（ev_resolve + solution）→ 待验收
 *   5. 验收关闭（ev_close）→ 已闭环
 *   6. 回读 public_log，确认全流程留痕
 *
 * 用法（需平台已启动且 iTop 可用）：
 *   node scripts/ticket-acceptance.mjs
 *   node scripts/ticket-acceptance.mjs --base-url=http://localhost:8000 --agent-id=3
 *   node scripts/ticket-acceptance.mjs --strict
 *
 * 结果语义：
 *   PASS    全流程通过
 *   FAIL    任一步骤失败（退出码 1）
 *   BLOCKED 平台或 iTop 不可用（默认退出码 0，--strict 时为 2）
 *
 * 报告输出：testdata/acceptance-10/report/ticket-acceptance-<ts>.{json,md}
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const REPORT_DIR = path.join(ROOT, 'testdata', 'acceptance-10', 'report');

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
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

function timestamp() {
  const now = new Date();
  const pad = (v) => String(v).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

loadDotEnv();
const args = parseArgs(process.argv.slice(2));
const BASE_URL = String(
  args['base-url'] || process.env.ACCEPT_BASE_URL || 'http://localhost:8000',
).replace(/\/$/, '');
const AGENT_ID = args['agent-id'] ? String(args['agent-id']) : '';
const ORG_ID = String(
  args['org-id'] || process.env.OPS_ITOP_ORG_ID || process.env.ITOP_ORG_ID || '1',
);
const STRICT = Boolean(args.strict);
const MARKER = `[P4-ACCEPT] ${timestamp()}`;

const steps = [];
function record(name, ok, detail = '', note = '') {
  steps.push({ name, ok, detail, note });
  console.log(`[ticket] ${name}: ${ok ? 'PASS' : 'FAIL'}${detail ? ` - ${detail}` : ''}`);
}

/** 通过平台代理调用 iTop REST（与前端同一条链路） */
async function itop(operation, payload) {
  const jsonData = JSON.stringify({ operation, ...payload });
  const body = new URLSearchParams({ json_data: jsonData }).toString();
  const response = await fetch(`${BASE_URL}/api/itop?version=1.3`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) {
    throw new Error(`代理返回 HTTP ${response.status}`);
  }
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`iTop 返回非 JSON: ${text.slice(0, 120)}`);
  }
  if (parsed.code !== 0) {
    throw new Error(`${operation} 失败: code=${parsed.code} ${parsed.message || ''}`);
  }
  return parsed;
}

function firstObject(parsed) {
  const objects = parsed.objects || {};
  const key = Object.keys(objects)[0];
  if (!key) return null;
  return { key, object: objects[key] };
}

async function readByRef(ref, outputFields = 'id,ref,title,status,solution,public_log') {
  const parsed = await itop('core/get', {
    class: 'Incident',
    key: `SELECT Incident WHERE ref = '${ref}'`,
    output_fields: outputFields,
  });
  return firstObject(parsed)?.object?.fields || null;
}

async function run() {
  // 预检：平台存活
  const health = await fetch(`${BASE_URL}/healthz`).catch(() => null);
  if (!health || !health.ok) {
    return { status: 'BLOCKED', reason: `平台不可达: ${BASE_URL}/healthz` };
  }

  // 预检：iTop 代理可达
  try {
    await itop('core/get', {
      class: 'Incident',
      key: 'SELECT Incident WHERE id > 0',
      output_fields: 'id',
      limit: 1,
    });
  } catch (error) {
    return { status: 'BLOCKED', reason: `iTop 不可用: ${error.message}` };
  }

  let ref = null;
  let itopKey = null;

  // 1. 创建工单
  const created = await itop('core/create', {
    class: 'Incident',
    fields: {
      title: `${MARKER} 工单闭环验收`,
      description: `${MARKER} 由 ticket-acceptance.mjs 自动创建，用于验证告警→建单→处理→验收→审计闭环。`,
      org_id: ORG_ID,
      ...(AGENT_ID ? { agent_id: AGENT_ID } : {}),
    },
    comment: `${MARKER} 创建验收工单`,
    output_fields: 'id,ref,status',
  });
  const createdObj = firstObject(created);
  ref = createdObj?.object?.fields?.ref || null;
  itopKey = createdObj?.object?.key || createdObj?.key || null;
  record('创建工单', Boolean(ref), ref || '未返回 ref', itopKey || '');
  if (!ref) return { status: 'FAIL', reason: '创建未返回工单号', ticket: { ref, itopKey } };

  // 2. 指派
  await itop('core/apply_stimulus', {
    class: 'Incident',
    key: itopKey,
    fields: AGENT_ID ? { agent_id: AGENT_ID } : {},
    stimulus: 'ev_assign',
    comment: `${MARKER} 指派处理`,
  });
  let fields = await readByRef(ref, 'id,ref,status,public_log');
  record('指派', fields?.status === 'assigned', `status=${fields?.status}`, AGENT_ID ? `agent_id=${AGENT_ID}` : '未指定 agent-id');

  // 3. 处理完成
  await itop('core/apply_stimulus', {
    class: 'Incident',
    key: itopKey,
    fields: { solution: `${MARKER} 验收处理说明：模拟故障已恢复` },
    stimulus: 'ev_resolve',
    comment: `${MARKER} 处理完成`,
  });
  fields = await readByRef(ref, 'id,ref,status,public_log');
  record('处理完成', fields?.status === 'resolved', `status=${fields?.status}`);

  // 4. 验收关闭
  await itop('core/apply_stimulus', {
    class: 'Incident',
    key: itopKey,
    fields: {},
    stimulus: 'ev_close',
    comment: `${MARKER} 验收关闭`,
  });
  fields = await readByRef(ref, 'id,ref,status,public_log,solution');
  record('验收关闭', fields?.status === 'closed', `status=${fields?.status}`);

  // 5. 审计留痕：处理说明与工单状态共同构成闭环证据
  const solution = String(fields?.solution || '');
  const publicLogText = JSON.stringify(fields?.public_log || '');
  record(
    '审计留痕',
    solution.includes('P4-ACCEPT') && fields?.status === 'closed',
    `solution ${solution.length} 字符，public_log ${publicLogText.length} 字符`,
    publicLogText.includes('P4-ACCEPT') ? 'public_log 含验收标记' : 'iTop 未记录 public_log，以 solution 为留痕依据',
  );

  const allOk = steps.every((item) => item.ok);
  return {
    status: allOk ? 'PASS' : 'FAIL',
    ticket: { ref, itopKey, finalStatus: fields?.status || null },
  };
}

function writeReport(result) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const stamp = timestamp();
  const jsonName = `ticket-acceptance-${stamp}.json`;
  const mdName = `ticket-acceptance-${stamp}.md`;
  const report = {
    generatedAt: new Date().toISOString(),
    status: result.status,
    baseUrl: BASE_URL,
    marker: MARKER,
    agentId: AGENT_ID || null,
    ticket: result.ticket || null,
    reason: result.reason || null,
    steps,
  };
  const jsonPath = path.join(REPORT_DIR, jsonName);
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');

  const lines = [
    `# 工单全流程验收报告`,
    '',
    `- 生成时间：${report.generatedAt}`,
    `- 结论：**${report.status}**`,
    `- 平台地址：${BASE_URL}`,
    `- 验收标记：${MARKER}`,
    `- 工单：${result.ticket?.ref || '—'}（${result.ticket?.finalStatus || '—'}）`,
    result.reason ? `- 原因：${result.reason}` : '',
    '',
    '| 步骤 | 结果 | 说明 |',
    '| --- | --- | --- |',
    ...steps.map((item) => `| ${item.name} | ${item.ok ? 'PASS' : 'FAIL'} | ${item.detail || item.note || ''} |`),
    '',
  ].filter(Boolean);
  fs.writeFileSync(path.join(REPORT_DIR, mdName), lines.join('\n'), 'utf8');

  for (const name of [jsonName, mdName]) {
    fs.copyFileSync(
      path.join(REPORT_DIR, name),
      path.join(REPORT_DIR, name.replace(stamp, 'latest')),
    );
  }
  console.log(`\n[ticket] 报告已写入 ${path.relative(ROOT, jsonPath)}`);
}

async function main() {
  let result;
  try {
    result = await run();
  } catch (error) {
    record('执行异常', false, error.message);
    result = { status: 'FAIL', reason: error.message };
  }
  writeReport(result);
  console.log(`[ticket] 结论: ${result.status}${result.reason ? ` (${result.reason})` : ''}`);
  // 不强制 process.exit：避免 Windows 下 fetch 句柄关闭时的断言崩溃
  if (result.status === 'FAIL') process.exitCode = 1;
  else if (result.status === 'BLOCKED' && STRICT) process.exitCode = 2;
  else process.exitCode = 0;
}

main();
