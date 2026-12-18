/**
 * S6 数据地图与权限服务
 */
import { dgRequest } from './client';
import type { MetadataTag, PageResult } from './types';

export interface MapAsset {
  id: number;
  entityType: string;
  externalId?: string;
  itopClass?: string | null;
  assetCode?: string | null;
  assetName?: string | null;
  managementIp?: string | null;
  datacenterCode?: string | null;
  cabinetCode?: string | null;
  status?: string | null;
  owner?: string | null;
  qualityStatus: string;
  lastSyncTime?: string | null;
  tags?: MetadataTag[];
}

export interface MapSearchQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  entityType?: string;
  datacenterCode?: string;
  qualityStatus?: string;
  tagId?: number;
}

export interface MapSearchResult extends PageResult<MapAsset> {
  scoped: boolean;
}

export interface MapQualitySummary {
  resultId: number;
  batchId: string;
  score: number;
  totalCount: number;
  passCount: number;
  failCount: number;
  startTime: string;
  assetIssues: Array<Record<string, unknown>>;
}

export interface MapDetail {
  asset: MapAsset;
  tags: MetadataTag[];
  metadata: Array<{
    id: number;
    entityCode: string;
    entityName: string;
    itopClass?: string | null;
    owner?: string | null;
    qualityScore?: number | null;
    lastSyncTime?: string | null;
  }>;
  quality: MapQualitySummary | null;
  lineage: {
    nodeType: string;
    nodeId: string;
    upstreamCount: number;
    downstreamCount: number;
  };
}

export interface SysRole {
  id: number;
  roleCode: string;
  roleName: string;
  permissions: string[];
  createTime?: string;
  updateTime?: string;
}

export interface SysPermission {
  id: number;
  permCode: string;
  permName: string;
}

export interface UserScope {
  id: number;
  username: string;
  scopeType: string;
  scopeValue: string;
  createTime?: string;
}

export interface PermissionMatrixRow {
  permCode: string;
  permName: string;
  roles: string[];
}

export interface ScopeCoverageRow {
  id: number;
  username: string;
  scopeType: string;
  scopeValue: string;
  createTime?: string;
  cabinets: number;
  servers: number;
  networks: number;
  total: number;
}

export interface PermissionOverview {
  roleCount: number;
  permissionCount: number;
  assignmentCount: number;
  scopeCount: number;
  userCount: number;
  byScopeType: Record<string, number>;
  roles: { id: number; roleCode: string; roleName: string }[];
  permissionMatrix: PermissionMatrixRow[];
  scopeCoverage: ScopeCoverageRow[];
  unknownRoles: string[];
  /** 无法归因到任何机房的设备数（无 datacenter_code 且无有效 cabinet_code） */
  unboundDevices: number;
}

export function searchMap(params: MapSearchQuery = {}) {
  return dgRequest<MapSearchResult>('/map/search', { params });
}

export function getMapDetail(id: number) {
  return dgRequest<MapDetail>(`/map/${id}`);
}

export function getRoles() {
  return dgRequest<SysRole[]>('/roles');
}

export function getPermissions() {
  return dgRequest<SysPermission[]>('/permissions');
}

export function getPermissionOverview() {
  return dgRequest<PermissionOverview>('/permissions/overview');
}

export function updateRolePermissions(id: number, permCodes: string[]) {
  return dgRequest<SysRole>(`/roles/${id}/permissions`, {
    method: 'PUT',
    data: { permCodes },
  });
}

export function getMyPermissions() {
  return dgRequest<{ operator: string; role: string; permissions: string[] }>(
    '/me/permissions',
  );
}

export function getUserScopes(params: { username?: string } = {}) {
  return dgRequest<UserScope[]>('/user-scopes', { params });
}

export function createUserScope(data: {
  username: string;
  scopeType?: string;
  scopeValue: string;
}) {
  return dgRequest<UserScope>('/user-scopes', { method: 'POST', data });
}

export function deleteUserScope(id: number) {
  return dgRequest<{ id: number }>(`/user-scopes/${id}`, { method: 'DELETE' });
}
