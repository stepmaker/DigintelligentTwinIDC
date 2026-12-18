/**
 * 运维鉴权验收（步骤 0.4）
 *
 * 数据库不可达时 resolveRolePermissions 回退静态矩阵，
 * 用于验证 DG_SKIP_MIGRATION=1 / 库短暂不可用场景的权限语义。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

let server;
let baseUrl = '';

beforeAll(async () => {
  process.env.OPS_DB_HOST = '127.0.0.1';
  process.env.OPS_DB_PORT = '1';
  process.env.DG_DB_HOST = '127.0.0.1';
  process.env.DG_DB_PORT = '1';
  process.env.OPS_ENABLED = 'true';

  const app = createApp({ skipMock: true });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
});

const headers = (role) => ({ 'X-DG-User': 'tester', 'X-DG-Role': role });

describe('智慧运维鉴权', () => {
  it('缺少 X-DG-User 返回 OPS-4010', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/collect/sources`);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.errorCode).toBe('OPS-4010');
  }, 15000);

  it('viewer 调用写接口返回 OPS-4030', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/collect/sources`, {
      method: 'POST',
      headers: { ...headers('viewer'), 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.errorCode).toBe('OPS-4030');
  }, 15000);

  it('operator 访问写接口返回 OPS-4030', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/metrics/templates`, {
      method: 'POST',
      headers: { ...headers('operator'), 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).errorCode).toBe('OPS-4030');
  }, 15000);

  it('admin 静态矩阵包含 *，不会因权限被拒', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/metrics/templates`, {
      method: 'POST',
      headers: { ...headers('admin'), 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).not.toBe(403);
  }, 15000);

  it('engineer 拥有 ops:write，不会因权限被拒', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/metrics/templates`, {
      method: 'POST',
      headers: { ...headers('engineer'), 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).not.toBe(403);
  }, 15000);

  it('未知角色返回 OPS-4030', async () => {
    const res = await fetch(`${baseUrl}/api/ops/v1/collect/sources`, {
      headers: headers('guest'),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).errorCode).toBe('OPS-4030');
  }, 15000);
});
