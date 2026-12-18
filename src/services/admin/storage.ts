/**
 * 后台管理模块 · localStorage 持久化（Mock 阶段）
 */

const PREFIX = 'dc3d_admin_';

export const STORAGE_KEYS = {
  users: `${PREFIX}users`,
  roles: `${PREFIX}roles`,
  dataStandards: `${PREFIX}data_standards`,
  hiddenMenus: `${PREFIX}hidden_menus`,
  roleHiddenMenus: `${PREFIX}role_hidden_menus`,
  catalogs: `${PREFIX}catalogs`,
  slaPolicies: `${PREFIX}sla_policies`,
  changeWindows: `${PREFIX}change_windows`,
  ticketTemplates: `${PREFIX}ticket_templates`,
  auditLogs: `${PREFIX}audit_logs`,
  auditOperator: `${PREFIX}audit_operator`,
  settingsOverride: `${PREFIX}settings_override`,
  notifications: `${PREFIX}notification_config`,
  userAvatars: `${PREFIX}user_avatars`,
} as const;

export function readStore<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStore<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn('[admin] localStorage 写入失败:', key, error);
  }
}
