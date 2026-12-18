/** 准入门禁接口（A2-F1～F4、F7、F8） */
import { apiPath } from '../route-paths';
import { algoAuthHeaders, algoRequest } from './client';
import type {
  AlgoGateRule,
  AlgoGateRunDetail,
  AlgoGateRunSummary,
  AlgoPaged,
} from './types';

export interface AlgoGateRuleQuery {
  gateType?: string;
  status?: number;
  includeHistory?: 0 | 1;
}

export interface AlgoGateRulePayload {
  ruleCode?: string;
  ruleName: string;
  gateType: string;
  metricCode: string;
  compareOp: string;
  thresholdValue: number | null;
  scopeType: string;
  scopeValue?: string | null;
  requiredFlag: number;
  status?: number;
  note?: string | null;
}

export interface AlgoGateRuleSaveResult {
  id: number;
  ruleCode: string;
  version: number;
  status: number;
  previousVersion: number | null;
  versioned: boolean;
  changedFields?: string[];
  message?: string;
}

export interface AlgoGateRunQuery {
  page?: number;
  pageSize?: number;
  algoCode?: string;
  result?: string;
  datasetId?: number;
  keyword?: string;
  from?: string;
  to?: string;
  includeDemo?: 0 | 1;
}

export interface AlgoGateRunPayload {
  algoCode: string;
  datasetId: number;
  modelVersion?: string;
  packageNo?: string;
  commitSha?: string;
  featureVersions?: Array<{ code: string; version: number }>;
}

export function getAlgoGateRules(
  params: AlgoGateRuleQuery = {},
): Promise<{ list: AlgoGateRule[]; total: number }> {
  return algoRequest<{ list: AlgoGateRule[]; total: number }>('/gate-rules', { params });
}

export function createAlgoGateRule(data: AlgoGateRulePayload): Promise<AlgoGateRuleSaveResult> {
  return algoRequest<AlgoGateRuleSaveResult>('/gate-rules', { method: 'POST', data });
}

export function updateAlgoGateRule(
  id: number,
  data: Partial<AlgoGateRulePayload>,
): Promise<AlgoGateRuleSaveResult> {
  return algoRequest<AlgoGateRuleSaveResult>(`/gate-rules/${id}`, { method: 'PUT', data });
}

export function getAlgoGateRuns(
  params: AlgoGateRunQuery = {},
): Promise<AlgoPaged<AlgoGateRunSummary>> {
  return algoRequest<AlgoPaged<AlgoGateRunSummary>>('/gate-runs', { params });
}

export function getAlgoGateRunDetail(id: number): Promise<AlgoGateRunDetail> {
  return algoRequest<AlgoGateRunDetail>(`/gate-runs/${id}`);
}

export function createAlgoGateRun(
  data: AlgoGateRunPayload,
  idempotencyKey?: string,
): Promise<AlgoGateRunDetail> {
  return algoRequest<AlgoGateRunDetail>('/gate-runs', {
    method: 'POST',
    data,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

/** CSV 导出：需携带身份头，因此走 fetch + Blob，而不是直接打开链接 */
export async function downloadAlgoGateRunsCsv(query: AlgoGateRunQuery = {}): Promise<void> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, String(value));
    }
  }
  const suffix = search.toString() ? `?${search.toString()}` : '';
  const response = await fetch(`${apiPath('algo', '/gate-runs/export')}${suffix}`, {
    headers: algoAuthHeaders(),
  });
  if (!response.ok) {
    let message = '门禁明细导出失败';
    try {
      const payload = await response.json();
      message = payload?.errorMessage || message;
    } catch {
      // 响应不是 JSON 时保留默认提示
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `algo-gate-runs-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
