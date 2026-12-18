import { algoRequest } from './client';
import type { AlgoConsistencyResult, AlgoOverview } from './types';

/** 治理总览：资产、审批、门禁、漂移、发布与一致性汇总 */
export function getAlgoOverview(params: {
  includeDemo?: 0 | 1;
} = {}): Promise<AlgoOverview> {
  return algoRequest<AlgoOverview>('/overview', { params });
}

/** 一致性机检 C1–C10 */
export function getAlgoConsistency(params: {
  includeDemo?: 0 | 1;
} = {}): Promise<AlgoConsistencyResult> {
  return algoRequest<AlgoConsistencyResult>('/consistency/check', { params });
}
