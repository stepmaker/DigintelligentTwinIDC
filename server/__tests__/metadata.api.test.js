/**
 * S2 元数据采集与注册 API 集成测试
 *
 * 需要真实 MySQL，默认跳过。启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/metadata.api.test.js
 *
 * 测试内置一个假的 iTop REST 服务，验证采集、幂等、自动注册、标签与失败落日志。
 */
import http from 'node:http';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36);
const headers = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let itopServer;
let base = '';
let itopBase = '';

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

function itopFixtures() {
  return {
    Rack: {
      'Rack::11': {
        key: 'Rack::11',
        fields: {
          id: '11',
          external_id: `IT${stamp}-R01`,
          dc_external_id: `IT${stamp}-DC01`,
          name: 'R01',
          last_update: '2026-11-18 10:00:00',
        },
      },
    },
    Server: {
      'Server::12': {
        key: 'Server::12',
        fields: {
          id: '12',
          external_id: `IT${stamp}-S01`,
          cabinet_external_id: `IT${stamp}-R01`,
          name: 'srv01',
          serialnumber: `SN${stamp}`,
        },
      },
    },
    NetworkDevice: {
      'NetworkDevice::13': {
        key: 'NetworkDevice::13',
        fields: {
          id: '13',
          external_id: `IT${stamp}-N01`,
          cabinet_external_id: `IT${stamp}-R01`,
          name: 'sw01',
          serialnumber: `SW${stamp}`,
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
          res.end(
            JSON.stringify({ code: 0, objects: fixtures[json.class] || {} }),
          );
          return;
        }
        res.end(JSON.stringify({ code: 99, message: 'unsupported operation' }));
      });
    });
    instance.listen(0, '127.0.0.1', () => resolve(instance));
  });
}

describe.skipIf(!enabled)('S2 元数据 API（集成）', () => {
  let sourceId = 0;
  let taskId = 0;
  let tagId = 0;
  let metadataIds = [];
  let failingSourceId = 0;
  let failingTaskId = 0;

  beforeAll(async () => {
    process.env.DG_TEST_ITOP_KEY = 'test-secret';
    await runMigrations();
    itopServer = await startFakeItop();
    itopBase = `http://127.0.0.1:${itopServer.address().port}`;

    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    if (itopServer) {
      await new Promise((resolve) => itopServer.close(() => resolve()));
    }
    await query(
      'DELETE FROM dg_lineage WHERE batch_id IN (SELECT batch_id FROM dg_collect_log WHERE task_id IN (?, ?))',
      [taskId, failingTaskId],
    );
    await query('DELETE FROM dg_tag_rel WHERE metadata_id IN (SELECT id FROM dg_metadata WHERE entity_code IN (?, ?, ?))', [
      'cabinet',
      'server',
      'network_device',
    ]);
    await query('DELETE FROM dg_metadata_col WHERE metadata_id IN (SELECT id FROM dg_metadata WHERE source_id IN (?, ?))', [
      sourceId,
      failingSourceId,
    ]);
    await query('DELETE FROM dg_metadata WHERE source_id IN (?, ?)', [
      sourceId,
      failingSourceId,
    ]);
    await query('DELETE FROM dg_collect_log WHERE task_id IN (?, ?)', [
      taskId,
      failingTaskId,
    ]);
    await query('DELETE FROM dg_collect_task WHERE id IN (?, ?)', [
      taskId,
      failingTaskId,
    ]);
    await query('DELETE FROM dg_metadata_source WHERE id IN (?, ?)', [
      sourceId,
      failingSourceId,
    ]);
    await query('DELETE FROM dg_tag WHERE id = ?', [tagId]);
    await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`IT${stamp}%`]);
    await closePool();
  });

  it('数据源 CRUD 与连通性测试', async () => {
    const created = await call('/sources', {
      method: 'POST',
      body: JSON.stringify({
        sourceCode: `it_src_${stamp}`,
        sourceName: '集成测试 iTop',
        sourceType: 'itop',
        baseUrl: itopBase,
        authUser: 'api',
        authSecretEnv: 'DG_TEST_ITOP_KEY',
      }),
    });
    expect(created.body.success).toBe(true);
    sourceId = created.body.data.id;
    expect(sourceId).toBeGreaterThan(0);

    const tested = await call(`/sources/${sourceId}/test`, { method: 'POST' });
    expect(tested.body.success).toBe(true);
    expect(tested.body.data.reachable).toBe(true);

    const listed = await call(`/sources?keyword=it_src_${stamp}`);
    expect(listed.body.data.total).toBe(1);

    const updated = await call(`/sources/${sourceId}`, {
      method: 'PUT',
      body: JSON.stringify({ sourceName: '集成测试 iTop-改' }),
    });
    expect(updated.body.data.sourceName).toBe('集成测试 iTop-改');

    const audit = await query(
      'SELECT change_type FROM dg_change_record WHERE biz_type = ? AND biz_id = ? ORDER BY id',
      ['metadata_source', sourceId],
    );
    expect(audit.map((row) => row.change_type)).toEqual(['create', 'update']);
  });

  it('不可达数据源返回 DG-5002', async () => {
    const created = await call('/sources', {
      method: 'POST',
      body: JSON.stringify({
        sourceCode: `it_bad_${stamp}`,
        sourceName: '不可达 iTop',
        sourceType: 'itop',
        baseUrl: 'http://127.0.0.1:1',
        authUser: 'api',
        authSecretEnv: 'DG_TEST_ITOP_KEY',
      }),
    });
    failingSourceId = created.body.data.id;

    const tested = await call(`/sources/${failingSourceId}/test`, {
      method: 'POST',
    });
    expect(tested.status).toBe(502);
    expect(tested.body.errorCode).toBe('DG-5002');
  });

  it('创建标签并去重', async () => {
    const created = await call('/tags', {
      method: 'POST',
      body: JSON.stringify({
        tagCode: `it_tag_${stamp}`,
        tagName: '集成测试标签',
        tagGroup: 'governance',
        color: 'blue',
      }),
    });
    expect(created.body.success).toBe(true);
    tagId = created.body.data.id;

    const duplicated = await call('/tags', {
      method: 'POST',
      body: JSON.stringify({
        tagCode: `it_tag_${stamp}`,
        tagName: '重复标签',
      }),
    });
    expect(duplicated.status).toBe(409);
    expect(duplicated.body.errorCode).toBe('DG-4002');

    const invalidColor = await call('/tags', {
      method: 'POST',
      body: JSON.stringify({
        tagCode: `it_tag_bad_${stamp}`,
        tagName: '非法颜色标签',
        color: 'blue-gradient',
      }),
    });
    expect(invalidColor.status).toBe(400);
    expect(invalidColor.body.errorCode).toBe('DG-4001');
  });

  it('采集任务手动执行、自动注册与幂等', async () => {
    const created = await call('/collect-tasks', {
      method: 'POST',
      body: JSON.stringify({
        taskCode: `it_task_${stamp}`,
        taskName: '集成测试采集',
        sourceId,
        targetClasses: ['Rack', 'Server', 'NetworkDevice'],
        collectMode: 'incremental',
        intervalMin: 60,
        status: 1,
      }),
    });
    expect(created.body.success).toBe(true);
    taskId = created.body.data.id;

    const first = await call(`/collect-tasks/${taskId}/run`, { method: 'POST' });
    expect(first.body.success).toBe(true);
    expect(first.body.data.batchId).toBeTruthy();
    expect(first.body.data.successCount).toBe(3);

    const metadataRows = await query(
      'SELECT * FROM dg_metadata WHERE source_id = ? AND deleted = 0 ORDER BY entity_code',
      [sourceId],
    );
    expect(metadataRows).toHaveLength(3);
    expect(metadataRows.map((row) => row.itop_class).sort()).toEqual([
      'NetworkDevice',
      'Rack',
      'Server',
    ]);
    metadataIds = metadataRows.map((row) => row.id);

    const columns = await query(
      'SELECT COUNT(*) AS total FROM dg_metadata_col WHERE metadata_id = ? AND deleted = 0',
      [metadataIds[0]],
    );
    expect(Number(columns[0].total)).toBeGreaterThanOrEqual(3);

    // 3 个 iTop 对象 + 按机房编码自动注册的 1 个机房资产
    expect(first.body.data.datacenterCount).toBe(1);
    const assetRows = await query(
      'SELECT entity_type, asset_code FROM dg_asset WHERE external_id LIKE ?',
      [`IT${stamp}%`],
    );
    expect(assetRows).toHaveLength(4);
    expect(
      assetRows.some(
        (row) => row.entity_type === 'datacenter' && row.asset_code === `IT${stamp}-DC01`,
      ),
    ).toBe(true);

    const second = await call(`/collect-tasks/${taskId}/run`, { method: 'POST' });
    expect(second.body.success).toBe(true);
    const assetRows2 = await query(
      'SELECT COUNT(*) AS total FROM dg_asset WHERE external_id LIKE ?',
      [`IT${stamp}%`],
    );
    expect(Number(assetRows2[0].total)).toBe(4);

    const metadataRows2 = await query(
      'SELECT COUNT(*) AS total FROM dg_metadata WHERE source_id = ? AND deleted = 0',
      [sourceId],
    );
    expect(Number(metadataRows2[0].total)).toBe(3);

    const logs = await call(`/collect-logs?taskId=${taskId}`);
    expect(logs.body.data.total).toBe(2);
    expect(logs.body.data.list.every((row) => row.runStatus === 'success')).toBe(true);

    const task = await query('SELECT * FROM dg_collect_task WHERE id = ?', [taskId]);
    expect(task[0].last_status).toBe('success');
    expect(task[0].watermark_json).toBeTruthy();
  });

  it('元数据检索、详情与标签绑定', async () => {
    const listed = await call(`/metadata?sourceId=${sourceId}`);
    expect(listed.body.data.total).toBe(3);
    expect(
      listed.body.data.list.every((row) => Number(row.columnCount) >= 3),
    ).toBe(true);

    const byClass = await call(`/metadata?sourceId=${sourceId}&itopClass=Rack`);
    expect(byClass.body.data.total).toBe(1);
    expect(byClass.body.data.list[0].entityCode).toBe('cabinet');

    const detail = await call(`/metadata/${metadataIds[0]}`);
    expect(detail.body.data.columns.length).toBeGreaterThanOrEqual(3);

    const bound = await call(`/metadata/${metadataIds[0]}/tags`, {
      method: 'POST',
      body: JSON.stringify({ tagIds: [tagId] }),
    });
    expect(bound.body.data.tags).toHaveLength(1);

    const byTag = await call(`/metadata?tagId=${tagId}`);
    expect(byTag.body.data.total).toBe(1);

    const batch = await call('/tags/batch', {
      method: 'POST',
      body: JSON.stringify({
        tagId,
        metadataIds: metadataIds.slice(1),
      }),
    });
    expect(batch.body.data.bound).toBe(2);

    const byTag2 = await call(`/metadata?tagId=${tagId}`);
    expect(byTag2.body.data.total).toBe(3);

    const batchUnbind = await call('/tags/batch-unbind', {
      method: 'POST',
      body: JSON.stringify({
        tagId,
        metadataIds: metadataIds.slice(1, 2),
      }),
    });
    expect(batchUnbind.body.data.unbound).toBe(1);

    const repeatedUnbind = await call('/tags/batch-unbind', {
      method: 'POST',
      body: JSON.stringify({
        tagId,
        metadataIds: metadataIds.slice(1, 2),
      }),
    });
    expect(repeatedUnbind.body.data.unbound).toBe(0);

    const byTag3 = await call(`/metadata?tagId=${tagId}`);
    expect(byTag3.body.data.total).toBe(2);

    const unbound = await call(
      `/metadata/${metadataIds[0]}/tags/${tagId}`,
      { method: 'DELETE' },
    );
    expect(unbound.body.data.tags).toHaveLength(0);

    const byTag4 = await call(`/metadata?tagId=${tagId}`);
    expect(byTag4.body.data.total).toBe(1);
  });

  it('采集失败落日志并返回 DG-5002', async () => {
    const created = await call('/collect-tasks', {
      method: 'POST',
      body: JSON.stringify({
        taskCode: `it_fail_${stamp}`,
        taskName: '不可达采集任务',
        sourceId: failingSourceId,
        targetClasses: ['Rack'],
        collectMode: 'full',
        intervalMin: 60,
        status: 0,
      }),
    });
    failingTaskId = created.body.data.id;

    const run = await call(`/collect-tasks/${failingTaskId}/run`, {
      method: 'POST',
    });
    expect(run.status).toBe(502);
    expect(run.body.errorCode).toBe('DG-5002');
    expect(run.body.details.batchId).toBeTruthy();

    const logs = await query(
      'SELECT * FROM dg_collect_log WHERE task_id = ? ORDER BY id DESC LIMIT 1',
      [failingTaskId],
    );
    expect(logs[0].run_status).toBe('failed');
    expect(logs[0].error_message).toBeTruthy();

    const task = await query('SELECT * FROM dg_collect_task WHERE id = ?', [
      failingTaskId,
    ]);
    expect(task[0].last_status).toBe('failed');
    expect(task[0].last_error).toBeTruthy();
  });

  it('只读角色禁止执行采集', async () => {
    const result = await call(`/collect-tasks/${taskId}/run`, {
      method: 'POST',
      headers: { 'X-DG-Role': 'viewer' },
    });
    expect(result.status).toBe(403);
    expect(result.body.errorCode).toBe('DG-4030');
  });
});
