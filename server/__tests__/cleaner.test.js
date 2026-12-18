import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// cleaner 纯函数测试
const {
  applyRule,
  applyRules,
  validateRule,
  planCleanChanges,
  publicChanges,
  countChangedFields,
  RULE_TYPES,
} = require('../governance/engines/cleaner.js');
const { buildAssetFilter } = require('../governance/engines/assets.js');

describe('S5 cleaner 纯函数', () => {
  it('applyRule trim 去首尾空格', () => {
    expect(applyRule('trim', '  hello  ', {})).toBe('hello');
    expect(applyRule('trim', null, {})).toBe(null);
  });

  it('applyRule upper/lower 大小写', () => {
    expect(applyRule('upper', 'Hello', {})).toBe('HELLO');
    expect(applyRule('lower', 'HELLO', {})).toBe('hello');
  });

  it('applyRule default_value 空值补默认', () => {
    expect(applyRule('default_value', '', { value: 'unknown' })).toBe('unknown');
    expect(applyRule('default_value', null, { value: 'unknown' })).toBe('unknown');
    expect(applyRule('default_value', 'abc', { value: 'unknown' })).toBe('abc');
  });

  it('applyRule regex_replace 正则替换', () => {
    expect(applyRule('regex_replace', 'a  b  c', { pattern: '\\s+', replacement: '_', flags: 'g' })).toBe('a_b_c');
    // 非法正则不抛异常，原样返回
    expect(applyRule('regex_replace', 'abc', { pattern: '[', replacement: 'x' })).toBe('abc');
  });

  it('applyRule enum_map 字典映射', () => {
    expect(applyRule('enum_map', 'active', { mapping: { active: '在用', inactive: '停用' } })).toBe('在用');
    expect(applyRule('enum_map', 'unknown', { mapping: { active: '在用' } })).toBe('unknown');
  });

  it('applyRule ip_normalize 去前导零', () => {
    expect(applyRule('ip_normalize', '192.168.001.001', {})).toBe('192.168.1.1');
    expect(applyRule('ip_normalize', '10.0.0.1', {})).toBe('10.0.0.1');
    expect(applyRule('ip_normalize', '255.255.255.0', {})).toBe('255.255.255.0');
    // 非法 IP 段不会变成乱码，仅去首尾空格，保留给质量规则识别
    expect(applyRule('ip_normalize', '999.001.000.0', {})).toBeDefined();
    expect(applyRule('ip_normalize', ' 999.001.000.0 ', {})).toBe('999.001.000.0');
    expect(applyRule('ip_normalize', ' 001.002.003 ', {})).toBe('001.002.003');
    expect(applyRule('ip_normalize', 'not-an-ip', {})).toBe('not-an-ip');
    expect(applyRule('ip_normalize', '10.0.0.256', {})).toBe('10.0.0.256');
  });

  it('applyRules 按 sort_no 顺序执行，只处理启用规则', () => {
    const rules = [
      { id: 1, rule_type: 'trim', target_field: 'asset_code', params_json: {}, sort_no: 1, status: 1 },
      { id: 2, rule_type: 'upper', target_field: 'asset_code', params_json: {}, sort_no: 2, status: 1 },
      { id: 3, rule_type: 'upper', target_field: 'asset_code', params_json: {}, sort_no: 3, status: 0 }, // 停用
    ];
    const { updated, changes } = applyRules({ asset_code: '  hello  ' }, rules);
    expect(updated.asset_code).toBe('HELLO');
    expect(changes.length).toBe(2);
    expect(changes.map((c) => c.ruleId)).toEqual([1, 2]);
  });

  it('applyRules 字段缺失 / null 值不受影响', () => {
    const rules = [
      { id: 1, rule_type: 'default_value', target_field: 'missing', params_json: { value: 'X' }, sort_no: 1, status: 1 },
    ];
    const { updated } = applyRules({ name: 'test' }, rules);
    // missing 不在 updated 里（applyRules 里 if (!(field in updated)) continue）
    expect('missing' in updated).toBe(false);
  });

  it('validateRule 校验规则字段', () => {
    expect(validateRule({ rule_type: 'trim', target_field: 'asset_code' })).toEqual([]);
    expect(validateRule({ rule_type: 'unknown', target_field: 'x' })[0]).toContain('rule_type');
    expect(validateRule({ rule_type: 'trim', target_field: 'BadField!' })[0]).toContain('target_field');
    // regex_replace 需要 pattern
    expect(validateRule({ rule_type: 'regex_replace', target_field: 'name' })[0]).toContain('pattern');
  });

  it('applyRule truncate 按最大长度截断', () => {
    expect(applyRule('truncate', 'ABCDEFGH', { maxLength: 4 })).toBe('ABCD');
    expect(applyRule('truncate', 'ABC', { maxLength: 4 })).toBe('ABC');
    expect(applyRule('truncate', 'ABC', {})).toBe('ABC');
  });

  it('applyRule replace 普通文本替换', () => {
    expect(applyRule('replace', 'R01-A区', { from: '-', to: '_' })).toBe('R01_A区');
    expect(applyRule('replace', 'A--B', { from: '-' })).toBe('AB');
    expect(applyRule('replace', 'ABC', { from: '' })).toBe('ABC');
  });

  it('RULE_TYPES 覆盖全部支持类型', () => {
    expect(RULE_TYPES).toEqual([
      'trim',
      'upper',
      'lower',
      'ip_normalize',
      'default_value',
      'regex_replace',
      'enum_map',
      'truncate',
      'replace',
    ]);
  });

  it('validateRule 按实体限制可清洗字段', () => {
    // 机房没有管理 IP / 序列号
    expect(
      validateRule({ rule_type: 'trim', target_field: 'management_ip' }, 'datacenter').join(' '),
    ).toContain('不适用于实体 datacenter');
    expect(
      validateRule({ rule_type: 'trim', target_field: 'asset_name' }, 'datacenter'),
    ).toEqual([]);
    // 机柜没有序列号，但有归属机房
    expect(
      validateRule({ rule_type: 'trim', target_field: 'serial_number' }, 'cabinet').join(' '),
    ).toContain('不适用于实体 cabinet');
    expect(
      validateRule({ rule_type: 'trim', target_field: 'datacenter_code' }, 'cabinet'),
    ).toEqual([]);
    // 设备允许管理 IP
    expect(validateRule({ rule_type: 'trim', target_field: 'management_ip' }, 'device')).toEqual([]);
  });

  it('validateRule 校验 truncate / replace 参数', () => {
    expect(validateRule({ rule_type: 'truncate', target_field: 'asset_name' }).join(' ')).toContain(
      'params.maxLength',
    );
    expect(
      validateRule({ rule_type: 'truncate', target_field: 'asset_name', params_json: { maxLength: 0 } }).join(
        ' ',
      ),
    ).toContain('params.maxLength');
    expect(
      validateRule({ rule_type: 'truncate', target_field: 'asset_name', params_json: { maxLength: 64 } }),
    ).toEqual([]);
    expect(validateRule({ rule_type: 'replace', target_field: 'asset_name' }).join(' ')).toContain(
      'params.from',
    );
    expect(
      validateRule({ rule_type: 'replace', target_field: 'asset_name', params_json: { from: '-' } }),
    ).toEqual([]);
  });

  it('validateRule 限制清洗字段白名单并校验 default/enum 参数', () => {
    expect(validateRule({ rule_type: 'trim', target_field: 'raw_json' }).join(' ')).toContain('不适用于实体');
    expect(validateRule({ rule_type: 'default_value', target_field: 'owner' }).join(' ')).toContain('params.value');
    expect(validateRule({ rule_type: 'default_value', target_field: 'owner', params_json: { value: 'ops' } })).toEqual([]);
    expect(validateRule({ rule_type: 'enum_map', target_field: 'status', params_json: { mapping: {} } }).join(' ')).toContain('params.mapping');
    expect(validateRule({ rule_type: 'enum_map', target_field: 'status', params_json: { mapping: [] } }).join(' ')).toContain('params.mapping');
    expect(validateRule({ rule_type: 'enum_map', target_field: 'status', params_json: { mapping: { active: '在用' } } })).toEqual([]);
  });

  it('dry-run 共用的变更计划返回逐资产字段级 before/after', () => {
    const assets = [
      { id: 11, asset_code: ' SRV-001 ', asset_name: '服务器 A', management_ip: 'bad-ip', status: '', owner: null },
      { id: 12, asset_code: 'SRV-002', asset_name: '服务器 B', management_ip: '10.0.0.2', status: 'active', owner: 'ops' },
    ];
    const rules = [
      { id: 1, rule_type: 'trim', target_field: 'asset_code', params_json: {}, status: 1 },
      { id: 2, rule_type: 'ip_normalize', target_field: 'management_ip', params_json: {}, status: 1 },
      { id: 3, rule_type: 'default_value', target_field: 'owner', params_json: { value: 'ops' }, status: 1 },
    ];
    const changes = publicChanges(planCleanChanges(assets, rules));
    expect(changes).toHaveLength(1);
    expect(countChangedFields(changes)).toBe(2);
    expect(changes[0]).toEqual({
      assetId: 11,
      assetCode: ' SRV-001 ',
      assetName: '服务器 A',
      changes: [
        { field: 'asset_code', before: ' SRV-001 ', after: 'SRV-001' },
        { field: 'owner', before: null, after: 'ops' },
      ],
    });
  });
});

describe('加工治理资产实体筛选', () => {
  it.each([
    ['datacenter', 'entity_type = ?', ['datacenter']],
    ['cabinet', 'entity_type = ?', ['cabinet']],
    ['device', 'entity_type = ?', ['device']],
    ['server', 'entity_type = ? AND itop_class = ?', ['device', 'Server']],
    ['network_device', 'entity_type = ? AND itop_class = ?', ['device', 'NetworkDevice']],
    ['network', 'entity_type = ? AND itop_class = ?', ['device', 'NetworkDevice']],
  ])('%s 使用精确实体与 iTop 类过滤', (entity, clause, params) => {
    expect(buildAssetFilter(entity)).toEqual({ entityCode: entity === 'network' ? 'network_device' : entity, clause, params });
    expect(clause).not.toContain('LIKE');
  });

  it('拒绝未知实体', () => {
    expect(() => buildAssetFilter('device_server_01')).toThrow('不支持的资产实体');
  });
});
