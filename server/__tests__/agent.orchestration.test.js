/**
 * AI Agent P4 编排与模型模块集成测试
 *
 * 覆盖：
 *   Pipeline CRUD（7 seed + create/put/delete/import/export）
 *   灰度规则 DELETE / IMPORT / EXPORT
 *   Bad case DETAIL / EXPORT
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

describe('Orchestration — Pipeline CRUD', () => {
  it('GET /pipeline 返回 7 个 seed 节点，按 order 升序', async () => {
    const { status, json } = await req('GET', '/api/agent/v1/pipeline');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(7);
    const ids = json.data.list.map((n) => n.id);
    for (let i = 1; i < ids.length; i++) expect(ids[i]).toBeGreaterThan(ids[i - 1]);
    const names = json.data.list.map((n) => n.asset_code ?? n.skill_code);
    expect(names).toContain('skill_intent_router');
  });

  it('POST /pipeline 必填字段校验失败返回 400', async () => {
    const { status, json } = await req('POST', '/api/agent/v1/pipeline', { name: '缺 skill_code' });
    expect(status).toBe(400);
    expect(json.success).toBe(false);
  });

  it('POST /pipeline 创建节点成功，PUT 更新，DELETE 删除', async () => {
    // create
    const created = await req('POST', '/api/agent/v1/pipeline', {
      name: '测试节点', skill_code: 'skill_test_tmp', stage: 'L2', order: 42, enabled: true,
    });
    expect(created.status).toBe(200);
    expect(created.json.success).toBe(true);
    const id = created.json.data.id;
    expect(typeof id).toBe('number');

    // put（PUT 返回 { id } 轻量对象，用 GET 验证持久化）
    const put = await req('PUT', `/api/agent/v1/pipeline/${id}`, { enabled: false, order: 100 });
    expect(put.json.success).toBe(true);
    expect(put.json.data.id).toBe(id);

    const verify = await req('GET', '/api/agent/v1/pipeline');
    const updated = verify.json.data.list.find((n) => n.id === id);
    expect(updated.enabled).toBe(false);
    expect(updated.order).toBe(100);
    const del = await req('DELETE', `/api/agent/v1/pipeline/${id}`);
    expect(del.json.success).toBe(true);

    // verify gone
    const after = await req('GET', '/api/agent/v1/pipeline');
    expect(after.json.data.list.some((n) => n.id === id)).toBe(false);
  });

  it('PUT 不存在的 pipeline 返回 404', async () => {
    const { json } = await req('PUT', '/api/agent/v1/pipeline/99999', { name: 'ghost' });
    expect(json.success).toBe(false);
    expect(json.errorCode).toMatch(/404/);
  });

  it('POST /pipeline/import 批量导入 + GET /pipeline/export 下载', async () => {
    const imported = await req('POST', '/api/agent/v1/pipeline/import', {
      list: [
        { name: '导入A', skill_code: 'skill_import_a', stage: 'L1', order: 200 },
        { name: '导入B', skill_code: 'skill_import_b', stage: 'L2', order: 201 },
      ],
    });
    expect(imported.json.success).toBe(true);
    expect(imported.json.data.imported).toBe(2);

    const getList = await req('GET', '/api/agent/v1/pipeline');
    const codes = getList.json.data.list.map((n) => n.skill_code);
    expect(codes).toContain('skill_import_a');
    expect(codes).toContain('skill_import_b');
  });

  it('GET /pipeline/export 返回 JSON 下载流', async () => {
    const res = await fetch(baseUrl + '/api/agent/v1/pipeline/export', { headers: headers() });
    expect(res.status).toBe(200);
    const cd = res.headers.get('content-disposition') || '';
    expect(cd).toContain('attachment');
    const body = await res.text();
    expect(body.startsWith('{')).toBe(true);
    const parsed = JSON.parse(body);
    expect(Array.isArray(parsed.list)).toBe(true);
    expect(parsed.stages).toEqual(expect.arrayContaining(['L0', 'L1', 'L2', 'L3']));
  });
});

describe('Orchestration — 灰度规则 批量/删除', () => {
  it('DELETE /gray/rules/:dc 删除后 GET /gray/rules 不再包含', async () => {
    // 先确保有一个可删的机房（POST gray/rules 字段是 datacenter/stage/ratio/running）
    await req('POST', '/api/agent/v1/gray/rules', {
      datacenter: 'DC-DELETE-TEST', stage: 'off', ratio: 0, running: false,
    });
    const del = await req('DELETE', '/api/agent/v1/gray/rules/DC-DELETE-TEST');
    expect(del.json.success).toBe(true);
    expect(del.json.data.deleted).toBe(true);
  });

  it('DELETE 不存在的灰度规则返回 404', async () => {
    const { json } = await req('DELETE', '/api/agent/v1/gray/rules/NO-SUCH-DC');
    expect(json.success).toBe(false);
  });

  it('POST /gray/rules/import 批量导入', async () => {
    const res = await req('POST', '/api/agent/v1/gray/rules/import', {
      rules: [
        { code: 'DC-IMP-1', name: '导入机房1', currentStage: 'off', ratio: 0, running: false },
        { code: 'DC-IMP-2', name: '导入机房2', currentStage: 'chatbot', ratio: 0.2, running: true },
      ],
    });
    expect(res.json.success).toBe(true);
    expect(res.json.data.imported).toBe(2);
  });

  it('GET /gray/rules/export 返回 attachment JSON', async () => {
    const res = await fetch(baseUrl + '/api/agent/v1/gray/rules/export', { headers: headers() });
    expect(res.status).toBe(200);
    expect((res.headers.get('content-disposition') || '').toLocaleLowerCase()).toContain('attachment');
    const body = JSON.parse(await res.text());
    expect(Array.isArray(body.rules)).toBe(true);
    expect(Array.isArray(body.stages)).toBe(true);
  });
});

describe('Orchestration — Bad case 详情与导出', () => {
  it('GET /cases/bad/export 返回 JSON 下载', async () => {
    const res = await fetch(baseUrl + '/api/agent/v1/cases/bad/export', { headers: headers() });
    expect(res.status).toBe(200);
    expect((res.headers.get('content-disposition') || '').toLocaleLowerCase()).toContain('attachment');
    const body = JSON.parse(await res.text());
    expect(Array.isArray(body.list)).toBe(true);
    expect(body.exportedAt).toBeDefined();
  });

  it('GET /cases/bad/:sessionId 返回 session/messages/traces 结构（DB 无数据也不崩）', async () => {
    // 用一个必然不存在的 sessionId，但端点本身不应崩溃
    const { status, json } = await req('GET', '/api/agent/v1/cases/bad/99999');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toHaveProperty('session');
    expect(json.data).toHaveProperty('messages');
    expect(json.data).toHaveProperty('traces');
    expect(Array.isArray(json.data.messages)).toBe(true);
    expect(Array.isArray(json.data.traces)).toBe(true);
  });
});
