/** 准入审批接口（A2-F5～F8） */
import { algoRequest } from './client';
import type {
  AlgoApprovalDetail,
  AlgoApprovalItem,
  AlgoPaged,
} from './types';

export interface AlgoApprovalQuery {
  page?: number;
  pageSize?: number;
  conclusion?: string;
  riskLevel?: number;
  algoCode?: string;
  keyword?: string;
  includeDemo?: 0 | 1;
}

export interface AlgoApprovalCreatePayload {
  gateRunId: number;
  reason?: string;
  itopChangeId?: string;
}

export interface AlgoApprovalReviewPayload {
  conclusion: 'approve' | 'reject';
  comment?: string;
  itopChangeId?: string;
}

export interface AlgoApprovalCreateResult {
  id: number;
  gateRunId: number;
  expireAt: string | null;
  conclusion: string;
  replayed: boolean;
}

export interface AlgoApprovalReviewResult {
  id: number;
  conclusion: string;
  reviewers: AlgoApprovalItem['reviewers'];
  progress: AlgoApprovalItem['progress'];
  lifecycleStatus: string | null;
  replayed: boolean;
}

export function getAlgoApprovals(
  params: AlgoApprovalQuery = {},
): Promise<AlgoPaged<AlgoApprovalItem>> {
  return algoRequest<AlgoPaged<AlgoApprovalItem>>('/approvals', { params });
}

export function getAlgoApprovalDetail(id: number): Promise<AlgoApprovalDetail> {
  return algoRequest<AlgoApprovalDetail>(`/approvals/${id}`);
}

export function createAlgoApproval(
  data: AlgoApprovalCreatePayload,
  idempotencyKey?: string,
): Promise<AlgoApprovalCreateResult> {
  return algoRequest<AlgoApprovalCreateResult>('/approvals', {
    method: 'POST',
    data,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function reviewAlgoApproval(
  id: number,
  data: AlgoApprovalReviewPayload,
  idempotencyKey?: string,
): Promise<AlgoApprovalReviewResult> {
  return algoRequest<AlgoApprovalReviewResult>(`/approvals/${id}/review`, {
    method: 'POST',
    data,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}
