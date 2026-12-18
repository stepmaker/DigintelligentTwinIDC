import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// quality 引擎：目前只有 parseRuleConfig 是纯函数
const {
  parseRuleConfig,
  normalizeCrossSourceConfig,
  qualityScore,
  issueGuidance,
} = require('../governance/engines/quality.js');
const { isRuleCompatibleWithEntity } = require('../governance/engines/assets.js');

describe('S5 quality 引擎纯函数', () => {
  it('parseRuleConfig 处理 JSON string', () => {
    expect(parseRuleConfig({ rule_config: '{"field":"ip","pattern":"x"}' })).toEqual({ field: 'ip', pattern: 'x' });
  });

  it('parseRuleConfig 处理 object', () => {
    expect(parseRuleConfig({ rule_config: { field: 'ip' } })).toEqual({ field: 'ip' });
  });

  it('parseRuleConfig 处理非法 JSON', () => {
    expect(parseRuleConfig({ rule_config: '{bad' })).toEqual({});
  });

  it('parseRuleConfig 处理 null / undefined', () => {
    expect(parseRuleConfig({})).toEqual({});
    expect(parseRuleConfig({ rule_config: null })).toEqual({});
  });

  it('cross_source 解析 source/reference 两种跨实体引用配置', () => {
    expect(normalizeCrossSourceConfig({
      sourceEntity: 'cabinet',
      sourceField: 'asset_code',
      localField: 'cabinet_code',
    }, 'server')).toEqual({ sourceEntity: 'cabinet', sourceField: 'asset_code', localField: 'cabinet_code' });
    expect(normalizeCrossSourceConfig({
      referenceEntity: 'datacenter',
      referenceField: 'asset_code',
      field: 'datacenter_code',
    }, 'server')).toEqual({ sourceEntity: 'datacenter', sourceField: 'asset_code', localField: 'datacenter_code' });
  });

  it('空资产总分为 0，非空资产评分公式保持不变', () => {
    expect(qualityScore(0, 0)).toBe(0);
    expect(qualityScore(4, 25)).toBe(75);
    expect(qualityScore(2, 180)).toBe(0);
  });

  it('规则实体兼容：通用 device 可复用，server 不可用于 network_device', () => {
    expect(isRuleCompatibleWithEntity('device', 'device')).toBe(true);
    expect(isRuleCompatibleWithEntity('device', 'server')).toBe(true);
    expect(isRuleCompatibleWithEntity('device', 'network_device')).toBe(true);
    expect(isRuleCompatibleWithEntity('server', 'server')).toBe(true);
    expect(isRuleCompatibleWithEntity('server', 'network_device')).toBe(false);
    expect(isRuleCompatibleWithEntity('network_device', 'server')).toBe(false);
    expect(isRuleCompatibleWithEntity('cabinet', 'device')).toBe(false);
  });

  it('质量问题补充 expected/actual/suggestion，并保留 ruleId/ruleName 所需规则信息', () => {
    const details = issueGuidance(
      { rule_type: 'cross_source' },
      { sourceEntity: 'cabinet', sourceField: 'asset_code', localField: 'cabinet_code' },
      { field: 'cabinet_code', value: 'CAB-NOT-FOUND' },
      'server',
    );
    expect(details).toEqual({
      expected: '存在于 cabinet.asset_code',
      actual: 'CAB-NOT-FOUND',
      suggestion: '请修正引用编码，或先在来源实体中登记对应资产',
    });
  });
});
