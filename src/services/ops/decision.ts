import { opsRequest } from './client';

export interface OpsEventEvidence {
  type: string;
  ref?: string | null;
  summary?: string | null;
  payload?: Record<string, unknown> | null;
  createTime?: string;
}

export interface OpsEvent {
  id: number;
  eventNo: string;
  sceneCode: string;
  alertId?: number | null;
  assetId: string;
  assetName?: string | null;
  eventType: string;
  symptom: string;
  severity: number;
  status: string;
  topologyPath: string[];
  impact: {
    services?: string[];
    tenants?: string[];
    scope?: string;
    replicasHealthy?: number;
    businessLevel?: string;
  };
  confidence: number;
  firstSeen: string;
  lastSeen: string;
  verifiedAt?: string | null;
  knowledgeRef?: number | null;
  createTime?: string;
  evidence?: OpsEventEvidence[];
}

export interface OpsDecision {
  id: number;
  planCode: string;
  selectedPlan?: string | null;
  rootCause?: string | null;
  rootCauseLabel?: string | null;
  riskLevel: string;
  confidence: number;
  score: number;
  a3Eligible: boolean;
  blockers: Array<{ code: string; message: string }>;
  accepted: boolean;
  decidedBy?: string | null;
  decidedAt?: string | null;
  createdAt: string;
}

export interface OpsEventDetail extends OpsEvent {
  evidence: OpsEventEvidence[];
  decisions: OpsDecision[];
  executions: ExecutionListItem[];
  transitions: Array<{
    id: number;
    fromStatus?: string | null;
    toStatus: string;
    action: string;
    operator: string;
    createTime: string;
  }>;
}

export interface RunbookStep {
  order: number;
  id: string;
  name: string;
  action: string;
  params: Record<string, unknown>;
  timeout: number;
  onFail: string;
  idempotency?: string | null;
}

export interface Runbook {
  id: number;
  code: string;
  name: string;
  version: number;
  sceneCode: string;
  riskLevel: string;
  modes: string[];
  preconditions: string[];
  steps: RunbookStep[];
  status: string;
  description?: string | null;
  validation?: { valid: boolean; errors: string[] };
}

export interface GrayRule {
  id: number;
  sceneCode: string;
  datacenterCode: string;
  mode: string;
  ratio: number;
  status: string;
  note?: string | null;
}

export interface ExecutionListItem {
  id: number;
  executionNo: string;
  eventId: number;
  sceneCode: string;
  assetId: string;
  runbookCode: string;
  mode: string;
  status: string;
  verifyStatus: string;
  rollbackStatus: string;
  dryRun: boolean;
  operatorType: string;
  operatorName?: string | null;
  manualFlag: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  createTime: string;
}

export interface ExecutionStep {
  id: number;
  stepId: string;
  stepName: string;
  action: string;
  status: string;
  timeoutSec: number;
  output?: Record<string, unknown> | null;
  errorMessage?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface ExecutionAudit {
  id: number;
  action: string;
  operator: string;
  operatorType: string;
  detail?: Record<string, unknown> | null;
  createTime: string;
}

export interface ExecutionDetail extends ExecutionListItem {
  datacenterCode?: string | null;
  runbookVersion: number;
  approvedBy?: string | null;
  approvedAt?: string | null;
  idempotencyKey?: string | null;
  input?: Record<string, unknown> | null;
  result?: Record<string, unknown> | null;
  errorMessage?: string | null;
  steps: ExecutionStep[];
  audits: ExecutionAudit[];
}

export interface OperationsMetrics {
  window: { start: string; end: string };
  sceneCode?: string | null;
  l01: { total: number; closed: number; rate: number | null };
  l02: { total: number; autoClosed: number; rate: number | null };
  l03: {
    total: number;
    descriptionBreak: number | null;
    decisionBreak: number | null;
    executeBreak: number | null;
    verifyBreak: number | null;
  };
  l04: { sample: number; mttrMinutes: number | null };
  l05: { total: number; accepted: number; rate: number | null };
  l06: { total: number; reused: number; rate: number | null };
  l07: { total: number; wrong: number; dryRun: number; rate: number | null };
  audit: { total: number; complete: number; rate: number | null };
  execution: {
    total: number;
    realTotal: number;
    success: number;
    successRate: number | null;
    rollbackSuccessRate: number | null;
  };
  generatedAt: string;
}

export function getEvents(params?: {
  sceneCode?: string;
  status?: string;
  assetId?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}) {
  return opsRequest<{ list: OpsEvent[]; total: number; page: number; pageSize: number }>('/events', {
    params,
  });
}

export function getEventDetail(id: number) {
  return opsRequest<OpsEventDetail>(`/events/${id}`);
}

export function createEvent(data: {
  assetId: string;
  sceneCode: string;
  eventType: string;
  symptom: string;
  confidence?: number;
  evidence: Array<{ type: string; ref?: string; summary?: string; value?: unknown }>;
}) {
  return opsRequest<{ duplicated: boolean; event: OpsEvent }>('/events', { method: 'POST', data });
}

export function diagnoseEvent(id: number) {
  return opsRequest<{
    planCode: string;
    rootCause: string;
    rootCauseLabel: string;
    score: number;
    a3Eligible: boolean;
    suggestedMode: string;
    blockers: Array<{ code: string; message: string }>;
  }>(`/events/${id}/diagnose`, { method: 'POST' });
}

export function triggerDetect(data?: { limit?: number; decide?: boolean }) {
  return opsRequest<{
    detected: { scanned: number; created: number; merged: number; skipped: number };
    decisions: { scanned: number; decided: number; blocked: number; autoExecuted: number } | null;
  }>('/events/detect', { method: 'POST', data: data || {} });
}

export function transitionEvent(
  id: number,
  data: { toStatus: string; action?: string; detail?: Record<string, unknown> },
) {
  return opsRequest<{ id: number; fromStatus: string; toStatus: string }>(
    `/events/${id}/transition`,
    { method: 'POST', data },
  );
}

export function getRunbooks(params?: { sceneCode?: string; status?: string; keyword?: string }) {
  return opsRequest<{ list: Runbook[]; total: number }>('/runbooks', { params });
}

export function validateRunbook(data: Record<string, unknown>) {
  return opsRequest<{ valid: boolean; errors: string[] }>('/runbooks/validate', {
    method: 'POST',
    data,
  });
}

export function saveRunbook(data: Record<string, unknown>) {
  return opsRequest<Runbook>('/runbooks', { method: 'POST', data });
}

export function setRunbookStatus(id: number, status: 'enabled' | 'disabled') {
  return opsRequest<{ id: number; status: string }>(`/runbooks/${id}/status`, {
    method: 'PUT',
    data: { status },
  });
}

export function getGrayRules(params?: { sceneCode?: string }) {
  return opsRequest<{ list: GrayRule[]; total: number }>('/gray-rules', { params });
}

export function saveGrayRule(data: {
  sceneCode: string;
  datacenterCode?: string;
  mode: string;
  ratio: number;
  status: string;
  note?: string;
}) {
  return opsRequest<GrayRule>('/gray-rules', { method: 'POST', data });
}

export function getExecutions(params?: {
  sceneCode?: string;
  status?: string;
  assetId?: string;
  page?: number;
  pageSize?: number;
}) {
  return opsRequest<{ list: ExecutionListItem[]; total: number; page: number; pageSize: number }>(
    '/executions',
    { params },
  );
}

export function getExecution(id: number) {
  return opsRequest<ExecutionDetail>(`/executions/${id}`);
}

export function executeScene(
  sceneCode: string,
  data: { eventId: number; planCode?: string; mode: string; approvedBy?: string },
  idempotencyKey?: string,
) {
  return opsRequest<{
    duplicated: boolean;
    executionId: number | null;
    status: string;
    verifyStatus?: string;
    rollbackStatus?: string;
    dryRun?: boolean;
    failure?: { stepId: string; error: string } | null;
    blockers?: Array<{ code: string; message: string }>;
  }>(`/scenes/${sceneCode}/execute`, {
    method: 'POST',
    data,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function rollbackExecution(id: number) {
  return opsRequest<{ id: number; rollbackStatus: string }>(`/executions/${id}/rollback`, {
    method: 'POST',
  });
}

export function takeoverExecution(id: number) {
  return opsRequest<{ id: number; status: string }>(`/executions/${id}/takeover`, {
    method: 'POST',
  });
}

export function flagExecution(id: number, flag: 'none' | 'wrong' | 'correct') {
  return opsRequest<{
    id: number;
    manualFlag: string;
    downgrade: { sceneCode: string; currentLevel: string; revoked: number } | null;
  }>(`/executions/${id}/flag`, { method: 'POST', data: { flag } });
}

export function getOperationsMetrics(params?: { sceneCode?: string; start?: string; end?: string }) {
  return opsRequest<OperationsMetrics>('/operations/metrics', { params });
}
