/**
 * 系统设置（环境变量展示 + 本地覆盖）
 *
 * 安全约束：
 * - API Key 等敏感值仅由服务端返回脱敏结果，前端不会拿到明文
 * - 页面上的修改保存在 localStorage，仅影响本地演示，不写回 .env
 */
import { request } from '@umijs/max';
import { readStore, STORAGE_KEYS, writeStore } from './storage';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

/** 服务端注入的只读配置 */
export interface SystemSettingsSnapshot {
  itopBaseUrl: string;
  itopApiUser: string;
  itopApiKeyMasked: string;
  itopApiKeyConfigured: boolean;
  ciSyncIntervalMin: number;
  nodeEnv: string;
  updatedAt: string;
}

/** 允许在页面本地覆盖的阈值项 */
export interface SettingsOverride {
  ciSyncIntervalMin?: number;
  slaWarnPercent?: number;
  slaWarnAheadHours?: number;
}

export const DEFAULT_SETTINGS_SNAPSHOT: SystemSettingsSnapshot = {
  itopBaseUrl: 'http://localhost:8080',
  itopApiUser: 'workorder_api',
  itopApiKeyMasked: '',
  itopApiKeyConfigured: false,
  ciSyncIntervalMin: 5,
  nodeEnv: 'development',
  updatedAt: '',
};

/** 脱敏：保留首尾各 4 位，中间隐藏 */
export function maskSecret(value?: string, visible = 4): string {
  const text = (value || '').trim();
  if (!text) return '';
  if (text.length <= visible * 2) return '*'.repeat(text.length);
  return `${text.slice(0, visible)}****${text.slice(-visible)}`;
}

export async function fetchSystemSettings(): Promise<SystemSettingsSnapshot> {
  const response = await request<ApiResponse<SystemSettingsSnapshot>>(
    '/api/admin/system/settings',
    { method: 'GET', skipErrorHandler: true },
  );
  return response?.data ?? DEFAULT_SETTINGS_SNAPSHOT;
}

export function getSettingsOverride(): SettingsOverride {
  return readStore<SettingsOverride>(STORAGE_KEYS.settingsOverride, {});
}

export function saveSettingsOverride(patch: SettingsOverride): SettingsOverride {
  const next = { ...getSettingsOverride(), ...patch };
  Object.keys(next).forEach((key) => {
    const value = next[key as keyof SettingsOverride];
    if (value === undefined || value === null || Number.isNaN(value)) {
      delete next[key as keyof SettingsOverride];
    }
  });
  writeStore(STORAGE_KEYS.settingsOverride, next);
  return next;
}

export function clearSettingsOverride(): void {
  writeStore(STORAGE_KEYS.settingsOverride, {});
}

/** 合并服务端配置与本地覆盖，得到页面展示的生效值 */
export function mergeSettings(
  snapshot: SystemSettingsSnapshot,
  override: SettingsOverride,
): SystemSettingsSnapshot & SettingsOverride {
  return {
    ...snapshot,
    ciSyncIntervalMin:
      override.ciSyncIntervalMin ?? snapshot.ciSyncIntervalMin,
    slaWarnPercent: override.slaWarnPercent,
    slaWarnAheadHours: override.slaWarnAheadHours,
  };
}
