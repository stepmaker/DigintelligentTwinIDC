/**
 * 3D 状态接口纯函数验收（步骤 0.10）
 *
 * 覆盖 ids 归一化、最高级别映射、无告警默认 normal、汇总统计。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildTwinStatus, normalizeTwinIds, TWIN_CACHE_TTL_MS } = require(
  '../ops/modules/linkage.js',
);

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('twin ids 归一化', () => {
  it('逗号分隔去重去空', () => {
    expect(normalizeTwinIds(' a, b ,a, ,c ')).toEqual(['a', 'b', 'c']);
  });

  it('空值表示不按 ids 过滤', () => {
    expect(normalizeTwinIds(undefined)).toBeNull();
    expect(normalizeTwinIds('')).toBeNull();
  });

  it('超过 2000 个 ids 返回 OPS-4001', () => {
    const ids = Array.from({ length: 2001 }, (_, index) => `asset-${index}`).join(',');
    expect(captureError(() => normalizeTwinIds(ids))?.errorCode).toBe('OPS-4001');
  });
});

describe('设备状态聚合', () => {
  it('无告警资产默认为 normal', () => {
    const result = buildTwinStatus(['a1', 'a2'], [], ['a1', 'a2']);
    expect(result.list).toEqual([
      { assetId: 'a1', status: 'normal', alertId: null, alertCount: 0 },
      { assetId: 'a2', status: 'normal', alertId: null, alertCount: 0 },
    ]);
    expect(result.summary).toEqual({ total: 2, normal: 2, warning: 0, critical: 0 });
  });

  it('同一资产取最高级别并统计条数', () => {
    const alerts = [
      { asset_id: 'a1', id: 11, level: 'major' },
      { asset_id: 'a1', id: 12, level: 'critical' },
      { asset_id: 'a2', id: 21, level: 'warning' },
    ];
    const result = buildTwinStatus(['a1', 'a2', 'a3'], alerts, []);
    expect(result.list).toEqual([
      { assetId: 'a1', status: 'critical', alertId: 12, alertCount: 2 },
      { assetId: 'a2', status: 'warning', alertId: 21, alertCount: 1 },
      { assetId: 'a3', status: 'normal', alertId: null, alertCount: 0 },
    ]);
    expect(result.summary).toEqual({ total: 3, normal: 1, warning: 1, critical: 1 });
  });

  it('info 告警不升级设备颜色', () => {
    const result = buildTwinStatus(['a1'], [{ asset_id: 'a1', id: 7, level: 'info' }], []);
    expect(result.list[0]).toEqual({ assetId: 'a1', status: 'normal', alertId: 7, alertCount: 1 });
  });

  it('未传 ids 时按资产投影全量返回', () => {
    const result = buildTwinStatus(null, [{ asset_id: 'a2', id: 3, level: 'critical' }], [
      'a1',
      'a2',
    ]);
    expect(result.list).toHaveLength(2);
    expect(result.summary).toEqual({ total: 2, normal: 1, warning: 0, critical: 1 });
  });

  it('缓存 TTL 为 15 秒', () => {
    expect(TWIN_CACHE_TTL_MS).toBe(15000);
  });
});
