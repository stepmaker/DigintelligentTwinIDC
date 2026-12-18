/**
 * §4.2.1 治理体系化前端服务
 *
 * 覆盖：数据资产目录、数据服务目录（SLA / 调用度量）、数据分类分级、
 *       生命周期归档、质量责任人（六性）与月度整改。
 */
import { dgRequest } from './client';
import type { PageResult } from './types';

export interface SystematizationQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  startTime?: string;
  endTime?: string;
}

// ==================== 数据资产目录 ====================

export interface DataAsset {
  id: number;
  assetCode: string;
  assetName: string;
  entityCode?: string | null;
  dataDomain?: string | null;
  owner: string;
  ownerDept?: string | null;
  sourceSystem?: string | null;
  dataLevel: 'L1' | 'L2' | 'L3' | 'L4' | string;
  shareType: 'public' | 'internal' | 'restricted' | 'forbidden' | string;
  valueMethod?: string | null;
  valueAmount?: number | null;
  valueUnit?: string | null;
  updateFrequency?: string | null;
  volumeRows?: number | null;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface DataAssetQuery extends SystematizationQuery {
  dataLevel?: string;
  entityCode?: string;
  owner?: string;
  shareType?: string;
  status?: number;
}

export function getDataAssets(params: DataAssetQuery = {}) {
  return dgRequest<PageResult<DataAsset>>('/data-assets', { params });
}

export function createDataAsset(data: Partial<DataAsset>) {
  return dgRequest<DataAsset>('/data-assets', { method: 'POST', data });
}

export function updateDataAsset(id: number, data: Partial<DataAsset>) {
  return dgRequest<DataAsset>(`/data-assets/${id}`, { method: 'PUT', data });
}

export function deleteDataAsset(id: number) {
  return dgRequest<{ id: number }>(`/data-assets/${id}`, { method: 'DELETE' });
}

// ==================== 数据服务目录 ====================

export interface ServiceCatalog {
  id: number;
  serviceCode: string;
  serviceName: string;
  serviceType: 'api' | 'query' | 'file' | 'subscription' | string;
  assetId?: number | null;
  assetCode?: string | null;
  provider: string;
  consumerScope?: string | null;
  description?: string | null;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface ServiceCatalogQuery extends SystematizationQuery {
  serviceType?: string;
  assetId?: number;
  status?: number;
}

export function getServices(params: ServiceCatalogQuery = {}) {
  return dgRequest<PageResult<ServiceCatalog>>('/service-catalog', { params });
}

export function createService(data: Partial<ServiceCatalog>) {
  return dgRequest<ServiceCatalog>('/service-catalog', { method: 'POST', data });
}

export function updateService(id: number, data: Partial<ServiceCatalog>) {
  return dgRequest<ServiceCatalog>(`/service-catalog/${id}`, { method: 'PUT', data });
}

export function deleteService(id: number) {
  return dgRequest<{ id: number }>(`/service-catalog/${id}`, { method: 'DELETE' });
}

// ==================== 服务 SLA ====================

export interface ServiceSla {
  id: number;
  serviceId: number;
  availabilityTarget?: number | null;
  responseMs?: number | null;
  errorRateTarget?: number | null;
  supportWindow?: string | null;
  throttleQps?: number | null;
  throttleBurst?: number | null;
  degradeStrategy?: string | null;
  degradeThreshold?: string | null;
  drLevel?: string | null;
  drStrategy?: string | null;
  status: number;
  remark?: string | null;
}

export function getServiceSlas(params: { serviceId?: number; status?: number } = {}) {
  return dgRequest<PageResult<ServiceSla>>('/service-slas', { params });
}

export function createServiceSla(data: Partial<ServiceSla>) {
  return dgRequest<ServiceSla>('/service-slas', { method: 'POST', data });
}

export function updateServiceSla(id: number, data: Partial<ServiceSla>) {
  return dgRequest<ServiceSla>(`/service-slas/${id}`, { method: 'PUT', data });
}

export function deleteServiceSla(id: number) {
  return dgRequest<{ id: number }>(`/service-slas/${id}`, { method: 'DELETE' });
}

// ==================== 服务调用度量 ====================

export interface ServiceMetric {
  id: number;
  serviceId: number;
  serviceCode?: string | null;
  serviceName?: string | null;
  statDate: string;
  callCount: number;
  successCount: number;
  failCount: number;
  avgLatencyMs?: number | null;
  p95LatencyMs?: number | null;
  throttledCount: number;
  degradeCount: number;
  createTime?: string;
}

export interface ServiceMetricQuery {
  page?: number;
  pageSize?: number;
  serviceId?: number;
  startDate?: string;
  endDate?: string;
}

export function getServiceMetrics(params: ServiceMetricQuery = {}) {
  return dgRequest<PageResult<ServiceMetric>>('/service-metrics', { params });
}

export function upsertServiceMetric(data: Partial<ServiceMetric>) {
  return dgRequest<ServiceMetric>('/service-metrics', { method: 'POST', data });
}

// ==================== 数据分类分级 ====================

export interface DataClass {
  id: number;
  classCode: string;
  targetType: 'entity' | 'field' | 'service' | string;
  entityCode?: string | null;
  fieldCode?: string | null;
  dataLevel: 'L1' | 'L2' | 'L3' | 'L4' | string;
  category?: string | null;
  sensitiveFlag: number;
  maskPolicy: 'none' | 'mask' | 'hash' | 'tokenize' | 'encrypt' | string;
  monitorEnabled: number;
  riskLevel?: string | null;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface DataClassQuery extends SystematizationQuery {
  dataLevel?: string;
  targetType?: string;
  entityCode?: string;
  maskPolicy?: string;
}

export function getDataClasses(params: DataClassQuery = {}) {
  return dgRequest<PageResult<DataClass>>('/data-classes', { params });
}

export function createDataClass(data: Partial<DataClass>) {
  return dgRequest<DataClass>('/data-classes', { method: 'POST', data });
}

export function updateDataClass(id: number, data: Partial<DataClass>) {
  return dgRequest<DataClass>(`/data-classes/${id}`, { method: 'PUT', data });
}

export function deleteDataClass(id: number) {
  return dgRequest<{ id: number }>(`/data-classes/${id}`, { method: 'DELETE' });
}

// ==================== 生命周期归档 ====================

export type LifecycleStage =
  | 'transfer'
  | 'maintain'
  | 'retire'
  | 'archive'
  | 'restore'
  | 'sample_check';

export interface LifecycleArchive {
  id: number;
  archiveNo: string;
  entityType: string;
  assetId?: number | null;
  assetCode?: string | null;
  assetName?: string | null;
  stage: LifecycleStage | string;
  action: string;
  auditIndex?: string | null;
  snapshot?: unknown;
  archiveReason?: string | null;
  operator?: string | null;
  operateTime?: string | null;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface LifecycleQuery extends SystematizationQuery {
  stage?: string;
  entityType?: string;
  assetCode?: string;
  status?: number;
}

export function getLifecycleArchives(params: LifecycleQuery = {}) {
  return dgRequest<PageResult<LifecycleArchive>>('/lifecycle-archives', { params });
}

export function createLifecycleArchive(data: Partial<LifecycleArchive>) {
  return dgRequest<LifecycleArchive>('/lifecycle-archives', { method: 'POST', data });
}

export function updateLifecycleArchive(id: number, data: Partial<LifecycleArchive>) {
  return dgRequest<LifecycleArchive>(`/lifecycle-archives/${id}`, { method: 'PUT', data });
}

export function deleteLifecycleArchive(id: number) {
  return dgRequest<{ id: number }>(`/lifecycle-archives/${id}`, { method: 'DELETE' });
}

// ==================== 质量责任人（六性） ====================

export type QualityDimension =
  | 'completeness'
  | 'uniqueness'
  | 'accuracy'
  | 'consistency'
  | 'normative'
  | 'timeliness'
  | 'accessibility';

export interface QualityOwner {
  id: number;
  entityCode: string;
  dimension: QualityDimension | string;
  owner: string;
  backupOwner?: string | null;
  cycle: string;
  targetScore: number;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface QualityOwnerQuery extends SystematizationQuery {
  entityCode?: string;
  dimension?: string;
  owner?: string;
  status?: number;
}

export function getQualityOwners(params: QualityOwnerQuery = {}) {
  return dgRequest<PageResult<QualityOwner>>('/quality-owners', { params });
}

export function createQualityOwner(data: Partial<QualityOwner>) {
  return dgRequest<QualityOwner>('/quality-owners', { method: 'POST', data });
}

export function updateQualityOwner(id: number, data: Partial<QualityOwner>) {
  return dgRequest<QualityOwner>(`/quality-owners/${id}`, { method: 'PUT', data });
}

export function deleteQualityOwner(id: number) {
  return dgRequest<{ id: number }>(`/quality-owners/${id}`, { method: 'DELETE' });
}

export interface QualityRemediation {
  id: number;
  ownerId?: number | null;
  entityCode: string;
  dimension: string;
  period: string;
  issueCount: number;
  fixedCount: number;
  remainingCount: number;
  scoreBefore?: number | null;
  scoreAfter?: number | null;
  actionPlan?: string | null;
  assignee?: string | null;
  dueDate?: string | null;
  finishTime?: string | null;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface RemediationQuery extends SystematizationQuery {
  ownerId?: number;
  entityCode?: string;
  dimension?: string;
  period?: string;
  status?: number;
}

export function getQualityRemediations(params: RemediationQuery = {}) {
  return dgRequest<PageResult<QualityRemediation>>('/quality-remediations', { params });
}

export function createQualityRemediation(data: Partial<QualityRemediation>) {
  return dgRequest<QualityRemediation>('/quality-remediations', { method: 'POST', data });
}

export function updateQualityRemediation(id: number, data: Partial<QualityRemediation>) {
  return dgRequest<QualityRemediation>(`/quality-remediations/${id}`, { method: 'PUT', data });
}

export function deleteQualityRemediation(id: number) {
  return dgRequest<{ id: number }>(`/quality-remediations/${id}`, { method: 'DELETE' });
}

// ==================== 治理首页概览 ====================

export interface SystematizationOverview {
  dataAsset: { total: number; byLevel: Record<string, number> };
  service: { total: number; online: number; withSla: number };
  dataClass: { total: number; byLevel: Record<string, number>; sensitive: number };
  lifecycle: { total: number; retired: number };
  qualityOwner: { total: number; byDimension: Record<string, number> };
  remediation: { total: number; open: number };
}

export function getSystematizationOverview() {
  return dgRequest<SystematizationOverview>('/systematization/overview');
}

export const DATA_LEVEL_OPTIONS = [
  { label: 'L1 公开', value: 'L1' },
  { label: 'L2 内部', value: 'L2' },
  { label: 'L3 敏感', value: 'L3' },
  { label: 'L4 核心', value: 'L4' },
];

export const SHARE_TYPE_OPTIONS = [
  { label: '公开共享', value: 'public' },
  { label: '内部共享', value: 'internal' },
  { label: '受限共享', value: 'restricted' },
  { label: '禁止共享', value: 'forbidden' },
];

export const MASK_POLICY_OPTIONS = [
  { label: '不脱敏', value: 'none' },
  { label: '掩码', value: 'mask' },
  { label: '哈希', value: 'hash' },
  { label: '令牌化', value: 'tokenize' },
  { label: '加密', value: 'encrypt' },
];

export const QUALITY_DIMENSION_OPTIONS = [
  { label: '完整性', value: 'completeness' },
  { label: '唯一性', value: 'uniqueness' },
  { label: '准确性', value: 'accuracy' },
  { label: '一致性', value: 'consistency' },
  { label: '规范性', value: 'normative' },
  { label: '时效性', value: 'timeliness' },
  { label: '可访问性', value: 'accessibility' },
];

export const LIFECYCLE_STAGE_OPTIONS = [
  { label: '传输', value: 'transfer' },
  { label: '维护', value: 'maintain' },
  { label: '退役', value: 'retire' },
  { label: '归档', value: 'archive' },
  { label: '归档恢复', value: 'restore' },
  { label: '抽检验证', value: 'sample_check' },
];
