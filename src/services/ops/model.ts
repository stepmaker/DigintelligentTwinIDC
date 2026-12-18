import { opsRequest } from './client';

export interface OpsModel {
  id: number;
  modelCode: string;
  modelName: string;
  sceneCode: string;
  modelType: 'rule' | 'statistical' | 'ml' | 'external';
  version: string;
  status: string;
  featureCodes: string[];
  trainingDatasetRef?: string | null;
  datasetId: number;
  ownerName: string;
  description?: string | null;
  createTime: string;
}

export interface ModelEvaluation {
  id: number;
  evalNo: string;
  accuracy: number;
  recall: number;
  falsePositiveRate: number;
  latencyMs: number;
  baselineMetrics?: Record<string, unknown> | null;
  sampleCount: number;
  evalChecksum: string;
  evaluatedBy: string;
  createTime: string;
}

export function getModels(params?: { page?: number; pageSize?: number; sceneCode?: string; status?: string }) {
  return opsRequest<{ list: OpsModel[]; total: number }>('/models', { params });
}

export function createModel(data: Partial<OpsModel>) {
  return opsRequest<{ id: number }>('/models', { method: 'POST', data });
}

export function getModelDetail(id: number) {
  return opsRequest<{ model: OpsModel; evaluations: ModelEvaluation[] }>(`/models/${id}`);
}

export function createModelEvaluation(id: number, data: {
  datasetId: number;
  accuracy: number;
  recall: number;
  falsePositiveRate: number;
  latencyMs: number;
  baselineMetrics?: Record<string, unknown>;
}) {
  return opsRequest<{ id: number; evalNo: string; evalChecksum: string }>(`/models/${id}/evaluations`, { method: 'POST', data });
}
