/**
 * 安全运维服务（安全事件汇聚 / 基线检查结果）
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface SecurityEvent {
  id: number;
  externalId: string | null;
  sourceType: string | null;
  assetId: string | null;
  assetName: string | null;
  eventType: string | null;
  level: string | null;
  srcIp: string | null;
  dstIp: string | null;
  description: string | null;
  eventTime: string | null;
  status: string | null;
}

export interface SecurityBaseline {
  id: number;
  assetId: string;
  assetName: string | null;
  baselineCode: string;
  baselineName: string | null;
  checkResult: 'pass' | 'fail' | 'unknown' | string;
  riskLevel: string | null;
  detail: string | null;
  checkTime: string | null;
}

export interface SecurityEventPage extends OpsPage<SecurityEvent> {
  criticalCount: number;
  majorCount: number;
  openCount: number;
  sourceTypes: string[];
}

export interface SecurityBaselinePage extends OpsPage<SecurityBaseline> {
  failCount: number;
  highRiskCount: number;
}

export function getSecurityEvents(params: {
  page?: number;
  pageSize?: number;
  sourceType?: string;
  level?: string;
  status?: string;
  assetId?: string;
  from?: string;
  to?: string;
  keyword?: string;
}): Promise<SecurityEventPage> {
  return opsRequest<SecurityEventPage>('/security/events', { params });
}

export function getSecurityBaselines(params: {
  page?: number;
  pageSize?: number;
  checkResult?: string;
  riskLevel?: string;
  assetId?: string;
  keyword?: string;
}): Promise<SecurityBaselinePage> {
  return opsRequest<SecurityBaselinePage>('/security/baselines', { params });
}

// ==================== 基线检查 / 安全工单（P2） ====================

export interface SecurityWorkorder {
  id: number;
  workorderNo: string;
  baselineId: number | null;
  assetId: string | null;
  assetName: string | null;
  title: string;
  riskLevel: string;
  assignee: string | null;
  dueTime: string | null;
  status: 'open' | 'processing' | 'done' | 'closed' | string;
  remediation: string | null;
  createTime: string;
  updateTime: string;
}

export interface SecurityWorkorderPage extends OpsPage<SecurityWorkorder> {
  summary: { openCount: number; overdueCount: number };
}

export function checkSecurityBaseline(
  id: number,
  data: {
    checkResult: 'pass' | 'fail' | 'unknown';
    riskLevel?: string;
    detail?: string;
  },
): Promise<SecurityBaseline> {
  return opsRequest<SecurityBaseline>(`/security/baselines/${id}/check`, {
    method: 'POST',
    data,
  });
}

export function createBaselineWorkorder(
  id: number,
  data: {
    title?: string;
    riskLevel?: string;
    assignee?: string;
    dueTime?: string;
  } = {},
): Promise<SecurityWorkorder> {
  return opsRequest<SecurityWorkorder>(`/security/baselines/${id}/workorder`, {
    method: 'POST',
    data,
  });
}

export function getSecurityWorkorders(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  riskLevel?: string;
  assetId?: string;
  keyword?: string;
}): Promise<SecurityWorkorderPage> {
  return opsRequest<SecurityWorkorderPage>('/security/workorders', { params });
}

export function updateSecurityWorkorder(
  id: number,
  data: Partial<Pick<SecurityWorkorder, 'status' | 'assignee' | 'remediation' | 'dueTime'>>,
): Promise<SecurityWorkorder> {
  return opsRequest<SecurityWorkorder>(`/security/workorders/${id}`, {
    method: 'PUT',
    data,
  });
}

// ==================== 基线定义管理（P2 补齐） ====================

export interface SecurityBaselineDef {
  id: number;
  defCode: string;
  defName: string;
  category: string | null;
  riskLevel: string;
  checkMethod: 'manual' | 'script' | 'agent' | string;
  standard: string | null;
  description: string | null;
  status: number;
  createTime: string;
  updateTime: string;
}

export interface SecurityBaselineDefPage extends OpsPage<SecurityBaselineDef> {
  enabledCount: number;
  disabledCount: number;
}

export function getSecurityBaselineDefs(params: {
  page?: number;
  pageSize?: number;
  category?: string;
  riskLevel?: string;
  status?: string;
  keyword?: string;
}): Promise<SecurityBaselineDefPage> {
  return opsRequest<SecurityBaselineDefPage>('/security/baseline-defs', { params });
}

export function createSecurityBaselineDef(data: {
  defCode: string;
  defName: string;
  category?: string;
  riskLevel?: string;
  checkMethod?: string;
  standard?: string;
  description?: string;
  status?: number;
}): Promise<SecurityBaselineDef> {
  return opsRequest<SecurityBaselineDef>('/security/baseline-defs', {
    method: 'POST',
    data,
  });
}

export function updateSecurityBaselineDef(
  id: number,
  data: Partial<Omit<SecurityBaselineDef, 'id' | 'defCode' | 'createTime' | 'updateTime'>>,
): Promise<SecurityBaselineDef> {
  return opsRequest<SecurityBaselineDef>(`/security/baseline-defs/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteSecurityBaselineDef(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/security/baseline-defs/${id}`, {
    method: 'DELETE',
  });
}

export function applySecurityBaselineDef(
  id: number,
  assetIds: string[],
): Promise<{ applied: number; assetIds: string[] }> {
  return opsRequest<{ applied: number; assetIds: string[] }>(
    `/security/baseline-defs/${id}/apply`,
    { method: 'POST', data: { assetIds } },
  );
}
