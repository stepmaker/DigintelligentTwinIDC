/**
 * S4 建模与映射 API 集成测试（真实 MySQL）
 *
 * 需要真实 MySQL，默认跳过。启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/modeling.api.test.js --no-file-parallelism
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const entityCode = `ent_${stamp.toLowerCase()}`;
const relationCode = `rel_${stamp.toLowerCase()}`;

const adminHeaders = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

describe.skipIf(!enabled)('S4 建模与映射 API（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    await query('DELETE FROM dg_entity_model WHERE entity_code = ?', [entityCode]);
    await query('DELETE FROM dg_relation_model WHERE relation_code = ?', [relationCode]);
    await query('DELETE FROM dg_model_mapping WHERE entity_code = ?', [entityCode]);
    await query('DELETE FROM dg_change_record WHERE biz_type IN (?, ?, ?)', [
      'entity_model',
      'relation_model',
      'model_mapping',
    ]);
    await closePool();
  });

  it('GET /modeling/constants 返回枚举', async () => {
    const res = await call('/modeling/constants');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.relationTypes).toEqual(expect.arrayContaining(['contains', 'deployed']));
    expect(res.body.data.transforms).toEqual(expect.arrayContaining(['trim', 'upper']));
    expect(res.body.data.dataTypes).toContain('string');
    expect(res.body.data.localFields.length).toBeGreaterThan(0);
  });

  it('POST /modeling/entities 创建实体', async () => {
    const res = await call('/modeling/entities', {
      method: 'POST',
      body: JSON.stringify({
        entityCode,
        entityName: '测试设备实体',
        itopClass: 'Server',
        description: 'S4 集成测试',
        status: 1,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.entityCode).toBe(entityCode);
    expect(res.body.data.status).toBe(1);

    const listed = await call('/modeling/entities?page=1&pageSize=10&entityCode=' + entityCode);
    expect(listed.body.data.total).toBe(1);
  });

  it('实体编码重复被拒（唯一键冲突）', async () => {
    const res = await call('/modeling/entities', {
      method: 'POST',
      body: JSON.stringify({
        entityCode,
        entityName: '重复',
      }),
    });
    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.errorCode).toBe('DG-4002');
  });

  it('POST /modeling/relations 引用不存在的实体被拒', async () => {
    const res = await call('/modeling/relations', {
      method: 'POST',
      body: JSON.stringify({
        relationCode,
        relationName: '不存在的关系',
        parentEntity: 'not_exist',
        childEntity: entityCode,
        relationType: 'contains',
      }),
    });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');
    expect(res.body.errorMessage).toContain('父实体');
  });

  it('POST /modeling/relations 创建合法关系', async () => {
    const res = await call('/modeling/relations', {
      method: 'POST',
      body: JSON.stringify({
        relationCode,
        relationName: '部署关系',
        parentEntity: entityCode,
        childEntity: entityCode,
        relationType: 'deployed',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.relationType).toBe('deployed');
  });

  it('POST /modeling/mappings/validate 拒绝类型不匹配', async () => {
    const res = await call('/modeling/mappings/validate', {
      method: 'POST',
      body: JSON.stringify({
        mappings: [
          {
            entityCode,
            localField: 'u_start',
            itopClass: 'Server',
            itopField: 'u_start',
            dataType: 'string',
            required: 0,
            transform: 'none',
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(false);
    expect(res.body.data.issues[0].message).toContain('u_start');
  });

  it('POST /modeling/mappings/validate 单条校验成功', async () => {
    const res = await call('/modeling/mappings/validate', {
      method: 'POST',
      body: JSON.stringify({
        entityCode,
        localField: 'asset_code',
        itopClass: 'Server',
        itopField: 'external_id',
        dataType: 'string',
      }),
    });
    expect(res.body.data.valid).toBe(true);
  });

  it('POST /modeling/mappings 创建批量映射并查看版本', async () => {
    const mappings = [
      { entityCode, localField: 'asset_code', itopClass: 'Server', itopField: 'external_id', dataType: 'string', required: 1, transform: 'trim' },
      { entityCode, localField: 'asset_name', itopClass: 'Server', itopField: 'name', dataType: 'string', required: 1, transform: 'trim' },
      { entityCode, localField: 'management_ip', itopClass: 'Server', itopField: 'managementip', dataType: 'string', required: 0, transform: 'trim' },
    ];
    const first = await call('/modeling/mappings', {
      method: 'POST',
      body: JSON.stringify({ mappings }),
    });
    expect(first.status).toBe(200);
    expect(first.body.data.count).toBe(3);
    expect(first.body.data.list.every((row) => row.version === 1)).toBe(true);

    const second = await call('/modeling/mappings', {
      method: 'POST',
      body: JSON.stringify({ mappings }),
    });
    expect(second.body.data.list.every((row) => row.version === 2)).toBe(true);

    const latest = await call(`/modeling/mappings?entityCode=${entityCode}&activeVersion=1&pageSize=20`);
    expect(latest.body.data.list.every((row) => row.version === 2)).toBe(true);
  });

  it('POST /modeling/mappings 先校验通过才能写入', async () => {
    const badMappings = [
      { entityCode, localField: 'bad name', itopClass: 'Server', itopField: 'x', dataType: 'string', required: 0, transform: 'none' },
    ];
    const res = await call('/modeling/mappings', {
      method: 'POST',
      body: JSON.stringify({ mappings: badMappings }),
    });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');
  });

  it('GET /modeling/mappings/defaults/:itopClass 返回内置默认映射', async () => {
    const res = await call('/modeling/mappings/defaults/Server');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ itopField: 'external_id' }),
    ]));
  });

  it('viewer 无权创建实体 / 映射（governance:write）', async () => {
    const viewerRes = await call('/modeling/entities', {
      method: 'POST',
      headers: { 'X-DG-Role': 'viewer', 'X-DG-User': 'observer' },
      body: JSON.stringify({ entityCode: 'xxx', entityName: 'xxx' }),
    });
    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.errorCode).toBe('DG-4030');
  });
});
