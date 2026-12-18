/**
 * 统一 API 响应契约（P2-2）
 *
 * 后端业务接口统一返回：
 *   { success, data, errorCode?, errorMessage?, traceId?, details? }
 *
 * 各模块 HTTP 客户端统一由此解包与转换错误，避免重复实现。
 */

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  errorCode?: string;
  errorMessage?: string;
  traceId?: string;
  details?: unknown;
}

/** 业务错误：携带后端错误码与 traceId，便于定位与上报 */
export class ApiError extends Error {
  errorCode?: string;
  traceId?: string;
  details?: unknown;

  constructor(
    errorMessage: string,
    options: { errorCode?: string; traceId?: string; details?: unknown } = {},
  ) {
    super(errorMessage);
    this.name = 'ApiError';
    this.errorCode = options.errorCode;
    this.traceId = options.traceId;
    this.details = options.details;
  }
}

/** 解包成功响应；success !== true 时抛出 ApiError */
export function unwrapEnvelope<T>(
  response: ApiEnvelope<T> | undefined | null,
): T {
  if (!response || response.success !== true) {
    throw new ApiError(response?.errorMessage || '请求失败', {
      errorCode: response?.errorCode,
      traceId: response?.traceId,
      details: response?.details,
    });
  }
  return response.data;
}

interface ErrorCarrier {
  message?: string;
  response?: {
    data?: {
      errorCode?: string;
      errorMessage?: string;
      traceId?: string;
      message?: string;
      details?: unknown;
    };
  };
  info?: {
    errorCode?: string;
    errorMessage?: string;
    traceId?: string;
    details?: unknown;
  };
}

/** 将 axios / BizError / 任意异常统一转换为 ApiError */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const typed = (error || {}) as ErrorCarrier;
  const payload = typed.response?.data;
  const info = typed.info;
  return new ApiError(
    payload?.errorMessage ||
      payload?.message ||
      info?.errorMessage ||
      typed.message ||
      '请求失败',
    {
      errorCode: payload?.errorCode || info?.errorCode,
      traceId: payload?.traceId || info?.traceId,
      details: payload?.details ?? info?.details,
    },
  );
}

/** 执行请求并解包，异常统一转为 ApiError */
export async function requestEnvelope<T>(
  send: () => Promise<ApiEnvelope<T>>,
): Promise<T> {
  try {
    return unwrapEnvelope(await send());
  } catch (error) {
    throw toApiError(error);
  }
}
