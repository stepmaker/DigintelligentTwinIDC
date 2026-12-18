/**
 * I4 自适应与运营真实 MySQL 集成验收。
 * 仅允许 OPS_TEST_DB=1 且库名以 _test 结尾；覆盖迁移、漂移扫描与再训练、
 * 知识沉淀闭环、自治认证门槛、运营复盘、A4 例外与只读权限。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runOpsMigrations, listSqlFiles } = require('../ops/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const { closePool: closeGovernancePool } = require('../governance/db.js');
const { formatNow } = require('../ops/common/utils.js');

const enabled = process.env.OPS_TEST_DB === '1';
const DC = 'DC-I4';
const CAB = 'CAB-I4';
const ASSET = 'I4-SRV-1';
const MODEL = 'MODEL-I4-DEMO';
const DATASET = 'DS-I4-FROZEN';
const state = { server: null, baseUrl: '', eventId: null, caseId: null, modelId: null, datasetId: null };

const api = async (path, options = {}) => {
  const { method = 'GET', role = 'admin', body, user = 'i4-tester' } = options;
  const headers = { 'X-DG-User': user, 'X-DG-Role': role };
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
    /* 保留原文 */
  }
  return { status: response.status, body: json, text };
};

async function cleanup() {
  await query(`DELETE FROM ops_knowledge_ref WHERE knowledge_id IN (SELECT knowledge_id FROM ops_case WHERE asset_id LIKE 'I4-%' AND knowledge_id IS NOT NULL)`);
  await query(`DELETE FROM ops_knowledge WHERE id IN (SELECT knowledge_id FROM ops_case WHERE asset_id LIKE 'I4-%' AND knowledge_id IS NOT NULL)`);
  await query('DELETE FROM ops_case WHERE asset_id LIKE ?', ['I4-%']);
  await query(`DELETE FROM ops_execution_audit WHERE execution_id IN (SELECT id FROM ops_execution WHERE asset_id LIKE 'I4-%')`);
  await query(`DELETE FROM ops_execution_step WHERE execution_id IN (SELECT id FROM ops_execution WHERE asset_id LIKE 'I4-%')`);
  await query("DELETE FROM ops_execution WHERE asset_id LIKE 'I4-%'");
  await query(`DELETE FROM ops_decision WHERE event_id IN (SELECT id FROM ops_event WHERE asset_id LIKE 'I4-%')`);
  await query(`DELETE FROM ops_event_transition WHERE event_id IN (SELECT id FROM ops_event WHERE asset_id LIKE 'I4-%')`);
  await query(`DELETE FROM ops_event_evidence WHERE event_id IN (SELECT id FROM ops_event WHERE asset_id LIKE 'I4-%')`);
  await query("DELETE FROM ops_event WHERE asset_id LIKE 'I4-%'");
  await query('DELETE FROM ops_retrain_request WHERE model_code = ?', [MODEL]);
  await query('DELETE FROM ops_model_drift WHERE model_code = ?', [MODEL]);
  await query(
    'DELETE FROM ops_model_eval WHERE model_id IN (SELECT id FROM ops_model WHERE model_code = ?)',
    [MODEL],
  );
  await query('DELETE FROM ops_model WHERE model_code = ?', [MODEL]);
  await query('DELETE FROM ops_scene_dataset WHERE dataset_code = ?', [DATASET]);
  await query("DELETE FROM ops_review_report WHERE review_no LIKE 'RV-%'");
  await query("DELETE FROM ops_a4_exception WHERE scene_code = 'S-09'");
  await query("DELETE FROM ops_alert WHERE asset_id LIKE 'I4-%'");
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'I4-%'");
}

async function seedAsset() {
  const now = formatNow();
  await query(
    `INSERT INTO ops_asset_ref
       (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code, cabinet_code,
        status, sync_time, create_time, update_time, deleted)
     VALUES (?, ?, 'i4 订单节点', 'device', 'device', ?, ?, 'active', ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE asset_name = VALUES(asset_name), deleted = 0, update_time = VALUES(update_time)`,
    [ASSET, ASSET, DC, CAB, now, now, now],
  );
}

async function seedDatasetAndModel() {
  const now = formatNow();
  await query(
    `INSERT INTO ops_scene_dataset
       (dataset_code, dataset_name, scene_code, version, window_start, window_end,
        required_positive, required_negative, positive_count, negative_count, sample_count,
        label_definition, source_type, source_ref, confidence, status, owner_name,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, 'i4 冻结评估集', 'S-09', 1, '2026-01-01 00:00:00', ?, 10, 10, 50, 50, 100,
             'i4 验收口径', 'history', 'i4-integration', 1, 'frozen', 'i4-tester', ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE status = 'frozen', deleted = 0, update_time = VALUES(update_time)`,
    [DATASET, now, now, now],
  );
  const rows = await query('SELECT id FROM ops_scene_dataset WHERE dataset_code = ? AND deleted = 0', [DATASET]);
  state.datasetId = rows[0].id;
  const result = await query(
    `INSERT INTO ops_model
       (model_code, model_name, scene_code, model_type, version, status, feature_codes,
        training_dataset_ref, dataset_id, owner_name, description, create_time, update_time,
        create_by, update_by, deleted)
     VALUES (?, 'i4 服务异常模型', 'S-09', 'statistical', 'v1', 'published',
             JSON_ARRAY('health_fail_ratio_5m', 'restart_count_1h'), 'i4-integration', ?,
             'i4-tester', 'I4 漂移验收模型', ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE status = 'published', deleted = 0, update_time = VALUES(update_time)`,
    [MODEL, state.datasetId, now, now],
  );
  if (result.insertId) {
    state.modelId = result.insertId;
  } else {
    const existing = await query('SELECT id FROM ops_model WHERE model_code = ? AND version = ? AND deleted = 0', [MODEL, 'v1']);
    state.modelId = existing[0].id;
  }
}

async function seedEval(evalNo, accuracy, minutesAgo) {
  const now = formatNow(new Date(Date.now() - minutesAgo * 60 * 1000));
  await query(
    `INSERT INTO ops_model_eval
       (eval_no, model_id, dataset_id, accuracy, recall, false_positive_rate, latency_ms,
        baseline_metrics, sample_count, eval_checksum, evaluated_by, create_time)
     VALUES (?, ?, ?, ?, 0.9, 0.05, 12.5, NULL, 100, SHA2(?, 256), 'i4-tester', ?)
     ON DUPLICATE KEY UPDATE accuracy = VALUES(accuracy), create_time = VALUES(create_time)`,
    [evalNo, state.modelId, state.datasetId, accuracy, `${evalNo}-${accuracy}`, now],
  );
}

describe.skipIf(!enabled)('I4 自适应与运营真实库验收', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行 I4 集成测试: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';
    process.env.OPS_EVENT_DETECTOR_ENABLED = 'false';
    process.env.OPS_EXECUTOR_MODE = 'dry-run';
    process.env.OPS_DRIFT_THRESHOLD = '0.1';

    const logger = { info() {}, warn() {}, error() {} };
    state.migrations = await runOpsMigrations(logger);
    state.secondMigration = await runOpsMigrations(logger);
    state.versions = await query('SELECT version, status FROM ops_schema_version ORDER BY version');
    await cleanup();
    await seedAsset();
    await seedDatasetAndModel();
    await seedEval('EVAL-I4-BASE', 0.92, 120);
    await seedEval('EVAL-I4-LATEST', 0.7, 10);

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

  it('迁移 014 幂等且 I4 表齐全', async () => {
    expect(state.secondMigration).toEqual([]);
    expect(state.versions.some((row) => row.version === '014_i4_adaptive' && row.status === 'success')).toBe(true);
    expect(state.versions).toHaveLength(listSqlFiles().length);
    const tables = await query(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN ('ops_model_drift','ops_retrain_request','ops_case',
            'ops_review_report','ops_a4_exception')`,
    );
    expect(tables).toHaveLength(5);
  });

  it('漂移扫描识别准确率退化并自动生成再训练申请', async () => {
    const result = await api('/adaptive/drift/scan', { method: 'POST', body: { modelCode: MODEL } });
    expect(result.status).toBe(200);
    expect(result.body.data.scanned).toBeGreaterThanOrEqual(1);
    expect(result.body.data.drift).toBeGreaterThanOrEqual(1);
    const items = result.body.data.list.filter((item) => item.modelCode === MODEL);
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe('drift');
    expect(items[0].triggered).toBe(true);
    expect(items[0].driftScore).toBeGreaterThan(0.1);

    const requests = await api(`/adaptive/retrain-requests?modelCode=${MODEL}`);
    expect(requests.status).toBe(200);
    expect(requests.body.data.total).toBeGreaterThanOrEqual(1);
    state.retrainId = requests.body.data.list[0].id;
  });

  it('再训练申请可审批并发布新版本、旧版本退役', async () => {
    const approved = await api(`/adaptive/retrain-requests/${state.retrainId}/approve`, {
      method: 'POST',
      body: { approvedBy: 'i4-approver' },
    });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');

    const published = await api(`/adaptive/retrain-requests/${state.retrainId}/publish`, {
      method: 'POST',
      body: { version: 'v2' },
    });
    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe('published');
    expect(published.body.data.version).toBe('v2');

    const models = await query(
      'SELECT version, status FROM ops_model WHERE model_code = ? AND deleted = 0 ORDER BY version',
      [MODEL],
    );
    expect(models.some((row) => row.version === 'v2' && row.status === 'published')).toBe(true);
    expect(models.some((row) => row.version === 'v1' && row.status === 'retired')).toBe(true);
  });

  it('无评估历史的模型返回 insufficient 而不是伪造漂移', async () => {
    const result = await api('/adaptive/drift/scan', { method: 'POST', body: { modelCode: MODEL } });
    expect(result.status).toBe(200);
    const latest = result.body.data.list.find((item) => item.modelVersion === 'v2');
    expect(latest.status).toBe('insufficient');
    expect(latest.driftScore).toBeNull();
  });

  it('事件关闭后可提炼案例并沉淀知识', async () => {
    const created = await api('/events', {
      method: 'POST',
      body: {
        assetId: ASSET,
        sceneCode: 'S-09',
        eventType: 'service_unavailable',
        symptom: 'health_check_failed',
        evidence: [
          { type: 'metric', ref: 'health_status', value: 0, summary: '健康检查失败' },
          { type: 'log', ref: 'syslog', summary: 'OOMKilled', count: 2 },
        ],
      },
    });
    expect(created.status).toBe(200);
    state.eventId = created.body.data.event.id;

    const now = formatNow();
    const execution = await query(
      `INSERT INTO ops_execution
         (execution_no, event_id, scene_code, asset_id, runbook_code, runbook_version, mode, status,
          verify_status, operator_type, operator_name, idempotency_key, dry_run, risk_level,
          rollback_status, manual_flag, input_json, started_at, finished_at, create_time, update_time,
          create_by, update_by, deleted)
       VALUES ('EX-I4-CASE-${Date.now()}', ?, 'S-09', ?, 'RB-S09-RESTART-SERVICE', 1, 'auto', 'success',
               'passed', 'system', 'policy', NULL, 0, 'medium', 'none', 'none', '{}', ?, ?, ?, ?,
               'system', 'system', 0)`,
      [state.eventId, ASSET, now, now, now, now],
    );
    expect(execution.insertId).toBeTruthy();
    await query("UPDATE ops_event SET status = 'closed', verified_at = ?, update_time = ? WHERE id = ?", [
      now,
      now,
      state.eventId,
    ]);

    const caseResult = await api('/adaptive/cases', {
      method: 'POST',
      body: { eventId: state.eventId, executionId: execution.insertId },
    });
    expect(caseResult.status).toBe(200);
    expect(caseResult.body.data.verified).toBe(true);
    expect(caseResult.body.data.status).toBe('published');
    state.caseId = caseResult.body.data.id;

    const knowledge = await api(`/adaptive/cases/${state.caseId}/knowledge`, { method: 'POST' });
    expect(knowledge.status).toBe(200);
    expect(knowledge.body.data.knowledgeId).toBeTruthy();
    expect(knowledge.body.data.duplicated).toBe(false);
    const again = await api(`/adaptive/cases/${state.caseId}/knowledge`, { method: 'POST' });
    expect(again.body.data.duplicated).toBe(true);

    const report = await api('/adaptive/knowledge/report');
    expect(report.status).toBe(200);
    expect(report.body.data.cases.total).toBeGreaterThanOrEqual(1);
    expect(report.body.data.cases.precipitated).toBeGreaterThanOrEqual(1);
  });

  it('自治认证依据真实统计给出拒绝与阻断原因', async () => {
    const result = await api('/adaptive/autonomy/certify', {
      method: 'POST',
      body: { sceneCode: 'S-09', level: 'A3', reviewer: 'i4-reviewer' },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.eligible).toBe(false);
    expect(result.body.data.blockers.length).toBeGreaterThan(0);
    const overview = await api('/adaptive/autonomy/certs?sceneCode=S-09');
    expect(overview.body.data.total).toBeGreaterThanOrEqual(1);
  });

  it('运营复盘生成报告并持久化', async () => {
    const result = await api('/adaptive/reviews', {
      method: 'POST',
      body: { reviewType: 'monthly' },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.reviewNo).toBeTruthy();
    expect(result.body.data.metrics.operations).toBeTruthy();
    expect(Array.isArray(result.body.data.improvements)).toBe(true);
    const id = result.body.data.id;

    const published = await api(`/adaptive/reviews/${id}/publish`, { method: 'POST' });
    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe('published');

    const list = await api('/adaptive/reviews?reviewType=monthly');
    expect(list.body.data.total).toBeGreaterThanOrEqual(1);
  });

  it('A4 例外可登记并闭环', async () => {
    const created = await api('/adaptive/a4-exceptions', {
      method: 'POST',
      body: {
        sceneCode: 'S-09',
        category: 'manual_intervention',
        description: '夜间需人工确认重启',
      },
    });
    expect(created.status).toBe(200);
    expect(created.body.data.status).toBe('open');
    const closed = await api(`/adaptive/a4-exceptions/${created.body.data.id}`, {
      method: 'PUT',
      body: { status: 'closed', handler: 'i4-tester' },
    });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('closed');
    expect(closed.body.data.resolvedAt).toBeTruthy();
  });

  it('自适应总览汇总漂移、知识与认证', async () => {
    const result = await api('/adaptive/overview');
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body.data.drift)).toBe(true);
    expect(result.body.data.knowledge.cases.total).toBeGreaterThanOrEqual(1);
    expect(result.body.data.autonomy.scenes.length).toBeGreaterThan(0);
  });

  it('viewer 不能触发漂移扫描与认证', async () => {
    expect((await api('/adaptive/drift/scan', { method: 'POST', role: 'viewer', body: {} })).status).toBe(403);
    expect((await api('/adaptive/autonomy/certify', {
      method: 'POST',
      role: 'viewer',
      body: { sceneCode: 'S-09', level: 'A3' },
    })).status).toBe(403);
  });
});
