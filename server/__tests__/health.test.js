/**
 * S0 基础设施验收测试
 *
 * 覆盖：
 *   - /healthz 存活检查不受治理库影响
 *   - 治理健康接口统一响应结构
 *   - 未注册治理接口返回 DG-4040
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

let server;
let baseUrl = '';

beforeAll(async () => {
  // 指向本机不可达端口，确保健康检查快速返回 503 而不是等待 DNS 解析
  process.env.DG_DB_HOST = '127.0.0.1';
  process.env.DG_DB_PORT = '1';
  const app = createApp({ skipMock: true });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address && typeof address === 'object') {
    baseUrl = `http://127.0.0.1:${address.port}`;
  }
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
});

describe('S0 治理服务基础设施', () => {
  it('/healthz 返回存活状态', async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('3d-datacenter');
  });

  it(
    '治理健康接口返回统一结构',
    async () => {
      const res = await fetch(`${baseUrl}/api/governance/v1/health`);
      const body = await res.json();
      expect([200, 503]).toContain(res.status);
      expect(body.traceId).toBeTruthy();
      if (res.status === 200) {
        expect(body.success).toBe(true);
        expect(body.data.db).toBe('ok');
      } else {
        expect(body.success).toBe(false);
        expect(body.errorCode).toBe('DG-5001');
      }
    },
    15000,
  );

  it('未携带身份访问治理接口返回 DG-4010', async () => {
    const res = await fetch(`${baseUrl}/api/governance/v1/not-exist`);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.errorCode).toBe('DG-4010');
  });

  it('已认证访问未注册治理接口返回 DG-4040', async () => {
    const res = await fetch(`${baseUrl}/api/governance/v1/not-exist`, {
      headers: { 'X-DG-User': 'tester', 'X-DG-Role': 'admin' },
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.errorCode).toBe('DG-4040');
  });
});
