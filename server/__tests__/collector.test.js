/**
 * S2 采集引擎与 iTop 客户端单元测试（无数据库、无真实 iTop）
 */
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  inferDataType,
  discoverColumns,
  normalizeAsset,
  extractDatacenterCodes,
  parseWatermark,
} = require('../governance/engines/collector.js');
const {
  ItopError,
  itopRequest,
  fetchClassObjects,
  testConnection,
  parseObjectId,
} = require('../governance/itop/client.js');

const SOURCE = {
  id: 1,
  base_url: 'http://itop.test',
  auth_user: 'api',
  auth_secret_env: 'DG_TEST_ITOP_KEY',
};
const ENV = { DG_TEST_ITOP_KEY: 'secret' };

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  };
}

describe('S2 采集引擎纯函数', () => {
  it('推断字段类型', () => {
    expect(inferDataType('10')).toBe('number');
    expect(inferDataType(10)).toBe('number');
    expect(inferDataType(true)).toBe('boolean');
    expect(inferDataType('2026-11-18 10:00:00')).toBe('datetime');
    expect(inferDataType('DC01-R01')).toBe('string');
    expect(inferDataType(null)).toBe('string');
  });

  it('字段识别：基线字段优先并合并样本字段', () => {
    const columns = discoverColumns('Rack', [
      { fields: { external_id: 'R1', dc_external_id: 'DC1', name: 'R01' } },
      { fields: { external_id: 'R2', custom_field: 'x' } },
    ]);
    const codes = columns.map((item) => item.colCode);
    expect(codes.slice(0, 3)).toEqual(['external_id', 'dc_external_id', 'name']);
    expect(codes).toContain('custom_field');
    expect(columns.every((item) => item.dataType)).toBe(true);
  });

  it('归一化 Rack 与 Server', () => {
    const rack = normalizeAsset('Rack', {
      key: 'Rack::7',
      id: 7,
      fields: {
        external_id: 'DC01-R01',
        dc_external_id: 'DC01',
        name: 'R01',
      },
    });
    expect(rack).toMatchObject({
      entityType: 'cabinet',
      externalId: 'DC01-R01',
      datacenterCode: 'DC01',
      assetName: 'R01',
    });

    const server = normalizeAsset('Server', {
      key: 'Server::8',
      id: 8,
      fields: {
        external_id: 'SRV-01',
        cabinet_external_id: 'DC01-R01',
        name: 'srv01',
        serialnumber: 'SN001',
      },
    });
    expect(server).toMatchObject({
      entityType: 'device',
      externalId: 'SRV-01',
      cabinetCode: 'DC01-R01',
      serialNumber: 'SN001',
    });
  });

  it('解析对象 ID 与水位', () => {
    expect(parseObjectId('Server::42')).toBe(42);
    expect(parseObjectId('bad')).toBeNull();
    expect(parseWatermark('{"Rack":3}')).toEqual({ Rack: 3 });
    expect(parseWatermark(null)).toEqual({});
  });
});

describe('iTop 只读客户端', () => {
  it('分页拉取并去重，增量水位取最大 ID', async () => {
    const pages = {
      1: {
        code: 0,
        objects: {
          'Rack::1': { key: 'Rack::1', fields: { external_id: 'R1' } },
          'Rack::2': { key: 'Rack::2', fields: { external_id: 'R2' } },
        },
      },
      2: {
        code: 0,
        objects: {
          'Rack::2': { key: 'Rack::2', fields: { external_id: 'R2' } },
          'Rack::3': { key: 'Rack::3', fields: { external_id: 'R3' } },
        },
      },
      3: { code: 0, objects: {} },
    };
    const fetchImpl = vi.fn(async (_url, options) => {
      const params = new URLSearchParams(String(options.body));
      const json = JSON.parse(params.get('json_data'));
      return jsonResponse(pages[json.page]);
    });

    const result = await fetchClassObjects(SOURCE, 'Rack', {
      fetchImpl,
      env: ENV,
      pageSize: 2,
    });
    expect(result.items).toHaveLength(3);
    expect(result.maxId).toBe(3);
    expect(result.mode).toBe('full');
  });

  it('iTop 业务错误不重试并抛出 ItopError', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ code: 42, message: 'bad credentials' }),
    );
    await expect(
      itopRequest(SOURCE, 'core/get', {}, { fetchImpl, env: ENV }),
    ).rejects.toMatchObject({ name: 'ItopError', code: 42 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('连通性测试失败返回 reachable=false', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const result = await testConnection(SOURCE, {
      fetchImpl,
      env: ENV,
      retries: 0,
    });
    expect(result.reachable).toBe(false);
    expect(result.message).toContain('ECONNREFUSED');
  });

  it('连通性测试成功', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ code: 0, message: 'ok' }));
    const result = await testConnection(SOURCE, { fetchImpl, env: ENV });
    expect(result.reachable).toBe(true);
    expect(ItopError).toBeTypeOf('function');
  });
});

describe('机房编码归一', () => {
  it('去重并忽略空机房编码', () => {
    expect(
      extractDatacenterCodes([
        { datacenterCode: 'dc-001' },
        { datacenterCode: ' dc-001 ' },
        { datacenterCode: 'dc-002' },
        { datacenterCode: null },
        {},
      ]),
    ).toEqual(['dc-001', 'dc-002']);
  });

  it('无机房引用时返回空数组', () => {
    expect(extractDatacenterCodes([])).toEqual([]);
    expect(extractDatacenterCodes([{ datacenterCode: '' }])).toEqual([]);
  });
});
