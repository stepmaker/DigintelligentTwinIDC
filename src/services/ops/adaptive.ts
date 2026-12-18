import { opsRequest } from './client';

export interface DriftReport {
  id: number;
  driftNo: string;
  modelCode: string;
  modelVersion: string;
  sceneCode: string;
  baselineAccuracy: number | null;
  currentAccuracy: number | null;
  driftScore: number | null;
  threshold: number;
  status: string;
  triggered: boolean;
  action: string;
  sampleCount: number;
  windowStart?: string | null;
  windowEnd?: string | null;
  evidence?: Record<string, unknown> | null;
  computedAt: string;
}

export interface DriftScanResult {
  scanned: number;
  drift: number;
  watch: number;
  ok: number;
  insufficient: number;
  requests: number;
  threshold: number;
  list: Array<{
    modelCode: string;
    modelVersion: string;
    sceneCode: string;
    status: string;
    driftScore: number | null;
    triggered: boolean;
    retrainRequestId?: number;
  }>;
  generatedAt: string;
}

export interface RetrainRequest {
  id: number;
  requestNo: string;
  modelCode: string;
  sceneCode: string;
  driftId?: number | null;
  triggerType: string;
  status: string;
  datasetId?: number | null;
  reason?: string | null;
  requestedBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  publishedVersion?: string | null;
  publishedModelId?: number | null;
  createTime: string;
}

export interface CaseRecord {
  id: number;
  caseNo: string;
  eventId?: number | null;
  executionId?: number | null;
  ticketId?: string | null;
  sceneCode?: string | null;
  assetId?: string | null;
  symptom?: string | null;
  rootCause?: string | null;
  resolution?: string | null;
  verified: boolean;
  status: string;
  knowledgeId?: number | null;
  closeTime?: string | null;
  createTime: string;
}

export interface KnowledgeReport {
  window: { start: string; end: string };
  cases: {
    total: number;
    verified: number;
    precipitated: number;
    published: number;
    precipitateRate: number | null;
  };
  knowledgeCreated: number;
  knowledgeReuse: { total: number; reused: number; rate: number | null };
  generatedAt: string;
}

export interface AutonomyCert {
  id: number;
  certNo: string;
  sceneCode: string;
  level: string;
  status: string;
  observationDays: number;
  eventCount: number;
  successRate: number;
  rollbackSuccessRate: number;
  impactPassRate: number;
  falseActionCount: number;
  auditCompleteRate: number;
  nightHours: number;
  reviewer?: string | null;
  revokeReason?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  createTime: string;
  evidence?: {
    blockers?: Array<{ code: string; message: string }>;
  } | null;
}

export interface AutonomyOverview {
  scenes: Array<{
    sceneCode: string;
    sceneName: string;
    currentAutonomy: string;
    targetAutonomy: string;
    status: string;
  }>;
  certs: AutonomyCert[];
  generatedAt: string;
}

export interface ReviewReport {
  id: number;
  reviewNo: string;
  reviewType: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  metrics: {
    operations?: {
      l01: { total: number; closed: number; rate: number | null };
      l02: { total: number; autoClosed: number; rate: number | null };
      l07: { total: number; wrong: number; rate: number | null };
      execution: { realTotal: number; successRate: number | null };
    };
    knowledge?: KnowledgeReport;
    alerts?: { alerts: Array<{ level: string; total: number }>; anomalies: Array<{ severity: string; total: number }> };
    drift?: DriftReport[];
    mttrMinutes?: number | null;
  } | null;
  findings: Array<{ code: string; message: string; metric?: unknown; target?: unknown }>;
  improvements: Array<{ code: string; item: string; status: string }>;
  improvementClosureRate: number;
  conclusion?: string | null;
  reviewer?: string | null;
  createTime: string;
}

export interface A4Exception {
  id: number;
  exceptionNo: string;
  sceneCode: string;
  category: string;
  description: string;
  status: string;
  handler?: string | null;
  resolvedAt?: string | null;
  createTime: string;
}

export interface AdaptiveOverview {
  drift: DriftReport[];
  knowledge: KnowledgeReport;
  autonomy: AutonomyOverview;
  reviews: ReviewReport[];
  pendingRetrain: number;
  generatedAt: string;
}

export function getAdaptiveOverview() {
  return opsRequest<AdaptiveOverview>('/adaptive/overview');
}

export function scanDrift(data?: { sceneCode?: string; modelCode?: string }) {
  return opsRequest<DriftScanResult>('/adaptive/drift/scan', { method: 'POST', data: data || {} });
}

export function getDriftReports(params?: { sceneCode?: string; status?: string; limit?: number }) {
  return opsRequest<{ list: DriftReport[]; total: number }>('/adaptive/drift/reports', { params });
}

export function getRetrainRequests(params?: { status?: string; modelCode?: string; limit?: number }) {
  return opsRequest<{ list: RetrainRequest[]; total: number }>('/adaptive/retrain-requests', {
    params,
  });
}

export function createRetrainRequest(data: {
  modelCode: string;
  sceneCode?: string;
  triggerType?: string;
  reason?: string;
}) {
  return opsRequest<{ id: number; requestNo: string; status: string }>(
    '/adaptive/retrain-requests',
    { method: 'POST', data },
  );
}

export function approveRetrain(id: number, approvedBy?: string) {
  return opsRequest<{ id: number; status: string }>(`/adaptive/retrain-requests/${id}/approve`, {
    method: 'POST',
    data: { approvedBy },
  });
}

export function rejectRetrain(id: number, reason: string) {
  return opsRequest<{ id: number; status: string }>(`/adaptive/retrain-requests/${id}/reject`, {
    method: 'POST',
    data: { reason },
  });
}

export function publishRetrain(id: number, version?: string) {
  return opsRequest<{ id: number; status: string; version: string; modelId: number }>(
    `/adaptive/retrain-requests/${id}/publish`,
    { method: 'POST', data: { version } },
  );
}

export function getCases(params?: { sceneCode?: string; status?: string; page?: number; pageSize?: number }) {
  return opsRequest<{ list: CaseRecord[]; total: number; page: number; pageSize: number }>(
    '/adaptive/cases',
    { params },
  );
}

export function closeCase(data: { eventId: number; executionId?: number; resolution?: string }) {
  return opsRequest<CaseRecord>('/adaptive/cases', { method: 'POST', data });
}

export function precipitateKnowledge(caseId: number) {
  return opsRequest<{ knowledgeId: number; knowledgeNo: string; duplicated: boolean }>(
    `/adaptive/cases/${caseId}/knowledge`,
    { method: 'POST' },
  );
}

export function getKnowledgeReport(params?: { start?: string; end?: string }) {
  return opsRequest<KnowledgeReport>('/adaptive/knowledge/report', { params });
}

export function certifyAutonomy(data: {
  sceneCode: string;
  level: 'A3' | 'A4';
  reviewer?: string;
  start?: string;
  end?: string;
}) {
  return opsRequest<{
    certId: number;
    certNo: string;
    sceneCode: string;
    level: string;
    status: string;
    eligible: boolean;
    blockers: Array<{ code: string; message: string }>;
    stats: Record<string, unknown>;
  }>('/adaptive/autonomy/certify', { method: 'POST', data });
}

export function getAutonomyCerts(params?: { sceneCode?: string; limit?: number }) {
  return opsRequest<{ list: AutonomyCert[]; total: number }>('/adaptive/autonomy/certs', {
    params,
  });
}

export function revokeCert(id: number, reason: string) {
  return opsRequest<{ id: number; sceneCode: string; previousLevel: string; currentLevel: string }>(
    `/adaptive/autonomy/certs/${id}/revoke`,
    { method: 'POST', data: { reason } },
  );
}

export function buildReview(data: { reviewType: string; periodStart?: string; periodEnd?: string }) {
  return opsRequest<ReviewReport>('/adaptive/reviews', { method: 'POST', data });
}

export function getReviews(params?: { reviewType?: string; limit?: number }) {
  return opsRequest<{ list: ReviewReport[]; total: number }>('/adaptive/reviews', { params });
}

export function publishReview(id: number) {
  return opsRequest<ReviewReport>(`/adaptive/reviews/${id}/publish`, { method: 'POST' });
}

export function getA4Exceptions(params?: { sceneCode?: string; status?: string }) {
  return opsRequest<{ list: A4Exception[]; total: number }>('/adaptive/a4-exceptions', { params });
}

export function createA4Exception(data: {
  sceneCode: string;
  category: string;
  description: string;
  eventId?: number;
  executionId?: number;
}) {
  return opsRequest<{ id: number; exceptionNo: string; status: string }>(
    '/adaptive/a4-exceptions',
    { method: 'POST', data },
  );
}

export function updateA4Exception(id: number, data: { status: string; handler?: string }) {
  return opsRequest<A4Exception>(`/adaptive/a4-exceptions/${id}`, { method: 'PUT', data });
}
