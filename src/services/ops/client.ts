/**
 * 运维模块 HTTP 客户端
 *
 * 身份通过 X-DG-User / X-DG-Role 透传，与治理模块保持一致。
 */
import { request } from '@umijs/max';
import { apiPath } from '../route-paths';
import { type ApiEnvelope, requestEnvelope } from '../response';

interface OpsRequestOptions {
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
export function setOpsIdentity(user?: {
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
export function opsAuthHeaders(): Record<string, string> {
  return {
    'X-DG-User': identity.operator,
    'X-DG-Role': identity.role,
  };
}

export async function opsRequest<T>(
  path: string,
  options: OpsRequestOptions = {},
): Promise<T> {
  return requestEnvelope(() =>
    request<ApiEnvelope<T>>(apiPath('ops', path), {
      method: options.method || 'GET',
      params: options.params,
      data: options.data,
      skipErrorHandler: true,
      headers: {
        ...opsAuthHeaders(),
        ...(options.headers || {}),
      },
    }),
  );
}

// ==================== 3D 场景设备状态 ====================

export type TwinDeviceStatusValue = 'normal' | 'warning' | 'critical';

export interface TwinDeviceStatus {
  /** 请求侧设备标识（assetCode 或设备 id） */
  assetId: string;
  status: TwinDeviceStatusValue;
  alertId: number | null;
  alertCount: number;
}

export interface TwinStatusResult {
  list: TwinDeviceStatus[];
  summary: {
    total: number;
    normal: number;
    warning: number;
    critical: number;
  };
  generatedAt: string;
  cacheTtlSec: number;
  cached: boolean;
}

const TWIN_MAX_IDS_PER_REQUEST = 400;

export async function getTwinStatus(params: {
  ids?: string;
  datacenterId?: string;
  domain?: string;
}): Promise<TwinStatusResult> {
  const ids = (params.ids || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  // 避免上千个设备标识撑爆 URL：按 400 一批并发查询后合并
  if (ids.length <= TWIN_MAX_IDS_PER_REQUEST) {
    return opsRequest<TwinStatusResult>('/twin/status', { params });
  }

  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += TWIN_MAX_IDS_PER_REQUEST) {
    chunks.push(ids.slice(index, index + TWIN_MAX_IDS_PER_REQUEST));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      opsRequest<TwinStatusResult>('/twin/status', {
        params: { ...params, ids: chunk.join(',') },
      }),
    ),
  );
  return {
    list: results.flatMap((result) => result.list),
    summary: results.reduce(
      (acc, result) => ({
        total: acc.total + result.summary.total,
        normal: acc.normal + result.summary.normal,
        warning: acc.warning + result.summary.warning,
        critical: acc.critical + result.summary.critical,
      }),
      { total: 0, normal: 0, warning: 0, critical: 0 },
    ),
    generatedAt: results[0]?.generatedAt || '',
    cacheTtlSec: results[0]?.cacheTtlSec || 15,
    cached: results.every((result) => result.cached),
  };
}
