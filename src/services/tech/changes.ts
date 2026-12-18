/**
 * T4 变更单服务：创建（影响面 + 回滚预案）/ 审批（iTop 工单）/ 执行（更新基线与版本）
 */
import { techRequest } from './client';
import type { TechChange, TechChangeImpact, TechChangePage } from './types';

export const CHANGE_TYPE_OPTIONS = [
  { value: 'upgrade', label: '升级' },
  { value: 'config', label: '配置变更' },
  { value: 'rollback', label: '回滚' },
  { value: 'retire', label: '下线' },
];

export const RISK_LEVEL_OPTIONS = [
  { value: 1, label: '高风险' },
  { value: 2, label: '中风险' },
  { value: 3, label: '低风险' },
];

export const CHANGE_APPROVAL_OPTIONS = [
  { value: 'pending', label: '待审批' },
  { value: 'approved', label: '已审批' },
  { value: 'rejected', label: '已驳回' },
];

export const CHANGE_EXECUTE_OPTIONS = [
  { value: 'pending', label: '待执行' },
  { value: 'success', label: '执行成功' },
  { value: 'failed', label: '执行失败' },
  { value: 'rolled_back', label: '已回滚' },
];

export function changeTypeLabel(value?: string | null): string {
  return CHANGE_TYPE_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export function riskLevelLabel(value?: number | null): string {
  return RISK_LEVEL_OPTIONS.find((option) => option.value === value)?.label || '-';
}

export function approvalStatusLabel(value?: string | null): string {
  return CHANGE_APPROVAL_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export function executeStatusLabel(value?: string | null): string {
  return CHANGE_EXECUTE_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export function approvalStatusColor(value?: string | null): string {
  if (value === 'approved') return 'green';
  if (value === 'rejected') return 'red';
  return 'orange';
}

export function executeStatusColor(value?: string | null): string {
  if (value === 'success') return 'green';
  if (value === 'failed') return 'red';
  if (value === 'rolled_back') return 'default';
  return 'blue';
}

export interface TechChangeCreate {
  assetId: number;
  environment: string;
  changeType: string;
  toVersion: string;
  fromVersion?: string;
  riskLevel: number;
  rollbackPlan?: string;
  reason?: string;
}

export function fetchChanges(params: Record<string, unknown> = {}): Promise<TechChangePage> {
  return techRequest<TechChangePage>('/changes', { params });
}

export function createChange(
  payload: TechChangeCreate,
): Promise<{ change: TechChange; impact: TechChangeImpact; note: string }> {
  return techRequest('/changes', { method: 'POST', data: payload });
}

export function approveChange(
  changeNo: string,
): Promise<{ change: TechChange; itop: { success: boolean; reason?: string; ticketId?: string }; note: string }> {
  return techRequest(`/changes/${encodeURIComponent(changeNo)}/approve`, { method: 'POST' });
}

export function executeChange(
  changeNo: string,
): Promise<{ change: TechChange; note: string }> {
  return techRequest(`/changes/${encodeURIComponent(changeNo)}/execute`, { method: 'POST' });
}
