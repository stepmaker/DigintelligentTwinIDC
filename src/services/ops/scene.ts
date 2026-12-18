import { opsRequest } from './client';

export interface OpsScene {
  id: number;
  sceneCode: string;
  sceneName: string;
  category: string;
  inputData?: string | null;
  capabilityCombo?: string | null;
  targetAutonomy: string;
  currentAutonomy: string;
  targetClosedLoop: string;
  currentClosedLoop: string;
  valueScore: number;
  feasibilityScore: number;
  riskScore: number;
  priorityScore: number;
  keyMetric?: string | null;
  evalDataset?: string | null;
  rollbackPlan?: string | null;
  ownerName: string;
  dataOwner: string;
  modelOwner: string;
  status: string;
  updateTime: string;
}

export interface OpsFeature {
  id: number;
  featureCode: string;
  featureName: string;
  sceneCode?: string | null;
  featureType: string;
  calcNormal: string;
  dimensionJson?: Record<string, unknown> | null;
  windowSec: number;
  version: number;
  status: number;
}

export interface SceneDataset {
  id: number;
  datasetCode: string;
  datasetName: string;
  sceneCode: string;
  version: number;
  windowStart?: string | null;
  windowEnd?: string | null;
  requiredPositive: number;
  requiredNegative: number;
  positiveCount: number;
  negativeCount: number;
  sampleCount: number;
  labelDefinition: string;
  sourceType: 'history' | 'import' | 'synthetic';
  sourceRef?: string | null;
  confidence: number;
  status: string;
  checksum?: string | null;
  ownerName: string;
}

export interface DatasetSampleInput {
  sampleKey: string;
  sampleTime: string;
  label: 0 | 1;
  assetId?: string;
  featureValues?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
}

export interface ReadinessCheck {
  code: string;
  label: string;
  passed: boolean;
  actual: number;
  required: number;
}

export function getScenes(params?: { page?: number; pageSize?: number; keyword?: string; status?: string }) {
  return opsRequest<{ list: OpsScene[]; total: number }>('/scenes', { params });
}

export function updateScene(id: number, data: Partial<OpsScene>) {
  return opsRequest<{ id: number }>(`/scenes/${id}`, { method: 'PUT', data });
}

export function getSceneReadiness() {
  return opsRequest<{ passed: boolean; checks: ReadinessCheck[] }>('/scenes/readiness');
}

export function getSceneFeatures(params?: { sceneCode?: string; featureType?: string }) {
  return opsRequest<{ list: OpsFeature[] }>('/scenes/features', { params });
}

export function getSceneDatasets(params?: { page?: number; pageSize?: number; sceneCode?: string; status?: string }) {
  return opsRequest<{ list: SceneDataset[]; total: number }>('/scenes/datasets', { params });
}

export function createSceneDataset(data: Partial<SceneDataset>) {
  return opsRequest<{ id: number }>('/scenes/datasets', { method: 'POST', data });
}

export function importDatasetSamples(id: number, samples: DatasetSampleInput[]) {
  return opsRequest<{ inserted: number; sampleCount: number; positiveCount: number; negativeCount: number }>(
    `/scenes/datasets/${id}/samples`,
    { method: 'POST', data: { samples } },
  );
}

export function freezeSceneDataset(id: number) {
  return opsRequest<SceneDataset>(`/scenes/datasets/${id}/freeze`, { method: 'POST' });
}
