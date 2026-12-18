/**
 * S4 建模与映射服务
 */
import { dgRequest } from './client';
import type { PageQuery, PageResult } from './types';

export interface EntityModel {
  id: number;
  entityCode: string;
  entityName: string;
  itopClass?: string | null;
  description?: string | null;
  status: number;
  createTime?: string;
  updateTime?: string;
}

export interface RelationModel {
  id: number;
  relationCode: string;
  relationName: string;
  parentEntity: string;
  childEntity: string;
  relationType: string;
  createTime?: string;
  updateTime?: string;
}

export interface ModelMappingRow {
  id: number;
  entityCode: string;
  localField: string;
  itopClass: string;
  itopField: string;
  dataType: string;
  required: number;
  transform: string;
  version: number;
  status: number;
  createTime?: string;
  updateTime?: string;
}

export interface MappingValidateIssue {
  field: string;
  message: string;
  index?: number;
}

export interface MappingValidateResult {
  valid: boolean;
  total: number;
  passed?: number;
  issues: MappingValidateIssue[];
  details?: { index: number; issues: MappingValidateIssue[] }[];
}

export interface MappingRowInput {
  entityCode: string;
  localField: string;
  itopClass: string;
  itopField: string;
  dataType: string;
  required?: 0 | 1 | boolean;
  transform?: string;
}

export interface ModelingConstants {
  relationTypes: string[];
  transforms: string[];
  dataTypes: string[];
  localFields: { key: string; type: string }[];
  itopFieldsByClass: Record<string, string[]>;
}

interface EntityQuery extends PageQuery {
  entityCode?: string;
  itopClass?: string;
  keyword?: string;
  status?: number;
}
interface RelationQuery extends PageQuery {
  parentEntity?: string;
  childEntity?: string;
  relationType?: string;
  keyword?: string;
}
interface MappingQuery extends PageQuery {
  entityCode?: string;
  itopClass?: string;
  localField?: string;
  activeVersion?: 1;
}

export function getEntityModels(params: EntityQuery = {}) {
  return dgRequest<PageResult<EntityModel>>('/modeling/entities', { params });
}
export function getEntityModel(id: number) {
  return dgRequest<EntityModel>(`/modeling/entities/${id}`);
}
export function createEntityModel(body: Omit<EntityModel, 'id' | 'createTime' | 'updateTime'>) {
  return dgRequest<EntityModel>('/modeling/entities', { method: 'POST', data: body });
}
export function updateEntityModel(
  id: number,
  body: Partial<Omit<EntityModel, 'id' | 'createTime' | 'updateTime'>>,
) {
  return dgRequest<EntityModel>(`/modeling/entities/${id}`, { method: 'PUT', data: body });
}
export function deleteEntityModel(id: number) {
  return dgRequest<{ id: number }>(`/modeling/entities/${id}`, { method: 'DELETE' });
}

export function getRelationModels(params: RelationQuery = {}) {
  return dgRequest<PageResult<RelationModel>>('/modeling/relations', { params });
}
export function createRelationModel(body: Omit<RelationModel, 'id' | 'createTime' | 'updateTime'>) {
  return dgRequest<RelationModel>('/modeling/relations', { method: 'POST', data: body });
}
export function updateRelationModel(
  id: number,
  body: Partial<Omit<RelationModel, 'id' | 'createTime' | 'updateTime'>>,
) {
  return dgRequest<RelationModel>(`/modeling/relations/${id}`, { method: 'PUT', data: body });
}
export function deleteRelationModel(id: number) {
  return dgRequest<{ id: number }>(`/modeling/relations/${id}`, { method: 'DELETE' });
}

export function getMappings(params: MappingQuery = {}) {
  return dgRequest<PageResult<ModelMappingRow>>('/modeling/mappings', { params });
}
export function getDefaultMappings(itopClass: string) {
  return dgRequest<MappingRowInput[]>(`/modeling/mappings/defaults/${itopClass}`);
}
export function validateMappings(payload: MappingRowInput[] | MappingRowInput) {
  const data = Array.isArray(payload) ? { mappings: payload } : payload;
  return dgRequest<MappingValidateResult>('/modeling/mappings/validate', { method: 'POST', data });
}
export function createMappings(rows: MappingRowInput[]) {
  return dgRequest<{ list: ModelMappingRow[]; count: number }>('/modeling/mappings', {
    method: 'POST',
    data: { mappings: rows },
  });
}
export function updateMapping(id: number, body: Partial<ModelMappingRow>) {
  return dgRequest<ModelMappingRow>(`/modeling/mappings/${id}`, { method: 'PUT', data: body });
}
export function deleteMapping(id: number) {
  return dgRequest<{ id: number }>(`/modeling/mappings/${id}`, { method: 'DELETE' });
}

export function getModelingConstants() {
  return dgRequest<ModelingConstants>('/modeling/constants');
}
