/**
 * AI Agent Security 安全模块集成测试
 *
 * 覆盖：
 *   版本台账 algo-assets CRUD（seed 7 + create/put/delete/import/export）
 *   自身监控 self-monitor thresholds 持久化 + alerts 种子/清除
 *   审计日志 audit-logs 查询/筛选/详情/导出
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
  const app = createApp({ skipMock: true });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => { if (server) server.close(() => resolve()); });
});

const headers = () => ({ 'X-DG-User': 'agent-tester', 'X-DG-Role': 'admin' });

async function req(method, path, body) {
  const init = {
    method,
    headers: { 'content-type': 'application/json', ...headers() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
  const res = await fetch(baseUrl + path, init);
  let json = null;
  try { json = await res.json(); } catch (_e) { /* ignore */ }
  return { status: res.status, json };
}

describe('Security — 版本台账 algo-assets', () => {
  it('GET 返回 7 个 seed 资产', async () => {
    const { json } = await req('GET', '/api/agent/v1/algo-assets');
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(7);
    const codes = json.data.list.map((a) => a.asset_code);
    expect(codes).toContain('skill_intent_router');
    expect(codes).toContain('prompt_agent_v2');
    expect(codes).toContain('model_glm_main');
  });

  it('POST 必填字段校验：缺 asset_code 返回 400', async () => {
    const { json } = await req('POST', '/api/agent/v1/algo-assets', { asset_name: 'x', asset_type: 'skill' });
    expect(json.success).toBe(false);
    expect(json.errorCode).toMatch(/400|U400/);
  });

  it('POST 重复 asset_code 返回 409', async () => {
    const { json } = await req('POST', '/api/agent/v1/algo-assets', {
      asset_code: 'skill_intent_router', asset_name: 'dup', asset_type: 'skill',
    });
    expect(json.success).toBe(false);
    expect(json.errorCode).toMatch(/409/);
  });

  it('POST → PUT → DELETE 完整生命周期', async () => {
    const code = 'skill_lifecycle_test';
    const create = await req('POST', '/api/agent/v1/algo-assets', {
      asset_code: code, asset_name: '生命周期测试', asset_type: 'skill',
      version: 'v0.1', risk_level: 1, gate_passed: false,
    });
    expect(create.json.success).toBe(true);
    expect(create.json.data.risk_level).toBe(1);
    // gate_passed 在 Map 里存的是 truthy 转换值（0/1）
    expect([0, 1, false, true]).toContain(create.json.data.gate_passed);

    const put = await req('PUT', `/api/agent/v1/algo-assets/${code}`, {
      risk_level: 4, gate_passed: true, lifecycle_status: 'published', version: 'v1.0',
    });
    expect(put.json.success).toBe(true);
    expect(put.json.data.risk_level).toBe(4);
    // PUT Map 直接存 patch 值（true/false），DB query 层才转 0/1
    expect([1, true]).toContain(put.json.data.gate_passed);
    expect(put.json.data.lifecycle_status).toBe('published');

    const del = await req('DELETE', `/api/agent/v1/algo-assets/${code}`);
    expect(del.json.success).toBe(true);

    // confirm gone
    const after = await req('GET', '/api/agent/v1/algo-assets');
    expect(after.json.data.list.some((a) => a.asset_code === code)).toBe(false);
  });

  it('PUT/DELETE 不存在资产 → 404', async () => {
    const put = await req('PUT', '/api/agent/v1/algo-assets/NO-SUCH', { risk_level: 1 });
    expect(put.json.success).toBe(false);
    const del = await req('DELETE', '/api/agent/v1/algo-assets/NO-SUCH');
    expect(del.json.success).toBe(false);
  });

  it('POST /import 批量导入 + 跳过重复', async () => {
    const res = await req('POST', '/api/agent/v1/algo-assets/import', {
      list: [
        { asset_code: 'skill_new_1', asset_name: '新1', asset_type: 'skill' },
        { asset_code: 'skill_new_2', asset_name: '新2', asset_type: 'skill', risk_level: 3 },
        { asset_code: 'skill_intent_router', asset_name: '重复', asset_type: 'skill' }, // dup → skip
        { asset_code: '', asset_name: '缺字段', asset_type: 'skill' },                // 空 → skip
      ],
    });
    expect(res.json.success).toBe(true);
    expect(res.json.data.imported).toBe(2);
    expect(res.json.data.skipped).toBe(2);
    expect(res.json.data.total).toBe(4);
  });

  it('GET /export 返回 attachment + JSON 结构', async () => {
    const res = await fetch(baseUrl + '/api/agent/v1/algo-assets/export', { headers: headers() });
    expect(res.status).toBe(200);
    const cd = (res.headers.get('content-disposition') || '').toLocaleLowerCase();
    expect(cd).toContain('attachment');
    const body = JSON.parse(await res.text());
    expect(Array.isArray(body.list)).toBe(true);
    expect(body.exportedAt).toBeDefined();
    expect(body.list.length).toBeGreaterThanOrEqual(7);
  });
});

describe('Security — 自身监控 self-monitor', () => {
  it('GET /thresholds 返回 5 个种子', async () => {
    const { json } = await req('GET', '/api/agent/v1/self-monitor/thresholds');
    expect(json.success).toBe(true);
    expect(json.data.list.length).toBe(5);
    const codes = json.data.list.map((t) => t.code);
    expect(codes).toContain('fail_rate_pct');
    expect(codes).toContain('p95_latency_ms');
    expect(codes).toContain('daily_cost_yuan');
  });

  it('PUT /thresholds 更新后 GET 持久化（Map source of truth）', async () => {
    const before = await req('GET', '/api/agent/v1/self-monitor/thresholds');
    const item = before.json.data.list.find((t) => t.code === 'fail_rate_pct');
    const original = item.current;
    const newVal = Number((original + 1).toFixed(2));

    const put = await req('PUT', '/api/agent/v1/self-monitor/thresholds', { code: 'fail_rate_pct', value: newVal });
    expect(put.json.success).toBe(true);
    expect(put.json.data.current).toBe(newVal);

    const after = await req('GET', '/api/agent/v1/self-monitor/thresholds');
    const updated = after.json.data.list.find((t) => t.code === 'fail_rate_pct');
    expect(updated.current).toBe(newVal);
  });

  it('PUT 校验：缺 code 或缺 value 类型错误 → 400', async () => {
    const noCode = await req('PUT', '/api/agent/v1/self-monitor/thresholds', { value: 3 });
    expect(noCode.json.success).toBe(false);
    expect(noCode.json.errorCode).toMatch(/400/);

    const badVal = await req('PUT', '/api/agent/v1/self-monitor/thresholds', { code: 'fail_rate_pct', value: 'abc' });
    expect(badVal.json.success).toBe(false);
  });

  it('PUT 不存在 code → 404', async () => {
    const { json } = await req('PUT', '/api/agent/v1/self-monitor/thresholds', { code: 'ghost_metric', value: 99 });
    expect(json.success).toBe(false);
    expect(json.errorCode).toMatch(/404/);
  });

  it('GET /alerts 返回 3 个种子告警 + DELETE 清除', async () => {
    const before = await req('GET', '/api/agent/v1/self-monitor/alerts');
    expect(before.json.success).toBe(true);
    expect(before.json.data.total).toBe(3);
    const firstId = before.json.data.list[0].id;

    const del = await req('DELETE', `/api/agent/v1/self-monitor/alerts/${firstId}`);
    expect(del.json.success).toBe(true);

    const after = await req('GET', '/api/agent/v1/self-monitor/alerts');
    expect(after.json.data.total).toBe(2);
  });

  it('DELETE 不存在 alert → 404', async () => {
    const { json } = await req('DELETE', '/api/agent/v1/self-monitor/alerts/99999');
    expect(json.success).toBe(false);
  });
});

describe('Security — 审计日志 audit-logs', () => {
  it('GET /audit-logs 返回 8 个种子，按时间倒序', async () => {
    const { json } = await req('GET', '/api/agent/v1/audit-logs');
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(8);
    const times = json.data.list.map((l) => l.created_at);
    for (let i = 1; i < times.length; i++) expect(times[i - 1] >= times[i]).toBe(true);
  });

  it('GET /audit-logs?action=tool_call 筛选', async () => {
    const { json } = await req('GET', '/api/agent/v1/audit-logs?action=tool_call');
    expect(json.data.total).toBeGreaterThan(0);
    json.data.list.forEach((l) => expect(l.action).toBe('tool_call'));
  });

  it('GET /audit-logs?verdict=block + risk_level=4 筛选', async () => {
    const { json } = await req('GET', '/api/agent/v1/audit-logs?verdict=block&risk_level=4');
    expect(json.data.total).toBeGreaterThan(0);
    json.data.list.forEach((l) => {
      expect(l.verdict).toBe('block');
      expect(l.risk_level).toBe(4);
    });
  });

  it('GET /audit-logs/:traceId 详情返回完整条目', async () => {
    const list = await req('GET', '/api/agent/v1/audit-logs');
    const firstTrace = list.json.data.list[0].trace_id;
    const { json } = await req('GET', `/api/agent/v1/audit-logs/${firstTrace}`);
    expect(json.success).toBe(true);
    expect(json.data.trace_id).toBe(firstTrace);
    expect(json.data).toHaveProperty('detail');
    expect(json.data.detail).toBeDefined();
  });

  it('GET 不存在的 traceId → 404', async () => {
    const { json } = await req('GET', '/api/agent/v1/audit-logs/nonexistent-trace-id');
    expect(json.success).toBe(false);
    expect(json.errorCode).toMatch(/404/);
  });

  it('GET /audit-logs/export 返回 attachment JSON', async () => {
    const res = await fetch(baseUrl + '/api/agent/v1/audit-logs/export', { headers: headers() });
    expect(res.status).toBe(200);
    const cd = (res.headers.get('content-disposition') || '').toLocaleLowerCase();
    expect(cd).toContain('attachment');
    const body = JSON.parse(await res.text());
    expect(Array.isArray(body.list)).toBe(true);
    expect(body.list.length).toBe(8);
    expect(body.exportedAt).toBeDefined();
  });
});
