/**
 * 算法治理模块 HTTP 客户端（一级治理域，接口域 /api/algo/v1）
 *
 * 身份通过 X-DG-User / X-DG-Role 透传，与治理、运维、电源模块一致。
 */
import { request } from '@umijs/max';
import { apiPath } from '../route-paths';
import { type ApiEnvelope, requestEnvelope } from '../response';

interface AlgoRequestOptions {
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
export function setAlgoIdentity(user?: {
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
export function algoAuthHeaders(): Record<string, string> {
  return {
    'X-DG-User': identity.operator,
    'X-DG-Role': identity.role,
  };
}

export async function algoRequest<T>(
  path: string,
  options: AlgoRequestOptions = {},
): Promise<T> {
  return requestEnvelope(() =>
    request<ApiEnvelope<T>>(apiPath('algo', path), {
      method: options.method || 'GET',
      params: options.params,
      data: options.data,
      skipErrorHandler: true,
      headers: {
        ...algoAuthHeaders(),
        ...(options.headers || {}),
      },
    }),
  );
}
