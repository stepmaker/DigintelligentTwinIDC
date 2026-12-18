/**
 * 算力运维服务（算力节点 / 虚机与容器 / 配额）
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface ComputeOverProvision {
  ratio: number;
  vmCpuTotal: number;
  physicalCores: number;
}

export interface ComputeNode {
  id: number;
  assetId: string;
  assetName: string | null;
  nodeType: string | null;
  cpuCores: number | null;
  cpuUsage: number | null;
  memoryTotalGb: number | null;
  memoryUsage: number | null;
  diskTotalGb: number | null;
  diskUsage: number | null;
  gpuCount: number | null;
  status: string | null;
  collectTime: string | null;
  overProvision: ComputeOverProvision | null;
}

export interface ComputeVm {
  id: number;
  vmUuid: string;
  vmName: string | null;
  hostAssetId: string | null;
  hostAssetName: string | null;
  vmType: string | null;
  cpuCores: number | null;
  memoryGb: number | null;
  cpuUsage: number | null;
  status: string | null;
  collectTime: string | null;
}

export interface ComputeQuota {
  id: number;
  assetId: string;
  assetName: string | null;
  quotaCode: string;
  quotaValue: number | null;
  usedValue: number | null;
  unit: string | null;
  usageRate: number | null;
  collectTime: string | null;
}

export interface ComputeNodePage extends OpsPage<ComputeNode> {
  overProvisionCount: number;
}

export function getComputeNodes(params: {
  page?: number;
  pageSize?: number;
  nodeType?: string;
  status?: string;
  keyword?: string;
}): Promise<ComputeNodePage> {
  return opsRequest<ComputeNodePage>('/compute/nodes', { params });
}

export function getComputeVms(params: {
  page?: number;
  pageSize?: number;
  vmType?: string;
  status?: string;
  hostAssetId?: string;
  keyword?: string;
}): Promise<OpsPage<ComputeVm>> {
  return opsRequest<OpsPage<ComputeVm>>('/compute/vms', { params });
}

export function getComputeQuotas(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  quotaCode?: string;
}): Promise<OpsPage<ComputeQuota>> {
  return opsRequest<OpsPage<ComputeQuota>>('/compute/quotas', { params });
}

// ==================== 配额管理 / 算力视图（P2） ====================

export interface ComputeOverview {
  nodes: {
    total: number;
    cores: number;
    gpus: number;
    memoryTotalGb: number | null;
    diskTotalGb: number | null;
    avgCpuUsage: number | null;
    avgMemoryUsage: number | null;
    avgDiskUsage: number | null;
    highLoadCount: number;
  };
  vms: {
    total: number;
    running: number;
    byType: Array<{ vmType: string | null; count: number }>;
  };
  quotas: {
    total: number;
    overQuotaCount: number;
    topUsage: ComputeQuota[];
  };
}

export function saveComputeQuota(data: {
  assetId: string;
  quotaCode: string;
  quotaValue?: number;
  usedValue?: number;
  unit?: string;
}): Promise<ComputeQuota> {
  return opsRequest<ComputeQuota>('/compute/quotas', { method: 'POST', data });
}

export function updateComputeQuota(
  id: number,
  data: { quotaValue?: number; usedValue?: number; unit?: string },
): Promise<ComputeQuota> {
  return opsRequest<ComputeQuota>(`/compute/quotas/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteComputeQuota(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/compute/quotas/${id}`, {
    method: 'DELETE',
  });
}

export function getComputeOverview(): Promise<ComputeOverview> {
  return opsRequest<ComputeOverview>('/compute/overview');
}

// ==================== 配额审批流（P2 补齐） ====================

export interface ComputeQuotaRequest {
  id: number;
  requestNo: string;
  assetId: string;
  assetName: string | null;
  quotaCode: string;
  currentValue: number | null;
  requestedValue: number | null;
  unit: string | null;
  reason: string | null;
  applicant: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | string;
  approver: string | null;
  approveTime: string | null;
  approveComment: string | null;
  applyTime: string;
  createTime: string;
  updateTime: string;
}

export interface ComputeQuotaRequestPage extends OpsPage<ComputeQuotaRequest> {
  summary: {
    pendingCount: number;
    approvedCount: number;
    rejectedCount: number;
  };
}

export function getComputeQuotaRequests(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  assetId?: string;
  quotaCode?: string;
  keyword?: string;
}): Promise<ComputeQuotaRequestPage> {
  return opsRequest<ComputeQuotaRequestPage>('/compute/quota-requests', {
    params,
  });
}

export function createComputeQuotaRequest(data: {
  assetId: string;
  quotaCode: string;
  requestedValue: number;
  unit?: string;
  reason?: string;
  applicant?: string;
}): Promise<ComputeQuotaRequest> {
  return opsRequest<ComputeQuotaRequest>('/compute/quota-requests', {
    method: 'POST',
    data,
  });
}

export function reviewComputeQuotaRequest(
  id: number,
  data: { action: 'approve' | 'reject'; comment?: string },
): Promise<ComputeQuotaRequest> {
  return opsRequest<ComputeQuotaRequest>(
    `/compute/quota-requests/${id}/review`,
    { method: 'POST', data },
  );
}
