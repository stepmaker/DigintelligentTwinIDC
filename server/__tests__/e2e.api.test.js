/**
 * S7 全链路演练（真实 MySQL + 假 iTop）
 *
 * 覆盖：标准 → 采集 → 清洗 → 质量 → 台账 → 地图 → 血缘 → 审计
 * 同时验证迁移幂等（TC-13）与导出 BOM 无乱码（TC-12 子集）。
 *
 * 启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/e2e.api.test.js --no-file-parallelism
 */
import http from 'node:http';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const EXTERNAL_PREFIX = `E2E${stamp}`;

const headers = {
  'X-DG-User': 'e2e-tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let itopServer;
let base = '';
let itopBase = '';

const created = {
  sourceId: 0,
  taskId: 0,
  cleanJobId: 0,
  qualityJobId: 0,
  qualityResultId: 0,
};

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

function itopFixtures() {
  return {
    Rack: {
      'Rack::21': {
        key: 'Rack::21',
        fields: {
          id: '21',
          external_id: `${EXTERNAL_PREFIX}-R01`,
          dc_external_id: `${EXTERNAL_PREFIX}-DC01`,
          name: 'R01',
          last_update: '2026-11-19 10:00:00',
        },
      },
    },
    Server: {
      'Server::22': {
        key: 'Server::22',
        fields: {
          id: '22',
          external_id: `${EXTERNAL_PREFIX}-S01`,
          cabinet_external_id: `${EXTERNAL_PREFIX}-R01`,
          name: 'e2e-srv01',
          serialnumber: `E2ESN${stamp}`,
        },
      },
    },
  };
}

function startFakeItop() {
  const fixtures = itopFixtures();
  return new Promise((resolve) => {
    const instance = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const params = new URLSearchParams(raw);
        const json = JSON.parse(params.get('json_data') || '{}');
        res.setHeader('content-type', 'application/json');
        if (json.operation === 'core/check') {
          res.end(JSON.stringify({ code: 0, message: 'ok' }));
          return;
        }
        if (json.operation === 'core/get') {
          res.end(JSON.stringify({ code: 0, objects: fixtures[json.class] || {} }));
          return;
        }
        res.end(JSON.stringify({ code: 99, message: 'unsupported operation' }));
      });
    });
    instance.listen(0, '127.0.0.1', () => resolve(instance));
  });
}

describe.skipIf(!enabled)('S7 全链路演练', () => {
  beforeAll(async () => {
    process.env.DG_TEST_ITOP_KEY = 'e2e-secret';
    await runMigrations();
    itopServer = await startFakeItop();
    itopBase = `http://127.0.0.1:${itopServer.address().port}`;

    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
  }, 120000);

  afterAll(async () => {
    await query('DELETE FROM dg_clean_rule WHERE job_id = ?', [created.cleanJobId]);
    await query('DELETE FROM dg_clean_job WHERE id = ?', [created.cleanJobId]);
    await query('DELETE FROM dg_quality_result WHERE job_id = ?', [created.qualityJobId]);
    await query('DELETE FROM dg_quality_job WHERE id = ?', [created.qualityJobId]);
    await query('DELETE FROM dg_lineage WHERE create_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`${EXTERNAL_PREFIX}%`]);
    await query('DELETE FROM dg_metadata_col WHERE metadata_id IN (SELECT id FROM dg_metadata WHERE source_id = ?)', [
      created.sourceId,
    ]);
    await query('DELETE FROM dg_metadata WHERE source_id = ?', [created.sourceId]);
    await query('DELETE FROM dg_collect_log WHERE task_id = ?', [created.taskId]);
    await query('DELETE FROM dg_collect_task WHERE id = ?', [created.taskId]);
    await query('DELETE FROM dg_metadata_source WHERE id = ?', [created.sourceId]);
    await query('DELETE FROM dg_change_record WHERE operate_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    await query('DELETE FROM dg_operation_log WHERE create_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    if (itopServer) await new Promise((resolve) => itopServer.close(() => resolve()));
    await closePool();
  }, 60000);

  it('T7-0 迁移幂等（TC-13）', async () => {
    const appliedAgain = await runMigrations({ info: () => {}, warn: () => {} });
    expect(appliedAgain).toEqual([]);
  });

  it('T7-1 标准：字典与编码规范可用', async () => {
    const dict = await call('/standard/dicts', {
      method: 'POST',
      body: JSON.stringify({
        domainCode: 'e2e',
        dictCode: `e2e_dict_${stamp.toLowerCase()}`,
        dictName: 'E2E 演练字典',
        status: 1,
      }),
    });
    expect(dict.status).toBe(200);
    expect(dict.body.data.id).toBeGreaterThan(0);

    const spec = await call('/standard/code-specs/validate', {
      method: 'POST',
      body: JSON.stringify({ regex: '^DC-[A-Z0-9]{3,8}$', value: 'DC-BJ01' }),
    });
    expect(spec.status).toBe(200);
    expect(spec.body.data.results[0].valid).toBe(true);

    // 清理演练字典
    await call(`/standard/dicts/${dict.body.data.id}`, { method: 'DELETE' });
  });

  it('T7-2 采集：iTop → dg_asset / dg_metadata', async () => {
    const source = await call('/sources', {
      method: 'POST',
      body: JSON.stringify({
        sourceCode: `e2e_src_${stamp.toLowerCase()}`,
        sourceName: 'E2E 演练 iTop',
        sourceType: 'itop',
        baseUrl: itopBase,
        authUser: 'api',
        authSecretEnv: 'DG_TEST_ITOP_KEY',
      }),
    });
    expect(source.status).toBe(200);
    created.sourceId = source.body.data.id;

    const task = await call('/collect-tasks', {
      method: 'POST',
      body: JSON.stringify({
        taskCode: `e2e_task_${stamp.toLowerCase()}`,
        taskName: 'E2E 演练采集',
        sourceId: created.sourceId,
        targetClasses: ['Rack', 'Server'],
        collectMode: 'full',
        intervalMin: 0,
        status: 1,
      }),
    });
    expect(task.status).toBe(200);
    created.taskId = task.body.data.id;

    const run = await call(`/collect-tasks/${created.taskId}/run`, { method: 'POST' });
    expect(run.status).toBe(200);
    expect(run.body.data.successCount).toBe(2);

    // 2 个 iTop 对象 + 1 个按机房编码自动注册的机房资产
    expect(run.body.data.datacenterCount).toBe(1);
    const assets = await query('SELECT * FROM dg_asset WHERE external_id LIKE ? AND deleted = 0', [
      `${EXTERNAL_PREFIX}%`,
    ]);
    expect(assets.length).toBe(3);
    expect(assets.some((row) => row.entity_type === 'device')).toBe(true);
    expect(
      assets.some(
        (row) => row.entity_type === 'datacenter' && row.asset_code === `${EXTERNAL_PREFIX}-DC01`,
      ),
    ).toBe(true);
  });

  it('T7-3 清洗：规则执行并写入血缘', async () => {
    const job = await call('/clean-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: `e2e_clean_${stamp.toLowerCase()}`,
        jobName: 'E2E 清洗任务',
        entityCode: 'device',
        status: 1,
        intervalMin: 0,
      }),
    });
    expect(job.status).toBe(200);
    created.cleanJobId = job.body.data.id;

    const rule = await call(`/clean-jobs/${created.cleanJobId}/rules`, {
      method: 'POST',
      body: JSON.stringify({ ruleType: 'trim', targetField: 'asset_code', sortNo: 1, status: 1 }),
    });
    expect(rule.status).toBe(200);

    const dry = await call(`/clean-jobs/${created.cleanJobId}/dry-run`, { method: 'POST' });
    expect(dry.status).toBe(200);
    expect(dry.body.data.dryRun).toBe(true);

    const run = await call(`/clean-jobs/${created.cleanJobId}/run`, { method: 'POST' });
    expect(run.status).toBe(200);
    expect(run.body.data.total).toBeGreaterThan(0);
    expect(String(run.body.data.batchId).startsWith('C')).toBe(true);
  });

  it('T7-4 质量：评分、结果与资产状态', async () => {
    const rules = await query(
      "SELECT id FROM dg_business_rule WHERE target_entity = 'device' AND status = 1 AND deleted = 0 ORDER BY id",
    );
    expect(rules.length).toBeGreaterThan(0);

    const job = await call('/quality-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: `e2e_quality_${stamp.toLowerCase()}`,
        jobName: 'E2E 质量任务',
        entityCode: 'device',
        ruleIds: rules.map((row) => row.id),
        status: 1,
      }),
    });
    expect(job.status).toBe(200);
    created.qualityJobId = job.body.data.id;

    const run = await call(`/quality-jobs/${created.qualityJobId}/run`, { method: 'POST' });
    expect(run.status).toBe(200);
    expect(typeof run.body.data.score).toBe('number');
    expect(run.body.data.score).toBeGreaterThanOrEqual(0);
    expect(run.body.data.total).toBeGreaterThan(0);
    expect(String(run.body.data.batchId).startsWith('Q')).toBe(true);

    const results = await call(`/quality-results?jobId=${created.qualityJobId}&page=1&pageSize=10`);
    expect(results.status).toBe(200);
    expect(results.body.data.list.length).toBeGreaterThan(0);
    created.qualityResultId = results.body.data.list[0].id;
    expect(results.body.data.list[0].issueCount).toBe(
      Array.isArray(results.body.data.list[0].issues)
        ? results.body.data.list[0].issues.length
        : 0,
    );

    const assets = await query(
      "SELECT quality_status FROM dg_asset WHERE entity_type = 'device' AND external_id LIKE ? AND deleted = 0",
      [`${EXTERNAL_PREFIX}%`],
    );
    expect(assets.every((row) => ['pass', 'fail'].includes(row.quality_status))).toBe(true);
  });

  it('T7-5 台账：查询与 CSV 导出（BOM 无乱码）', async () => {
    const ledger = await call(`/ledger?keyword=${EXTERNAL_PREFIX}&page=1&pageSize=10`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.data.total).toBeGreaterThanOrEqual(2);

    const response = await fetch(
      `${base}/ledger/export?keyword=${encodeURIComponent(EXTERNAL_PREFIX)}`,
      { headers },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    const buffer = Buffer.from(await response.arrayBuffer());
    expect(buffer.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const text = buffer.toString('utf8');
    expect(text).toContain(EXTERNAL_PREFIX);
  });

  it('T7-6 地图：检索、详情与标签口径', async () => {
    const search = await call(`/map/search?keyword=${EXTERNAL_PREFIX}&page=1&pageSize=10`);
    expect(search.status).toBe(200);
    expect(search.body.data.total).toBeGreaterThanOrEqual(2);
    expect(search.body.data.scoped).toBe(false);

    const asset = search.body.data.list[0];
    const detail = await call(`/map/${asset.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.asset.id).toBe(asset.id);
    expect(Array.isArray(detail.body.data.tags)).toBe(true);
    expect(detail.body.data.quality === null || typeof detail.body.data.quality.score === 'number').toBe(
      true,
    );
    expect(detail.body.data.lineage.nodeType).toBe('asset');
  });

  it('T7-7 血缘：清洗/质量到资产的上游链路', async () => {
    const assets = await query(
      'SELECT id FROM dg_asset WHERE external_id LIKE ? AND deleted = 0 ORDER BY id LIMIT 1',
      [`${EXTERNAL_PREFIX}%`],
    );
    const assetId = assets[0].id;

    const lineage = await call(
      `/lineage?nodeType=asset&nodeId=${assetId}&direction=up&depth=2`,
    );
    expect(lineage.status).toBe(200);
    expect(lineage.body.data.focus).toEqual({ type: 'asset', id: String(assetId) });
    expect(lineage.body.data.edges.length).toBeGreaterThanOrEqual(1);
    expect(lineage.body.data.nodes.length).toBeGreaterThanOrEqual(2);
  });

  it('T7-8 审计：变更记录与操作日志可追溯', async () => {
    const changes = await call('/changes?bizType=clean_job&page=1&pageSize=10');
    expect(changes.status).toBe(200);
    expect(changes.body.data.total).toBeGreaterThanOrEqual(1);

    const logs = await call('/operation-logs?resource=clean-job&action=run&page=1&pageSize=10');
    expect(logs.status).toBe(200);
    expect(logs.body.data.total).toBeGreaterThanOrEqual(1);

    const qualityLogs = await call(
      '/operation-logs?resource=quality-job&action=run&page=1&pageSize=10',
    );
    expect(qualityLogs.status).toBe(200);
    expect(qualityLogs.body.data.total).toBeGreaterThanOrEqual(1);
  });
});
