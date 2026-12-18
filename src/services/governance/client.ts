/**
 * 治理模块 HTTP 客户端
 *
 * 身份通过 X-DG-User / X-DG-Role 透传，S6 接入统一网关后替换。
 */
import { request } from '@umijs/max';
import { apiPath } from '../route-paths';
import {
  type ApiEnvelope,
  requestEnvelope,
  toApiError,
} from '../response';

interface RequestOptions {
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
export function setGovernanceIdentity(user?: {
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

function extractErrorMessage(error: unknown): string {
  return toApiError(error).message;
}

export async function dgRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  return requestEnvelope(() =>
    request<ApiEnvelope<T>>(apiPath('governance', path), {
      method: options.method || 'GET',
      params: options.params,
      data: options.data,
      skipErrorHandler: true,
      headers: {
        'X-DG-User': identity.operator,
        'X-DG-Role': identity.role,
        ...(options.headers || {}),
      },
    }),
  );
}

async function readBlobError(data: unknown): Promise<string | null> {
  if (typeof Blob === 'undefined' || !(data instanceof Blob)) return null;
  try {
    const parsed = JSON.parse(await data.text());
    return parsed?.errorMessage || null;
  } catch {
    return null;
  }
}

/** 下载文件（如台账 CSV），失败时尽量解析服务端错误信息 */
export async function dgDownload(
  path: string,
  params?: object,
): Promise<Blob> {
  try {
    return await request<Blob>(apiPath('governance', path), {
      method: 'GET',
      params,
      responseType: 'blob',
      skipErrorHandler: true,
      headers: {
        'X-DG-User': identity.operator,
        'X-DG-Role': identity.role,
      },
    });
  } catch (error) {
    const typed = error as { response?: { data?: unknown } };
    const fromBlob = await readBlobError(typed?.response?.data);
    throw new Error(fromBlob || extractErrorMessage(error));
  }
}
