/**
 * S5 数据采集后处理：清洗 / 质量 / 血缘前端服务
 */
import { dgRequest } from './client';
import type { PageResult } from './types';

export type ProcessingEntity = 'datacenter' | 'cabinet' | 'device' | 'server' | 'network_device';

export const PROCESSING_ENTITY_OPTIONS: Array<{ label: string; value: ProcessingEntity }> = [
  { label: '机房', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '全部设备', value: 'device' },
  { label: '服务器', value: 'server' },
  { label: '网络设备', value: 'network_device' },
];

export const ASSET_FIELD_OPTIONS = [
  { label: '资产编码', value: 'asset_code' },
  { label: '资产名称', value: 'asset_name' },
  { label: '序列号', value: 'serial_number' },
  { label: '管理 IP', value: 'management_ip' },
  { label: '所属机房编码', value: 'datacenter_code' },
  { label: '所属机柜编码', value: 'cabinet_code' },
  { label: '状态', value: 'status' },
  { label: '负责人', value: 'owner' },
];

/** 各实体可清洗字段，与后端 ENTITY_CLEAN_FIELDS 保持一致 */
export const ENTITY_FIELD_OPTIONS: Record<string, Array<{ label: string; value: string }>> = {
  datacenter: ASSET_FIELD_OPTIONS.filter((item) =>
    ['asset_code', 'asset_name', 'status', 'owner'].includes(item.value),
  ),
  cabinet: ASSET_FIELD_OPTIONS.filter(
    (item) => !['serial_number', 'management_ip', 'cabinet_code'].includes(item.value),
  ),
  device: ASSET_FIELD_OPTIONS,
  server: ASSET_FIELD_OPTIONS,
  network_device: ASSET_FIELD_OPTIONS,
};

// ==================== 数据清洗 ====================

export interface CleanJob {
  id: number;
  jobCode: string;
  jobName: string;
  entityCode: ProcessingEntity;
  status: number;
  intervalMin: number;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  lastStatus?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface CleanRule {
  id: number;
  jobId: number;
  ruleType: string;
  targetField: string;
  paramsJson?: Record<string, any> | null;
  sortNo: number;
  status: number;
  createTime?: string;
  updateTime?: string;
}

export interface CleanFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface CleanAssetChange {
  assetId: number;
  assetCode: string;
  assetName: string;
  changes: CleanFieldChange[];
}

export interface CleanRunResult {
  resultId?: number;
  jobId?: number;
  batchId: string;
  entityCode?: ProcessingEntity;
  total: number;
  matchedCount?: number;
  changed: number;
  changeCount?: number;
  changes: CleanAssetChange[];
  message: string;
  costMs: number;
  dryRun: boolean;
  status?: string;
  operator?: string;
  startTime?: string;
  endTime?: string;
  createTime?: string;
}

export interface CleanJobQuery {
  page?: number;
  pageSize?: number;
  entityCode?: string;
  status?: number;
  keyword?: string;
}

export interface CleanResultQuery {
  page?: number;
  pageSize?: number;
  jobId?: number;
}

export function getCleanJobs(params: CleanJobQuery = {}) {
  return dgRequest<PageResult<CleanJob>>('/clean-jobs', { params });
}

export function createCleanJob(data: Partial<CleanJob>) {
  return dgRequest<CleanJob>('/clean-jobs', { method: 'POST', data });
}

export function updateCleanJob(id: number, data: Partial<CleanJob>) {
  return dgRequest<CleanJob>(`/clean-jobs/${id}`, { method: 'PUT', data });
}

export function deleteCleanJob(id: number) {
  return dgRequest<{ id: number }>(`/clean-jobs/${id}`, { method: 'DELETE' });
}

export function getCleanRules(jobId: number) {
  return dgRequest<CleanRule[]>(`/clean-jobs/${jobId}/rules`);
}

export function createCleanRule(jobId: number, data: Partial<CleanRule>) {
  return dgRequest<CleanRule>(`/clean-jobs/${jobId}/rules`, { method: 'POST', data });
}

export function updateCleanRule(jobId: number, ruleId: number, data: Partial<CleanRule>) {
  return dgRequest<CleanRule>(`/clean-jobs/${jobId}/rules/${ruleId}`, { method: 'PUT', data });
}

export function deleteCleanRule(jobId: number, ruleId: number) {
  return dgRequest<{ id: number }>(`/clean-jobs/${jobId}/rules/${ruleId}`, { method: 'DELETE' });
}

export function runCleanJob(id: number) {
  return dgRequest<CleanRunResult>(`/clean-jobs/${id}/run`, { method: 'POST' });
}

export function dryRunCleanJob(id: number) {
  return dgRequest<CleanRunResult>(`/clean-jobs/${id}/dry-run`, { method: 'POST' });
}

export function getCleanResults(params: CleanResultQuery = {}) {
  return dgRequest<PageResult<CleanRunResult>>('/clean-results', { params });
}

export function getCleanResult(id: number) {
  return dgRequest<CleanRunResult>(`/clean-results/${id}`);
}

export function getCleanRuleConstants() {
  return dgRequest<{
    ruleTypes: string[];
    ruleExamples: Record<string, { description: string; params: Record<string, unknown> }>;
  }>('/clean-jobs/constants/rules');
}

// ==================== 数据质量 ====================

export interface QualityJob {
  id: number;
  jobCode: string;
  jobName: string;
  entityCode: ProcessingEntity;
  ruleIds: number[];
  status: number;
  intervalMin: number;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  lastStatus?: string | null;
  lastScore?: number | null;
  createTime?: string;
  updateTime?: string;
}

export interface QualityIssue {
  assetId: number;
  assetCode?: string | null;
  assetName?: string | null;
  ruleId: number;
  ruleCode: string;
  ruleName: string;
  ruleType: string;
  field: string;
  value: unknown;
  expected?: unknown;
  referenceValue?: unknown;
  suggestion?: string;
  message: string;
}

export interface QualityRuleResult {
  ruleId: number;
  ruleCode: string;
  ruleName: string;
  ruleType: string;
  weight: number;
  total: number;
  pass: number;
  fail: number;
  skipped: boolean;
  score: number;
}

export interface QualityRunResult {
  jobId?: number;
  batchId: string;
  score: number;
  total: number;
  passCount: number;
  failCount: number;
  changedStatusCount: number;
  issues: QualityIssue[];
  ruleResults: QualityRuleResult[];
  coveredRuleCount: number;
  skippedRuleCount: number;
  costMs: number;
  message?: string;
}

export interface QualityResult {
  id: number;
  jobId: number;
  jobCode?: string;
  jobName?: string;
  batchId: string;
  entityCode: string;
  totalCount: number;
  passCount: number;
  failCount: number;
  score: number;
  issueCount: number;
  issues: QualityIssue[];
  ruleResults?: QualityRuleResult[];
  startTime: string;
  endTime?: string | null;
  createTime: string;
}

export interface QualityJobQuery {
  page?: number;
  pageSize?: number;
  entityCode?: string;
  status?: number;
  keyword?: string;
}

export interface QualityResultQuery {
  page?: number;
  pageSize?: number;
  jobId?: number;
  entityCode?: string;
  startTime?: string;
  endTime?: string;
}

export function getQualityJobs(params: QualityJobQuery = {}) {
  return dgRequest<PageResult<QualityJob>>('/quality-jobs', { params });
}

export function createQualityJob(data: Partial<QualityJob>) {
  return dgRequest<QualityJob>('/quality-jobs', { method: 'POST', data });
}

export function updateQualityJob(id: number, data: Partial<QualityJob>) {
  return dgRequest<QualityJob>(`/quality-jobs/${id}`, { method: 'PUT', data });
}

export function deleteQualityJob(id: number) {
  return dgRequest<{ id: number }>(`/quality-jobs/${id}`, { method: 'DELETE' });
}

export function runQualityJob(id: number) {
  return dgRequest<QualityRunResult>(`/quality-jobs/${id}/run`, { method: 'POST' });
}

export function getQualityResults(params: QualityResultQuery = {}) {
  return dgRequest<PageResult<QualityResult>>('/quality-results', { params });
}

export function getQualityResult(id: number) {
  return dgRequest<QualityResult>(`/quality-results/${id}`);
}

// ==================== 数据血缘 ====================

export type LineageDirection = 'up' | 'down' | 'both';

export interface LineageNode {
  type: string;
  id: string;
  label?: string;
  layer?: number;
  direction?: 'center' | 'upstream' | 'downstream';
  details?: Record<string, unknown>;
}

export interface LineageEdge {
  from: { type: string; id: string };
  to: { type: string; id: string };
  jobType: string;
  batchId: string;
}

export interface LineageGraph {
  nodes: LineageNode[];
  edges: LineageEdge[];
  focus: { type: string; id: string };
  direction: LineageDirection;
  depth: number;
}

export interface LineageQuery {
  nodeType: string;
  nodeId: string | number;
  direction?: LineageDirection;
  depth?: number;
}

export interface LineageNodeOption {
  nodeType: string;
  nodeId: string;
  label: string;
  description?: string;
}

export function queryLineage(params: LineageQuery) {
  return dgRequest<LineageGraph>('/lineage', { params: params as unknown as Record<string, unknown> });
}

export function searchLineageNodes(params: { keyword?: string; nodeType?: string; limit?: number }) {
  return dgRequest<{ list: LineageNodeOption[] }>('/lineage/nodes', { params });
}

export interface LineageBatchTrace {
  batchId: string;
  jobTypes: string[];
  edgeCount: number;
  nodeCount: number;
  truncated: boolean;
  startTime: string | null;
  endTime: string | null;
  nodes: LineageNode[];
  edges: LineageEdge[];
}

export function getLineageBatch(batchId: string, limit = 500) {
  return dgRequest<LineageBatchTrace>('/lineage/batches', { params: { batchId, limit } });
}

export function getLineageConstants() {
  return dgRequest<{
    nodeTypes: string[];
    directions: Array<{ value: LineageDirection; label: string }>;
    depths: number[];
  }>('/lineage/constants');
}
