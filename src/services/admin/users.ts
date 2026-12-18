/**
 * 后台管理模块 · 用户数据（真实后端持久化）
 *
 * 用户增删改查与口令修改均走后端接口，数据落盘于服务端
 * （data/users.json），口令由服务端加盐哈希存储。
 */
import { request } from '@umijs/max';
import type { AdminUser, DataScope, RoleCode } from './types';

/** 首次部署种子账号的初始密码（与服务端保持一致） */
export const DEFAULT_USER_PASSWORD = 'ant.design';

export interface UserInput {
  username?: string;
  name?: string;
  email?: string;
  department?: string;
  role?: RoleCode;
  status?: 'active' | 'disabled';
  dataScope?: DataScope;
  password?: string;
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

function toError(error: any, fallback: string): Error {
  const status = error?.response?.status;
  if (status === 401) return new Error('登录已过期，请重新登录');
  if (status === 403) return new Error('无权执行该操作（仅管理员）');
  return new Error(
    error?.response?.data?.errorMessage || error?.message || fallback,
  );
}

/** 获取用户列表 */
export async function fetchUsers(): Promise<AdminUser[]> {
  try {
    const response = await request<ApiResponse<AdminUser[]>>('/api/admin/users', {
      method: 'GET',
      skipErrorHandler: true,
    });
    return response.data ?? [];
  } catch (error) {
    throw toError(error, '用户列表加载失败');
  }
}

/** 新建用户（初始密码由服务端哈希后存储） */
export async function createUser(input: UserInput): Promise<AdminUser> {
  try {
    const response = await request<ApiResponse<AdminUser>>('/api/admin/users', {
      method: 'POST',
      data: input,
      skipErrorHandler: true,
    });
    return response.data;
  } catch (error) {
    throw toError(error, '用户创建失败');
  }
}

/** 更新用户资料 / 角色 / 状态 / 数据范围（可重置密码） */
export async function updateUser(
  id: string,
  patch: UserInput & { dataScope?: DataScope },
): Promise<AdminUser> {
  try {
    const response = await request<ApiResponse<AdminUser>>(
      `/api/admin/users/${encodeURIComponent(id)}`,
      { method: 'PUT', data: patch, skipErrorHandler: true },
    );
    return response.data;
  } catch (error) {
    throw toError(error, '用户更新失败');
  }
}

/** 删除用户 */
export async function deleteUser(id: string): Promise<void> {
  try {
    await request(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      skipErrorHandler: true,
    });
  } catch (error) {
    throw toError(error, '用户删除失败');
  }
}

/** 修改当前登录用户密码 */
export async function changePassword(
  oldPassword: string,
  newPassword: string,
): Promise<string> {
  try {
    const response = await request<ApiResponse<{ message: string }>>(
      '/api/admin/users/change-password',
      {
        method: 'POST',
        data: { oldPassword, newPassword },
        skipErrorHandler: true,
      },
    );
    return response.data?.message || '密码已更新';
  } catch (error) {
    throw toError(error, '密码修改失败');
  }
}
