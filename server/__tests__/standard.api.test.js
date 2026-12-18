/**
 * S1 数据标准 API 集成测试
 *
 * 需要真实 MySQL，默认跳过。启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/standard.api.test.js
 */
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
let base = '';

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

describe.skipIf(!enabled)('S1 数据标准 API（集成）', () => {
  let dictId = 0;
  let itemId = 0;
  let ruleId = 0;

  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1/standard`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    await closePool();
  });

  it('字典 CRUD 与审计记录', async () => {
    const created = await call('/dicts', {
      method: 'POST',
      body: JSON.stringify({
        domainCode: 'device',
        dictCode: `it_dict_${stamp}`,
        dictName: '集成测试字典',
        remark: 'vitest',
      }),
    });
    expect(created.status).toBe(200);
    expect(created.body.success).toBe(true);
    dictId = created.body.data.id;
    expect(dictId).toBeGreaterThan(0);

    const listed = await call(`/dicts?keyword=it_dict_${stamp}&page=1&pageSize=10`);
    expect(listed.body.data.total).toBe(1);

    const updated = await call(`/dicts/${dictId}`, {
      method: 'PUT',
      body: JSON.stringify({ dictName: '集成测试字典-改' }),
    });
    expect(updated.body.data.dictName).toBe('集成测试字典-改');

    const audit = await query(
      'SELECT change_type FROM dg_change_record WHERE biz_type = ? AND biz_id = ? ORDER BY id',
      ['dict', dictId],
    );
    expect(audit.map((row) => row.change_type)).toEqual(['create', 'update']);
  });

  it('字典项新增与查询', async () => {
    const created = await call(`/dicts/${dictId}/items`, {
      method: 'POST',
      body: JSON.stringify({ itemValue: 'in_use', itemLabel: '在用', sortNo: 10 }),
    });
    expect(created.body.success).toBe(true);
    itemId = created.body.data.id;

    const listed = await call(`/dicts/${dictId}/items`);
    expect(listed.body.data.total).toBe(1);
    expect(listed.body.data.list[0].itemValue).toBe('in_use');
  });

  it('编码规范试算', async () => {
    const result = await call('/code-specs/validate', {
      method: 'POST',
      body: JSON.stringify({
        specCode: 'management_ip',
        values: ['10.0.0.1', '10.0.0', '256.1.1.1'],
      }),
    });
    expect(result.body.success).toBe(true);
    expect(result.body.data.results.map((item) => item.valid)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('业务规则创建与试算', async () => {
    const created = await call('/rules', {
      method: 'POST',
      body: JSON.stringify({
        ruleCode: `it_required_${stamp}`,
        ruleName: '集成测试必填规则',
        ruleType: 'required',
        targetEntity: 'device',
        ruleConfig: { field: 'asset_code' },
      }),
    });
    expect(created.body.success).toBe(true);
    ruleId = created.body.data.id;

    const tested = await call(`/rules/${ruleId}/test`, {
      method: 'POST',
      body: JSON.stringify({
        records: [{ asset_code: 'A-1' }, { asset_code: '' }],
      }),
    });
    expect(tested.body.data.total).toBe(2);
    expect(tested.body.data.fail).toBe(1);
    expect(tested.body.data.score).toBe(50);
  });

  it('非法正则返回 DG-4001', async () => {
    const result = await call('/code-specs/validate', {
      method: 'POST',
      body: JSON.stringify({ regex: '[', value: 'x' }),
    });
    expect(result.status).toBe(400);
    expect(result.body.errorCode).toBe('DG-4001');
  });

  it('只读角色禁止写入', async () => {
    const result = await call('/dicts', {
      method: 'POST',
      headers: { 'X-DG-Role': 'viewer' },
      body: JSON.stringify({
        domainCode: 'device',
        dictCode: `it_viewer_${stamp}`,
        dictName: '不应创建',
      }),
    });
    expect(result.status).toBe(403);
    expect(result.body.errorCode).toBe('DG-4030');
  });

  it('清理测试数据', async () => {
    if (ruleId) await call(`/rules/${ruleId}`, { method: 'DELETE' });
    if (itemId) await call(`/dict-items/${itemId}`, { method: 'DELETE' });
    if (dictId) await call(`/dicts/${dictId}`, { method: 'DELETE' });
    expect(true).toBe(true);
  });
});
