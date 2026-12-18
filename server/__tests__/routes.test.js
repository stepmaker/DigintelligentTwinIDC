/**
 * P2-1 路由自描述 / P2-2 统一错误信封 验收测试
 *
 * 覆盖：
 *   - GET /api/_routes 返回治理/运维/电源模块的真实路由清单
 *   - 未注册 API 返回统一信封（success=false + errorCode + traceId）
 *   - 电源域错误码使用 PWR- 前缀
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

let server;
let baseUrl = '';

beforeAll(async () => {
  // 指向本机不可达端口，避免真实建连；路由注册与鉴权失败分支不依赖数据库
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

describe('P2-1 路由自描述', () => {
  it('返回治理/运维/电源模块及真实路由清单', async () => {
    const res = await fetch(`${baseUrl}/api/_routes`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.traceId).toBeTruthy();

    const modules = body.data.modules;
    const names = modules.map((item) => item.module);
    expect(names).toEqual(expect.arrayContaining(['governance', 'ops', 'power']));

    for (const item of modules) {
      expect(item.basePath.startsWith('/api/')).toBe(true);
      expect(item.routeCount).toBeGreaterThan(0);
      for (const route of item.routes) {
        expect(route.path.startsWith(item.basePath)).toBe(true);
      }
    }

    const governance = modules.find((item) => item.module === 'governance');
    expect(governance.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/api/governance/v1/health' }),
      ]),
    );

    const power = modules.find((item) => item.module === 'power');
    expect(power.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/api/power/v1/health' }),
      ]),
    );
  });
});

describe('P2-2 统一响应信封', () => {
  it('未注册 API 返回 SYS-4040 与 traceId', async () => {
    const res = await fetch(`${baseUrl}/api/not-registered`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.errorCode).toBe('SYS-4040');
    expect(body.traceId).toBeTruthy();
  });

  it('电源域鉴权失败返回 PWR- 前缀错误码', async () => {
    const res = await fetch(`${baseUrl}/api/power/v1/not-registered`);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(String(body.errorCode).startsWith('PWR-')).toBe(true);
    expect(body.traceId).toBeTruthy();
  });
});
