/**
 * I0 真实 MySQL 集成验收。仅允许 OPS_TEST_DB=1 且库名以 _test 结尾。
 * 覆盖迁移、种子、权限、评估集幂等/冻结、模型评估和基线重放。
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
const state = { server: null, baseUrl: '', datasetId: null, modelId: null, metricId: null, freeze: null };

async function api(path, options = {}) {
  const { method = 'GET', role = 'admin', body, user = 'i0-tester' } = options;
  const headers = { 'X-DG-User': user, 'X-DG-Role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${state.baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 保留原始响应用于诊断 */ }
  return { status: response.status, body: json, text };
}

async function cleanupFixtures() {
  await query("DELETE e FROM ops_model_eval e JOIN ops_model m ON m.id = e.model_id WHERE m.model_code = 'MODEL-I0-TEST'");
  await query("DELETE FROM ops_model WHERE model_code = 'MODEL-I0-TEST'");
  const datasets = await query("SELECT id FROM ops_scene_dataset WHERE dataset_code = 'DS-I0-TEST'");
  for (const row of datasets) {
    await query('DELETE FROM ops_scene_eval_sample WHERE dataset_id = ?', [row.id]);
    await query('DELETE FROM ops_scene_dataset WHERE id = ?', [row.id]);
  }
  const knowledge = await query("SELECT id FROM ops_knowledge WHERE knowledge_no = 'KB-I0-TEST'");
  for (const row of knowledge) {
    await query('DELETE FROM ops_knowledge_ref WHERE knowledge_id = ?', [row.id]);
    await query('DELETE FROM ops_knowledge WHERE id = ?', [row.id]);
  }
  await query(
    `UPDATE ops_scene
        SET value_score = 9, feasibility_score = 8, risk_score = 3, priority_score = 6.3,
            eval_dataset = '近 30 天告警流水，含人工确认的误报标注'
      WHERE scene_code = 'S-01'`,
  );
  await query(
    `UPDATE ops_effect_metric
        SET baseline_value = NULL, baseline_detail = NULL, baseline_input = NULL,
            baseline_window_start = NULL, baseline_window_end = NULL, sample_count = 0,
            source_evidence = NULL, checksum = NULL, status = 'draft'
      WHERE metric_code = 'M-02'`,
  );
}

describe.skipIf(!enabled)('I0 场景与数据准备真实库验收', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行 I0 集成测试: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';
    process.env.OPS_SNAPSHOT_MODE = 'latest';

    const logger = { info() {}, warn() {}, error() {} };
    state.firstMigration = await runOpsMigrations(logger);
    state.secondMigration = await runOpsMigrations(logger);
    state.versions = await query('SELECT version, status FROM ops_schema_version ORDER BY version');
    await cleanupFixtures();

    const app = createApp({ skipMock: true });
    await new Promise((resolve, reject) => {
      state.server = app.listen(0, '127.0.0.1', resolve);
      state.server.on('error', reject);
    });
    state.baseUrl = `http://127.0.0.1:${state.server.address().port}/api/ops/v1`;
  }, 120000);

  afterAll(async () => {
    if (state.server) await new Promise((resolve) => state.server.close(resolve));
    await cleanupFixtures().catch(() => {});
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });

  it('迁移幂等且版本记录完整', async () => {
    expect(state.secondMigration).toEqual([]);
    expect(state.versions).toHaveLength(listSqlFiles().length);
    expect(state.versions.every((row) => row.status === 'success')).toBe(true);
  });

  it('种子包含 10 场景、18 特征/标签、21 知识与 12 项指标', async () => {
    const [scenes] = await query('SELECT COUNT(*) AS total, SUM(owner_name <> \'\' AND data_owner <> \'\' AND model_owner <> \'\') AS owned, SUM(priority_score <> ROUND(value_score * 0.5 + feasibility_score * 0.3 - risk_score * 0.2, 2)) AS bad_priority FROM ops_scene WHERE deleted = 0');
    expect(Number(scenes.total)).toBe(10);
    expect(Number(scenes.owned)).toBe(10);
    expect(Number(scenes.bad_priority)).toBe(0);
    const [features] = await query("SELECT COUNT(*) AS total, SUM(feature_type = 'label') AS labels FROM ops_feature WHERE deleted = 0");
    expect(Number(features.total)).toBe(18);
    expect(Number(features.labels)).toBe(6);
    const [knowledge] = await query("SELECT COUNT(*) AS total FROM ops_knowledge WHERE deleted = 0 AND status = 'published'");
    expect(Number(knowledge.total)).toBe(21);
    const [models] = await query('SELECT COUNT(DISTINCT scene_code) AS total FROM ops_model WHERE deleted = 0');
    expect(Number(models.total)).toBe(10);
    const [metrics] = await query('SELECT COUNT(*) AS total FROM ops_effect_metric WHERE deleted = 0');
    expect(Number(metrics.total)).toBe(12);
  });

  it('viewer 可读场景但写场景返回 403', async () => {
    const list = await api('/scenes', { role: 'viewer' });
    expect(list.status).toBe(200);
    expect(list.body.data.list).toHaveLength(10);
    const scenes = await query("SELECT id FROM ops_scene WHERE scene_code = 'S-01'");
    const write = await api(`/scenes/${scenes[0].id}`, { method: 'PUT', role: 'viewer', body: { ownerName: 'blocked' } });
    expect(write.status).toBe(403);
    expect(write.body.errorCode).toBe('OPS-4030');
  });

  it('场景编辑按统一公式重算优先级', async () => {
    const scenes = await query("SELECT id FROM ops_scene WHERE scene_code = 'S-01'");
    const response = await api(`/scenes/${scenes[0].id}`, { method: 'PUT', body: { valueScore: 10, feasibilityScore: 8, riskScore: 4 } });
    expect(response.status).toBe(200);
    const updated = await query('SELECT priority_score FROM ops_scene WHERE id = ?', [scenes[0].id]);
    expect(Number(updated[0].priority_score)).toBe(6.6);
  });

  it('创建评估集并幂等导入正负样本', async () => {
    const start = new Date(Date.now() - 60 * 86400000);
    const end = new Date(Date.now() - 86400000);
    state.windowStart = formatNow(start);
    state.windowEnd = formatNow(end);
    const created = await api('/scenes/datasets', {
      method: 'POST',
      body: {
        datasetCode: 'DS-I0-TEST', datasetName: 'I0 集成测试评估集', sceneCode: 'S-01', version: 1,
        windowStart: state.windowStart, windowEnd: state.windowEnd,
        requiredPositive: 2, requiredNegative: 2,
        labelDefinition: '集成测试：人工确认有效告警为 1，误报为 0',
        sourceType: 'import', sourceRef: 'vitest-i0-fixture-v1', confidence: 1, ownerName: 'i0-data-owner',
      },
    });
    expect(created.status).toBe(200);
    state.datasetId = created.body.data.id;
    state.samples = [0, 1, 2, 3].map((index) => ({
      sampleKey: `sample-${index}`,
      sampleTime: formatNow(new Date(start.getTime() + (index + 1) * 86400000)),
      label: index < 2 ? 1 : 0,
      assetId: `asset-${index}`,
      featureValues: { score: index, group: { b: 2, a: 1 } },
    }));
    const imported = await api(`/scenes/datasets/${state.datasetId}/samples`, { method: 'POST', body: { samples: state.samples } });
    expect(imported.status).toBe(200);
    expect(imported.body.data).toMatchObject({ inserted: 4, sampleCount: 4, positiveCount: 2, negativeCount: 2 });
    const repeated = await api(`/scenes/datasets/${state.datasetId}/samples`, { method: 'POST', body: { samples: state.samples } });
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.inserted).toBe(0);
    expect(repeated.body.data.sampleCount).toBe(4);
  });

  it('同幂等键不同内容返回 409，不污染评估集', async () => {
    const changed = [{ ...state.samples[0], featureValues: { score: 999 } }];
    const response = await api(`/scenes/datasets/${state.datasetId}/samples`, { method: 'POST', body: { samples: changed } });
    expect(response.status).toBe(409);
    const [count] = await query('SELECT COUNT(*) AS total FROM ops_scene_eval_sample WHERE dataset_id = ?', [state.datasetId]);
    expect(Number(count.total)).toBe(4);
  });

  it('冻结评估集生成稳定校验和，冻结后禁止修改', async () => {
    const frozen = await api(`/scenes/datasets/${state.datasetId}/freeze`, { method: 'POST' });
    expect(frozen.status).toBe(200);
    expect(frozen.body.data.status).toBe('frozen');
    expect(frozen.body.data.checksum).toMatch(/^[a-f0-9]{64}$/);
    state.freeze = frozen.body.data;
    const repeated = await api(`/scenes/datasets/${state.datasetId}/freeze`, { method: 'POST' });
    expect(repeated.body.data.checksum).toBe(state.freeze.checksum);
    const blocked = await api(`/scenes/datasets/${state.datasetId}/samples`, { method: 'POST', body: { samples: state.samples } });
    expect(blocked.status).toBe(409);
  });

  it('登记模型版本并在冻结评估集上保存可校验评估', async () => {
    const created = await api('/models', {
      method: 'POST',
      body: {
        modelCode: 'MODEL-I0-TEST', modelName: 'I0 测试规则模型', sceneCode: 'S-01', modelType: 'rule',
        version: '1.0.0', status: 'draft', featureCodes: ['alarm_burst_5m', 'alarm_fingerprint_repeat'],
        datasetId: state.datasetId, ownerName: 'i0-model-owner', description: '真实库集成测试',
      },
    });
    expect(created.status).toBe(200);
    state.modelId = created.body.data.id;
    const evaluated = await api(`/models/${state.modelId}/evaluations`, {
      method: 'POST',
      body: { datasetId: state.datasetId, accuracy: 0.9, recall: 0.95, falsePositiveRate: 0.1, latencyMs: 25, baselineMetrics: { accuracy: 0.8 } },
    });
    expect(evaluated.status).toBe(200);
    expect(evaluated.body.data.evalChecksum).toMatch(/^[a-f0-9]{64}$/);
    const detail = await api(`/models/${state.modelId}`);
    expect(detail.body.data.evaluations).toHaveLength(1);
    expect(detail.body.data.evaluations[0].sampleCount).toBe(4);
  });

  it('知识新增、检索、版本更新、重复编码与删除可用', async () => {
    const created = await api('/knowledge', {
      method: 'POST',
      body: { knowledgeNo: 'KB-I0-TEST', knowledgeType: 'sop', title: 'I0 集成测试 SOP', sceneCode: 'S-01', keyword: 'I0,集成测试', content: '登记、评估、冻结、重放', source: 'manual', status: 'published' },
    });
    expect(created.status).toBe(200);
    const id = created.body.data.id;
    const duplicate = await api('/knowledge', { method: 'POST', body: { knowledgeNo: 'KB-I0-TEST', knowledgeType: 'sop', title: '重复', content: '重复', source: 'manual' } });
    expect(duplicate.status).toBe(409);
    const searched = await api('/knowledge?keyword=集成测试&pageSize=100');
    expect(searched.body.data.list.some((item) => item.id === id)).toBe(true);
    const updated = await api(`/knowledge/${id}`, { method: 'PUT', body: { content: '登记、评估、冻结、重放、审计' } });
    expect(updated.status).toBe(200);
    const detail = await api(`/knowledge/${id}`);
    expect(detail.body.data.knowledge.version).toBe(2);
    expect(detail.body.data.refs.some((ref) => ref.refValue === 'S-01')).toBe(true);
    expect((await api(`/knowledge/${id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('M-02 基线冻结后可重复重放且结果一致', async () => {
    const metrics = await api('/effects/metrics?pageSize=50');
    const metric = metrics.body.data.list.find((item) => item.metricCode === 'M-02');
    state.metricId = metric.id;
    const input = { totalRecoverySeconds: 7200, recoveredCount: 8 };
    const saved = await api(`/effects/metrics/${state.metricId}/baseline`, {
      method: 'PUT',
      body: { windowStart: state.windowStart, windowEnd: state.windowEnd, input, sourceEvidence: 'vitest: aggregate fixture v1' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data.baselineValue).toBe(15);
    const frozen = await api(`/effects/metrics/${state.metricId}/freeze`, { method: 'POST' });
    expect(frozen.body.data.status).toBe('frozen');
    const first = await api(`/effects/metrics/${state.metricId}/replay`, { method: 'POST', role: 'viewer' });
    const second = await api(`/effects/metrics/${state.metricId}/replay`, { method: 'POST', role: 'viewer' });
    expect(first.body.data).toMatchObject({ expected: 15, actual: 15, matched: true });
    expect(second.body.data).toEqual(first.body.data);
  });

  it('门禁如实报告未覆盖场景与未冻结基线，不用单样本冒充全量验收', async () => {
    const response = await api('/scenes/readiness', { role: 'viewer' });
    expect(response.status).toBe(200);
    expect(response.body.data.passed).toBe(false);
    const checks = Object.fromEntries(response.body.data.checks.map((check) => [check.code, check]));
    expect(checks['I0-SCENE'].passed).toBe(true);
    expect(checks['I0-KNOWLEDGE'].passed).toBe(true);
    expect(checks['I0-METRIC'].passed).toBe(true);
    expect(checks['I0-DATASET'].passed).toBe(false);
    expect(checks['I0-BASELINE'].passed).toBe(false);
  });

  it('运维健康检查保持可用', async () => {
    const response = await api('/health', { user: '', role: '' });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ service: 'ok', db: 'ok' });
  });
});
