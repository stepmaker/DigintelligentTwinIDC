/**
 * 采集管理服务（数据源 / 任务 / 日志）
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface CollectSource {
  id: number;
  sourceCode: string;
  sourceName: string;
  domainCode: string;
  protocol: string;
  assetId: string | null;
  host: string | null;
  port: number | null;
  configJson: unknown;
  credentialRef: string | null;
  status: number;
  lastTestTime: string | null;
  lastTestResult: string | null;
  createTime: string;
  updateTime: string;
  createBy: string;
  updateBy: string;
}

export interface CollectTask {
  id: number;
  taskCode: string;
  taskName: string;
  sourceId: number;
  adapter: string;
  intervalMin: number;
  metricCodes: unknown;
  timeoutMs: number;
  retryTimes: number;
  status: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  createTime: string;
  updateTime: string;
}

export interface CollectLog {
  id: number;
  taskId: number | null;
  sourceId: number | null;
  batchNo: string | null;
  startTime: string;
  endTime: string | null;
  costMs: number | null;
  successCount: number;
  failCount: number;
  status: string;
  errorSummary: string | null;
  detailJson: unknown;
  createTime: string;
}

export interface SourcePayload {
  sourceCode?: string;
  sourceName?: string;
  domainCode?: string;
  protocol?: string;
  assetId?: string;
  host?: string;
  port?: number;
  configJson?: unknown;
  credentialRef?: string;
  status?: number;
}

export interface TaskPayload {
  taskCode?: string;
  taskName?: string;
  sourceId?: number;
  adapter?: string;
  intervalMin?: number;
  metricCodes?: unknown;
  timeoutMs?: number;
  retryTimes?: number;
  status?: number;
}

export function getCollectSources(params: {
  page?: number;
  pageSize?: number;
  domain?: string;
  protocol?: string;
  status?: string;
  keyword?: string;
}): Promise<OpsPage<CollectSource>> {
  return opsRequest<OpsPage<CollectSource>>('/collect/sources', { params });
}

export function createCollectSource(data: SourcePayload): Promise<CollectSource> {
  return opsRequest<CollectSource>('/collect/sources', { method: 'POST', data });
}

export function updateCollectSource(
  id: number,
  data: SourcePayload,
): Promise<CollectSource> {
  return opsRequest<CollectSource>(`/collect/sources/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteCollectSource(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/collect/sources/${id}`, { method: 'DELETE' });
}

export function testCollectSource(id: number): Promise<Record<string, unknown>> {
  return opsRequest<Record<string, unknown>>(`/collect/sources/${id}/test`, {
    method: 'POST',
  });
}

export function getCollectTasks(params: {
  page?: number;
  pageSize?: number;
  sourceId?: number;
  status?: string;
  keyword?: string;
}): Promise<OpsPage<CollectTask>> {
  return opsRequest<OpsPage<CollectTask>>('/collect/tasks', { params });
}

export function createCollectTask(data: TaskPayload): Promise<CollectTask> {
  return opsRequest<CollectTask>('/collect/tasks', { method: 'POST', data });
}

export function updateCollectTask(
  id: number,
  data: TaskPayload,
): Promise<CollectTask> {
  return opsRequest<CollectTask>(`/collect/tasks/${id}`, { method: 'PUT', data });
}

export function deleteCollectTask(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/collect/tasks/${id}`, { method: 'DELETE' });
}

export function runCollectTask(id: number): Promise<{ queued: boolean }> {
  return opsRequest<{ queued: boolean }>(`/collect/tasks/${id}/run`, {
    method: 'POST',
  });
}

export function getCollectLogs(params: {
  page?: number;
  pageSize?: number;
  taskId?: number;
  sourceId?: number;
  status?: string;
}): Promise<OpsPage<CollectLog>> {
  return opsRequest<OpsPage<CollectLog>>('/collect/logs', { params });
}
