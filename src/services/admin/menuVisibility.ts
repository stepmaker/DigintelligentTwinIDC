/**
 * 后台管理模块 · 菜单显隐配置（后端持久化）
 *
 * 配置由真实后端持久化（GET/PUT /api/admin/menu-visibility），
 * 前端仅在内存与 localStorage 中保留只读镜像：接口不可用时优先读取本地镜像，
 * 保证离线场景下菜单仍可渲染。
 */
import { request } from '@umijs/max';
import { readStore, STORAGE_KEYS, writeStore } from './storage';

/** 角色 -> 被隐藏的菜单路径 */
export type RoleMenuVisibility = Record<string, string[]>;

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

let cache: RoleMenuVisibility | null = null;

/** 旧版全局隐藏项（升级前的本地配置，仅作为兜底） */
function getLegacyHidden(): string[] {
  return readStore<string[]>(STORAGE_KEYS.hiddenMenus, []);
}

/**
 * 同步读取某个角色的隐藏菜单（供左侧导航渲染使用）。
 * 未从后端加载过时读取本地镜像；角色未配置过时回退到旧版全局配置。
 */
export function getHiddenMenusByRole(role?: string): string[] {
  const source =
    cache ?? readStore<RoleMenuVisibility>(STORAGE_KEYS.roleHiddenMenus, {});
  if (role && Object.prototype.hasOwnProperty.call(source, role)) {
    return source[role] ?? [];
  }
  return getLegacyHidden();
}

/** 从后端加载全部角色的菜单显隐配置；失败时回退到本地镜像 */
export async function loadMenuVisibility(): Promise<RoleMenuVisibility> {
  try {
    const response = await request<ApiResponse<RoleMenuVisibility>>(
      '/api/admin/menu-visibility',
      { method: 'GET', skipErrorHandler: true },
    );
    cache = response?.data ?? {};
    writeStore(STORAGE_KEYS.roleHiddenMenus, cache);
  } catch (error) {
    console.warn('[menu-visibility] 后端配置读取失败，使用本地镜像:', error);
    cache = readStore<RoleMenuVisibility>(STORAGE_KEYS.roleHiddenMenus, {});
  }
  return cache;
}

/** 保存某个角色的菜单显隐配置到后端，成功后同步本地镜像 */
export async function saveMenuVisibility(
  role: string,
  paths: string[],
): Promise<string[]> {
  let response: ApiResponse<RoleMenuVisibility>;
  try {
    response = await request<ApiResponse<RoleMenuVisibility>>(
      `/api/admin/menu-visibility/${encodeURIComponent(role)}`,
      {
        method: 'PUT',
        data: { paths },
        skipErrorHandler: true,
      },
    );
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 401) {
      throw new Error('登录已过期，请重新登录后再保存');
    }
    if (status === 403) {
      throw new Error('仅管理员可以修改菜单显隐配置');
    }
    throw new Error(
      error?.response?.data?.errorMessage ||
        error?.message ||
        '菜单配置保存失败',
    );
  }
  if (!response?.success) {
    throw new Error(response?.errorMessage || '菜单配置保存失败');
  }
  cache = response.data ?? { ...(cache ?? {}), [role]: paths };
  writeStore(STORAGE_KEYS.roleHiddenMenus, cache);
  return cache[role] ?? paths;
}
