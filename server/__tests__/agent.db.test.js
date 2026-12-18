/**
 * 智能体模块 L4 数据库集成骨架（方案 V1.1 §13.1.2 / §13.2）
 *
 * 仅在 AGENT_TEST_DB=1 且库名以 _test 结尾时执行，避免误连生产库。
 * 骨架期先落地三条对账 SQL（孤儿结论、孤儿引用、越权执行），
 * 这三条在空库或健康库上都必须返回 0 行；迁移幂等、落点对齐、
 * trace_id 贯通等用例以实现后的实断言补充。
 */
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { query, closeOpsPool } = require('../ops/db.js');
const { closePool: closeGovernancePool } = require('../governance/db.js');

const enabled = process.env.AGENT_TEST_DB === '1' && process.env.OPS_TEST_DB === '1';
const dbName = process.env.OPS_DB_NAME || '';
const safeDb = /_test$/.test(dbName);

/** 对账 SQL（§13.1.2）：只读，不修改任何数据 */
const RECONCILIATION = {
  orphanDecision: `
    SELECT d.id FROM ops_decision d
    LEFT JOIN ops_event_evidence e ON e.event_id = d.event_id
    WHERE e.id IS NULL
  `,
  orphanKnowledge: `
    SELECT ev.id FROM ops_event_evidence ev
    LEFT JOIN ops_knowledge k ON k.id = ev.ref_id
    WHERE ev.evidence_type = 'rag' AND k.id IS NULL
  `,
  unauthorizedExecution: `
    SELECT id FROM ops_execution
    WHERE create_by LIKE 'agent:%' AND approved_by IS NOT NULL
  `,
};

const guarded = enabled ? describe : describe.skip;

guarded('智能体 L4 集成（真实 MySQL）', () => {
  it('测试库名必须以 _test 结尾', () => {
    expect(safeDb).toBe(true);
  });

  it('对账表齐全（ops_event / ops_event_evidence / ops_decision / ops_execution / ops_knowledge）', async () => {
    const rows = await query(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = DATABASE()
         AND table_name IN ('ops_event','ops_event_evidence','ops_decision','ops_execution','ops_knowledge')`,
    );
    const names = rows.map((row) => row.name);
    expect(names).toHaveLength(5);
  }, 60000);

  it('对账：不存在无证据的决策结论', async () => {
    const rows = await query(RECONCILIATION.orphanDecision);
    expect(rows).toHaveLength(0);
  }, 60000);

  it('对账：不存在指向缺失知识的 rag 证据', async () => {
    const rows = await query(RECONCILIATION.orphanKnowledge);
    expect(rows).toHaveLength(0);
  }, 60000);

  it('对账：Agent 产出的执行单不得携带 approved_by', async () => {
    const rows = await query(RECONCILIATION.unauthorizedExecution);
    expect(rows).toHaveLength(0);
  }, 60000);

  it('评估集一致性：frozen 必须带 checksum 且样本量达标（P0-04）', async () => {
    const rows = await query(
      `SELECT scene_code, status, checksum, positive_count, negative_count,
              required_positive, required_negative
         FROM ops_scene_dataset
        WHERE status = 'frozen'`,
    );
    const invalid = rows.filter(
      (row) =>
        !row.checksum ||
        Number(row.positive_count) < Number(row.required_positive) ||
        Number(row.negative_count) < Number(row.required_negative),
    );
    expect(invalid).toHaveLength(0);
  }, 60000);

  it('权限种子就位：agent:* 六个权限点均存在（P0-05）', async () => {
    const rows = await query(
      `SELECT perm_code FROM dg_sys_permission WHERE perm_code LIKE 'agent:%' AND deleted = 0`,
    );
    expect(rows.map((row) => row.perm_code).sort()).toEqual([
      'agent:read',
      'agent:train:admin',
      'agent:train:author',
      'agent:train:learn',
      'agent:train:review',
      'agent:write',
    ]);
  }, 60000);

  it.todo('迁移连续执行两次后表结构与行数一致（032/033 幂等）');
  it.todo('trace_id 在 agent_step / ops_event / ops_oper_log 三表缺失率为 0');
  it.todo('摘要写入 ops_alert_event 后 ops_alert.status 与 level 未变');
  it.todo('实训库连接串与生产库不同，跨库 JOIN 被拒绝');
});

afterAll(async () => {
  if (!enabled) return;
  await closeOpsPool();
  await closeGovernancePool();
});
