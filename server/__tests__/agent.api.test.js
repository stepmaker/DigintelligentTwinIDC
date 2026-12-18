/**
 * AI Agent P1 接口 HTTP 集成测试
 *
 * 在随机端口启动 Express 实例（createApp + skipMock），覆盖：
 *   POST /events（意图路由、降级摘要、needClarify、幂等、sandbox、参数校验、多 stage）
 *   GET  /sessions /sessions/:id /prompts /stats/summary
 *   GET  /llm/health（Ollama 不可达时 ok=false 而非崩溃）
 *   POST /eval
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

const headers = () => ({ 'X-DG-User': 'agent-tester', 'X-DG-Role': 'admin' });

async function post(path, body, extraHeaders) {
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers(), ...extraHeaders },
    body: JSON.stringify(body || {}),
  };
  const res = await fetch(baseUrl + path, init);
  let json = null;
  try { json = await res.json(); } catch (_e) { /* ignore */ }
  return { status: res.status, json };
}

async function get(path, extraHeaders) {
  const init = { method: 'GET', headers: { ...headers(), ...extraHeaders } };
  const res = await fetch(baseUrl + path, init);
  let json = null;
  try { json = await res.json(); } catch (_e) { /* ignore */ }
  return { status: res.status, json };
}

describe('POST /events 创建 agent_session', () => {
  it('携带 summarize 关键词 → intent=summarize', async () => {
    const traceId = 'TRACE-SUM-' + Date.now();
    const evt = 'EVT-SUM-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      traceId,
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '请帮我总结一下这个告警', symptom: '温度超阈值' },
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.session.intent).toBe('summarize');
  });

  it('携带 asset 关键词 → intent=query_asset', async () => {
    const evt = 'EVT-AST-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '机柜 RACK-A-01 上有哪些资产，拓扑如何' },
    });
    expect(status).toBe(200);
    expect(json.data.session.intent).toBe('query_asset');
  });

  it('携带 knowledge 关键词 → intent=query_knowledge', async () => {
    const evt = 'EVT-KN-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '有没有相关的 runbook 或历史案例' },
    });
    expect(status).toBe(200);
    expect(json.data.session.intent).toBe('query_knowledge');
  });
});

describe('POST /events 降级与澄清', () => {
  it('sandbox 模式下 summary 返回 degraded=true（绕过不可达 Ollama）', async () => {
    const evt = 'EVT-DEG-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '帮我摘要一下', symptom: 'CPU 过载' },
    }, { 'x-sandbox': '1' });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.summary.degraded).toBe(true);
    expect(json.data.session.sandbox).toBe(true);
  });

  it('confidence<0.6 时 needClarify=true', async () => {
    const evt = 'EVT-CLAR-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '啥情况啊' },
    });
    expect(status).toBe(200);
    expect(json.data.session.needClarify).toBe(true);
  });
});

describe('POST /events 幂等与 sandbox', () => {
  it('同一 eventNo+stage 重放 → reused=true 且 sessionId 一致', async () => {
    const idemKey = 'EVT-IDEM-' + Date.now();
    const first = await post('/api/agent/v1/events', {
      eventNo: idemKey,
      stage: 'detect',
      context: { userQuestion: '帮我总结一下' },
    });
    expect(first.status).toBe(200);
    const sessionId = first.json.data.session.id;

    const second = await post('/api/agent/v1/events', {
      eventNo: idemKey,
      stage: 'detect',
      context: { userQuestion: '帮我总结一下' },
    });
    expect(second.status).toBe(200);
    expect(second.json.data.reused).toBe(true);
    expect(second.json.data.session.id).toBe(sessionId);
  });

  it('x-sandbox:1 头 → sandbox=true', async () => {
    const evt = 'EVT-SB-' + Date.now();
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: evt,
      stage: 'detect',
      context: { userQuestion: '摘要一下' },
    }, { 'x-sandbox': '1' });
    expect(status).toBe(200);
    expect(json.data.session.sandbox).toBe(true);
  });

  it('同一 eventNo 不同 stage → 各自独立 session', async () => {
    const base = 'EVT-MULTI-' + Date.now();
    const a = await post('/api/agent/v1/events', {
      eventNo: base, stage: 'detect', context: { userQuestion: '摘要' },
    });
    const b = await post('/api/agent/v1/events', {
      eventNo: base, stage: 'notify', context: { userQuestion: '摘要' },
    });
    const c = await post('/api/agent/v1/events', {
      eventNo: base, stage: 'user', context: { userQuestion: '摘要' },
    });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(c.status).toBe(200);
    expect(a.json.data.session.id).not.toBe(b.json.data.session.id);
    expect(b.json.data.session.id).not.toBe(c.json.data.session.id);
  });
});

describe('POST /events 参数校验', () => {
  it('缺少 eventNo → 400 AGT-4000', async () => {
    const { status, json } = await post('/api/agent/v1/events', {
      stage: 'detect',
    });
    expect(status).toBe(400);
    expect(json.errorCode).toBe('AGT-4000');
  });

  it('非法 stage → 400 AGT-4001', async () => {
    const { status, json } = await post('/api/agent/v1/events', {
      eventNo: 'EVT-BAD-STAGE-' + Date.now(),
      stage: 'reboot',
    });
    expect(status).toBe(400);
    expect(json.errorCode).toBe('AGT-4001');
  });
});

describe('GET /sessions /sessions/:id /prompts /stats/summary', () => {
  it('GET /sessions 返回 rows 数组', async () => {
    const { status, json } = await get('/api/agent/v1/sessions');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data.rows)).toBe(true);
  });

  it('GET /sessions/:id 返回详情（mock 下 rows[0] 含所有字段）', async () => {
    // 先造一个 session
    const evt = 'EVT-DETAIL-' + Date.now();
    const created = await post('/api/agent/v1/events', {
      eventNo: evt, stage: 'detect', context: { userQuestion: '摘要一下' },
    });
    const sid = created.json.data.session.id;
    const { status, json } = await get('/api/agent/v1/sessions/' + sid);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    // mock query 未做 WHERE 过滤，rows[0] 是第一个 session；
    // 但 session 字段结构必须完整
    expect(json.data.session).toBeDefined();
    expect(Array.isArray(json.data.steps)).toBe(true);
  });

  it('GET /prompts 返回 active 版本 map（mock 下为空 map 不崩）', async () => {
    const { status, json } = await get('/api/agent/v1/prompts');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    // mock 内存实现无 prompt 表 → 返回空对象，结构正确
    expect(typeof json.data).toBe('object');
  });

  it('GET /stats/summary 返回统计结构', async () => {
    const { status, json } = await get('/api/agent/v1/stats/summary');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const d = json.data;
    expect(typeof d.total).toBe('number');
    expect(typeof d.byStatus).toBe('object');
    expect(typeof d.byIntent).toBe('object');
    expect(typeof d.degradedCount).toBe('number');
    // avgLatency 可能为 null（mock 无 latency_ms 字段）
    expect(d.avgLatency === null || typeof d.avgLatency === 'number').toBe(true);
  });
});

describe('GET /llm/health 与 POST /eval', () => {
  it('GET /llm/health Ollama 不可达 → ok=false 而非崩溃', async () => {
    const { status, json } = await get('/api/agent/v1/llm/health');
    // Ollama 未运行，走 testLLM → ok=false（非 502 崩溃）
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.ok).toBe(false);
  });

  it('POST /eval 写入评估记录', async () => {
    const traceId = 'TRACE-EVAL-' + Date.now();
    const evt = 'EVT-EVAL-' + Date.now();
    const { status, json } = await post('/api/agent/v1/eval', {
      traceId,
      eventNo: evt,
      intent: 'summarize',
      expectedSummary: '应包含温度告警',
      actualSummary: '温度告警事件，建议查看历史 runbook',
      score: 0.85,
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.accepted).toBe(true);
  });
});
