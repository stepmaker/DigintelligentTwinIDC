/**
 * 元数据采集与注册服务（S2）
 */
import { dgDownload, dgRequest } from './client';
import type {
  CollectLog,
  CollectLogQuery,
  CollectRunResult,
  CollectTask,
  DataLevel,
  ImportErrorRow,
  ImportQuery,
  ImportTask,
  ImportTemplate,
  MetadataColumn,
  MetadataDetail,
  MetadataEntity,
  MetadataQuery,
  MetadataSource,
  MetadataTag,
  PageResult,
  PageQuery,
  SourceQuery,
  SourceTestResult,
  TagItem,
  TagQuery,
  TaskQuery,
} from './types';

export const SOURCE_TYPE_OPTIONS = [
  { label: 'iTop CMDB', value: 'itop' },
  { label: '本地数据源', value: 'local' },
];

export const COLLECT_MODE_OPTIONS = [
  { label: '增量采集', value: 'incremental' },
  { label: '全量采集', value: 'full' },
];

export const COLLECT_CLASS_OPTIONS = [
  { label: '机柜 Rack', value: 'Rack' },
  { label: '服务器 Server', value: 'Server' },
  { label: '网络设备 NetworkDevice', value: 'NetworkDevice' },
];

/** §8.8 分类分级选项：L1 公开 / L2 内部 / L3 敏感 / L4 核心 */
export const DATA_LEVEL_OPTIONS = [
  { label: 'L1 公开', value: 'L1' },
  { label: 'L2 内部', value: 'L2' },
  { label: 'L3 敏感', value: 'L3' },
  { label: 'L4 核心', value: 'L4' },
];

export const TAG_COLOR_OPTIONS = [
  { label: '红色', value: 'red' },
  { label: '橙色', value: 'orange' },
  { label: '金色', value: 'gold' },
  { label: '绿色', value: 'green' },
  { label: '蓝色', value: 'blue' },
  { label: '紫色', value: 'purple' },
  { label: '火山', value: 'volcano' },
];

// ==================== 数据源 ====================
export function getSources(params: SourceQuery = {}) {
  return dgRequest<PageResult<MetadataSource>>('/sources', { params });
}

export function createSource(data: Partial<MetadataSource>) {
  return dgRequest<MetadataSource>('/sources', { method: 'POST', data });
}

export function updateSource(id: number, data: Partial<MetadataSource>) {
  return dgRequest<MetadataSource>(`/sources/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteSource(id: number) {
  return dgRequest<{ id: number }>(`/sources/${id}`, { method: 'DELETE' });
}

export function testSource(id: number) {
  return dgRequest<SourceTestResult>(`/sources/${id}/test`, { method: 'POST' });
}

// ==================== 采集任务 ====================
export function getCollectTasks(params: TaskQuery = {}) {
  return dgRequest<PageResult<CollectTask>>('/collect-tasks', { params });
}

export function createCollectTask(data: Partial<CollectTask>) {
  return dgRequest<CollectTask>('/collect-tasks', { method: 'POST', data });
}

export function updateCollectTask(id: number, data: Partial<CollectTask>) {
  return dgRequest<CollectTask>(`/collect-tasks/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteCollectTask(id: number) {
  return dgRequest<{ id: number }>(`/collect-tasks/${id}`, {
    method: 'DELETE',
  });
}

export function toggleCollectTask(id: number, status: number) {
  return dgRequest<CollectTask>(`/collect-tasks/${id}/toggle`, {
    method: 'POST',
    data: { status },
  });
}

export function runCollectTask(id: number) {
  return dgRequest<CollectRunResult>(`/collect-tasks/${id}/run`, {
    method: 'POST',
  });
}

export function getCollectLogs(params: CollectLogQuery) {
  return dgRequest<PageResult<CollectLog>>('/collect-logs', { params });
}

// ==================== 元数据注册 ====================
export function getMetadataList(params: MetadataQuery = {}) {
  return dgRequest<PageResult<MetadataEntity>>('/metadata', { params });
}

export function getMetadataDetail(id: number) {
  return dgRequest<MetadataDetail>(`/metadata/${id}`);
}

export function registerMetadata(data: {
  sourceId: number;
  entityCode: string;
  entityName: string;
  itopClass?: string;
  owner?: string;
  dataLevel?: DataLevel;
  columns?: Array<Partial<MetadataColumn>>;
}) {
  return dgRequest<MetadataEntity>('/metadata', { method: 'POST', data });
}

export function updateMetadata(
  id: number,
  data: Partial<
    Pick<
      MetadataEntity,
      'entityName' | 'entityCode' | 'itopClass' | 'owner' | 'dataLevel' | 'qualityScore'
    >
  >,
) {
  return dgRequest<MetadataEntity>(`/metadata/${id}`, { method: 'PUT', data });
}

export function deleteMetadata(id: number) {
  return dgRequest<{ id: number }>(`/metadata/${id}`, { method: 'DELETE' });
}

// ==================== 标签 ====================
export function getTags(params: TagQuery = {}) {
  return dgRequest<PageResult<TagItem>>('/tags', { params });
}

export function createTag(data: Partial<TagItem>) {
  return dgRequest<TagItem>('/tags', { method: 'POST', data });
}

export function updateTag(id: number, data: Partial<TagItem>) {
  return dgRequest<TagItem>(`/tags/${id}`, { method: 'PUT', data });
}

export function deleteTag(id: number) {
  return dgRequest<{ id: number }>(`/tags/${id}`, { method: 'DELETE' });
}

export function bindMetadataTags(metadataId: number, tagIds: number[]) {
  return dgRequest<{ metadataId: number; tags: MetadataTag[] }>(
    `/metadata/${metadataId}/tags`,
    { method: 'POST', data: { tagIds } },
  );
}

export function unbindMetadataTag(metadataId: number, tagId: number) {
  return dgRequest<{ metadataId: number; tags: MetadataTag[] }>(
    `/metadata/${metadataId}/tags/${tagId}`,
    { method: 'DELETE' },
  );
}

export function batchTagMetadata(tagId: number, metadataIds: number[]) {
  return dgRequest<{ tagId: number; bound: number; tag: TagItem }>(
    '/tags/batch',
    { method: 'POST', data: { tagId, metadataIds } },
  );
}

export function batchUnbindTag(tagId: number, metadataIds: number[]) {
  return dgRequest<{ tagId: number; unbound: number; tag: TagItem }>(
    '/tags/batch-unbind',
    { method: 'POST', data: { tagId, metadataIds } },
  );
}

// ==================== 外部导入 ====================
export const IMPORT_ENTITY_OPTIONS = [
  { label: '机房 Datacenter', value: 'datacenter' },
  { label: '机柜 Cabinet', value: 'cabinet' },
  { label: '服务器 Server', value: 'server' },
  { label: '网络设备 NetworkDevice', value: 'network_device' },
];

export const IMPORT_MODE_OPTIONS = [
  { label: '覆盖更新 upsert', value: 'upsert' },
  { label: '仅新增 insert_only', value: 'insert_only' },
];

export function getImportTemplates() {
  return dgRequest<{ list: ImportTemplate[] }>('/import-templates');
}

export function downloadImportTemplate(entityCode: string) {
  return dgDownload(`/import-templates/${entityCode}/download`);
}

export function uploadImport(params: {
  entityCode: string;
  importMode: string;
  fileName: string;
  content: string;
  force?: boolean;
  sourceId?: number;
}) {
  return dgRequest<ImportTask>('/imports', {
    method: 'POST',
    params: {
      entityCode: params.entityCode,
      importMode: params.importMode,
      fileName: params.fileName,
      force: params.force ? 'true' : undefined,
      sourceId: params.sourceId,
    },
    data: params.content,
    headers: { 'Content-Type': 'text/csv; charset=utf-8' },
  });
}

export function getImports(params: ImportQuery = {}) {
  return dgRequest<PageResult<ImportTask>>('/imports', { params });
}

export function getImportDetail(id: number) {
  return dgRequest<ImportTask>(`/imports/${id}`);
}

export function getImportErrors(id: number, params: PageQuery = {}) {
  return dgRequest<PageResult<ImportErrorRow>>(`/imports/${id}/errors`, { params });
}

export function runImportTask(id: number) {
  return dgRequest<ImportTask>(`/imports/${id}/run`, { method: 'POST' });
}

export function downloadImportErrorReport(id: number) {
  return dgDownload(`/imports/${id}/error-report`);
}
