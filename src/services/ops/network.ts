/**
 * 网络运维服务（节点 / 端口 / 链路 / 配置备份 / LLDP 发现）
 *
 * 注意：与既有 /network/* 资产模块不同，本服务对应 /api/ops/v1/network/*。
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface NetworkNode {
  id: number;
  assetId: string;
  assetName: string | null;
  nodeType: string | null;
  managementIp: string | null;
  vendor: string | null;
  model: string | null;
  firmware: string | null;
  status: string | null;
  uptimeSec: number | null;
  collectTime: string | null;
}

export interface NetworkPort {
  id: number;
  assetId: string;
  assetName: string | null;
  ifIndex: number | null;
  portName: string | null;
  portType: string | null;
  adminStatus: string | null;
  operStatus: string | null;
  speedMbps: number | null;
  inOctets: number | null;
  outOctets: number | null;
  inErrors: number | null;
  outErrors: number | null;
  collectTime: string | null;
}

export interface NetworkLink {
  id: number;
  linkKey: string;
  aAssetId: string;
  bAssetId: string;
  aAssetName: string | null;
  bAssetName: string | null;
  aPort: string | null;
  bPort: string | null;
  linkType: string | null;
  bandwidthMbps: number | null;
  status: string | null;
  discoverTime: string | null;
}

export interface NetworkBackup {
  id: number;
  assetId: string;
  assetName: string | null;
  backupTime: string | null;
  version: string | null;
  contentMd5: string | null;
  filePath: string | null;
  sizeBytes: number | null;
  status: string | null;
  remark: string | null;
  createTime: string | null;
}

export interface NetworkNodePage extends OpsPage<NetworkNode> {
  downCount: number;
}

export interface NetworkDiscoverResult {
  discoveredCount: number;
  discovered: Array<{
    linkKey: string;
    aAssetId: string;
    bAssetId: string;
  }>;
}

export function getNetworkNodes(params: {
  page?: number;
  pageSize?: number;
  nodeType?: string;
  status?: string;
  keyword?: string;
}): Promise<NetworkNodePage> {
  return opsRequest<NetworkNodePage>('/network/nodes', { params });
}

export function getNetworkPorts(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  operStatus?: string;
  adminStatus?: string;
  keyword?: string;
}): Promise<OpsPage<NetworkPort>> {
  return opsRequest<OpsPage<NetworkPort>>('/network/ports', { params });
}

export function getNetworkLinks(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  linkType?: string;
  assetId?: string;
}): Promise<OpsPage<NetworkLink>> {
  return opsRequest<OpsPage<NetworkLink>>('/network/links', { params });
}

export function getNetworkBackups(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  status?: string;
}): Promise<OpsPage<NetworkBackup>> {
  return opsRequest<OpsPage<NetworkBackup>>('/network/backups', { params });
}

/** 触发 LLDP / 拓扑发现（需 ops:execute） */
export function discoverNetwork(): Promise<NetworkDiscoverResult> {
  return opsRequest<NetworkDiscoverResult>('/network/discover', {
    method: 'POST',
  });
}

// ==================== 配置变更审计（P2） ====================

export interface NetworkConfigChange {
  id: number;
  changeNo: string;
  assetId: string;
  assetName: string | null;
  backupId: number | null;
  versionFrom: string | null;
  versionTo: string | null;
  changeType: string;
  diffSummary: string | null;
  diffContent: string | null;
  changedBy: string | null;
  changeTime: string;
  riskLevel: 'info' | 'warning' | 'major' | string;
  status: 'recorded' | 'reviewed' | 'ignored' | string;
  reviewBy: string | null;
  reviewTime: string | null;
  createTime: string;
}

export interface NetworkConfigChangePage extends OpsPage<NetworkConfigChange> {
  summary: { unreviewedCount: number; highRiskCount: number };
}

export function getConfigChanges(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  status?: string;
  riskLevel?: string;
  from?: string;
  to?: string;
  keyword?: string;
}): Promise<NetworkConfigChangePage> {
  return opsRequest<NetworkConfigChangePage>('/network/config-changes', {
    params,
  });
}

export function createConfigChange(
  data: Partial<NetworkConfigChange> & { assetId: string },
): Promise<NetworkConfigChange> {
  return opsRequest<NetworkConfigChange>('/network/config-changes', {
    method: 'POST',
    data,
  });
}

export function reviewConfigChange(
  id: number,
  status: 'reviewed' | 'ignored',
): Promise<NetworkConfigChange> {
  return opsRequest<NetworkConfigChange>(
    `/network/config-changes/${id}/review`,
    { method: 'POST', data: { status } },
  );
}

/** 按备份版本与上一版本生成变更审计记录 */
export function auditBackup(backupId: number): Promise<NetworkConfigChange> {
  return opsRequest<NetworkConfigChange>(
    `/network/backups/${backupId}/audit`,
    { method: 'POST' },
  );
}
