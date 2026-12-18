/**
 * 技术资产台账服务（T1：资产 / 版本与制品 / 依赖拓扑 / CSV 导入）
 */
import { apiPath } from '../route-paths';
import { techAuthHeaders, techRequest } from './client';

export interface TechAsset {
  id: number;
  assetCode: string;
  assetName: string;
  category: string;
  subType?: string | null;
  providerType: string;
  licenseCode?: string | null;
  currentVersion?: string | null;
  criticality: number;
  lifecycleStatus: string;
  xinchuangFlag: number;
  riskLevel: number;
  owner?: string | null;
  department?: string | null;
  dgAssetId?: number | null;
  opsDeviceId?: number | null;
  description?: string | null;
  createBy?: string | null;
  createTime?: string | null;
  updateBy?: string | null;
  updateTime?: string | null;
}

export interface TechArtifact {
  id: number;
  assetVersionId: number;
  artifactType: string;
  uri: string;
  sha256: string;
  sizeBytes?: number | null;
  sbomChecksum?: string | null;
  signatureStatus: string;
  createBy?: string | null;
  createTime?: string | null;
}

export interface TechAssetVersion {
  id: number;
  assetId: number;
  version: string;
  releaseDate?: string | null;
  eolDate?: string | null;
  imageDigest?: string | null;
  artifactChecksum?: string | null;
  status: string;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  notes?: string | null;
  createBy?: string | null;
  createTime?: string | null;
  updateTime?: string | null;
  artifacts: TechArtifact[];
}

export interface TechAssetQuery {
  keyword?: string;
  category?: string;
  lifecycleStatus?: string;
  criticality?: number;
  providerType?: string;
  page?: number;
  pageSize?: number;
}

export interface TechAssetPage {
  list: TechAsset[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TechAssetAudit {
  id: number;
  operator?: string | null;
  roleCode?: string | null;
  action?: string | null;
  resource?: string | null;
  method?: string | null;
  path?: string | null;
  result?: string | null;
  errorCode?: string | null;
  costMs?: number | null;
  requestId?: string | null;
  createTime?: string | null;
}

export interface TechDependencySummary {
  nodeCount: number;
  edgeCount: number;
  upstreamCount: number;
  downstreamCount: number;
  maxLayer: number;
  orphanNodes: number;
  truncated: boolean;
}

export interface TechDependencyNode {
  id: string;
  nodeId?: string;
  label: string;
  assetId?: number;
  assetCode?: string;
  assetName?: string;
  version?: string;
  status?: string;
  releaseDate?: string | null;
  layer: number;
  directions: string[];
  mapped?: boolean;
}

export interface TechDependencyEdge {
  from: { type: string; id: string };
  to: { type: string; id: string };
  jobType: string;
  batchId?: string;
  direction?: string;
  layer?: number;
}

export interface TechDependencyGraph {
  anchor: {
    versionId: string;
    version: string;
    status: string;
    assetCode: string;
    assetName: string;
    assetId: number;
  } | null;
  direction: string;
  depth: number;
  nodes: TechDependencyNode[];
  edges: TechDependencyEdge[];
  layers: {
    upstream: TechDependencyNode[][];
    downstream: TechDependencyNode[][];
  };
  summary: TechDependencySummary;
  message?: string;
}

export interface TechAssetDetail {
  asset: TechAsset;
  versions: TechAssetVersion[];
  dependency: TechDependencySummary;
  audits: TechAssetAudit[];
}

export interface TechImportError {
  rowNo: number;
  field: string;
  errorCode: string;
  message: string;
}

export interface TechImportResult {
  fileName: string;
  total: number;
  inserted: number;
  failed: number;
  errors: TechImportError[];
  created: string[];
}

export interface TechArtifactPayload {
  artifactType: string;
  uri: string;
  sha256: string;
  sizeBytes?: number | null;
  sbomChecksum?: string | null;
  signatureStatus?: string;
}

export interface TechVersionPayload {
  version: string;
  releaseDate?: string | null;
  eolDate?: string | null;
  imageDigest?: string | null;
  artifactChecksum?: string | null;
  notes?: string | null;
  artifacts?: TechArtifactPayload[];
}

export const ASSET_CATEGORY_OPTIONS = [
  { value: 'infra', label: '基础设施类' },
  { value: 'software', label: '基础软件类' },
  { value: 'platform', label: '平台组件类' },
  { value: 'self_dev', label: '自研资产' },
  { value: 'delivery', label: '交付资产' },
];

export const ASSET_PROVIDER_OPTIONS = [
  { value: 'open_source', label: '开源' },
  { value: 'commercial', label: '商业' },
  { value: 'self_dev', label: '自研' },
];

export const ASSET_CRITICALITY_OPTIONS = [
  { value: 1, label: '核心' },
  { value: 2, label: '重要' },
  { value: 3, label: '一般' },
];

export const ASSET_STATUS_OPTIONS = [
  { value: 'draft', label: '草稿' },
  { value: 'approved', label: '已批准' },
  { value: 'in_use', label: '在用' },
  { value: 'deprecated', label: '已弃用' },
  { value: 'retired', label: '已退役' },
];

export const VERSION_STATUS_OPTIONS = [
  { value: 'draft', label: '草稿' },
  { value: 'verified', label: '已校验' },
  { value: 'baseline', label: '基线' },
  { value: 'deprecated', label: '已弃用' },
];

export const ARTIFACT_TYPE_OPTIONS = [
  { value: 'image', label: '镜像' },
  { value: 'helm', label: 'Helm' },
  { value: 'sdk', label: 'SDK' },
  { value: 'package', label: '安装包' },
  { value: 'config', label: '配置' },
  { value: 'doc', label: '文档' },
];

export const SIGNATURE_STATUS_OPTIONS = [
  { value: 'unsigned', label: '未签名' },
  { value: 'signed', label: '已签名' },
  { value: 'verified', label: '已验证' },
];

export function categoryLabel(value?: string | null): string {
  return ASSET_CATEGORY_OPTIONS.find((item) => item.value === value)?.label || value || '-';
}

export function providerLabel(value?: string | null): string {
  return (
    ASSET_PROVIDER_OPTIONS.find((item) => item.value === value)?.label || value || '-'
  );
}

export function criticalityLabel(value?: number | null): string {
  return (
    ASSET_CRITICALITY_OPTIONS.find((item) => item.value === value)?.label || '-'
  );
}

export function statusLabel(value?: string | null): string {
  return ASSET_STATUS_OPTIONS.find((item) => item.value === value)?.label || value || '-';
}

export function versionStatusLabel(value?: string | null): string {
  return (
    VERSION_STATUS_OPTIONS.find((item) => item.value === value)?.label || value || '-'
  );
}

export async function fetchTechAssets(
  params: TechAssetQuery = {},
): Promise<TechAssetPage> {
  return techRequest<TechAssetPage>('/assets', { params });
}

export async function fetchTechAsset(assetCode: string): Promise<TechAssetDetail> {
  return techRequest<TechAssetDetail>(`/assets/${encodeURIComponent(assetCode)}`);
}

export async function createTechAsset(payload: Partial<TechAsset>): Promise<TechAsset> {
  const data = await techRequest<{ asset: TechAsset }>('/assets', {
    method: 'POST',
    data: payload,
  });
  return data.asset;
}

export async function updateTechAsset(
  assetCode: string,
  payload: Partial<TechAsset>,
): Promise<TechAsset> {
  const data = await techRequest<{ asset: TechAsset }>(
    `/assets/${encodeURIComponent(assetCode)}`,
    { method: 'PUT', data: payload },
  );
  return data.asset;
}

export async function changeTechAssetStatus(
  assetCode: string,
  lifecycleStatus: string,
  reason?: string,
): Promise<TechAsset> {
  const data = await techRequest<{ asset: TechAsset }>(
    `/assets/${encodeURIComponent(assetCode)}/status`,
    { method: 'POST', data: { lifecycleStatus, reason } },
  );
  return data.asset;
}

export async function fetchTechVersions(
  assetCode: string,
): Promise<TechAssetVersion[]> {
  const data = await techRequest<{ list: TechAssetVersion[] }>(
    `/assets/${encodeURIComponent(assetCode)}/versions`,
  );
  return data.list;
}

export async function createTechVersion(
  assetCode: string,
  payload: TechVersionPayload,
): Promise<TechAssetVersion> {
  const data = await techRequest<{ version: TechAssetVersion }>(
    `/assets/${encodeURIComponent(assetCode)}/versions`,
    { method: 'POST', data: payload },
  );
  return data.version;
}

export async function verifyTechVersion(
  versionId: number,
  payload: { status?: string; notes?: string } = {},
): Promise<TechAssetVersion> {
  const data = await techRequest<{ version: TechAssetVersion }>(
    `/versions/${versionId}/verify`,
    { method: 'POST', data: payload },
  );
  return data.version;
}

export async function fetchTechDependencies(
  assetCode: string,
  params: { versionId?: string; version?: string; direction?: string; depth?: number } = {},
): Promise<TechDependencyGraph> {
  return techRequest<TechDependencyGraph>(
    `/assets/${encodeURIComponent(assetCode)}/dependencies`,
    { params },
  );
}

export async function reportTechDependencies(
  assetCode: string,
  payload: { upstreamVersionId?: number; downstreamVersionIds: number[] },
): Promise<{ batchId: string; edgeCount: number; written: number; skipped: number }> {
  return techRequest(`/assets/${encodeURIComponent(assetCode)}/dependencies/report`, {
    method: 'POST',
    data: payload,
  });
}

export async function importTechAssets(
  content: string,
  fileName: string,
): Promise<TechImportResult> {
  return techRequest<TechImportResult>('/assets/import', {
    method: 'POST',
    data: { content, fileName },
  });
}

/** 模板下载：直接走静态资源接口，保持身份头一致 */
export async function downloadTechAssetTemplate(): Promise<Blob> {
  const response = await fetch(apiPath('tech', '/assets/import/template'), {
    headers: { ...techAuthHeaders(), Accept: 'text/csv' },
  });
  if (!response.ok) {
    throw new Error(`模板下载失败（HTTP ${response.status}）`);
  }
  return response.blob();
}
