/**
 * 后台管理模块 · RBAC 服务（localStorage Mock）
 *
 * 后续接真实后端时只替换本文件实现，页面与 Hook 不动。
 */
import {
  MENU_TREE,
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
} from './constants';
import { getHiddenMenusByRole } from './menuVisibility';
import { readStore, STORAGE_KEYS, writeStore } from './storage';
import type { MenuNode, Role, RoleCode } from './types';

export function getRoles(): Role[] {
  const stored = readStore<Role[]>(STORAGE_KEYS.roles, ROLE_DEFINITIONS);
  // 补齐后续新增的内置角色 / 权限定义缺省值
  return ROLE_DEFINITIONS.map((base) => {
    const current = stored.find((role) => role.code === base.code);
    return current ? { ...base, ...current } : base;
  });
}

export function saveRoles(roles: Role[]): void {
  writeStore(STORAGE_KEYS.roles, roles);
}

export function updateRolePermissions(
  code: RoleCode,
  permissions: string[],
): Role[] {
  const roles = getRoles().map((role) =>
    role.code === code ? { ...role, permissions } : role,
  );
  saveRoles(roles);
  return roles;
}

/** 根据角色解析权限列表；管理员固定全量 */
export function resolvePermissions(role?: string): string[] {
  if (!role) return [];
  if (role === 'admin') return ['*'];
  const matched = getRoles().find((item) => item.code === role);
  return matched?.permissions ?? [];
}

export function getPermissionDefinitions() {
  return PERMISSION_DEFINITIONS;
}

export function getMenuTree(): MenuNode[] {
  return MENU_TREE;
}

/**
 * 获取菜单隐藏项（同步读取，供左侧导航裁剪使用）。
 * 数据来源为后端持久化的按角色配置，见 services/admin/menuVisibility.ts。
 */
export function getHiddenMenuPaths(role?: string): string[] {
  return getHiddenMenusByRole(role);
}
