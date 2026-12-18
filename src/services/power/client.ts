/**
 * 电源管理模块 HTTP 客户端（一级模块，接口域 /api/power/v1）
 *
 * 身份通过 X-DG-User / X-DG-Role 透传，与治理、运维模块一致。
 */
import { request } from '@umijs/max';
import { apiPath } from '../route-paths';
import { type ApiEnvelope, requestEnvelope } from '../response';

interface PowerRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  params?: object;
  data?: unknown;
  headers?: Record<string, string>;
}

interface Identity {
  operator: string;
  role: string;
}

let identity: Identity = { operator: 'admin', role: 'admin' };

/** 由页面在登录信息就绪后写入，避免每个请求重复传参 */
export function setPowerIdentity(user?: {
  username?: string;
  role?: string;
  access?: string;
}): void {
  if (!user) return;
  identity = {
    operator: user.username || 'admin',
    role: user.role || user.access || 'viewer',
  };
}

/** 身份请求头：供需要自行下载（如 CSV 附件）的场景复用 */
export function powerAuthHeaders(): Record<string, string> {
  return {
    'X-DG-User': identity.operator,
    'X-DG-Role': identity.role,
  };
}

export async function powerRequest<T>(
  path: string,
  options: PowerRequestOptions = {},
): Promise<T> {
  return requestEnvelope(() =>
    request<ApiEnvelope<T>>(apiPath('power', path), {
      method: options.method || 'GET',
      params: options.params,
      data: options.data,
      skipErrorHandler: true,
      headers: {
        ...powerAuthHeaders(),
        ...(options.headers || {}),
      },
    }),
  );
}
