import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  evaluateRule,
  validateRuleConfig,
} = require('../governance/engines/rules.js');

const rule = (ruleType, ruleConfig) => ({
  ruleCode: 'test_rule',
  ruleName: '测试规则',
  rule_type: ruleType,
  rule_config: ruleConfig,
});

describe('S1 规则引擎', () => {
  it('required 识别空值', () => {
    const result = evaluateRule(rule('required', { field: 'asset_code' }), [
      { asset_code: 'A-1' },
      { asset_code: '' },
      {},
    ]);
    expect(result.fail).toBe(2);
    expect(result.score).toBeCloseTo(33.33, 2);
  });

  it('unique 支持 camelCase 与 snake_case', () => {
    const result = evaluateRule(rule('unique', { field: 'serial_number' }), [
      { serialNumber: 'SN1' },
      { serial_number: 'SN1' },
      { serialNumber: 'SN2' },
    ]);
    expect(result.fail).toBe(1);
    expect(result.issues[0].index).toBe(1);
  });

  it('range 识别非数字与越界', () => {
    const result = evaluateRule(rule('range', { field: 'u_start', min: 1, max: 60 }), [
      { u_start: 10 },
      { u_start: 0 },
      { u_start: 'abc' },
    ]);
    expect(result.fail).toBe(2);
  });

  it('regex 识别格式不符', () => {
    const result = evaluateRule(
      rule('regex', {
        field: 'management_ip',
        pattern: '^(\\d{1,3}\\.){3}\\d{1,3}$',
      }),
      [{ management_ip: '10.0.0.1' }, { management_ip: '10.0.0' }],
    );
    expect(result.fail).toBe(1);
    expect(result.issues[0].value).toBe('10.0.0');
  });

  it('cross_source 缺少外部数据时标记 skipped', () => {
    const result = evaluateRule(rule('cross_source', { field: 'datacenter_code' }), [
      { datacenter_code: 'DC-BJ01' },
    ]);
    expect(result.skipped).toBe(true);
    expect(result.fail).toBe(0);
  });

  it('cross_source 真实引用集为空时按不一致处理而不是跳过', () => {
    const result = evaluateRule(
      rule('cross_source', { field: 'datacenter_code', externalValues: [] }),
      [{ datacenter_code: 'DC-BJ01' }, { datacenter_code: 'DC-SH01' }],
    );
    expect(result.skipped).toBe(false);
    expect(result.fail).toBe(2);
    expect(result.score).toBe(0);
  });

  it('cross_source 能识别源系统缺失值', () => {
    const result = evaluateRule(
      rule('cross_source', {
        field: 'datacenter_code',
        externalValues: ['DC-BJ01'],
      }),
      [{ datacenter_code: 'DC-BJ01' }, { datacenter_code: 'DC-SH01' }],
    );
    expect(result.skipped).toBe(false);
    expect(result.fail).toBe(1);
  });

  it('cross_source 使用 localField 校验本地资产并匹配来源字段集合', () => {
    const result = evaluateRule(
      rule('cross_source', {
        sourceEntity: 'cabinet',
        sourceField: 'asset_code',
        localField: 'cabinet_code',
        externalValues: ['CAB-A01', 'CAB-A02'],
      }),
      [{ cabinet_code: 'CAB-A01', asset_code: 'SRV-01' }, { cabinet_code: 'CAB-X01', asset_code: 'CAB-A01' }],
    );
    expect(result.skipped).toBe(false);
    expect(result.fail).toBe(1);
    expect(result.issues[0]).toMatchObject({ index: 1, field: 'cabinet_code', value: 'CAB-X01' });
    expect(validateRuleConfig('cross_source', {
      sourceEntity: 'cabinet',
      sourceField: 'asset_code',
      localField: 'cabinet_code',
    })).toEqual([]);
  });

  it('enum 值域规则识别非法取值并忽略空值', () => {
    const result = evaluateRule(rule('enum', { field: 'status', values: ['active', 'retired'] }), [
      { status: 'active' },
      { status: 'unknown' },
      { status: '' },
    ]);
    expect(result.skipped).toBe(false);
    expect(result.fail).toBe(1);
    expect(result.issues[0]).toMatchObject({ index: 1, field: 'status', value: 'unknown' });
    expect(validateRuleConfig('enum', { field: 'status', values: ['active'] })).toEqual([]);
    expect(validateRuleConfig('enum', { field: 'status' })).toContain('值域规则需要非空 values');
  });

  it('validateRuleConfig 要求跨源规则声明被引用实体与字段', () => {
    const errors = validateRuleConfig('cross_source', { localField: 'cabinet_code' });
    expect(errors.join(' ')).toContain('sourceEntity');
    expect(errors.join(' ')).toContain('sourceField');
  });

  it('validateRuleConfig 拒绝非法正则与缺失字段', () => {
    expect(validateRuleConfig('regex', { field: 'ip', pattern: '[' })).toContain(
      'pattern 不是合法正则',
    );
    expect(validateRuleConfig('range', { field: 'u_start' })).toContain(
      '区间规则至少需要 min 或 max',
    );
    expect(validateRuleConfig('unknown', {})).toContain('不支持的规则类型: unknown');
  });

  it('timeliness 识别过期与空时间，忽略阈值内的数据', () => {
    const now = Date.parse('2026-11-27T12:00:00');
    const result = evaluateRule(
      rule('timeliness', { field: 'last_sync_time', maxAgeMinutes: 60, now }),
      [
        { last_sync_time: '2026-11-27 11:30:00' },
        { last_sync_time: '2026-11-27 09:00:00' },
        { last_sync_time: '' },
      ],
    );
    expect(result.fail).toBe(2);
    expect(result.issues.map((item) => item.index)).toEqual([1, 2]);
    expect(validateRuleConfig('timeliness', { field: 'last_sync_time', maxAgeMinutes: 60 })).toEqual(
      [],
    );
    expect(validateRuleConfig('timeliness', { field: 'last_sync_time' })).toContain(
      '时效性规则需要 maxAgeMinutes（大于 0）',
    );
  });

  it('accessibility 识别空值与占位值', () => {
    const result = evaluateRule(
      rule('accessibility', { fields: ['management_ip', 'owner'] }),
      [
        { management_ip: '10.0.0.1', owner: '张三' },
        { management_ip: 'N/A', owner: '***' },
        { management_ip: '', owner: '李四' },
      ],
    );
    expect(result.fail).toBe(2);
    expect(result.issues.every((item) => item.index !== 0)).toBe(true);
    expect(validateRuleConfig('accessibility', { fields: ['management_ip'] })).toEqual([]);
    expect(validateRuleConfig('accessibility', {})).toContain(
      '可访问性规则需要 field 或 fields',
    );
  });
});
