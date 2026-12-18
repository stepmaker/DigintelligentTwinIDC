/**
 * 告警规则作用域与持续时长状态验收（步骤 0.8a）
 *
 * 覆盖：
 *   - all/asset/cabinet/domain/tag 作用域与资产交集；
 *   - 机柜级阈值只影响该机柜资产；
 *   - 两台设备命中同一规则时按资产独立计时。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  scopeMatches,
  scopeAllows,
  isDurationMet,
} = require('../ops/engines/alert.js');

const ASSETS = [
  { assetId: 'srv-01', assetName: 'srv01', cabinetCode: 'DC01-R01', domainCode: 'device' },
  { assetId: 'srv-02', assetName: 'srv02', cabinetCode: 'DC01-R01', domainCode: 'device' },
  { assetId: 'srv-03', assetName: 'srv03', cabinetCode: 'DC01-R02', domainCode: 'device' },
];

describe('作用域匹配', () => {
  it('all 匹配全部资产', () => {
    expect(scopeMatches({ scope_type: 'all', scope_value: '' }, ASSETS[0])).toBe(true);
  });

  it('asset 仅匹配指定资产', () => {
    const scope = { scope_type: 'asset', scope_value: 'srv-02' };
    expect(scopeMatches(scope, ASSETS[1])).toBe(true);
    expect(scopeMatches(scope, ASSETS[0])).toBe(false);
  });

  it('cabinet 仅匹配该机柜资产', () => {
    const scope = { scope_type: 'cabinet', scope_value: 'DC01-R01' };
    const matched = ASSETS.filter((asset) => scopeMatches(scope, asset));
    expect(matched.map((asset) => asset.assetId)).toEqual(['srv-01', 'srv-02']);
  });

  it('domain 按业务域匹配', () => {
    expect(scopeMatches({ scope_type: 'domain', scope_value: 'device' }, ASSETS[0])).toBe(true);
    expect(scopeMatches({ scope_type: 'domain', scope_value: 'network' }, ASSETS[0])).toBe(false);
  });

  it('tag 作用域在投影无 tags 时不匹配，避免误告警', () => {
    expect(scopeMatches({ scope_type: 'tag', scope_value: 'core' }, ASSETS[0])).toBe(false);
  });

  it('兼容驼峰字段命名', () => {
    expect(scopeMatches({ scopeType: 'cabinet', scopeValue: 'DC01-R02' }, ASSETS[2])).toBe(true);
  });
});

describe('规则作用域求值', () => {
  it('无作用域等价于全量资产', () => {
    const rule = { scopes: [] };
    expect(ASSETS.every((asset) => scopeAllows(rule, asset))).toBe(true);
  });

  it('多作用域取并集', () => {
    const rule = {
      scopes: [
        { scope_type: 'asset', scope_value: 'srv-01' },
        { scope_type: 'cabinet', scope_value: 'DC01-R02' },
      ],
    };
    const matched = ASSETS.filter((asset) => scopeAllows(rule, asset));
    expect(matched.map((asset) => asset.assetId)).toEqual(['srv-01', 'srv-03']);
  });

  it('机柜级规则只影响本机柜，其他机柜不参与评估', () => {
    const rule = { scopes: [{ scope_type: 'cabinet', scope_value: 'DC01-R01' }] };
    const matched = ASSETS.filter((asset) => scopeAllows(rule, asset));
    expect(matched).toHaveLength(2);
    expect(matched.some((asset) => asset.assetId === 'srv-03')).toBe(false);
  });
});

describe('多设备持续时长独立计时（0.8a）', () => {
  it('同一规则下两台设备各自从首次命中时间计算，互不影响', () => {
    // 模拟 ops_rule_state 按 (rule_id, asset_id, object_type, object_key) 分别存储
    const firstMatchByAsset = new Map([
      ['srv-01', '2026-11-25 10:00:00'],
      ['srv-02', '2026-11-25 10:01:00'],
    ]);

    const at4min = new Date(2026, 10, 25, 10, 4, 30);
    expect(isDurationMet(firstMatchByAsset.get('srv-01'), at4min, 300)).toBe(false);
    expect(isDurationMet(firstMatchByAsset.get('srv-02'), at4min, 300)).toBe(false);

    const at5min = new Date(2026, 10, 25, 10, 5, 0);
    expect(isDurationMet(firstMatchByAsset.get('srv-01'), at5min, 300)).toBe(true);
    // srv-02 晚 1 分钟命中，同一时刻仍未满足持续时长
    expect(isDurationMet(firstMatchByAsset.get('srv-02'), at5min, 300)).toBe(false);

    const at6min = new Date(2026, 10, 25, 10, 6, 0);
    expect(isDurationMet(firstMatchByAsset.get('srv-02'), at6min, 300)).toBe(true);
  });

  it('首次命中时间不被重复评估刷新（重启后计时连续）', () => {
    const firstMatch = '2026-11-25 10:00:00';
    const afterRestart = new Date(2026, 10, 25, 10, 6, 0);
    // 重启后读取的仍是同一条 ops_rule_state.first_match_time
    expect(isDurationMet(firstMatch, afterRestart, 300)).toBe(true);
  });
});
