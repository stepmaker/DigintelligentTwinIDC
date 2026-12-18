/**
 * S2 外部导入引擎纯函数单测（不依赖数据库）
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const importer = require('../governance/engines/importer.js');

const {
  ENTITY_TEMPLATES,
  SUPPORTED_ENTITIES,
  buildTemplateCsv,
  decodeCsvBuffer,
  parseCsv,
  checkHeader,
  validateRecords,
} = importer;

function makeContext(overrides = {}) {
  return {
    importMode: 'upsert',
    importCode: 'IMP-TEST-001',
    existingKeys: new Map(),
    ipOwners: new Map(),
    datacenters: new Set(['DC-BJ01']),
    cabinets: new Map([['CAB-A001', 'DC-BJ01']]),
    codeSpecs: new Map([
      ['datacenter.code', /^DC-[A-Z0-9]+$/],
      ['cabinet.code', /^CAB-[A-Z0-9]+$/],
      ['device.asset_code', /^[A-Z]+-[A-Z0-9]+$/],
      ['device.serial_number', /^SN\d+$/],
      ['device.management_ip', /^\d{1,3}(\.\d{1,3}){3}$/],
    ]),
    dictValues: new Map([
      ['datacenter_status', new Set(['active', 'maintenance', 'offline'])],
      ['cabinet_status', new Set(['normal', 'warning', 'error', 'offline'])],
      ['device_status', new Set(['in_use', 'idle', 'maintenance', 'retired'])],
      ['device_category', new Set(['switch', 'router', 'firewall', 'loadbalancer'])],
    ]),
    ...overrides,
  };
}

function makeRecords(rows) {
  return rows.map((values, index) => ({ rowNo: index + 2, values }));
}

function codes(errors) {
  return errors.map((item) => item.errorCode);
}

describe('S2 导入引擎：模板', () => {
  it('覆盖四类实体', () => {
    expect(SUPPORTED_ENTITIES).toEqual(['datacenter', 'cabinet', 'server', 'network_device']);
    expect(Object.keys(ENTITY_TEMPLATES)).toHaveLength(4);
  });

  it('模板 CSV 带 BOM 且表头与列定义一致', () => {
    const csv = buildTemplateCsv('cabinet');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const [header] = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(header).toBe('cabinet_code,cabinet_name,datacenter_code,u_height,status,owner');
  });

  it('主键列均为必填', () => {
    expect(ENTITY_TEMPLATES.datacenter.columns.find((column) => column.code === 'datacenter_code').required).toBe(true);
    expect(ENTITY_TEMPLATES.cabinet.columns.find((column) => column.code === 'cabinet_code').required).toBe(true);
    expect(ENTITY_TEMPLATES.server.columns.find((column) => column.code === 'asset_code').required).toBe(true);
    expect(ENTITY_TEMPLATES.network_device.columns.find((column) => column.code === 'cabinet_code').required).toBe(true);
  });
});

describe('S2 导入引擎：CSV 解析', () => {
  it('兼容 UTF-8 BOM 与 CRLF', () => {
    const buffer = Buffer.from('\uFEFFa,b\r\n1,2\r\n', 'utf8');
    const text = decodeCsvBuffer(buffer);
    expect(text.startsWith('a,b')).toBe(true);
    const parsed = parseCsv(text);
    expect(parsed.headers).toEqual(['a', 'b']);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]).toMatchObject({ rowNo: 2, values: { a: '1', b: '2' } });
  });

  it('支持引号、逗号与字段内换行', () => {
    const parsed = parseCsv('code,name\r\n"CAB,1","核心 ""A"" 柜"\r\n');
    expect(parsed.records[0].values).toEqual({ code: 'CAB,1', name: '核心 "A" 柜' });
  });

  it('表头缺列/多列/重复列均拒绝', () => {
    const template = ENTITY_TEMPLATES.cabinet;
    expect(checkHeader(template, template.columns.map((column) => column.code)).ok).toBe(true);
    expect(checkHeader(template, ['cabinet_code', 'cabinet_name'])).toMatchObject({
      ok: false,
      missing: expect.arrayContaining(['datacenter_code']),
    });
    expect(checkHeader(template, [...template.columns.map((column) => column.code), 'extra'])).toMatchObject({
      ok: false,
      unknown: ['extra'],
    });
    expect(
      checkHeader(template, ['cabinet_code', 'cabinet_code', ...template.columns.slice(2).map((column) => column.code)]),
    ).toMatchObject({ ok: false, duplicate: ['cabinet_code'] });
  });
});

describe('S2 导入引擎：业务校验', () => {
  it('机房必填与枚举校验', () => {
    const context = makeContext();
    const missing = validateRecords('datacenter', makeRecords([{ datacenter_code: 'DC-BJ01' }]), context);
    expect(codes(missing.errors)).toContain('IMP_REQUIRED');
    expect(missing.rows).toHaveLength(0);

    const invalid = validateRecords(
      'datacenter',
      makeRecords([{ datacenter_code: 'DC-BJ01', datacenter_name: '北京机房', status: 'unknown' }]),
      context,
    );
    expect(codes(invalid.errors)).toContain('IMP_ENUM');
  });

  it('编码正则与长度校验', () => {
    const context = makeContext();
    const result = validateRecords(
      'datacenter',
      makeRecords([{ datacenter_code: 'BAD_CODE', datacenter_name: 'x'.repeat(300) }]),
      context,
    );
    expect(codes(result.errors)).toEqual(expect.arrayContaining(['IMP_REGEX', 'IMP_TYPE']));
  });

  it('机柜父级机房必须存在', () => {
    const context = makeContext();
    const result = validateRecords(
      'cabinet',
      makeRecords([{ cabinet_code: 'CAB-A002', cabinet_name: '机柜A02', datacenter_code: 'DC-NONE' }]),
      context,
    );
    expect(codes(result.errors)).toContain('IMP_PARENT_NOT_FOUND');
  });

  it('设备父级机柜不存在被拦截', () => {
    const context = makeContext();
    const result = validateRecords(
      'server',
      makeRecords([{ asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-NONE' }]),
      context,
    );
    expect(codes(result.errors)).toContain('IMP_PARENT_NOT_FOUND');
  });

  it('设备机房为空时按机柜回填，跨级不一致被拦截', () => {
    const context = makeContext();
    const filled = validateRecords(
      'server',
      makeRecords([{ asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-A001' }]),
      context,
    );
    expect(filled.errors).toHaveLength(0);
    expect(filled.rows[0].asset.datacenterCode).toBe('DC-BJ01');

    const cross = validateRecords(
      'server',
      makeRecords([
        { asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-A001', datacenter_code: 'DC-SH02' },
      ]),
      context,
    );
    expect(codes(cross.errors)).toContain('IMP_CROSS_LEVEL');
  });

  it('文件内主键重复只保留首行', () => {
    const context = makeContext();
    const result = validateRecords(
      'cabinet',
      makeRecords([
        { cabinet_code: 'CAB-A002', cabinet_name: '机柜A02', datacenter_code: 'DC-BJ01' },
        { cabinet_code: 'CAB-A002', cabinet_name: '机柜A02-重复', datacenter_code: 'DC-BJ01' },
      ]),
      context,
    );
    expect(codes(result.errors)).toContain('IMP_DUPLICATE_IN_FILE');
    expect(result.rows).toHaveLength(1);
  });

  it('设备与网络设备共用 device 命名空间', () => {
    const context = makeContext({ existingKeys: new Map([['SRV-01', 'NetworkDevice']]) });
    const result = validateRecords(
      'server',
      makeRecords([{ asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-A001' }]),
      context,
    );
    expect(codes(result.errors)).toContain('IMP_DUPLICATE_KEY');
  });

  it('管理 IP 与库内/文件内冲突均被拦截', () => {
    const existing = makeContext({ ipOwners: new Map([['10.0.0.10', 'OTHER-01']]) });
    const conflict = validateRecords(
      'server',
      makeRecords([
        { asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-A001', management_ip: '10.0.0.10' },
      ]),
      existing,
    );
    expect(codes(conflict.errors)).toContain('IMP_IP_CONFLICT');

    const duplicated = validateRecords(
      'server',
      makeRecords([
        { asset_code: 'SRV-01', asset_name: '节点01', cabinet_code: 'CAB-A001', management_ip: '10.0.0.11' },
        { asset_code: 'SRV-02', asset_name: '节点02', cabinet_code: 'CAB-A001', management_ip: '10.0.0.11' },
      ]),
      makeContext(),
    );
    expect(codes(duplicated.errors)).toContain('IMP_IP_CONFLICT');
  });

  it('U 位区间合法性与机柜高度校验', () => {
    const context = makeContext();
    const server = validateRecords(
      'server',
      makeRecords([
        {
          asset_code: 'SRV-01',
          asset_name: '节点01',
          cabinet_code: 'CAB-A001',
          u_start: '10',
          u_end: '5',
        },
      ]),
      context,
    );
    expect(codes(server.errors)).toContain('IMP_U_RANGE');

    const cabinet = validateRecords(
      'cabinet',
      makeRecords([
        { cabinet_code: 'CAB-A002', cabinet_name: '机柜A02', datacenter_code: 'DC-BJ01', u_height: '99' },
      ]),
      context,
    );
    expect(codes(cabinet.errors)).toContain('IMP_U_RANGE');
  });

  it('insert_only 已存在主键标记 skip 而非错误', () => {
    const context = makeContext({
      importMode: 'insert_only',
      existingKeys: new Map([['CAB-A001', 'Rack']]),
    });
    const result = validateRecords(
      'cabinet',
      makeRecords([{ cabinet_code: 'CAB-A001', cabinet_name: '机柜A01', datacenter_code: 'DC-BJ01' }]),
      context,
    );
    expect(result.errors).toHaveLength(0);
    expect(result.rows[0].skip).toBe(true);
  });

  it('raw_json 写入导入来源标记', () => {
    const context = makeContext();
    const result = validateRecords(
      'network_device',
      makeRecords([
        {
          asset_code: 'NET-01',
          asset_name: '核心交换机',
          cabinet_code: 'CAB-A001',
          device_category: 'switch',
        },
      ]),
      context,
    );
    expect(result.rows[0].asset.raw).toMatchObject({
      _origin: 'import',
      _import_code: 'IMP-TEST-001',
      device_category: 'switch',
    });
  });
});
