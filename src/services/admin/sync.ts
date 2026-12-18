/**
 * 后台管理模块 · CI 同步
 *
 * 同步任务由后端执行 scripts/sync-itop-ci.js 并落盘日志，
 * 前端只负责触发、查询与展示（GET/POST /api/sync/ci/*）。
 */
import { request } from '@umijs/max';
import type { SyncLog, SyncState } from './types';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

/** 查询同步日志（按开始时间倒序） */
export async function fetchSyncLogs(): Promise<SyncLog[]> {
  const response = await request<ApiResponse<SyncLog[]>>('/api/sync/ci/logs', {
    method: 'GET',
    skipErrorHandler: true,
  });
  return response?.data ?? [];
}

/** 查询最近同步状态 */
export async function fetchSyncState(): Promise<SyncState> {
  const response = await request<ApiResponse<SyncState>>('/api/sync/ci/state', {
    method: 'GET',
    skipErrorHandler: true,
  });
  return (
    response?.data ?? { lastSyncAt: null, syncedCount: 0, running: false }
  );
}

/** 触发一次同步（后端执行真实同步脚本） */
export async function triggerSync(
  mode: SyncLog['mode'],
  operator?: string,
): Promise<SyncLog> {
  try {
    const response = await request<ApiResponse<SyncLog>>('/api/sync/ci/run', {
      method: 'POST',
      data: { mode, operator },
      skipErrorHandler: true,
      timeout: 180000,
    });
    if (!response?.success || !response.data) {
      throw new Error(response?.errorMessage || '同步任务执行失败');
    }
    return response.data;
  } catch (error) {
    const message =
      (error as { response?: { data?: { errorMessage?: string } } })?.response
        ?.data?.errorMessage ||
      (error as Error)?.message ||
      '同步任务执行失败';
    throw new Error(message);
  }
}
