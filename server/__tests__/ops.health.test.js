/**
 * 智慧运维基础设施验收（步骤 0.2 / 0.3）
 *
 * 覆盖：
 *   - /api/ops/v1/health 在数据库不可用时返回可诊断的 503 结构；
 *   - OPS_ENABLED=false 时不挂载运维路由，存量 API 行为不变。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

const servers = [];

async function listen(app) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  servers.push(server);
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

beforeAll(() => {
  // 指向本机不可达端口，确保健康检查快速失败
  process.env.OPS_DB_HOST = '127.0.0.1';
  process.env.OPS_DB_PORT = '1';
  process.env.OPS_DB_NAME = 'itop_ops';
  process.env.OPS_ENABLED = 'true';
  process.env.DG_DB_HOST = '127.0.0.1';
  process.env.DG_DB_PORT = '1';
});

afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) => new Promise((resolve) => server.close(() => resolve())),
    ),
  );
});

describe('智慧运维基础设施', () => {
  it(
    '数据库不可用时 /api/ops/v1/health 返回 OPS-5001 与诊断信息',
    async () => {
      const baseUrl = await listen(createApp({ skipMock: true }));
      const res = await fetch(`${baseUrl}/api/ops/v1/health`);
      const body = await res.json();
      expect(res.status).toBe(503);
      expect(body.success).toBe(false);
      expect(body.errorCode).toBe('OPS-5001');
      expect(body.traceId).toBeTruthy();
      expect(body.data).toMatchObject({
        service: 'ok',
        db: 'down',
        schema: 'itop_ops',
      });
    },
    15000,
  );

  it(
    'OPS_ENABLED=false 时不挂载 /api/ops/v1',
    async () => {
      process.env.OPS_ENABLED = 'false';
      const baseUrl = await listen(createApp({ skipMock: true }));
      const res = await fetch(`${baseUrl}/api/ops/v1/health`);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
      process.env.OPS_ENABLED = 'true';
    },
    15000,
  );
});
