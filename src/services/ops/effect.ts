import { opsRequest } from './client';

export interface EffectMetric {
  id: number;
  metricCode: string;
  metricName: string;
  sceneCode?: string | null;
  formula: string;
  calcCode: string;
  target: string;
  sourceTables: string;
  frequency: string;
  baselineValue?: number | null;
  baselineDetail?: Record<string, unknown> | null;
  baselineInput?: Record<string, unknown> | null;
  baselineWindowStart?: string | null;
  baselineWindowEnd?: string | null;
  sampleCount: number;
  sourceEvidence?: string | null;
  checksum?: string | null;
  status: string;
  version: number;
  ownerName: string;
}

export function getEffectMetrics(params?: { page?: number; pageSize?: number; sceneCode?: string }) {
  return opsRequest<{ list: EffectMetric[]; total: number }>('/effects/metrics', { params });
}

export function saveEffectBaseline(id: number, data: {
  windowStart: string;
  windowEnd: string;
  input: Record<string, unknown>;
  sourceEvidence: string;
}) {
  return opsRequest<{ id: number; baselineValue: number; sampleCount: number }>(`/effects/metrics/${id}/baseline`, { method: 'PUT', data });
}

export function freezeEffectMetric(id: number) {
  return opsRequest<EffectMetric>(`/effects/metrics/${id}/freeze`, { method: 'POST' });
}

export function replayEffectMetric(id: number) {
  return opsRequest<{ metricCode: string; expected: number; actual: number; matched: boolean; checksum: string }>(`/effects/metrics/${id}/replay`, { method: 'POST' });
}
