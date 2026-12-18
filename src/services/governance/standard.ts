/**
 * 数据标准管理服务（S1）
 */
import { dgRequest } from './client';
import type {
  BusinessRule,
  CodeSpec,
  CodeSpecQuery,
  DataDict,
  DictItem,
  DictQuery,
  PageResult,
  ResolvedDict,
  RuleQuery,
  RuleTestResult,
  ValueRange,
  ValueRangeQuery,
} from './types';

export const DOMAIN_OPTIONS = [
  { label: '机房', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '设备', value: 'device' },
  { label: '网络', value: 'network' },
  { label: '电力', value: 'power' },
];

export const ENTITY_OPTIONS = [
  { label: '机房', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '全部设备', value: 'device' },
  { label: '服务器', value: 'server' },
  { label: '网络设备', value: 'network_device' },
  { label: '端口', value: 'port' },
  { label: 'IP 地址', value: 'ip' },
  { label: '连接', value: 'connection' },
  { label: '电力', value: 'power' },
];

export const RULE_TYPE_OPTIONS = [
  { label: '必填', value: 'required' },
  { label: '唯一', value: 'unique' },
  { label: '数值区间', value: 'range' },
  { label: '正则', value: 'regex' },
  { label: '值域', value: 'enum' },
  { label: '跨源一致', value: 'cross_source' },
  { label: '时效性', value: 'timeliness' },
  { label: '可访问性', value: 'accessibility' },
];

// ==================== 数据字典 ====================
export function getDicts(params: DictQuery) {
  return dgRequest<PageResult<DataDict>>('/standard/dicts', { params });
}

export function createDict(data: Partial<DataDict>) {
  return dgRequest<DataDict>('/standard/dicts', { method: 'POST', data });
}

export function updateDict(id: number, data: Partial<DataDict>) {
  return dgRequest<DataDict>(`/standard/dicts/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteDict(id: number) {
  return dgRequest<{ id: number }>(`/standard/dicts/${id}`, {
    method: 'DELETE',
  });
}

/** 按业务域 + 字典编码解析字典及启用项，供业务模块直接消费 */
export function resolveDict(domainCode: string, dictCode: string) {
  return dgRequest<ResolvedDict>('/standard/dicts/resolve', {
    params: { domainCode, dictCode },
  });
}

// ==================== 字典项 ====================
export function getDictItems(dictId: number, params: DictQuery = {}) {
  return dgRequest<PageResult<DictItem>>(`/standard/dicts/${dictId}/items`, {
    params,
  });
}

export function createDictItem(dictId: number, data: Partial<DictItem>) {
  return dgRequest<DictItem>(`/standard/dicts/${dictId}/items`, {
    method: 'POST',
    data,
  });
}

export function updateDictItem(id: number, data: Partial<DictItem>) {
  return dgRequest<DictItem>(`/standard/dict-items/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteDictItem(id: number) {
  return dgRequest<{ id: number }>(`/standard/dict-items/${id}`, {
    method: 'DELETE',
  });
}

// ==================== 编码规范 ====================
export function getCodeSpecs(params: CodeSpecQuery) {
  return dgRequest<PageResult<CodeSpec>>('/standard/code-specs', { params });
}

export function createCodeSpec(data: Partial<CodeSpec>) {
  return dgRequest<CodeSpec>('/standard/code-specs', {
    method: 'POST',
    data,
  });
}

export function updateCodeSpec(id: number, data: Partial<CodeSpec>) {
  return dgRequest<CodeSpec>(`/standard/code-specs/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteCodeSpec(id: number) {
  return dgRequest<{ id: number }>(`/standard/code-specs/${id}`, {
    method: 'DELETE',
  });
}

export function validateCodeValues(payload: {
  specCode?: string;
  regex?: string;
  value?: string;
  values?: string[];
}) {
  return dgRequest<{
    pattern: string;
    results: { value: string; valid: boolean }[];
  }>('/standard/code-specs/validate', {
    method: 'POST',
    data: payload,
  });
}

// ==================== 值域标准 ====================
export function getValueRanges(params: ValueRangeQuery) {
  return dgRequest<PageResult<ValueRange>>('/standard/value-ranges', {
    params,
  });
}

export function createValueRange(data: Partial<ValueRange>) {
  return dgRequest<ValueRange>('/standard/value-ranges', {
    method: 'POST',
    data,
  });
}

export function updateValueRange(id: number, data: Partial<ValueRange>) {
  return dgRequest<ValueRange>(`/standard/value-ranges/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteValueRange(id: number) {
  return dgRequest<{ id: number }>(`/standard/value-ranges/${id}`, {
    method: 'DELETE',
  });
}

// ==================== 业务规则 ====================
export function getRules(params: RuleQuery) {
  return dgRequest<PageResult<BusinessRule>>('/standard/rules', { params });
}

export function createRule(data: Partial<BusinessRule>) {
  return dgRequest<BusinessRule>('/standard/rules', {
    method: 'POST',
    data,
  });
}

export function updateRule(id: number, data: Partial<BusinessRule>) {
  return dgRequest<BusinessRule>(`/standard/rules/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteRule(id: number) {
  return dgRequest<{ id: number }>(`/standard/rules/${id}`, {
    method: 'DELETE',
  });
}

export function testRule(id: number, records: Record<string, unknown>[]) {
  return dgRequest<RuleTestResult>(`/standard/rules/${id}/test`, {
    method: 'POST',
    data: { records },
  });
}
