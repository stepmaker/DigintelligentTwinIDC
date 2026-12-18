/**
 * 变更审计与操作日志服务（S3）
 */
import { dgRequest } from './client';
import type {
  ChangeQuery,
  ChangeRecord,
  ChangeStats,
  OperationLog,
  OperationLogQuery,
  OperationLogStats,
  PageResult,
} from './types';

export const BIZ_TYPE_OPTIONS = [
  // 数据标准
  { label: '数据字典', value: 'dict' },
  { label: '字典项', value: 'dict_item' },
  { label: '编码规范', value: 'code_spec' },
  { label: '值域标准', value: 'value_range' },
  { label: '业务规则', value: 'business_rule' },
  // 元数据
  { label: '数据源', value: 'metadata_source' },
  { label: '采集任务', value: 'collect_task' },
  { label: '元数据', value: 'metadata' },
  { label: '标签', value: 'tag' },
  // 数据建模
  { label: '实体模型', value: 'entity_model' },
  { label: '关系模型', value: 'relation_model' },
  { label: '模型映射', value: 'model_mapping' },
  // 数据处理
  { label: '清洗任务', value: 'clean_job' },
  { label: '清洗规则', value: 'clean_rule' },
  { label: '质量任务', value: 'quality_job' },
  // 数据权限
  { label: '角色授权', value: 'role' },
  { label: '数据范围', value: 'user_scope' },
];

export const CHANGE_TYPE_OPTIONS = [
  { label: '创建', value: 'create' },
  { label: '修改', value: 'update' },
  { label: '删除', value: 'delete' },
  { label: '启用', value: 'enable' },
  { label: '停用', value: 'disable' },
];

export const OPERATION_ACTION_OPTIONS = [
  { label: '导出', value: 'export' },
  { label: '创建', value: 'create' },
  { label: '修改', value: 'update' },
  { label: '删除', value: 'delete' },
  { label: '执行', value: 'run' },
  { label: '测试', value: 'test' },
  { label: '启停', value: 'toggle' },
  { label: '校验', value: 'validate' },
  { label: '批量', value: 'batch' },
];

export const RESOURCE_OPTIONS = [
  { label: '数据标准', value: 'standard' },
  { label: '数据源', value: 'source' },
  { label: '采集任务', value: 'collect-task' },
  { label: '元数据', value: 'metadata' },
  { label: '标签', value: 'tag' },
  { label: '资产台账', value: 'ledger' },
  { label: '变更审计', value: 'change' },
  { label: '操作日志', value: 'operation-log' },
];

export const RESULT_OPTIONS = [
  { label: '成功', value: 'success' },
  { label: '失败', value: 'fail' },
];

export function getChanges(params: ChangeQuery = {}) {
  return dgRequest<PageResult<ChangeRecord>>('/changes', { params });
}

export function getChangeDetail(id: number) {
  return dgRequest<ChangeRecord>(`/changes/${id}`);
}

export function getOperationLogs(params: OperationLogQuery = {}) {
  return dgRequest<PageResult<OperationLog>>('/operation-logs', { params });
}

export function getChangeStats(params: ChangeQuery = {}) {
  return dgRequest<ChangeStats>('/changes/stats', { params });
}

export function getOperationLogStats(params: OperationLogQuery = {}) {
  return dgRequest<OperationLogStats>('/operation-logs/stats', { params });
}
