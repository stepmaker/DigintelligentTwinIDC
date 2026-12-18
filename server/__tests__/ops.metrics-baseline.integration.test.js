/**
 * §10.6 运营指标基线对照真实库验收（P1-3）。
 *
 * 门控：OPS_TEST_DB=1，且运维库名必须以 _test 结尾。
 * 覆盖：真实表取数（事件/执行/告警/质量结果/服务度量）→ 基线期与观察期对照，
 *       验证 M-01/M-02/M-04/M-09/M-11/M-12 可计算、可复现，L 指标同步输出，
 *       缺少样本的指标保持 null 不冒充达标。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runOpsMigrations } = require('../ops/migrate.js');
const { runMigrations: runGovernanceMigrations } = require('../governance/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const { query: dgQuery, closePool: closeGovernancePool } = require('../governance/db.js');
const { computeOperationsBaseline } = require('../ops/engines/operations-baseline.js');

const enabled = process.env.OPS_TEST_DB === '1';
const stamp = Date.now().toString(36);
const PREFIX = `MB${stamp}`.toUpperCase();
const SERVICE_ID = 990001;
const BASELINE = { start: '2025-03-01 00:00:00', end: '2025-04-01 00:00:00' };
const OBSERVE = { start: '2025-04-01 00:00:00', end: '2025-05-01 00:00:00' };
const state = { server: null, baseUrl: '' };

function addSeconds(text, seconds) {
  const date = new Date(`${text.replace(' ', 'T')}+08:00`);
  date.setSeconds(date.getSeconds() + seconds);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function seedEvent({ no, start, durationSec, status = 'closed' }) {
  const verifiedAt = addSeconds(start, durationSec);
  const result = await query(
    `INSERT INTO ops_event
       (event_no, scene_code, alert_id, asset_id, asset_name, event_type, symptom, severity,
        status, topology_path, impact_json, confidence, first_seen, last_seen, verified_at,
        dedup_key, create_time, update_time, deleted)
     VALUES (?, 'S-MB', NULL, ?, ?, 'fault', 'baseline-metrics', 3,
             ?, JSON_OBJECT('path', 'a>b'), JSON_OBJECT('services', JSON_ARRAY('svc')),
             0.9, ?, ?, ?, SHA2(?, 256), ?, ?, 0)`,
    [
      `${PREFIX}-EV-${no}`,
      `${PREFIX}-ASSET-${no}`,
      `指标基线事件 ${no}`,
      status,
      start,
      verifiedAt,
      verifiedAt,
      `${PREFIX}-${no}`,
      start,
      start,
    ],
  );
  return result.insertId;
}

async function seedExecution({ no, eventId, start, mode = 'auto', rollbackStatus = 'none' }) {
  await query(
    `INSERT INTO ops_execution
       (execution_no, event_id, scene_code, asset_id, runbook_code, runbook_version, mode,
        status, verify_status, operator_type, idempotency_key, dry_run, risk_level,
        rollback_status, started_at, finished_at, create_time, update_time, deleted)
     VALUES (?, ?, 'S-MB', ?, 'RB-MB', 1, ?, 'success', 'passed', 'system', ?, 0, 'low',
             ?, ?, ?, ?, ?, 0)`,
    [
      `${PREFIX}-EX-${no}`,
      eventId,
      `${PREFIX}-ASSET-${no}`,
      mode,
      `${PREFIX}-IDEM-${no}`,
      rollbackStatus,
      start,
      start,
      start,
      start,
    ],
  );
}

async function seedAlert({ no, firstTime, status }) {
  await query(
    `INSERT INTO ops_alert
       (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
        rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
        auto_clear, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, SHA2(?, 256), ?, '指标基线告警', 'device', '', 'device', 1, 'health_status',
             'major', '0', '1', ?, ?, ?, 1, ?, ?, 'system', 'system', 0)`,
    [
      `${PREFIX}-AL-${no}`,
      `${PREFIX}-${no}-${stamp}`,
      `${PREFIX}-ASSET-A${no}`,
      status,
      firstTime,
      firstTime,
      firstTime,
      firstTime,
    ],
  );
}

async function cleanup() {
  const executionIds = `SELECT id FROM ops_execution WHERE asset_id LIKE '${PREFIX}%'`;
  await query(`DELETE FROM ops_execution_audit WHERE execution_id IN (${executionIds})`).catch(() => {});
  await query(`DELETE FROM ops_execution_step WHERE execution_id IN (${executionIds})`).catch(() => {});
  await query("DELETE FROM ops_execution WHERE asset_id LIKE ?", [`${PREFIX}%`]).catch(() => {});
  const eventIds = `SELECT id FROM ops_event WHERE asset_id LIKE '${PREFIX}%'`;
  await query(`DELETE FROM ops_decision WHERE event_id IN (${eventIds})`).catch(() => {});
  await query(`DELETE FROM ops_event_transition WHERE event_id IN (${eventIds})`).catch(() => {});
  await query(`DELETE FROM ops_event_evidence WHERE event_id IN (${eventIds})`).catch(() => {});
  await query("DELETE FROM ops_event WHERE asset_id LIKE ?", [`${PREFIX}%`]).catch(() => {});
  await query("DELETE FROM ops_alert WHERE asset_id LIKE ?", [`${PREFIX}%`]).catch(() => {});
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE ?", [`${PREFIX}%`]).catch(() => {});
  await dgQuery('DELETE FROM dg_quality_result WHERE batch_id LIKE ?', [`${PREFIX}%`]).catch(() => {});
  await dgQuery('DELETE FROM dg_service_metric WHERE service_id = ?', [SERVICE_ID]).catch(() => {});
}

describe.skipIf(!enabled)('运营指标基线对照（§10.6）', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行指标基线用例: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';

    const logger = { info() {}, warn() {}, error() {} };
    await runOpsMigrations(logger);
    await runGovernanceMigrations(logger);
    await cleanup();
    await seedFixtures();

    const app = createApp({ skipMock: true });
    await new Promise((resolve, reject) => {
      state.server = app.listen(0, '127.0.0.1', resolve);
      state.server.on('error', reject);
    });
    state.baseUrl = `http://127.0.0.1:${state.server.address().port}/api/ops/v1`;
  }, 180000);

  afterAll(async () => {
    await cleanup().catch(() => {});
    if (state.server) await new Promise((resolve) => state.server.close(resolve));
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });

  it('基线期与观察期真实取数：6 项指标可计算且达标判定可复现', async () => {
    const result = await computeOperationsBaseline({
      sceneCode: 'S-MB',
      operatorCount: 5,
      baselineStart: BASELINE.start,
      baselineEnd: BASELINE.end,
      observeStart: OBSERVE.start,
      observeEnd: OBSERVE.end,
    });

    expect(result.metrics).toHaveLength(12);
    const byCode = Object.fromEntries(result.metrics.map((item) => [item.code, item]));

    // M-01 自动处置率：4 条应处置告警中 2 条自动闭环 = 50%
    expect(byCode['M-01'].value).toBe(50);
    expect(byCode['M-01'].pass).toBe(true);

    // M-02 MTTR：观察期 4 条事件共 200s → 0.8333 分钟；基线 2 条共 300s → 2.5 分钟
    expect(byCode['M-02'].value).toBeCloseTo(200 / 4 / 60, 4);
    expect(byCode['M-02'].baselineValue).toBeCloseTo(300 / 2 / 60, 4);
    expect(byCode['M-02'].pass).toBe(true);

    // M-04 告警量降幅：基线 10 条 → 观察 4 条 = 60%
    expect(byCode['M-04'].value).toBe(60);
    expect(byCode['M-04'].pass).toBe(true);

    // M-09 执行可靠性：4 次真实执行全部成功，回退 1/1 成功
    expect(byCode['M-09'].value).toBe(100);
    expect(byCode['M-09'].detail.rollbackRate).toBe(100);
    expect(byCode['M-09'].pass).toBe(true);

    // M-11 数据服务可用性：1000/1000 调用成功
    expect(byCode['M-11'].value).toBe(100);
    expect(byCode['M-11'].pass).toBe(true);

    // M-12 质量六性：5 条规则全部 ≥95 分
    expect(byCode['M-12'].value).toBe(100);
    expect(byCode['M-12'].pass).toBe(true);

    // 缺少样本/标注的指标保持 null，不判定
    expect(byCode['M-03'].value).toBeNull();
    expect(byCode['M-03'].pass).toBeNull();
    expect(byCode['M-05'].value).toBeNull();
    expect(byCode['M-06'].value).toBeNull();

    // L 指标：4 条观察期事件全部闭环
    expect(result.observe.l.l01.rate).toBe(1);
    expect(result.observe.l.l04.mttrMinutes).toBeCloseTo(200 / 4 / 60, 2);
    expect(result.baseline.l).toBeTruthy();
    expect(result.summary.computed).toBeGreaterThanOrEqual(6);
  });

  it('基线查询接口可访问并返回同一口径', async () => {
    const queryString = new URLSearchParams({
      sceneCode: 'S-MB',
      operatorCount: '5',
      baselineStart: BASELINE.start,
      baselineEnd: BASELINE.end,
      observeStart: OBSERVE.start,
      observeEnd: OBSERVE.end,
    });
    const response = await fetch(
      `${state.baseUrl}/effects/operations-baseline?${queryString.toString()}`,
      { headers: { 'X-DG-User': 'mb-tester', 'X-DG-Role': 'admin' } },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.metrics).toHaveLength(12);
    expect(body.data.metrics.find((item) => item.code === 'M-12').value).toBe(100);
  });
});

async function seedFixtures() {
  // 基线期：2 条闭环事件（各 150s） + 10 条告警
  const baseEvent1 = await seedEvent({ no: 'B1', start: '2025-03-10 10:00:00', durationSec: 150 });
  const baseEvent2 = await seedEvent({ no: 'B2', start: '2025-03-11 10:00:00', durationSec: 150 });
  await seedExecution({ no: 'B1', eventId: baseEvent1, start: '2025-03-10 10:00:00' });
  await seedExecution({ no: 'B2', eventId: baseEvent2, start: '2025-03-11 10:00:00', mode: 'suggest' });
  for (let index = 0; index < 10; index += 1) {
    await seedAlert({ no: `BA${index}`, firstTime: '2025-03-15 08:00:00', status: 0 });
  }

  // 观察期：4 条闭环事件（各 50s，其中 2 条自动执行）+ 4 条已清除告警
  const observeEvents = [];
  for (let index = 0; index < 4; index += 1) {
    const eventId = await seedEvent({
      no: `O${index}`,
      start: '2025-04-15 10:00:00',
      durationSec: 50,
    });
    observeEvents.push(eventId);
    await seedExecution({
      no: `O${index}`,
      eventId,
      start: '2025-04-15 10:00:00',
      mode: index < 2 ? 'auto' : 'suggest',
      rollbackStatus: index === 0 ? 'success' : 'none',
    });
  }
  for (let index = 0; index < 4; index += 1) {
    await seedAlert({ no: `OA${index}`, firstTime: '2025-04-20 08:00:00', status: 2 });
  }

  // 在管机柜投影：人均机柜数需要
  await query(
    `INSERT INTO ops_asset_ref
       (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code, cabinet_code,
        status, sync_time, create_time, update_time, deleted)
     VALUES (?, ?, '指标基线机柜', 'cabinet', 'device', 'DC-MB', 'CAB-MB', 'active', ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE deleted = 0, update_time = VALUES(update_time)`,
    [`${PREFIX}-CAB`, `${PREFIX}-CAB`, '2025-04-15 00:00:00', '2025-04-15 00:00:00', '2025-04-15 00:00:00'],
  );

  // 数据服务调用度量：基线 999/1000，观察 1000/1000
  await dgQuery(
    `INSERT INTO dg_service_metric
       (service_id, stat_date, call_count, success_count, fail_count, avg_latency_ms, p95_latency_ms,
        throttled_count, degrade_count, create_time)
     VALUES (?, '2025-03-15', 1000, 999, 1, 130, 150, 0, 0, '2025-03-15 00:00:00'),
            (?, '2025-04-15', 1000, 1000, 0, 110, 120, 0, 0, '2025-04-15 00:00:00')
     ON DUPLICATE KEY UPDATE call_count = VALUES(call_count), success_count = VALUES(success_count),
       p95_latency_ms = VALUES(p95_latency_ms)`,
    [SERVICE_ID, SERVICE_ID],
  );

  // 数据质量规则结果：观察期 5 条规则全部 ≥95 分
  const ruleResults = JSON.stringify(
    Array.from({ length: 5 }, (_, index) => ({ ruleCode: `r${index}`, score: 98 })),
  );
  await dgQuery(
    `INSERT INTO dg_quality_result
       (job_id, batch_id, entity_code, total_count, pass_count, fail_count, score,
        issues_json, start_time, end_time, create_time)
     VALUES (9001, ?, 'mb_entity', 10, 10, 0, 98, JSON_ARRAY(), '2025-04-15 01:00:00',
             '2025-04-15 01:05:00', '2025-04-15 01:05:00')`,
    [`${PREFIX}-Q`],
  );
  // 注入 rule_results_json（该列由迁移扩展，避免与旧库结构冲突时失败）
  await dgQuery(
    'UPDATE dg_quality_result SET rule_results_json = ? WHERE batch_id = ?',
    [ruleResults, `${PREFIX}-Q`],
  );
}
