/** A3 发布 / 影子对比 / 能力目录服务 */
import { algoRequest } from './client';
import type {
  AlgoCatalogRow,
  AlgoPaged,
  AlgoReleaseDetail,
  AlgoReleaseRow,
  AlgoShadowCompareRow,
} from './types';

export interface ListReleasesParams {
  page?: number;
  pageSize?: number;
  algoCode?: string;
  channel?: string;
  keyword?: string;
  includeDemo?: number;
}

export function listReleases(params: ListReleasesParams) {
  return algoRequest<AlgoPaged<AlgoReleaseRow>>('/releases', { params });
}

export function getRelease(id: number) {
  return algoRequest<AlgoReleaseDetail>(`/releases/${id}`);
}

export interface CreateReleaseInput {
  algoCode: string;
  channel?: 'shadow';
}

export function createRelease(input: CreateReleaseInput) {
  return algoRequest<AlgoReleaseRow & { replayed?: boolean }>('/releases', {
    method: 'POST',
    data: input,
  });
}

export interface PromoteReleaseInput {
  channel: 'canary' | 'active';
  approvalId?: number;
}

export function promoteRelease(
  id: number,
  input: PromoteReleaseInput,
  idempotencyKey?: string,
) {
  return algoRequest<AlgoReleaseRow & { previousChannel?: string; shadowStatus?: string; replayed?: boolean }>(`/releases/${id}/promote`, {
    method: 'POST',
    data: input,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export interface RollbackReleaseInput {
  reason: string;
}

export function rollbackRelease(
  id: number,
  input: RollbackReleaseInput,
  idempotencyKey?: string,
) {
  return algoRequest<AlgoReleaseRow & { previousChannel: string; replayed?: boolean }>(`/releases/${id}/rollback`, {
    method: 'POST',
    data: input,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

/** 影子对比：调用方上报（通常由算法影子运行模块调用） */
export interface SubmitShadowCompareInput {
  releaseId: number;
  windowStart: string;
  windowEnd: string;
  prodCount: number;
  shadowCount: number;
  diffCount: number;
  diffRate?: number;
  decisionImpact?: boolean;
  detail?: unknown;
}

export function submitShadowCompare(
  input: SubmitShadowCompareInput,
  idempotencyKey?: string,
) {
  return algoRequest<AlgoShadowCompareRow & { replayed?: boolean }>('/shadow/compare', {
    method: 'POST',
    data: input,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function listShadowCompares(releaseId: number) {
  return algoRequest<{ list: AlgoShadowCompareRow[]; total: number }>(`/releases/${releaseId}/shadow`);
}

export function getCatalog(includeDemo = 0) {
  return algoRequest<{
    list: AlgoCatalogRow[];
    total: number;
    cached: boolean;
  }>('/catalog', { params: { includeDemo } });
}
