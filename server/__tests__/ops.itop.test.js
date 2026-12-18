/**
 * iTop 工单联动验收（步骤 0.9）
 *
 * 覆盖：配置回退、核心请求字段、响应工单号解析、10s 超时/重试 1 次策略、
 * 4xx 与 iTop 业务错误不重试、未配置时返回 OPS-5020。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  resolveItopConfig,
  isItopConfigured,
  itopRequest,
  parseTicketResponse,
  buildTicketFields,
  createItopTicket,
} = require('../ops/linkage/itop.js');

const CONFIG = {
  baseUrl: 'http://itop.test',
  apiUser: 'api-user',
  apiKey: 'api-key',
  ticketClass: 'UserRequest',
  orgId: '',
  callerId: '',
  timeoutMs: 10000,
  retries: 1,
};

const ALERT = {
  alert_no: 'AL20261125000001',
  level: 'major',
  asset_id: 'srv-01',
  asset_name: '核心交换机',
  rule_code: 'demo_cpu_high',
  rule_name: 'CPU 使用率过高',
  metric_code: 'cpu_usage',
  alert_value: '96',
  threshold: '90',
  first_time: '2026-11-25 10:00:00',
  last_time: '2026-11-25 10:05:00',
};

const jsonResponse = (data, status = 200) => ({
  ok: status >= 200 && status < 400,
  status,
  text: async () => JSON.stringify(data),
});

const ticketOk = {
  code: 0,
  message: '',
  objects: {
    'UserRequest::42': {
      code: 0,
      message: '',
      class: 'UserRequest',
      key: 'UserRequest::42',
      fields: { id: '42', ref: 'R-000042' },
    },
  },
};

async function captureAsyncError(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe('iTop 配置', () => {
  it('OPS_ITOP_* 优先，回退全局 ITOP_*', () => {
    const fallback = resolveItopConfig({
      ITOP_BASE_URL: 'http://itop:80/',
      ITOP_API_USER: 'api',
      ITOP_API_KEY: 'key',
    });
    expect(fallback.baseUrl).toBe('http://itop:80');
    expect(fallback.ticketClass).toBe('UserRequest');
    expect(fallback.timeoutMs).toBe(10000);

    const override = resolveItopConfig({
      ITOP_BASE_URL: 'http://itop:80',
      ITOP_API_USER: 'api',
      ITOP_API_KEY: 'key',
      OPS_ITOP_TICKET_CLASS: 'Incident',
      OPS_ITOP_ORG_ID: '2',
      OPS_ITOP_CALLER_ID: '7',
    });
    expect(override.ticketClass).toBe('Incident');
    expect(override.orgId).toBe('2');
    expect(override.callerId).toBe('7');
  });

  it('缺少账号/密钥视为未配置', () => {
    expect(isItopConfigured({ ITOP_BASE_URL: 'http://itop:80' })).toBe(false);
    expect(
      isItopConfigured({ ITOP_BASE_URL: 'http://itop:80', ITOP_API_USER: 'a', ITOP_API_KEY: 'b' }),
    ).toBe(true);
  });
});

describe('工单号解析与字段构造', () => {
  it('优先解析 ref，回退对象 id', () => {
    expect(parseTicketResponse(ticketOk)).toEqual({
      ticketId: 'R-000042',
      ticketClass: 'UserRequest',
    });
    expect(parseTicketResponse({ code: 0 })).toBeNull();
    expect(
      parseTicketResponse({ objects: { 'Incident::9': { class: 'Incident', fields: { id: '9' } } } }),
    ).toEqual({ ticketId: '9', ticketClass: 'Incident' });
  });

  it('字段包含级别、规则与告警上下文', () => {
    const fields = buildTicketFields(ALERT, CONFIG);
    expect(fields.title).toContain('[MAJOR]');
    expect(fields.title).toContain('核心交换机');
    expect(fields.description).toContain('AL20261125000001');
    expect(fields.description).toContain('cpu_usage');
    expect(fields.org_id).toBeUndefined();
    expect(fields.caller_id).toBeUndefined();

    const withOrg = buildTicketFields(ALERT, { ...CONFIG, orgId: '2', callerId: '7' });
    expect(withOrg.org_id).toBe('2');
    expect(withOrg.caller_id).toBe('7');
  });
});

describe('iTop 请求与重试', () => {
  it('构造 REST 1.3 表单并解析工单号', async () => {
    let captured = null;
    const fetchImpl = async (url, init) => {
      captured = { url, init };
      return jsonResponse(ticketOk);
    };
    const ticket = await createItopTicket(ALERT, { config: CONFIG, fetchImpl, retryDelayMs: 0 });
    expect(ticket).toEqual({ ticketId: 'R-000042', ticketClass: 'UserRequest' });
    expect(captured.url).toBe('http://itop.test/webservices/rest.php');
    const form = new URLSearchParams(captured.init.body);
    expect(form.get('version')).toBe('1.3');
    expect(form.get('auth_user')).toBe('api-user');
    expect(form.get('auth_pwd')).toBe('api-key');
    const jsonData = JSON.parse(form.get('json_data'));
    expect(jsonData.operation).toBe('core/create');
    expect(jsonData.class).toBe('UserRequest');
    expect(jsonData.fields.title).toContain('核心交换机');
    // iTop 3.3 的 Ticket REST 变更要求顶层 comment，且不能放进 fields
    expect(jsonData.comment).toContain('AL20261125000001');
    expect(jsonData.fields.comment).toBeUndefined();
  });

  it('网络失败重试 1 次后成功', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) throw new Error('ECONNREFUSED');
      return jsonResponse(ticketOk);
    };
    const parsed = await itopRequest('core/create', {}, { config: CONFIG, fetchImpl, retryDelayMs: 0 });
    expect(parsed.objects['UserRequest::42'].fields.ref).toBe('R-000042');
    expect(calls).toBe(2);
  });

  it('连续失败重试 1 次后返回 OPS-5020', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      throw new Error('connect ECONNREFUSED');
    };
    const error = await captureAsyncError(
      itopRequest('core/create', {}, { config: CONFIG, fetchImpl, retryDelayMs: 0 }),
    );
    expect(error?.errorCode).toBe('OPS-5020');
    expect(calls).toBe(2);
  });

  it('HTTP 4xx 不重试', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({ code: 0 }, 401);
    };
    const error = await captureAsyncError(
      itopRequest('core/create', {}, { config: CONFIG, fetchImpl, retryDelayMs: 0 }),
    );
    expect(error?.errorCode).toBe('OPS-5020');
    expect(calls).toBe(1);
  });

  it('iTop 业务错误码不重试', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({ code: 3, message: 'missing mandatory parameter' });
    };
    const error = await captureAsyncError(
      itopRequest('core/create', {}, { config: CONFIG, fetchImpl, retryDelayMs: 0 }),
    );
    expect(error?.errorCode).toBe('OPS-5020');
    expect(error?.message).toContain('missing mandatory parameter');
    expect(calls).toBe(1);
  });

  it('未配置 iTop 时直接返回 OPS-5020 且不发请求', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse(ticketOk);
    };
    const error = await captureAsyncError(
      itopRequest('core/create', {}, { config: { ...CONFIG, apiKey: '' }, fetchImpl }),
    );
    expect(error?.errorCode).toBe('OPS-5020');
    expect(calls).toBe(0);
  });

  it('响应无工单号时按 OPS-5020 处理', async () => {
    const fetchImpl = async () => jsonResponse({ code: 0, objects: {} });
    const error = await captureAsyncError(
      createItopTicket(ALERT, { config: CONFIG, fetchImpl, retryDelayMs: 0 }),
    );
    expect(error?.errorCode).toBe('OPS-5020');
    expect(parseTicketResponse({})).toBeNull();
  });
});
