/**
 * 告警引擎纯函数验收（步骤 0.8）
 *
 * 覆盖：阈值比较、指纹生成、级别升级、持续时长边界。
 * 数据库相关流程（去重、收敛、状态流转）由 ops.alert-scope.test.js 与集成冒烟验证。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  compareValue,
  fingerprint,
  levelAfterUpgrade,
  isDurationMet,
  LEVELS,
  LEVEL_RANK,
} = require('../ops/engines/alert.js');

describe('告警阈值比较', () => {
  it('支持 gt/gte/lt/lte/eq/ne', () => {
    expect(compareValue('gt', 86, 85)).toBe(true);
    expect(compareValue('gt', 85, 85)).toBe(false);
    expect(compareValue('gte', 85, 85)).toBe(true);
    expect(compareValue('lt', 30, 30)).toBe(false);
    expect(compareValue('lte', 30, 30)).toBe(true);
    expect(compareValue('eq', 1, 1)).toBe(true);
    expect(compareValue('ne', 1, 2)).toBe(true);
  });

  it('阈值以字符串传入也能正确比较', () => {
    expect(compareValue('gt', '90.5', '85')).toBe(true);
    expect(compareValue('lt', 20, '30')).toBe(true);
  });

  it('非法值不触发', () => {
    expect(compareValue('gt', null, 85)).toBe(false);
    expect(compareValue('gt', undefined, 85)).toBe(false);
    expect(compareValue('gt', 'bad', 85)).toBe(false);
    expect(compareValue('absence', 100, 85)).toBe(false);
  });
});

describe('告警指纹', () => {
  it('SHA-256 十六进制，长度 64', () => {
    const fp = fingerprint('asset-01', 'demo_cpu_high');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
  });

  it('同输入稳定，不同维度互不相同', () => {
    const base = fingerprint('asset-01', 'demo_cpu_high', 'device', '');
    expect(fingerprint('asset-01', 'demo_cpu_high', 'device', '')).toBe(base);
    expect(fingerprint('asset-02', 'demo_cpu_high', 'device', '')).not.toBe(base);
    expect(fingerprint('asset-01', 'demo_temp_high', 'device', '')).not.toBe(base);
    expect(fingerprint('asset-01', 'demo_cpu_high', 'port', '')).not.toBe(base);
    expect(fingerprint('asset-01', 'demo_cpu_high', 'device', 'eth0')).not.toBe(base);
  });
});

describe('级别升级', () => {
  it('按 info → warning → major → critical 逐级升级', () => {
    expect(levelAfterUpgrade('info')).toBe('warning');
    expect(levelAfterUpgrade('warning')).toBe('major');
    expect(levelAfterUpgrade('major')).toBe('critical');
    expect(levelAfterUpgrade('critical')).toBe('critical');
    expect(levelAfterUpgrade('unknown')).toBe('critical');
  });

  it('级别序列与权重一致', () => {
    expect(LEVELS).toEqual(['info', 'warning', 'major', 'critical']);
    expect(LEVEL_RANK.major).toBeGreaterThan(LEVEL_RANK.warning);
    expect(LEVEL_RANK.critical).toBeGreaterThan(LEVEL_RANK.major);
  });
});

describe('持续时长边界（0.8a）', () => {
  const firstMatch = '2026-11-25 10:00:00';

  it('duration_sec=300：第 4 分钟不触发', () => {
    const now = new Date(2026, 10, 25, 10, 4, 59);
    expect(isDurationMet(firstMatch, now, 300)).toBe(false);
  });

  it('duration_sec=300：第 5 分钟整触发', () => {
    const now = new Date(2026, 10, 25, 10, 5, 0);
    expect(isDurationMet(firstMatch, now, 300)).toBe(true);
  });

  it('duration_sec=0 立即触发', () => {
    expect(isDurationMet(firstMatch, new Date(2026, 10, 25, 10, 0, 0), 0)).toBe(true);
  });

  it('缺少首次命中时间不触发', () => {
    expect(isDurationMet(null, new Date(), 300)).toBe(false);
  });
});
