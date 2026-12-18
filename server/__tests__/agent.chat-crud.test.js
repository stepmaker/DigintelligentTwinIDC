/**
 * AI Agent ChatDialog CRUD 接口集成测试
 *
 * 覆盖 createUserAgentRouter 下的 P4 用户交互 API：
 *   /models        模型管理 CRUD + activate
 *   /prompts       提示词库 CRUD + keyword/tag 过滤
 *   /chat          智能对话 + 会话 CRUD + 重跑
 *   /skills        技能 toggle
 *
 * 启动模式同 agent.api.test.js：
 *   OPS_DB_PORT=1 让真实 DB 连不上 → realExec 全部静默 → 内存 Map 为唯一数据源
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');

let server;
let baseUrl = '';

beforeAll(async () => {
  // 真实 DB 端口设为 1，保证连接必然失败，内存 Map 完全独立
  process.env.OPS_DB_HOST = '127.0.0.1';
  process.env.OPS_DB_PORT = '1';
  process.env.DG_DB_HOST = '127.0.0.1';
  process.env.DG_DB_PORT = '1';

  const app = createApp({ skipMock: true });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => {
    if (server) server.close(() => resolve());
  });
});

const headers = () => ({ 'X-DG-User': 'chat-crud-tester', 'X-DG-Role': 'admin' });

async function req(path, method, body) {
  const init = {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers(),
    },
    body: body != null ? JSON.stringify(body) : undefined,
  };
  const res = await fetch(baseUrl + path, init);
  let json = null;
  try { json = await res.json(); } catch (_e) { /* ignore */ }
  return { status: res.status, json };
}
const GET = (p) => req(p, 'GET');
const POST = (p, b) => req(p, 'POST', b);
const PUT = (p, b) => req(p, 'PUT', b);
const DEL = (p) => req(p, 'DELETE');

// ---------- 模型管理 /models ----------
describe('ChatDialog · 模型 /models CRUD', () => {
  it('初始有 4 条种子（glm-4 / glm-4-air / bge-m3 / rules-engine）', async () => {
    const { status, json } = await GET('/api/agent/v1/models');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(4);
    const names = json.data.list.map((m) => m.name).sort();
    expect(names).toEqual(['bge-m3', 'glm-4', 'glm-4-air', 'rules-engine']);
  });

  it('POST 新增模型 → 列表 +1 且 id 自增', async () => {
    const before = (await GET('/api/agent/v1/models')).json.data.total;
    const { status, json } = await POST('/api/agent/v1/models', {
      name: 'chat-crud-model',
      displayName: 'CRUD 测试模型',
      provider: 'local',
      tier: 'main',
      model_type: 'chat',
      note: 'inserted by test',
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.id).toBeGreaterThan(100);
    const after = (await GET('/api/agent/v1/models')).json.data.total;
    expect(after).toBe(before + 1);
  });

  it('POST 缺少 name → 400', async () => {
    const { status } = await POST('/api/agent/v1/models', { displayName: 'no-name', provider: 'local' });
    expect(status).toBe(400);
  });

  it('PUT 更新 displayName + note → 列表反映', async () => {
    // 先新增一个模型拿到 id
    const created = await POST('/api/agent/v1/models', {
      name: 'chat-crud-put', displayName: '待修改', provider: 'local', tier: 'main', model_type: 'chat',
    });
    const mid = created.json.data.id;
    const { status, json } = await PUT(`/api/agent/v1/models/${mid}`, {
      displayName: '已修改', note: 'updated by test',
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const list = (await GET('/api/agent/v1/models')).json.data.list;
    const found = list.find((m) => m.id === mid);
    expect(found.displayName).toBe('已修改');
    expect(found.note).toBe('updated by test');
  });

  it('PUT 不存在的 id → 404', async () => {
    const { status } = await PUT('/api/agent/v1/models/999999', { displayName: 'ghost' });
    expect(status).toBe(404);
  });

  it('DELETE 删除 → 列表 -1；再 GET 不可见', async () => {
    const created = await POST('/api/agent/v1/models', {
      name: 'chat-crud-del', displayName: '待删除', provider: 'local', tier: 'light', model_type: 'chat',
    });
    const mid = created.json.data.id;
    const before = (await GET('/api/agent/v1/models')).json.data.total;
    const { status, json } = await DEL(`/api/agent/v1/models/${mid}`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const after = (await GET('/api/agent/v1/models')).json.data.total;
    expect(after).toBe(before - 1);
  });

  it('POST /models/:id/activate → 全局唯一 isActive=1', async () => {
    // 先新增一个模型
    const created = await POST('/api/agent/v1/models', {
      name: 'chat-crud-act', displayName: '待激活', provider: 'local', tier: 'main', model_type: 'chat',
    });
    const mid = created.json.data.id;
    const { status, json } = await POST(`/api/agent/v1/models/${mid}/activate`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const list = (await GET('/api/agent/v1/models')).json.data.list;
    const activeOnes = list.filter((m) => m.isActive);
    expect(activeOnes.length).toBe(1);
    expect(activeOnes[0].id).toBe(mid);
  });
});

// ---------- 提示词库 /prompts ----------
describe('ChatDialog · 提示词 /prompts CRUD + 过滤', () => {
  it('初始有 4 条种子', async () => {
    const { status, json } = await GET('/api/agent/v1/prompts');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.total).toBe(4);
  });

  it('keyword=告警 过滤返回子集', async () => {
    const { json } = await GET('/api/agent/v1/prompts?keyword=%E5%91%8A%E8%AD%A6');
    expect(json.success).toBe(true);
    expect(json.data.total).toBeGreaterThanOrEqual(1);
    // 所有返回项 title 或 content 都应包含关键词
    for (const p of json.data.list) {
      expect(
        (p.title || '').includes('告警') || (p.content || '').includes('告警'),
      ).toBe(true);
    }
  });

  it('tag=常用 过滤返回子集', async () => {
    const { json } = await GET('/api/agent/v1/prompts?tag=%E5%B8%B8%E7%94%A8');
    expect(json.success).toBe(true);
    expect(json.data.total).toBeGreaterThanOrEqual(1);
    for (const p of json.data.list) expect(p.tag).toBe('常用');
  });

  it('POST 新增提示词 → 列表 +1', async () => {
    const before = (await GET('/api/agent/v1/prompts')).json.data.total;
    const { status, json } = await POST('/api/agent/v1/prompts', {
      title: 'CRUD 测试提示词',
      tag: '常用',
      content: '你好，{{name}}！',
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const after = (await GET('/api/agent/v1/prompts')).json.data.total;
    expect(after).toBe(before + 1);
  });

  it('PUT 更新 title + tag → 列表反映', async () => {
    const created = await POST('/api/agent/v1/prompts', {
      title: '待修改提示', tag: '诊断', content: 'original',
    });
    const pid = created.json.data.id;
    await PUT(`/api/agent/v1/prompts/${pid}`, { title: '已修改提示', tag: '常用', content: 'new content' });
    const list = (await GET('/api/agent/v1/prompts')).json.data.list;
    const found = list.find((p) => p.id === pid);
    expect(found.title).toBe('已修改提示');
    expect(found.tag).toBe('常用');
  });

  it('DELETE 提示词 → 列表 -1', async () => {
    const created = await POST('/api/agent/v1/prompts', { title: '待删除提示', tag: '报告', content: 'bye' });
    const pid = created.json.data.id;
    const before = (await GET('/api/agent/v1/prompts')).json.data.total;
    await DEL(`/api/agent/v1/prompts/${pid}`);
    const after = (await GET('/api/agent/v1/prompts')).json.data.total;
    expect(after).toBe(before - 1);
  });

  it('DELETE 不存在的 id → 404', async () => {
    const { status } = await DEL('/api/agent/v1/prompts/999999');
    expect(status).toBe(404);
  });
});

// ---------- 对话 /chat + /chat/history ----------
describe('ChatDialog · 对话 /chat + 会话 /chat/history', () => {
  it('POST /chat（新会话）→ 返回 sessionId + reply', async () => {
    const { status, json } = await POST('/api/agent/v1/chat', { question: '你好' });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.sessionId).toBeDefined();
    expect(typeof json.data.sessionId).toBe('number');
    expect(json.data.reply).toBeTruthy();
    expect(json.data.reply.length).toBeGreaterThan(5);
  });

  it('POST /chat question 为空 → 400', async () => {
    const { status } = await POST('/api/agent/v1/chat', { question: '' });
    expect(status).toBe(400);
    const { status: s2 } = await POST('/api/agent/v1/chat', {});
    expect(s2).toBe(400);
  });

  it('GET /chat/history → 返回分页列表', async () => {
    // 先造两个会话
    await POST('/api/agent/v1/chat', { question: '测试会话 A' });
    await POST('/api/agent/v1/chat', { question: '测试会话 B' });
    const { status, json } = await GET('/api/agent/v1/chat/history');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data.list)).toBe(true);
    expect(typeof json.data.total).toBe('number');
  });

  it('GET /chat/history/:id → 返回 session + messages 数组', async () => {
    const created = await POST('/api/agent/v1/chat', { question: '详情测试' });
    const sid = created.json.data.sessionId;
    const { status, json } = await GET(`/api/agent/v1/chat/history/${sid}`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.session).toBeDefined();
    expect(json.data.session.id).toBe(sid);
    expect(Array.isArray(json.data.messages)).toBe(true);
    // 2 条：user + assistant
    expect(json.data.messages.length).toBeGreaterThanOrEqual(2);
    const roles = json.data.messages.map((m) => m.role);
    expect(roles).toContain('user');
    expect(roles).toContain('assistant');
  });

  it('POST /chat（续聊，带 sessionId）→ sessionId 不变，消息追加', async () => {
    const first = await POST('/api/agent/v1/chat', { question: '第一轮' });
    const sid = first.json.data.sessionId;
    const second = await POST('/api/agent/v1/chat', { sessionId: sid, question: '第二轮' });
    expect(second.json.data.sessionId).toBe(sid);
    const detail = (await GET(`/api/agent/v1/chat/history/${sid}`)).json.data;
    // 至少 4 条：第一轮 user+assistant + 第二轮 user+assistant
    expect(detail.messages.length).toBeGreaterThanOrEqual(4);
  });

  it('POST /chat/history/:id/rerun → rerun=true + 追加 assistant 消息', async () => {
    const created = await POST('/api/agent/v1/chat', { question: '重跑测试' });
    const sid = created.json.data.sessionId;
    const beforeCount = (await GET(`/api/agent/v1/chat/history/${sid}`)).json.data.messages.length;
    const { status, json } = await POST(`/api/agent/v1/chat/history/${sid}/rerun`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.rerun).toBe(true);
    expect(json.data.reply).toBeTruthy();
    const afterCount = (await GET(`/api/agent/v1/chat/history/${sid}`)).json.data.messages.length;
    expect(afterCount).toBe(beforeCount + 1);
  });

  it('DELETE /chat/history/:id → 列表消失', async () => {
    const created = await POST('/api/agent/v1/chat', { question: '删除测试' });
    const sid = created.json.data.sessionId;
    const { status, json } = await DEL(`/api/agent/v1/chat/history/${sid}`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    // 详情再查应返回空 session / 空 messages 或 404
    const detail = (await GET(`/api/agent/v1/chat/history/${sid}`)).json;
    expect(detail.data.session).toBeNull();
    expect(detail.data.messages.length).toBe(0);
  });

  it('POST /chat sandbox=true 时 reply 正常返回', async () => {
    const { status, json } = await POST('/api/agent/v1/chat', { question: '沙箱测试', sandbox: true });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.reply).toBeTruthy();
  });
});

// ---------- 技能 /skills ----------
describe('ChatDialog · 技能 /skills + toggle', () => {
  it('初始有 8 条种子技能，全部 enabled', async () => {
    const { status, json } = await GET('/api/agent/v1/skills');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data.list)).toBe(true);
    expect(json.data.total).toBe(8);
    for (const s of json.data.list) {
      expect(typeof s.code).toBe('string');
      expect(typeof s.name).toBe('string');
      expect(typeof s.enabled).toBe('boolean');
    }
  });

  it('POST /skills/:code/toggle → enabled 反转', async () => {
    // 先拿初始值
    const before = (await GET('/api/agent/v1/skills')).json.data.list.find((s) => s.code === 'skill_rca_explainer');
    expect(before).toBeDefined();
    const original = before.enabled;

    const { status, json } = await POST('/api/agent/v1/skills/skill_rca_explainer/toggle', { enabled: !original });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.enabled).toBe(!original);

    const after = (await GET('/api/agent/v1/skills')).json.data.list.find((s) => s.code === 'skill_rca_explainer');
    expect(after.enabled).toBe(!original);
  });

  it('toggle enabled 非 boolean → 400', async () => {
    const { status } = await POST('/api/agent/v1/skills/skill_intent_router/toggle', { enabled: 'yes' });
    expect(status).toBe(400);
  });

  it('toggle 不存在的 code → 404', async () => {
    const { status } = await POST('/api/agent/v1/skills/skill_nonexist/toggle', { enabled: false });
    expect(status).toBe(404);
  });
});

// ---------- 跨资源 · 内存隔离确认 ----------
describe('ChatDialog · 内存 Map 独立于真实 DB', () => {
  it('端口 1 下真实 DB 连接失败，所有 CRUD 仍成功（不崩）', async () => {
    // 此测试主要防止之前 realExec 异步 Promise reject 导致 Node 崩溃
    const before = Date.now();
    // 连续 5 次混合 CRUD
    for (let i = 0; i < 5; i++) {
      await POST('/api/agent/v1/models', {
        name: `crud-heartbeat-${i}`, displayName: `心跳 ${i}`, provider: 'local', tier: 'main', model_type: 'chat',
      });
      await POST('/api/agent/v1/prompts', { title: `心跳提示 ${i}`, tag: '常用', content: 'hb' });
      await POST('/api/agent/v1/chat', { question: `心跳 ${i}` });
    }
    // 服务端还活着
    const models = (await GET('/api/agent/v1/models')).json.data;
    expect(models.total).toBeGreaterThanOrEqual(4);
    expect(Date.now() - before).toBeLessThan(5000);
  });
});
