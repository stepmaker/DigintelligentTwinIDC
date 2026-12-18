/**
 * I3 决策与执行真实 MySQL 集成验收。
 * 仅允许 OPS_TEST_DB=1 且库名以 _test 结尾；覆盖迁移、事件去重、证据校验、
 * 决策准入、受控执行、幂等、回退、接管、误动作降级、灰度、检测与 L 指标。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runOpsMigrations, listSqlFiles } = require('../ops/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const { closePool: closeGovernancePool } = require('../governance/db.js');
const { formatNow } = require('../ops/common/utils.js');
const actions = require('../ops/engines/executor-actions.js');

const enabled = process.env.OPS_TEST_DB === '1';
const DC = 'DC-I3';
const CAB = 'CAB-I3';
const SRV_A = 'I3-SRV-A';
const SRV_B = 'I3-SRV-B';
const SRV_C = 'I3-SRV-C';
const SRV_D = 'I3-SRV-D';
const SERVICE = 'SVC-I3-ORDER';
const state = { server: null, baseUrl: '', eventA: null, eventB: null, eventC: null, executionA: null };

const api = async (path, options = {}) => {
  const { method = 'GET', role = 'admin', body, headers: extra = {}, user = 'i3-tester' } = options;
  const headers = { 'X-DG-User': user, 'X-DG-Role': role, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${state.baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 保留原文用于诊断 */
  }
  return { status: response.status, body: json, text };
};

async function cleanup() {
  const sub = "SELECT id FROM ops_execution WHERE asset_id LIKE 'I3-%'";
  await query(`DELETE FROM ops_execution_audit WHERE execution_id IN (${sub})`);
  await query(`DELETE FROM ops_execution_step WHERE execution_id IN (${sub})`);
  await query("DELETE FROM ops_execution WHERE asset_id LIKE 'I3-%'");
  const events = "SELECT id FROM ops_event WHERE asset_id LIKE 'I3-%'";
  await query(`DELETE FROM ops_decision WHERE event_id IN (${events})`);
  await query(`DELETE FROM ops_event_transition WHERE event_id IN (${events})`);
  await query(`DELETE FROM ops_event_evidence WHERE event_id IN (${events})`);
  await query("DELETE FROM ops_event WHERE asset_id LIKE 'I3-%'");
  await query('DELETE FROM ops_autonomy_cert');
  await query("UPDATE ops_gray_rule SET status = 'enabled', mode = 'suggest' WHERE scene_code IN ('S-07','S-08','S-09')");
  await query("UPDATE ops_scene SET current_autonomy = 'A2' WHERE scene_code IN ('S-07','S-08','S-09')");
  await query("DELETE FROM ops_alert WHERE asset_id LIKE 'I3-%'");
  await query("DELETE FROM ops_metric_latest WHERE asset_id LIKE 'I3-%'");
  await query("DELETE FROM ops_metric_rollup WHERE asset_id LIKE 'I3-%'");
  await query("DELETE FROM ops_service_map WHERE service_code = ?", [SERVICE]);
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'I3-%'");
}

async function seedAsset(assetId, name) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_asset_ref
       (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code, cabinet_code,
        status, sync_time, create_time, update_time, deleted)
     VALUES (?, ?, ?, 'device', 'device', ?, ?, 'active', ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE asset_name = VALUES(asset_name), datacenter_code = VALUES(datacenter_code),
       cabinet_code = VALUES(cabinet_code), deleted = 0, update_time = VALUES(update_time)`,
    [assetId, assetId, name, DC, CAB, now, now, now],
  );
}

async function seedService(assetId) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_service_map
       (service_code, service_name, asset_id, tenant_code, criticality, status, owner_name,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, 'i3 订单服务', ?, 't-i3', 'critical', 1, 'i3-tester', ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE status = 1, criticality = 'critical', deleted = 0,
       update_time = VALUES(update_time)`,
    [SERVICE, assetId, now, now],
  );
}

async function seedHealthAlert(assetId, level = 'critical') {
  const now = formatNow();
  const rules = await query('SELECT id FROM ops_alert_rule ORDER BY id LIMIT 1');
  const ruleId = rules[0]?.id;
  if (!ruleId) throw new Error('缺少 ops_alert_rule 种子，无法创建告警');
  const result = await query(
    `INSERT INTO ops_alert
       (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
        rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
        auto_clear, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, SHA2(?, 256), ?, ?, 'device', '', 'device', ?, 'health_status', ?,
             '0', '1', 0, ?, ?, 1, ?, ?, 'system', 'system', 0)`,
    [
      `AL-I3-${assetId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      `${assetId}-${Date.now()}`,
      assetId,
      `i3 ${assetId}`,
      ruleId,
      level,
      now,
      now,
      now,
      now,
    ],
  );
  return result.insertId;
}

const evidence = (ref = 'health_status') => [
  { type: 'metric', ref, value: 0, summary: '健康检查连续失败 3/3' },
  { type: 'log', ref: 'syslog', summary: 'OOMKilled', count: 3 },
];

describe.skipIf(!enabled)('I3 决策与执行真实库验收', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行 I3 集成测试: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';
    process.env.OPS_EVENT_DETECTOR_ENABLED = 'false';
    process.env.OPS_EXECUTOR_MODE = 'live';
    process.env.OPS_EXECUTOR_WHITELIST =
      'service_restart,check_preconditions,collect_diagnostics,verify_health,escalate_and_isolate';

    // 测试注入：真实重启命令不落到宿主机，由测试替换为可观测的成功返回
    actions.handlers.service_restart = async (context) => {
      if (context.dryRun) return { planned: true };
      return { restarted: true, testOverride: true, assetId: context.event.assetId };
    };

    const logger = { info() {}, warn() {}, error() {} };
    state.migrations = await runOpsMigrations(logger);
    state.secondMigration = await runOpsMigrations(logger);
    state.versions = await query('SELECT version, status FROM ops_schema_version ORDER BY version');
    await cleanup();

    await seedAsset(SRV_A, 'i3 订单节点 A');
    await seedAsset(SRV_B, 'i3 订单节点 B');
    await seedAsset(SRV_C, 'i3 订单节点 C');
    await seedAsset(SRV_D, 'i3 无映射节点 D');
    await seedService(SRV_A);
    await seedService(SRV_B);
    await seedService(SRV_C);
    await seedHealthAlert(SRV_B);
    await seedHealthAlert(SRV_D);

    const app = createApp({ skipMock: true });
    await new Promise((resolve, reject) => {
      state.server = app.listen(0, '127.0.0.1', resolve);
      state.server.on('error', reject);
    });
    state.baseUrl = `http://127.0.0.1:${state.server.address().port}/api/ops/v1`;
  }, 180000);

  afterAll(async () => {
    if (state.server) await new Promise((resolve) => state.server.close(resolve));
    await cleanup().catch(() => {});
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });

  it('迁移 013 幂等且 I3 表齐全、Runbook 种子存在', async () => {
    expect(state.secondMigration).toEqual([]);
    expect(state.versions.some((row) => row.version === '013_i3_decision' && row.status === 'success')).toBe(true);
    expect(state.versions).toHaveLength(listSqlFiles().length);
    const tables = await query(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN ('ops_event','ops_event_evidence','ops_event_transition','ops_decision',
            'ops_runbook','ops_runbook_step','ops_execution','ops_execution_step',
            'ops_execution_audit','ops_gray_rule','ops_autonomy_cert')`,
    );
    expect(tables).toHaveLength(11);
    const runbooks = await query("SELECT runbook_code FROM ops_runbook WHERE scene_code = 'S-09' AND deleted = 0");
    expect(runbooks.some((row) => row.runbook_code === 'RB-S09-RESTART-SERVICE')).toBe(true);
  });

  it('事件证据不足时拒绝创建', async () => {
    const result = await api('/events', {
      method: 'POST',
      body: {
        assetId: SRV_A,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        evidence: [{ type: 'metric', ref: 'health_status', value: 0 }],
      },
    });
    expect(result.status).toBe(400);
    expect(result.body.errorMessage).toContain('证据');
  });

  it('创建事件并去重合并证据', async () => {
    const first = await api('/events', {
      method: 'POST',
      body: {
        assetId: SRV_A,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        confidence: 0.9,
        evidence: evidence(),
      },
    });
    expect(first.status).toBe(200);
    expect(first.body.data.duplicated).toBe(false);
    state.eventA = first.body.data.event;
    expect(state.eventA.topologyPath.length).toBeGreaterThanOrEqual(3);
    expect(state.eventA.impact.services).toContain(SERVICE);

    const second = await api('/events', {
      method: 'POST',
      body: {
        assetId: SRV_A,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        evidence: evidence(),
      },
    });
    expect(second.status).toBe(200);
    expect(second.body.data.duplicated).toBe(true);
    expect(second.body.data.event.id).toBe(state.eventA.id);

    const detail = await api(`/events/${state.eventA.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.evidence.length).toBeGreaterThanOrEqual(4);
  });

  it('诊断生成决策并给出 A3 准入结论', async () => {
    const result = await api(`/events/${state.eventA.id}/diagnose`, { method: 'POST' });
    expect(result.status).toBe(200);
    expect(result.body.data.planCode).toBe('RB-S09-RESTART-SERVICE');
    expect(result.body.data.a3Eligible).toBe(true);
    expect(result.body.data.suggestedMode).toBe('auto');
    const detail = await api(`/events/${state.eventA.id}`);
    expect(detail.body.data.status).toBe('deciding');
    expect(detail.body.data.decisions.length).toBeGreaterThanOrEqual(1);
  });

  it('confirm 执行真实链路并自动闭环', async () => {
    const result = await api('/scenes/S-09/execute', {
      method: 'POST',
      body: { eventId: state.eventA.id, planCode: 'RB-S09-RESTART-SERVICE', mode: 'confirm', approvedBy: 'i3-tester' },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.duplicated).toBe(false);
    expect(result.body.data.status).toBe('success');
    expect(result.body.data.verifyStatus).toBe('passed');
    expect(result.body.data.dryRun).toBe(false);
    state.executionA = result.body.data.executionId;

    const execution = await api(`/executions/${state.executionA}`);
    expect(execution.status).toBe(200);
    expect(execution.body.data.dryRun).toBe(false);
    expect(execution.body.data.audits.some((item) => item.action === 'start')).toBe(true);
    expect(execution.body.data.audits.some((item) => item.action === 'finish')).toBe(true);
    expect(execution.body.data.steps.length).toBeGreaterThanOrEqual(5);

    const detail = await api(`/events/${state.eventA.id}`);
    expect(detail.body.data.status).toBe('closed');
    expect(detail.body.data.verifiedAt).toBeTruthy();
  });

  it('同事件重复提交只保留一个执行实例', async () => {
    for (let index = 0; index < 2; index += 1) {
      const result = await api('/scenes/S-09/execute', {
        method: 'POST',
        body: { eventId: state.eventA.id, planCode: 'RB-S09-RESTART-SERVICE', mode: 'confirm', approvedBy: 'i3-tester' },
      });
      expect(result.status).toBe(200);
      expect(result.body.data.duplicated).toBe(true);
      expect(result.body.data.executionId).toBe(state.executionA);
    }
  });

  it('auto 模式缺少 Idempotency-Key 被拒绝', async () => {
    const result = await api('/scenes/S-09/execute', {
      method: 'POST',
      body: { eventId: state.eventA.id, planCode: 'RB-S09-RESTART-SERVICE', mode: 'auto', approvedBy: 'policy' },
    });
    expect(result.status).toBe(400);
    expect(result.body.errorMessage).toContain('Idempotency-Key');
  });

  it('未生成 A3 决策时 auto 被拒绝', async () => {
    const created = await api('/events', {
      method: 'POST',
      body: {
        assetId: SRV_C,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        evidence: evidence(),
      },
    });
    expect(created.status).toBe(200);
    state.eventC = created.body.data.event;
    const result = await api('/scenes/S-09/execute', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'i3-auto-1' },
      body: { eventId: state.eventC.id, planCode: 'RB-S09-RESTART-SERVICE', mode: 'auto', approvedBy: 'policy' },
    });
    expect(result.status).toBe(409);
    expect(result.body.errorMessage).toContain('A3');
  });

  it('验证失败自动回退并升级事件', async () => {
    const created = await api('/events', {
      method: 'POST',
      body: {
        assetId: SRV_B,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        evidence: evidence(),
      },
    });
    expect(created.status).toBe(200);
    state.eventB = created.body.data.event;
    const result = await api('/scenes/S-09/execute', {
      method: 'POST',
      body: { eventId: state.eventB.id, planCode: 'RB-S09-RESTART-SERVICE', mode: 'confirm', approvedBy: 'i3-tester' },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.status).toBe('rolled_back');
    expect(result.body.data.rollbackStatus).toBe('success');
    expect(result.body.data.verifyStatus).toBe('failed');

    const detail = await api(`/events/${state.eventB.id}`);
    expect(detail.body.data.status).toBe('escalated');
  });

  it('L 指标基于真实执行数据可算', async () => {
    const result = await api('/operations/metrics?sceneCode=S-09');
    expect(result.status).toBe(200);
    const data = result.body.data;
    expect(data.l01.total).toBeGreaterThanOrEqual(2);
    expect(data.l01.closed).toBeGreaterThanOrEqual(1);
    expect(data.l01.rate).not.toBeNull();
    expect(data.l04.mttrMinutes).not.toBeNull();
    expect(data.execution.realTotal).toBeGreaterThanOrEqual(2);
    expect(data.execution.successRate).not.toBeNull();
    expect(data.audit.rate).toBe(1);
  });

  it('Runbook DSL 校验接口可拒绝非法动作', async () => {
    const result = await api('/runbooks/validate', {
      method: 'POST',
      body: {
        code: 'RB-BAD',
        name: 'bad',
        sceneCode: 'S-09',
        risk: 'medium',
        modes: ['confirm'],
        steps: [{ id: 'a', action: 'rm_rf', timeout: 10, on_fail: 'abort' }],
      },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.valid).toBe(false);
    expect(result.body.data.errors.join(' ')).toContain('白名单');
  });

  it('灰度规则可更新并读取', async () => {
    const saved = await api('/gray-rules', {
      method: 'POST',
      body: { sceneCode: 'S-09', datacenterCode: '*', mode: 'auto', ratio: 0.5, status: 'enabled' },
    });
    expect(saved.status).toBe(200);
    const list = await api('/gray-rules?sceneCode=S-09');
    const rule = list.body.data.list.find((item) => item.datacenterCode === '*');
    expect(rule.mode).toBe('auto');
    expect(rule.ratio).toBe(0.5);
  });

  it('检测规则从真实告警产生事件并给出决策', async () => {
    const result = await api('/events/detect', { method: 'POST', body: { limit: 20 } });
    expect(result.status).toBe(200);
    expect(result.body.data.detected.created).toBeGreaterThanOrEqual(1);
    expect(result.body.data.decisions.decided).toBeGreaterThanOrEqual(1);
    const list = await api('/events?sceneCode=S-09&keyword=I3-SRV-D');
    expect(list.status).toBe(200);
    expect(list.body.data.total).toBeGreaterThanOrEqual(1);
  });

  it('A3 认证因样本不足被拒绝并记录阻断原因', async () => {
    const result = await api('/adaptive/autonomy/certify', {
      method: 'POST',
      body: { sceneCode: 'S-09', level: 'A3', reviewer: 'i3-reviewer' },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.eligible).toBe(false);
    expect(result.body.data.status).toBe('rejected');
    expect(result.body.data.blockers.length).toBeGreaterThan(0);
    const certs = await api('/adaptive/autonomy/certs?sceneCode=S-09');
    expect(certs.body.data.total).toBeGreaterThanOrEqual(1);
  });

  it('运行中执行可人工接管并强制回退', async () => {
    const now = formatNow();
    const inserted = await query(
      `INSERT INTO ops_execution
         (execution_no, event_id, scene_code, asset_id, runbook_code, runbook_version, mode, status,
          verify_status, operator_type, operator_name, idempotency_key, dry_run, risk_level,
          rollback_status, manual_flag, input_json, started_at, create_time, update_time,
          create_by, update_by, deleted)
       VALUES (?, ?, 'S-09', ?, 'RB-S09-RESTART-SERVICE', 1, 'confirm', 'running',
               'pending', 'human', 'i3-tester', NULL, 0, 'medium', 'none', 'none', '{}', ?, ?, ?,
               'i3-tester', 'i3-tester', 0)`,
      ['EX-I3-TAKEOVER', state.eventC.id, SRV_C, now, now, now],
    );
    const executionId = inserted.insertId;

    const takeover = await api(`/executions/${executionId}/takeover`, { method: 'POST' });
    expect(takeover.status).toBe(200);
    expect(takeover.body.data.status).toBe('takeover');
    const eventDetail = await api(`/events/${state.eventC.id}`);
    expect(eventDetail.body.data.status).toBe('escalated');

    const rollback = await api(`/executions/${executionId}/rollback`, { method: 'POST' });
    expect(rollback.status).toBe(200);
    expect(rollback.body.data.rollbackStatus).toBe('success');
    const execution = await api(`/executions/${executionId}`);
    expect(execution.body.data.status).toBe('rolled_back');
    expect(execution.body.data.audits.some((item) => item.action === 'takeover')).toBe(true);
  });

  it('标记误动作触发场景降级与灰度暂停', async () => {
    const list = await api('/executions?sceneCode=S-09&status=rolled_back');
    const target = list.body.data.list[0];
    expect(target).toBeTruthy();
    const flagged = await api(`/executions/${target.id}/flag`, { method: 'POST', body: { flag: 'wrong' } });
    expect(flagged.status).toBe(200);
    expect(flagged.body.data.downgrade.currentLevel).toBe('A1');
    const rules = await api('/gray-rules?sceneCode=S-09');
    const rule = rules.body.data.list.find((item) => item.datacenterCode === '*');
    expect(rule.status).toBe('paused');
  });

  it('viewer 只读角色不能执行', async () => {
    const denied = await api('/scenes/S-09/execute', {
      method: 'POST',
      role: 'viewer',
      body: { eventId: state.eventA.id, mode: 'confirm', approvedBy: 'x' },
    });
    expect(denied.status).toBe(403);
  });
});
