/** 算法血缘接口（A5-F1 / A5-F2） */
import { algoRequest } from './client';
import type { AlgoAssetLineage, AlgoLineageReportResult } from './types';

export function getAlgoAssetLineage(algoCode: string): Promise<AlgoAssetLineage> {
  return algoRequest<AlgoAssetLineage>(
    `/assets/${encodeURIComponent(algoCode)}/lineage`,
  );
}

export function reportAlgoAssetLineage(
  algoCode: string,
): Promise<AlgoLineageReportResult> {
  return algoRequest<AlgoLineageReportResult>(
    `/assets/${encodeURIComponent(algoCode)}/lineage/report`,
    { method: 'POST' },
  );
}
