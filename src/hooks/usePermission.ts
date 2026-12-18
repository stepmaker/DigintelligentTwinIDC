/**
 * 统一权限判断入口
 *
 * 路由守卫（src/access.ts）、按钮渲染、数据过滤全部通过这里判断，
 * 禁止在各页面散落实现。
 *
 * 支持：
 *   - 单权限 / 多权限（and / or）
 *   - 通配符（`*`、`workorder:*`）
 *   - 角色判断
 *   - 数据权限（按机房 roomIds）过滤
 */
import { useModel } from '@umijs/max';
import { resolvePermissions } from '@/services/admin/rbac';
import type { DataScope } from '@/services/admin/types';
import type { WorkOrder } from '@/services/workorder/types';

export type PermissionMode = 'and' | 'or';

/** 当前用户角色编码（兼容 access 字段） */
export function getRoleCode(currentUser?: API.CurrentUser): string {
  return currentUser?.role || currentUser?.access || '';
}

/** 单个权限匹配，支持通配符 */
export function matchPermission(
  permissions: string[],
  required: string,
): boolean {
  if (!required) return true;
  if (!permissions?.length) return false;
  if (permissions.includes('*')) return true;
  return permissions.some((permission) => {
    if (permission === required) return true;
    if (permission.endsWith('*')) {
      return required.startsWith(permission.slice(0, -1));
    }
    return false;
  });
}

/** 权限判断：perm 可以是单个或多个权限编码 */
export function hasPerm(
  currentUser: API.CurrentUser | undefined,
  perm: string | string[],
  mode: PermissionMode = 'or',
): boolean {
  if (!currentUser) return false;
  const role = getRoleCode(currentUser);
  if (role === 'admin') return true;
  const permissions = currentUser.permissions?.length
    ? currentUser.permissions
    : resolvePermissions(role);
  const required = Array.isArray(perm) ? perm : [perm];
  if (required.length === 0) return true;
  return mode === 'and'
    ? required.every((item) => matchPermission(permissions, item))
    : required.some((item) => matchPermission(permissions, item));
}

/** 角色判断 */
export function hasRole(
  currentUser: API.CurrentUser | undefined,
  role: string | string[],
): boolean {
  const current = getRoleCode(currentUser);
  if (!current) return false;
  return Array.isArray(role) ? role.includes(current) : current === role;
}

/**
 * 按数据权限过滤工单（按机房隔离）
 *
 * - scope 为空或 type !== 'rooms' 时不过滤（admin / 未配置）
 * - 工单只要关联了有权限的机房 CI 即可见
 */
export function filterByDataScope(
  tickets: WorkOrder[],
  scope?: DataScope,
): WorkOrder[] {
  if (!scope || scope.type !== 'rooms' || !scope.roomIds?.length) {
    return tickets;
  }
  const roomIds = new Set(scope.roomIds);
  return tickets.filter((ticket) =>
    ticket.ciBindings.some(
      (ci) => ci.type === 'datacenter' && roomIds.has(ci.id),
    ),
  );
}

/** React Hook 形式，页面内统一使用 */
export function usePermission() {
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  return {
    currentUser,
    role: getRoleCode(currentUser),
    dataScope: currentUser?.dataScope,
    hasPerm: (perm: string | string[], mode: PermissionMode = 'or') =>
      hasPerm(currentUser, perm, mode),
    hasRole: (role: string | string[]) => hasRole(currentUser, role),
  };
}
