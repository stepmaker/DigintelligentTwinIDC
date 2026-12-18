/**
 * 全链路追踪（P3-2）
 *
 * 前端每次请求生成 traceId，通过 X-Trace-Id 传给后端；
 * 后端回写同名响应头，错误提示中带出 traceId，便于按 ID 检索服务端日志。
 */

export function createTraceId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 供错误提示追加 trace 信息 */
export function traceSuffix(traceId?: string): string {
  return traceId ? `（trace: ${traceId}）` : '';
}
