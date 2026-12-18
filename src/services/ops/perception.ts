import { opsRequest } from './client';

export interface PerceptionSummary {
  anomalies: { total: number; active: number; critical: number };
  logEvents24h: number;
  baselines: number;
  detection: { maxLatencyMs: number; withinSla: boolean; slaMs: number };
  rollout: { global: { mode: string; minConfidence: number }; datacenters: [string, { mode: string; minConfidence: number }][] };
  recentRuns: PerceptionRun[];
}

export interface PerceptionRun {
  runType: string;
  scanned: number;
  produced: number;
  suppressed: number;
  costMs: number;
  status: string;
  createTime: string;
}

export interface AiBaseline {
  id: number;
  assetId: string;
  metricCode: string;
  granularity: string;
  bucketKey: string;
  windowDays: number;
  sampleCount: number;
  median: number | null;
  ewma: number | null;
  mean: number | null;
  std: number | null;
  sigma: number;
  upper: number | null;
  lower: number | null;
  confidence: number;
  computedAt: string;
}

export interface AiAnomaly {
  id: number;
  anomalyNo: string;
  assetId: string;
  assetName?: string | null;
  datacenterCode?: string | null;
  metricCode: string;
  bucketKey: string;
  severity: string;
  observedValue: number;
  baselineValue: number | null;
  upper: number | null;
  lower: number | null;
  zScore: number | null;
  deviationRatio: number | null;
  confidence: number;
  durationSec: number;
  firstTime: string;
  lastTime: string;
  detectLatencyMs: number;
  status: string;
  alertId?: number | null;
  runMode: string;
}

export interface LogEvent {
  id: number;
  eventNo: string;
  sourceType: string;
  template?: string | null;
  assetId?: string | null;
  datacenterCode?: string | null;
  host?: string | null;
  appName?: string | null;
  level: string;
  keyword?: string | null;
  message: string;
  eventTime: string;
  collectedTime: string;
}

export interface LogTemplate {
  id: number;
  templateKey: string;
  template: string;
  sample: string;
  category: string;
  keyword?: string | null;
  level: string;
  matchCount: number;
  lastTime: string;
}

export interface RolloutEntry {
  scopeType: string;
  scopeValue: string;
  mode: string;
  minConfidence: number;
  description?: string | null;
  updateTime: string;
  updateBy: string;
}

export interface AlertEvidence {
  alert: {
    id: number;
    alertNo: string;
    assetId: string;
    assetName?: string | null;
    metricCode: string;
    level: string;
    alertValue?: string | null;
    threshold?: string | null;
    status: number;
    firstTime: string;
    lastTime: string;
    groupKey?: string | null;
    parentAlertId?: number | null;
  };
  baseline: {
    granularity: string;
    bucketKey: string;
    median: number;
    ewma: number | null;
    upper: number | null;
    lower: number | null;
    confidence: number;
    sampleCount: number;
    computedAt: string;
  } | null;
  threshold: { operator?: string | null; value?: string | null; source: string; ruleCode?: string | null };
  neighbors: Array<{ id: number; alertNo: string; level: string; status: number; firstTime: string; lastTime: string; relation: string }>;
  similarCases: Array<{ id: number; knowledgeNo: string; knowledgeType: string; title: string; keyword?: string | null; snippet: string }>;
  anomalies: Array<{ anomalyNo: string; severity: string; observedValue: number; baselineValue: number | null; zScore: number | null; confidence: number; durationSec: number; firstTime: string; lastTime: string; status: string; runMode: string }>;
  rollout: { mode: string; source: string };
  rca?: {
    top3: Array<{
      rank: number;
      assetId: string;
      assetName: string;
      score: number;
      hops: number;
      causeType: string;
      reason: string;
    }>;
    evaluated: number;
    evidenceCompleteRate: number;
    generatedAt: string;
  } | null;
  impact?: {
    level: string;
    affectedCount: number;
    serviceCount: number;
    tenantCount: number;
    services: Array<{ serviceCode: string; serviceName: string; criticality: string; hops: number }>;
    tenants: string[];
    generatedAt: string;
  } | null;
}

export function getPerceptionSummary() {
  return opsRequest<PerceptionSummary>('/perception/summary');
}

export function getBaselines(params?: { page?: number; pageSize?: number; assetId?: string; metricCode?: string; granularity?: string }) {
  return opsRequest<{ list: AiBaseline[]; total: number }>('/perception/baselines', { params });
}

export function computeBaselines(data: { assetId?: string; metricCode?: string; days?: number; granularity?: string }) {
  return opsRequest<{ series: number; buckets: number; days: number; granularity: string; costMs: number }>(
    '/perception/baselines/compute',
    { method: 'POST', data },
  );
}

export function getAnomalies(params?: { page?: number; pageSize?: number; assetId?: string; metricCode?: string; status?: string; severity?: string; active?: string; runMode?: string }) {
  return opsRequest<{ list: AiAnomaly[]; total: number }>('/perception/anomalies', { params });
}

export function scanAnomalies() {
  return opsRequest<{ mode: string; scanned: number; produced: number; recovered: number; skippedOff: number; costMs: number }>(
    '/perception/anomalies/scan',
    { method: 'POST' },
  );
}

export function acknowledgeAnomaly(id: number) {
  return opsRequest<{ id: number; status: string }>(`/perception/anomalies/${id}/ack`, { method: 'POST' });
}

export function aggregateAlerts(windowSec?: number) {
  return opsRequest<{ scanned: number; groups: number; suppressed: number; costMs: number }>(
    '/perception/alerts/aggregate',
    { method: 'POST', data: { windowSec } },
  );
}

export function getLogs(params?: { page?: number; pageSize?: number; assetId?: string; level?: string; keyword?: string }) {
  return opsRequest<{ list: LogEvent[]; total: number }>('/perception/logs', { params });
}

export function getLogTemplates(params?: { page?: number; pageSize?: number }) {
  return opsRequest<{ list: LogTemplate[]; total: number }>('/perception/log-templates', { params });
}

export function ingestLogs(data: { lines: string[]; sourceType: string }) {
  return opsRequest<{ received: number; inserted: number; duplicated: number; costMs: number }>(
    '/perception/logs/ingest',
    { method: 'POST', data },
  );
}

export function getRollout() {
  return opsRequest<{ list: RolloutEntry[]; global: { mode: string; minConfidence: number }; datacenters: Array<{ scopeValue: string; mode: string; minConfidence: number }>; modes: string[] }>(
    '/perception/rollout',
  );
}

export function updateRollout(data: { scopeType: string; scopeValue?: string; mode: string; minConfidence?: number }) {
  return opsRequest<{ scopeType: string; scopeValue: string; mode: string; minConfidence: number }>(
    '/perception/rollout',
    { method: 'PUT', data },
  );
}

export function getPerceptionRuns() {
  return opsRequest<{ list: Array<PerceptionRun & { id: number; detail?: string | null }> }>('/perception/runs');
}

export function getAlertEvidence(alertId: number) {
  return opsRequest<AlertEvidence>(`/alerts/${alertId}/evidence`);
}
