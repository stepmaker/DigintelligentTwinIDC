/** 算法包登记与校验接口（A1-F6～F7） */
import { algoRequest } from './client';
import type {
  AlgoPaged,
  AlgoPackageItem,
  AlgoVerifyResult,
} from './types';

export interface AlgoPackageQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  verifyStatus?: string;
  modelId?: number;
  sceneCode?: string;
  includeDemo?: 0 | 1;
}

export interface AlgoPackageCreatePayload {
  modelId: number;
  packageNo?: string;
  packageUri?: string;
  manifest: string | Record<string, unknown>;
  sbom?: Record<string, unknown>;
  signature?: string;
}

export function getAlgoPackages(
  params: AlgoPackageQuery = {},
): Promise<AlgoPaged<AlgoPackageItem>> {
  return algoRequest<AlgoPaged<AlgoPackageItem>>('/packages', { params });
}

export function createAlgoPackage(
  data: AlgoPackageCreatePayload,
): Promise<{ id: number; packageNo: string; verifyStatus: string }> {
  return algoRequest<{ id: number; packageNo: string; verifyStatus: string }>(
    '/packages',
    { method: 'POST', data },
  );
}

export function verifyAlgoPackage(
  packageNo: string,
  data: { healthzUrl?: string } = {},
): Promise<AlgoVerifyResult> {
  return algoRequest<AlgoVerifyResult>(
    `/packages/${encodeURIComponent(packageNo)}/verify`,
    { method: 'POST', data },
  );
}
