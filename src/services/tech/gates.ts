/**
 * T2 门禁规则前端 API 封装
 */
import { techRequest } from './client';
import type { TechGateRule, TechGateRulePage } from './types';

export async function fetchGateRules(): Promise<TechGateRulePage> {
  return techRequest<TechGateRulePage>('/gate-rules');
}

export async function fetchGateRule(code: string): Promise<TechGateRule> {
  return techRequest<TechGateRule>(`/gate-rules/${encodeURIComponent(code)}`);
}

export async function updateGateRule(
  code: string,
  payload: Partial<TechGateRule>,
): Promise<TechGateRule> {
  return techRequest<TechGateRule>(`/gate-rules/${encodeURIComponent(code)}`, {
    method: 'PUT',
    data: payload,
  });
}

export async function createGateRule(
  payload: Omit<TechGateRule, 'id' | 'createTime' | 'updateTime'>,
): Promise<TechGateRule> {
  return techRequest<TechGateRule>('/gate-rules', {
    method: 'POST',
    data: payload,
  });
}
