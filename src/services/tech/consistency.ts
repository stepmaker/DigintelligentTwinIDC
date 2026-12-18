/** 技术治理一致性机检接口（T1–T10） */
import { techRequest } from './client';
import type { TechConsistencyResult } from './types';

export function getTechConsistency(): Promise<TechConsistencyResult> {
  return techRequest<TechConsistencyResult>('/consistency/check');
}
