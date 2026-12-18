/** 评估与漂移聚合接口（A4-F1 / A4-F4 / A4-F5） */
import { algoRequest } from './client';
import type { AlgoEvaluateHistory, AlgoEvaluateSummary } from './types';

export interface AlgoEvaluateQuery {
  sceneCode?: string;
  algoCode?: string;
  windowDays?: number;
  includeDemo?: 0 | 1;
}

export function getAlgoEvaluateSummary(
  params: AlgoEvaluateQuery = {},
): Promise<AlgoEvaluateSummary> {
  return algoRequest<AlgoEvaluateSummary>('/evaluate/summary', { params });
}

export function getAlgoEvaluateHistory(
  params: AlgoEvaluateQuery & { page?: number; pageSize?: number } = {},
): Promise<AlgoEvaluateHistory> {
  return algoRequest<AlgoEvaluateHistory>('/evaluate/history', { params });
}
