/** 技术治理看板接口 */
import { techRequest } from './client';
import type { TechOverview } from './types';

export function getTechOverview(): Promise<TechOverview> {
  return techRequest<TechOverview>('/overview');
}
