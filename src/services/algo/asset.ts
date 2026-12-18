/** 算法资产台账接口（A1-F1～F5） */
import { algoRequest } from './client';
import type {
  AlgoAssetDetail,
  AlgoAssetSummary,
  AlgoLifecycleResult,
  AlgoPaged,
} from './types';

export interface AlgoAssetQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  riskLevel?: number;
  lifecycleStatus?: string;
  execMode?: string;
  sceneCode?: string;
  includeDemo?: 0 | 1;
}

export interface AlgoAssetCreatePayload {
  modelId: number;
  riskLevel?: number;
  execMode?: string;
  bizScene?: string;
  ownerName?: string;
  ownerDept?: string;
  repoUrl?: string;
  tags?: string[];
}

export interface AlgoAssetUpdatePayload {
  bizScene?: string | null;
  assetScope?: unknown;
  ownerName?: string;
  ownerDept?: string | null;
  repoUrl?: string | null;
  commitSha?: string | null;
  envBaseline?: string | null;
  tags?: unknown;
  execMode?: string;
  lifecycleStatus?: string;
}

export function getAlgoAssets(
  params: AlgoAssetQuery = {},
): Promise<AlgoPaged<AlgoAssetSummary>> {
  return algoRequest<AlgoPaged<AlgoAssetSummary>>('/assets', { params });
}

export function createAlgoAsset(
  data: AlgoAssetCreatePayload,
): Promise<{ id: number; algoCode: string }> {
  return algoRequest<{ id: number; algoCode: string }>('/assets', {
    method: 'POST',
    data,
  });
}

export function getAlgoAssetDetail(algoCode: string): Promise<AlgoAssetDetail> {
  return algoRequest<AlgoAssetDetail>(`/assets/${encodeURIComponent(algoCode)}`);
}

export function updateAlgoAsset(
  algoCode: string,
  data: AlgoAssetUpdatePayload,
): Promise<{ asset: AlgoAssetSummary }> {
  return algoRequest<{ asset: AlgoAssetSummary }>(
    `/assets/${encodeURIComponent(algoCode)}`,
    { method: 'PUT', data },
  );
}

export function changeAlgoRisk(
  algoCode: string,
  data: { riskLevel: number; reason: string },
): Promise<{
  algoCode: string;
  riskLevel: number;
  execMode: string;
  downgraded: boolean;
  reason: string;
}> {
  return algoRequest<{
    algoCode: string;
    riskLevel: number;
    execMode: string;
    downgraded: boolean;
    reason: string;
  }>(`/assets/${encodeURIComponent(algoCode)}/risk`, {
    method: 'POST',
    data,
  });
}

export function getAlgoAssetLifecycle(algoCode: string): Promise<AlgoLifecycleResult> {
  return algoRequest<AlgoLifecycleResult>(
    `/assets/${encodeURIComponent(algoCode)}/lifecycle`,
  );
}
