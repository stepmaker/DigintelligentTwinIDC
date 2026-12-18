/**
 * S4 建模与映射纯函数单测（不依赖数据库）
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const mapperEngine = require('../governance/engines/mapper.js');
const DEFAULT_MAPPINGS = mapperEngine.DEFAULT_MAPPINGS;
const LOCAL_FIELDS = mapperEngine.LOCAL_FIELDS;
const TRANSFORMS = mapperEngine.TRANSFORMS;
const RELATION_TYPES = mapperEngine.RELATION_TYPES;
const validateMapping = mapperEngine.validateMapping;
const validateMappings = mapperEngine.validateMappings;
const normalize = mapperEngine.normalize;
const inferEntityType = mapperEngine.inferEntityType;

describe('S4 映射引擎：枚举与常量', () => {
  it('内置 DEFAULT_MAPPINGS 覆盖三类 iTop 类', () => {
    expect(Object.keys(DEFAULT_MAPPINGS).sort()).toEqual([
      'NetworkDevice',
      'Rack',
      'Server',
    ]);
    for (const [className, rows] of Object.entries(DEFAULT_MAPPINGS)) {
      expect(rows.length).toBeGreaterThanOrEqual(3);
      for (const row of rows) {
        expect(row.itopClass).toBeUndefined();
        expect(row.data_type).toBeDefined();
        expect(row.local_field).toBeTruthy();
        expect(row.itop_field).toBeTruthy();
      }
    }
  });

  it('支持的 transform 与 relationType', () => {
    expect(TRANSFORMS).toEqual(expect.arrayContaining(['trim', 'upper', 'lower', 'none']));
    expect(RELATION_TYPES).toContain('contains');
    expect(RELATION_TYPES).toContain('deployed');
  });

  it('实体类型推断', () => {
    expect(inferEntityType('Rack')).toBe('cabinet');
    expect(inferEntityType('Server')).toBe('device');
    expect(inferEntityType('NetworkDevice')).toBe('device');
    expect(inferEntityType('Unknown')).toBe('device');
  });

  it('LOCAL_FIELDS 覆盖 asset 主要字段', () => {
    expect(LOCAL_FIELDS.asset_code).toBe('string');
    expect(LOCAL_FIELDS.management_ip).toBe('string');
    expect(LOCAL_FIELDS.u_start).toBe('number');
  });
});

describe('S4 映射引擎：校验', () => {
  it('合法映射返回空 issues', () => {
    const issues = validateMapping({
      local_field: 'asset_code',
      itop_field: 'external_id',
      data_type: 'string',
      required: 1,
      transform: 'trim',
    });
    expect(issues).toEqual([]);
  });

  it('本地字段类型不匹配', () => {
    const issues = validateMapping({
      local_field: 'u_start',
      itop_field: 'u_start',
      data_type: 'string',
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'data_type',
          message: expect.stringContaining('u_start'),
        }),
      ]),
    );
  });

  it('缺失必填字段 / 非法 transform', () => {
    const issues = validateMapping({
      local_field: 'bad field',
      itop_field: 'y',
      data_type: 'string',
      transform: 'reverse',
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'local_field' }),
        expect.objectContaining({ field: 'transform' }),
      ]),
    );
  });

  it('批量校验返回索引', () => {
    const result = validateMappings([
      { local_field: 'asset_code', itop_field: 'external_id', data_type: 'string' },
      { local_field: 'bad name', itop_field: 'x', data_type: 'string' },
    ]);
    expect(result.valid).toBe(false);
    expect(result.total).toBe(2);
    expect(result.passed).toBe(1);
    expect(result.issues[0].index).toBe(1);
  });

  it('空数组被拒绝', () => {
    expect(validateMappings([]).valid).toBe(false);
    expect(validateMappings(null).valid).toBe(false);
  });
});

describe('S4 映射引擎：归一化', () => {
  it('entity_type 由 itopClass 推断，忽略 itop_field', () => {
    const { target } = normalize(
      { external_id: 'R01', name: 'Rack-01', dc_external_id: 'DC01' },
      DEFAULT_MAPPINGS.Rack,
      'Rack',
    );
    expect(target.entity_type).toBe('cabinet');
    expect(target.asset_code).toBe('R01');
    expect(target.datacenter_code).toBe('DC01');
  });

  it('Server 归一化：字段缺失不会整体失败', () => {
    const { target } = normalize(
      { external_id: 'SRV-01', cabinet_external_id: 'R01', name: 'srv01' },
      DEFAULT_MAPPINGS.Server,
      'Server',
    );
    expect(target.entity_type).toBe('device');
    expect(target.asset_code).toBe('SRV-01');
    expect(target.cabinet_code).toBe('R01');
    expect(target.entity_code).toBe('SRV-01');
  });

  it('transform upper/lower/trim 生效', () => {
    const { target } = normalize(
      { external_id: '  srv-01  ', name: 'SRV-01' },
      [
        { local_field: 'asset_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'upper' },
        { local_field: 'asset_name', itop_field: 'name', data_type: 'string', required: 1, transform: 'trim' },
      ],
      'Server',
    );
    expect(target.asset_code).toBe('SRV-01');
    expect(target.asset_name).toBe('SRV-01');
  });
});
