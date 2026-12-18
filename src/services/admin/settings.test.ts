import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSettingsOverride,
  getSettingsOverride,
  maskSecret,
  mergeSettings,
  saveSettingsOverride,
} from './settings';

vi.mock('@umijs/max', () => ({ request: vi.fn() }));

describe('系统设置', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('敏感字段脱敏保留首尾片段', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('short')).toBe('*****');
    expect(maskSecret('abcdefghijklmn')).toBe('abcd****klmn');
    expect(maskSecret('abcdefghijklmn', 2)).toBe('ab****mn');
  });

  it('本地覆盖优先于服务端配置', () => {
    const merged = mergeSettings(
      {
        itopBaseUrl: 'http://itop:8080',
        itopApiUser: 'workorder_api',
        itopApiKeyMasked: 'abcd****wxyz',
        itopApiKeyConfigured: true,
        ciSyncIntervalMin: 5,
        nodeEnv: 'production',
        updatedAt: '2026-11-15T00:00:00.000Z',
      },
      { ciSyncIntervalMin: 15, slaWarnPercent: 20 },
    );

    expect(merged.ciSyncIntervalMin).toBe(15);
    expect(merged.slaWarnPercent).toBe(20);
    expect(merged.itopApiKeyMasked).toBe('abcd****wxyz');
  });

  it('本地覆盖可保存、合并与清除', () => {
    saveSettingsOverride({ slaWarnPercent: 25 });
    saveSettingsOverride({ ciSyncIntervalMin: 10 });

    expect(getSettingsOverride()).toEqual({
      slaWarnPercent: 25,
      ciSyncIntervalMin: 10,
    });

    clearSettingsOverride();
    expect(getSettingsOverride()).toEqual({});
  });
});
