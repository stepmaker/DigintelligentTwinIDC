/**
 * P3-2 / P3-3 验收测试
 *
 * 覆盖：
 *   - X-Trace-Id 由请求头透传，并在响应头回写
 *   - 缺失时后端自动生成
 *   - GET /api/_diagnose 返回结构化自检（DB 不可用时为 fail，不抛异常）
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

let server;
let baseUrl = '';

beforeAll(async () => {
  process.env.DG_DB_HOST = '127.0.0.1';
  process.env.DG_DB_PORT = '1';
  process.env.OPS_DB_PORT = '1';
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
  await new Promise((resolve) => server.close(() => resolve()));
});

describe('P3-2 全链路 traceId', () => {
  it('透传请求头中的 X-Trace-Id 并回写响应头', async () => {
    const traceId = 'trace-e2e-check';
    const res = await fetch(`${baseUrl}/api/_routes`, {
      headers: { 'X-Trace-Id': traceId },
    });
    expect(res.headers.get('x-trace-id')).toBe(traceId);
    const body = await res.json();
    expect(body.traceId).toBe(traceId);
  });

  it('未传 traceId 时自动生成并回写', async () => {
    const res = await fetch(`${baseUrl}/api/_routes`);
    const headerTraceId = res.headers.get('x-trace-id');
    expect(headerTraceId).toBeTruthy();
    const body = await res.json();
    expect(body.traceId).toBe(headerTraceId);
  });

  it('兼容网关的 x-request-id', async () => {
    const res = await fetch(`${baseUrl}/api/_routes`, {
      headers: { 'X-Request-Id': 'gw-request-1' },
    });
    expect(res.headers.get('x-trace-id')).toBe('gw-request-1');
  });
});

describe('P3-3 一键诊断', () => {
  it('返回结构化检查项，DB 不可用时整体为 fail 而非抛出', async () => {
    const res = await fetch(`${baseUrl}/api/_diagnose`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.traceId).toBeTruthy();

    const data = body.data;
    expect(data.status).toBe('fail');
    expect(data.generatedAt).toBeTruthy();
    expect(Array.isArray(data.summary.failures)).toBe(true);
    expect(data.summary.failures).toEqual(
      expect.arrayContaining(['governanceDb', 'opsDb']),
    );

    for (const key of [
      'governanceDb',
      'opsDb',
      'scheduler',
      'collect',
      'alertBacklog',
      'metricStore',
      'dependency',
    ]) {
      expect(data.checks[key]).toBeTruthy();
      expect(typeof data.checks[key].ok).toBe('boolean');
      expect(typeof data.checks[key].costMs).toBe('number');
    }

    expect(data.checks.scheduler.status).toBeTruthy();
    expect(data.checks.dependency.itop).toHaveProperty('configured');
  });
});
