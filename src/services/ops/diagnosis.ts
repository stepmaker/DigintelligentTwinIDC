import { opsRequest } from './client';

export interface DiagnosisThresholds {
  rcaTop3: number;
  impactRecall: number;
  capacityLeadDays: number;
  capacityError: number;
  partAccuracy: number;
  partLeadDays: number;
  evidenceRate: number;
}

export interface DiagnosisRun {
  id: number;
  runNo: string;
  runType: string;
  triggerRef?: string | null;
  assetId?: string | null;
  scanned: number;
  produced: number;
  status: string;
  costMs: number;
  detail?: Record<string, unknown> | null;
  createTime: string;
}

export interface DiagnosisSummary {
  topology: {
    score: number;
    status: string;
    coverage: number;
    loopCount: number;
    orphanCount: number;
    snapshotTime?: string | null;
  } | null;
  capacity: { total: number; urgent: number };
  part: { total: number; risky: number };
  power?: {
    capacity: {
      total: number;
      critical: number;
      warning: number;
      unconfigured: number;
      riskCount: number;
    };
    battery: {
      total: number;
      critical: number;
      warning: number;
      insufficient: number;
      riskCount: number;
    };
    sampleTime?: string | null;
    generatedAt?: string;
  } | null;
  serviceMap: number;
  activeAlerts: number;
  activeAnomalies: number;
  evaluation: {
    passed?: boolean;
    metrics?: Array<{ name: string; metric: number | null; threshold: number; pass: boolean; sampleCount: number }>;
    createTime?: string;
  } | null;
  thresholds: DiagnosisThresholds;
  runs: DiagnosisRun[];
  generatedAt: string;
}

export interface TopologyQuality {
  assetCount: number;
  nodeCount: number;
  edgeCount: number;
  containedAssets: number;
  linkedAssets: number;
  orphanCount: number;
  loopCount: number;
  coverage: number;
  score: number;
  status: string;
  loops: string[][];
  orphans: string[];
  evidence?: Record<string, unknown> | null;
  snapshotTime?: string | null;
  persisted?: boolean;
  costMs?: number;
  generatedAt?: string;
}

export interface RcaPathStep {
  from: string;
  to: string;
  relType: string;
  direction: string;
}

export interface RcaCandidate {
  rank: number;
  assetId: string;
  assetName: string;
  score: number;
  confidence: number;
  hops: number;
  causeType: string;
  reason: string;
  path: RcaPathStep[];
  signals: Array<{ type: string; level?: string; count?: number; confidence?: number }>;
  topology: {
    hops: number;
    causeType: string;
    relation: string;
    domainCode?: string | null;
    datacenterCode?: string | null;
    connected: number;
  };
  evidenceComplete: boolean;
}

export interface RcaResult {
  runNo?: string | null;
  status: string;
  trigger: {
    type: string;
    alertId?: number | null;
    alertNo?: string | null;
    assetId: string;
    assetName: string;
    datacenterCode?: string | null;
    at: string;
    level?: string | null;
    metricCode?: string | null;
  };
  candidates: RcaCandidate[];
  top3: string[];
  evaluated: number;
  evidenceCompleteRate: number;
  costMs: number;
  generatedAt: string;
}

export interface ImpactAffected {
  assetId: string;
  assetName: string;
  datacenterCode?: string | null;
  cabinetCode?: string | null;
  domainCode?: string | null;
  hops: number;
  path: RcaPathStep[];
}

export interface ImpactService {
  serviceCode: string;
  serviceName: string;
  assetId: string;
  tenantCode?: string | null;
  criticality: string;
  ownerName?: string | null;
  hops: number;
  path: RcaPathStep[];
  evidence: string;
}

export interface ImpactResult {
  runNo?: string | null;
  assetId: string;
  assetName: string;
  datacenterCode?: string | null;
  status: string;
  depth: number;
  affected: ImpactAffected[];
  affectedCount: number;
  services: ImpactService[];
  serviceCount: number;
  tenants: string[];
  tenantCount: number;
  level: string;
  evidenceCompleteRate: number;
  evidence: Record<string, unknown>;
  costMs: number;
  generatedAt: string;
}

export interface CapacityForecast {
  id?: number;
  forecastNo?: string;
  assetId: string;
  metricCode: string;
  windowDays?: number;
  sampleCount: number;
  currentValue: number | null;
  thresholdValue: number | null;
  algorithm: string;
  slope: number | null;
  r2: number | null;
  crossDate?: string | null;
  daysToCross: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  confidence: number;
  status: string;
  evidence?: Record<string, unknown> | null;
  generatedAt?: string;
  computedAt?: string;
}

export interface PartForecast {
  id?: number;
  forecastNo?: string;
  assetId: string;
  partType: string;
  metricCode: string;
  sampleCount: number;
  currentValue: number | null;
  thresholdValue: number | null;
  direction: string;
  slope: number | null;
  riskScore: number;
  etaDays: number | null;
  status: string;
  evidence?: Record<string, unknown> | null;
  generatedAt?: string;
  computedAt?: string;
}

export interface ServiceMapEntry {
  id?: number;
  serviceCode: string;
  serviceName: string;
  assetId: string;
  tenantCode?: string | null;
  criticality: string;
  status?: number;
  ownerName?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface EvaluationMetric {
  name: string;
  label: string;
  numerator: number;
  denominator: number;
  sampleCount: number;
  metric: number | null;
  threshold: number;
  pass: boolean;
  insufficient?: boolean;
  reason?: string;
  evidenceRate?: number | null;
  evidencePass?: boolean;
  leadRate?: number | null;
  leadPass?: boolean;
}

export interface EvaluationResult {
  rca: EvaluationMetric | null;
  impact: EvaluationMetric | null;
  capacity: EvaluationMetric | null;
  part: EvaluationMetric | null;
  evidence: EvaluationMetric | null;
  datasets: Array<{ datasetCode: string; sceneCode: string; version: number; status: string }>;
  metrics: EvaluationMetric[];
  passed: boolean;
  costMs: number;
  generatedAt: string;
}

export interface SpaceOverlay {
  datacenterCode?: string | null;
  clusters: Array<{
    cabinetCode: string;
    alertCount: number;
    maxLevel: string;
    anomalies: number;
    anomalyLevel: string;
  }>;
  capacity: Array<{
    cabinetCode: string;
    assetId: string;
    metricCode: string;
    daysToCross: number | null;
    currentValue: number | null;
    thresholdValue: number | null;
    pressure: number;
    confidence: number;
  }>;
  impacted: Array<{ cabinetCode: string; assets: number; level: string; rootAssetId: string; runNo: string }>;
  generatedAt: string;
}

export interface PowerRiskEvidence {
  type: string;
  ref?: string | null;
  value?: number | string | null;
  summary?: string | null;
  payload?: Record<string, unknown> | null;
}

export interface PowerCapacityRisk {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  circuitCode: string | null;
  circuitName: string | null;
  unit: string | null;
  ratedValue: number | null;
  currentValue: number | null;
  loadRate: number | null;
  marginPct: number | null;
  level: string;
  status: string;
  evidence: PowerRiskEvidence[];
}

export interface PowerBatteryRisk {
  id: number;
  assetId: string;
  assetName: string | null;
  batteryCode: string;
  batteryName: string | null;
  installTime: string | null;
  designLifeYears: number | null;
  cycleCount: number | null;
  capacityRate: number | null;
  internalResistance: number | null;
  healthScore: number | null;
  remainingDays: number | null;
  sohVersion: string | null;
  status: string;
  advice: string;
  evidence: PowerRiskEvidence[];
}

export interface PowerRiskResult {
  generatedAt: string;
  sampleTime: string | null;
  capacity: {
    summary: {
      total: number;
      critical: number;
      warning: number;
      unconfigured: number;
      riskCount: number;
    };
    list: PowerCapacityRisk[];
  };
  battery: {
    summary: {
      total: number;
      critical: number;
      warning: number;
      insufficient: number;
      riskCount: number;
    };
    list: PowerBatteryRisk[];
  };
}

export interface PowerRiskSyncResult {
  capacity: Array<{
    metricCode: string;
    threshold: number;
    status: string;
    series: number;
    produced: number;
  }>;
  battery: { total: number; synced: number; computedAt: string };
  generatedAt: string;
}

export function getDiagnosisSummary() {
  return opsRequest<DiagnosisSummary>('/diagnosis/summary');
}

/** 电源容量裕度与电池寿命风险（带证据） */
export function getPowerRisks(params?: { datacenterCode?: string }) {
  return opsRequest<PowerRiskResult>('/diagnosis/power-risk', { params });
}

/** 同步电源预测：容量 load_rate 写入容量预测，电池 SOH 写入部件预测 */
export function syncPowerRisks() {
  return opsRequest<PowerRiskSyncResult>('/diagnosis/power-risk/sync', { method: 'POST' });
}

export function getTopologyQuality() {
  return opsRequest<TopologyQuality>('/diagnosis/topology-quality');
}

export function checkTopologyQuality() {
  return opsRequest<TopologyQuality>('/diagnosis/topology-quality/check', { method: 'POST' });
}

export function getRca(params: { alertId?: number; assetId?: string; topN?: number }) {
  return opsRequest<RcaResult>('/diagnosis/rca', { params });
}

export function runRca(data: { alertId?: number; assetId?: string; topN?: number }) {
  return opsRequest<RcaResult>('/diagnosis/rca/run', { method: 'POST', data });
}

export function getImpact(params: { assetId: string; depth?: number }) {
  return opsRequest<ImpactResult>('/diagnosis/impact', { params });
}

export function runImpact(data: { assetId: string; depth?: number }) {
  return opsRequest<ImpactResult>('/diagnosis/impact/run', { method: 'POST', data });
}

export function getCapacityForecasts(params?: { assetId?: string; status?: string; limit?: number }) {
  return opsRequest<{ list: CapacityForecast[]; total: number }>('/diagnosis/capacity', { params });
}

export function forecastCapacity(data: {
  assetId?: string;
  metricCode?: string;
  days?: number;
  horizonDays?: number;
  threshold?: number;
}) {
  return opsRequest<{
    status: string;
    series: number;
    produced: number;
    list: CapacityForecast[];
    costMs: number;
  }>('/diagnosis/capacity/forecast', { method: 'POST', data });
}

export function getPartForecasts(params?: { assetId?: string; status?: string; limit?: number }) {
  return opsRequest<{ list: PartForecast[]; total: number }>('/diagnosis/part-failure', { params });
}

export function predictPartFailure(data?: { assetId?: string }) {
  return opsRequest<{
    status: string;
    assets: number;
    rules: number;
    produced: number;
    list: PartForecast[];
    costMs: number;
  }>('/diagnosis/part-failure/predict', { method: 'POST', data: data || {} });
}

export function getServiceMap(params?: { assetId?: string; serviceCode?: string; keyword?: string }) {
  return opsRequest<{ list: ServiceMapEntry[]; total: number }>('/diagnosis/service-map', { params });
}

export function saveServiceMap(data: ServiceMapEntry | { entries: ServiceMapEntry[] }) {
  return opsRequest<{ written: number }>('/diagnosis/service-map', { method: 'POST', data });
}

export function deleteServiceMap(id: number) {
  return opsRequest<{ id: number }>(`/diagnosis/service-map/${id}`, { method: 'DELETE' });
}

export function evaluateDiagnosis(data?: { datasetCode?: string }) {
  return opsRequest<EvaluationResult>('/diagnosis/evaluate', { method: 'POST', data: data || {} });
}

export function getDiagnosisRuns() {
  return opsRequest<{ list: DiagnosisRun[] }>('/diagnosis/runs');
}

export function getSpaceOverlay(params?: { datacenterCode?: string }) {
  return opsRequest<SpaceOverlay>('/diagnosis/space-overlay', { params });
}
