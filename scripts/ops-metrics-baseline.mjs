/**
 * §10.6 运营指标基线报告
 *
 * 用法（在 3d-datacenter 下执行）：
 *   npm run metrics:baseline
 *   node scripts/ops-metrics-baseline.mjs --observe-start=2026-10-01 --observe-end=2026-11-01
 *   node scripts/ops-metrics-baseline.mjs --baseline-start=2026-09-01 --baseline-end=2026-10-01
 *   node scripts/ops-metrics-baseline.mjs --operator-count=8 --scene=S-01
 *
 * 输出：testdata/acceptance-10/report/ops-metrics-<ts>.{json,md}
 * 纪律：样本不足或缺少基线时 value/pass 为 null，不伪造达标。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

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
const OPS_DB = String(args['ops-db'] || process.env.OPS_DB_NAME || 'itop_ops_test');
const DG_DB = String(args['dg-db'] || process.env.DG_DB_NAME || 'itop_dg_test');
const allowNonTest = Boolean(args['allow-non-test']);
if (!allowNonTest && (!OPS_DB.endsWith('_test') || !DG_DB.endsWith('_test'))) {
  console.error(`拒绝执行：运维库与治理库名必须以 _test 结尾（当前 ${OPS_DB} / ${DG_DB}）`);
  process.exit(2);
}

Object.assign(process.env, {
  NODE_ENV: 'test',
  OPS_DB_HOST: process.env.OPS_DB_HOST || '127.0.0.1',
  OPS_DB_PORT: process.env.OPS_DB_PORT || '13306',
  OPS_DB_USER: process.env.OPS_DB_USER || 'itop',
  OPS_DB_PASSWORD: process.env.OPS_DB_PASSWORD || 'itop_pass',
  OPS_DB_NAME: OPS_DB,
  DG_DB_HOST: process.env.DG_DB_HOST || process.env.OPS_DB_HOST || '127.0.0.1',
  DG_DB_PORT: process.env.DG_DB_PORT || process.env.OPS_DB_PORT || '13306',
  DG_DB_USER: process.env.DG_DB_USER || process.env.OPS_DB_USER || 'itop',
  DG_DB_PASSWORD: process.env.DG_DB_PASSWORD || process.env.OPS_DB_PASSWORD || 'itop_pass',
  DG_DB_NAME: DG_DB,
  OPS_ENABLE_SCHEDULER: 'false',
  OPS_EVENT_DETECTOR_ENABLED: 'false',
});

const { computeOperationsBaseline } = require('../server/ops/engines/operations-baseline.js');
const { closeOpsPool } = require('../server/ops/db.js');
const { closePool: closeGovernancePool } = require('../server/governance/db.js');

const REPORT_DIR = path.join(ROOT, 'testdata', 'acceptance-10', 'report');
fs.mkdirSync(REPORT_DIR, { recursive: true });
const TIMESTAMP = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

function displayValue(item) {
  if (item.value === null) return 'null（无有效样本）';
  if (item.code === 'M-09') {
    const rollback = item.detail?.rollbackRate;
    return `${item.value}%（回退成功率 ${rollback === null || rollback === undefined ? 'null' : `${rollback}%`}）`;
  }
  return `${item.value}${item.code === 'M-07' ? ' 柜/人' : ''}`;
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# §10.6 运营指标基线报告');
  lines.push('');
  lines.push(`- 生成时间：${report.generatedAt}`);
  lines.push(`- 场景：${report.sceneCode || '平台级'}`);
  lines.push(`- 观察期：${report.observe.start} ～ ${report.observe.end}`);
  lines.push(
    report.baseline
      ? `- 基线期：${report.baseline.start} ～ ${report.baseline.end}`
      : '- 基线期：未提供（降幅/提升类目标不判定）',
  );
  lines.push(
    `- 汇总：已计算 ${report.summary.computed}/${report.summary.total}，达标 ${report.summary.passed}，不达标 ${report.summary.failed}，未判定 ${report.summary.undetermined}`,
  );
  lines.push('');
  lines.push('| 编号 | 指标 | 目标 | 观察值 | 基线值 | 达标 | 样本 | 说明 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const item of report.metrics) {
    const pass = item.pass === null ? '未判定' : item.pass ? 'PASS' : 'FAIL';
    lines.push(
      `| ${item.code} | ${item.name} | ${item.target || '-'} | ${displayValue(item)} | ${
        item.baselineValue === null ? '-' : item.baselineValue
      } | ${pass} | ${item.sampleCount} | ${item.note || '-'} |`,
    );
  }
  lines.push('');
  lines.push('## L 指标（观察期）');
  lines.push('');
  lines.push('| 编号 | 指标 | 结果 |');
  lines.push('|---|---|---|');
  const l = report.observe.l;
  lines.push(`| L-01 | 事件闭环率 | ${l.l01.rate === null ? 'null' : `${l.l01.rate}%`}（${l.l01.closed}/${l.l01.total}） |`);
  lines.push(`| L-02 | 自动闭环率 | ${l.l02.rate === null ? 'null' : `${l.l02.rate}%`}（${l.l02.autoClosed}/${l.l02.total}） |`);
  lines.push(`| L-03 | 链路断点率 | 描述 ${l.l03.descriptionBreak}／决策 ${l.l03.decisionBreak}／执行 ${l.l03.executeBreak}／验证 ${l.l03.verifyBreak} |`);
  lines.push(`| L-04 | 平均闭环时长 | ${l.l04.mttrMinutes === null ? 'null' : `${l.l04.mttrMinutes} 分钟`}（样本 ${l.l04.sample}） |`);
  lines.push(`| L-05 | 决策采纳率 | ${l.l05.rate === null ? 'null' : `${l.l05.rate}%`}（${l.l05.accepted}/${l.l05.total}） |`);
  lines.push(`| L-06 | 知识复用率 | ${l.l06.rate === null ? 'null' : `${l.l06.rate}%`}（${l.l06.reused}/${l.l06.total}） |`);
  lines.push(`| L-07 | 误动作率 | ${l.l07.rate === null ? 'null' : `${l.l07.rate}%`}（${l.l07.wrong}/${l.l07.total}） |`);
  lines.push('');
  lines.push('> 说明：value 为 null 表示窗口内无有效样本或缺少基线，按方案要求不判定达标。');
  return lines.join('\n');
}

async function main() {
  const report = await computeOperationsBaseline({
    sceneCode: args.scene || null,
    operatorCount: args['operator-count'],
    baselineStart: args['baseline-start'],
    baselineEnd: args['baseline-end'],
    observeStart: args['observe-start'],
    observeEnd: args['observe-end'],
  });
  const jsonFile = path.join(REPORT_DIR, `ops-metrics-${TIMESTAMP}.json`);
  const mdFile = path.join(REPORT_DIR, `ops-metrics-${TIMESTAMP}.md`);
  fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(mdFile, renderMarkdown(report), 'utf8');
  console.log(`[metrics] 已计算 ${report.summary.computed}/${report.summary.total}，达标 ${report.summary.passed}，不达标 ${report.summary.failed}`);
  console.log(`[metrics] 报告: ${path.relative(ROOT, mdFile)}`);
  process.exitCode = 0;
}

main()
  .catch((error) => {
    console.error('[metrics] 执行失败:', error);
    process.exitCode = 2;
  })
  .finally(async () => {
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });
