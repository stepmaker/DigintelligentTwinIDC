/** A3 可解释归因服务 */
import { algoRequest } from './client';
import type {
  AlgoExplainAudit,
  AlgoExplainRow,
  AlgoExplainTopKItem,
  AlgoExplainLatest,
} from './types';

export interface SubmitExplainInput {
  algoCode: string;
  method?: 'shap' | 'feature_importance' | 'rule_trace' | 'external';
  sampleRef?: string | null;
  topk: AlgoExplainTopKItem[];
  explainTime?: string;
}

export function submitExplain(
  input: SubmitExplainInput,
  idempotencyKey?: string,
) {
  return algoRequest<AlgoExplainRow & { replayed?: boolean }>('/explain', {
    method: 'POST',
    data: input,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function listExplains(algoCode: string) {
  return algoRequest<{
    list: AlgoExplainRow[];
    total: number;
    riskLevel: number;
  }>(`/explain/${algoCode}`);
}

export function getExplainLatest(algoCode: string) {
  return algoRequest<AlgoExplainLatest>(`/explain/${algoCode}/latest`);
}

/** 全局归因健康度审计 */
export function getExplainAudit() {
  return algoRequest<AlgoExplainAudit>('/explain/audit');
}
