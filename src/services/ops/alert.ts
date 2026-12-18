/**
 * 告警中心服务（列表 / 详情 / 状态流转 / 规则）
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export type AlertStatus = 0 | 1 | 2 | 3;
export type AlertLevel = 'info' | 'warning' | 'major' | 'critical';

export interface OpsAlert {
  id: number;
  alertNo: string;
  fingerprint: string;
  assetId: string;
  assetName: string | null;
  objectType: string;
  objectKey: string;
  domainCode: string;
  ruleId: number;
  ruleCode: string | null;
  ruleName: string | null;
  metricCode: string;
  level: AlertLevel;
  alertValue: string | null;
  threshold: string | null;
  status: AlertStatus;
  firstTime: string;
  lastTime: string;
  ackTime: string | null;
  clearTime: string | null;
  closeTime: string | null;
  ackBy: string | null;
  groupKey: string | null;
  parentAlertId: number | null;
  autoClear: number;
  ticketId: string | null;
  createTime: string;
  updateTime: string;
}

export interface OpsAlertEvent {
  id: number;
  eventType: string;
  fromStatus: number | null;
  toStatus: number | null;
  operator: string;
  detail: string | null;
  createTime: string;
}

export interface OpsAlertDetail extends OpsAlert {
  events: OpsAlertEvent[];
}

export interface OpsAlertRule {
  id: number;
  ruleCode: string;
  ruleName: string;
  domainCode: string;
  metricCode: string;
  operator: string;
  threshold: number | null;
  durationSec: number;
  level: AlertLevel;
  silenceSec: number;
  notifyChannels: unknown;
  autoTicket: number;
  autoClear: number;
  status: number;
  scopes: unknown[];
  createTime: string;
  updateTime: string;
}

export interface AlertRulePayload {
  ruleCode?: string;
  ruleName?: string;
  domainCode?: string;
  metricCode?: string;
  operator?: string;
  threshold?: number | null;
  durationSec?: number;
  level?: string;
  silenceSec?: number;
  notifyChannels?: unknown;
  autoTicket?: number;
  autoClear?: number;
  status?: number;
  scopes?: unknown[];
}

export function getOpsAlerts(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  level?: string;
  assetId?: string;
  domain?: string;
  keyword?: string;
}): Promise<OpsPage<OpsAlert>> {
  return opsRequest<OpsPage<OpsAlert>>('/alerts', { params });
}

export function getOpsAlertDetail(id: number): Promise<OpsAlertDetail> {
  return opsRequest<OpsAlertDetail>(`/alerts/${id}`);
}

export function ackOpsAlert(id: number): Promise<{ id: number; status: number }> {
  return opsRequest<{ id: number; status: number }>(`/alerts/${id}/ack`, {
    method: 'POST',
  });
}

export function clearOpsAlert(id: number): Promise<{ id: number; status: number }> {
  return opsRequest<{ id: number; status: number }>(`/alerts/${id}/clear`, {
    method: 'POST',
  });
}

export function closeOpsAlert(
  id: number,
  remark?: string,
): Promise<{ id: number; status: number }> {
  return opsRequest<{ id: number; status: number }>(`/alerts/${id}/close`, {
    method: 'POST',
    data: remark ? { remark } : {},
  });
}

export function getOpsAlertRules(params: {
  page?: number;
  pageSize?: number;
  domain?: string;
  status?: string;
  level?: string;
  keyword?: string;
}): Promise<OpsPage<OpsAlertRule>> {
  return opsRequest<OpsPage<OpsAlertRule>>('/alert/rules', { params });
}

export function createOpsAlertRule(data: AlertRulePayload): Promise<OpsAlertRule> {
  return opsRequest<OpsAlertRule>('/alert/rules', { method: 'POST', data });
}

export function updateOpsAlertRule(
  id: number,
  data: AlertRulePayload,
): Promise<OpsAlertRule> {
  return opsRequest<OpsAlertRule>(`/alert/rules/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteOpsAlertRule(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/alert/rules/${id}`, { method: 'DELETE' });
}
