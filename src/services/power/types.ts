/**
 * 电源管理模块接口类型定义（对应 /api/power/v1）
 *
 * 口径来源：《数据中心电源管理模块设计和实施方案》V2.1 第 9 章。
 */

export type PowerQuality = 'good' | 'bad' | 'stale' | string;
export type PowerLevel = 'info' | 'warning' | 'major' | 'critical' | string;

// ==================== 总览 ====================

export interface PowerCapacitySummary {
  level: 'ample' | 'attention' | 'warning' | 'critical' | 'unconfigured' | string;
  marginPct: number | null;
  unconfigured: number;
}

export interface PowerHealthDeduction {
  reason: string;
  points: number;
  evidence: string;
}

export interface PowerHealthResult {
  assetId?: string | null;
  score: number;
  version: string;
  deductions: PowerHealthDeduction[];
  sampleTime: string | null;
}

export interface PowerPuePoint {
  assetId: string;
  pointCode: string;
  pointName: string | null;
  meterRole: string;
  loadClass: string;
  circuitType: string | null;
  valueNum: number | null;
  collectTime: string | null;
  datacenterCode: string;
}

export interface PowerPueDetail {
  source: 'total' | 'sum' | 'none' | string;
  breakdown: { it: number; cooling: number; loss: number; other: number };
  totalPointCount: number;
  pointCount: number;
  note: string;
  points: PowerPuePoint[];
}

export interface PowerPueCurrent extends PowerPueDetail {
  totalPowerKw: number;
  itPowerKw: number;
  pue: number | null;
}

export interface PowerPueTrendItem {
  date: string;
  totalPowerKw: number;
  itPowerKw: number;
  pue: number | null;
  source: string;
  breakdown: { it: number; cooling: number; loss: number; other: number };
}

export interface PowerPueTrendResult {
  from: string;
  to: string;
  list: PowerPueTrendItem[];
  current: PowerPueCurrent;
}

export interface PowerOverview {
  datacenterCode: string;
  loadKw: number | null;
  itLoadKw: number | null;
  pue: number | null;
  capacity: PowerCapacitySummary;
  health: PowerHealthResult | null;
  alerts: {
    critical: number;
    major: number;
    warning: number;
    info?: number;
    unconfirmed: number;
  };
  sampleTime: string | null;
  quality: {
    ok: number;
    bad: number;
    stale: number;
  };
  pueDetail?: PowerPueDetail;
}

export interface PowerOverviewParams {
  datacenterCode?: string;
}

export interface PowerModuleHealth {
  status: 'ok' | 'degraded' | 'down' | string;
  db: boolean;
  scheduler: boolean;
  collect: boolean;
  controlEnabled?: boolean;
  time: string;
}

// ==================== 回路与测点 ====================

export type PowerCircuitType =
  | 'acinput'
  | 'dist'
  | 'ups'
  | 'pdu'
  | 'gen'
  | 'spd'
  | 'cabinet';

export interface PowerCircuit {
  id: number;
  assetId: string;
  assetName: string | null;
  circuitCode: string;
  circuitName: string | null;
  circuitType: PowerCircuitType | string;
  parentAssetId: string | null;
  parentCircuit: string | null;
  redundancyGroup: string | null;
  phase: string | null;
  locationCabinet: string | null;
  ratedCurrent: number | null;
  ratedPower: number | null;
  voltage: number | null;
  currentValue: number | null;
  powerKw: number | null;
  loadRate: number | null;
  status: number;
  sampleTime: string | null;
}

export interface PowerCircuitQuery {
  page?: number;
  pageSize?: number;
  circuitType?: PowerCircuitType | string;
  assetId?: string;
  status?: number;
  keyword?: string;
}

export interface PowerCircuitPage {
  list: PowerCircuit[];
  total: number;
  page: number;
  pageSize: number;
  abnormal: number;
  maxLoadRate: number | null;
}

export interface PowerPointValue {
  pointCode: string;
  pointName: string;
  pointType: string;
  unit: string | null;
  valueNum: number | null;
  valueText: string | null;
  quality: PowerQuality;
  meterRole?: string | null;
  loadClass?: string | null;
  collectTime: string | null;
}

export interface PowerCircuitPointsResult {
  circuitId: number;
  list: PowerPointValue[];
  sampleTime: string | null;
}

// ==================== 电源事件 ====================

export type PowerEventType =
  | 'switch'
  | 'protect'
  | 'recover'
  | 'transfer'
  | 'lightning'
  | 'control'
  | 'startup';

export interface PowerEvent {
  id: number;
  eventNo: string;
  assetId: string;
  assetName?: string | null;
  circuitCode: string | null;
  pointCode: string | null;
  eventType: PowerEventType | string;
  eventLevel: PowerLevel;
  beforeValue: string | null;
  afterValue: string | null;
  eventTime: string;
  recvTime: string | null;
  source: string;
  content: string | null;
}

export interface PowerEventQuery {
  page?: number;
  pageSize?: number;
  assetId?: string;
  circuitCode?: string;
  eventType?: PowerEventType | string;
  eventLevel?: PowerLevel | string;
  keyword?: string;
  from?: string;
  to?: string;
}

export interface PowerEventPage {
  list: PowerEvent[];
  total: number;
  page: number;
  pageSize: number;
}

// ==================== 蓄电池 ====================

export type PowerBatteryStatus = 'normal' | 'warning' | 'critical' | string;

export interface PowerBattery {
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
  predictTime: string | null;
  sohVersion?: string | null;
  sohDetail?: {
    capacityScore?: number;
    cycleScore?: number;
    ageScore?: number;
    resistancePenalty?: number;
    ageDays?: number;
    designDays?: number;
  } | null;
  status: PowerBatteryStatus;
  updateTime: string;
}

export interface PowerBatteryPage {
  list: PowerBattery[];
  total: number;
  summary: {
    normal: number;
    warning: number;
    critical: number;
  };
  page: number;
  pageSize: number;
}

export interface PowerBatteryQuery {
  page?: number;
  pageSize?: number;
  assetId?: string;
  status?: PowerBatteryStatus;
  keyword?: string;
}

export interface PowerBatteryInput {
  assetId: string;
  batteryCode: string;
  batteryName?: string;
  installTime?: string;
  designLifeYears?: number;
  cycleCount?: number;
  capacityRate?: number;
  internalResistance?: number;
}

// ==================== 拓扑与容量 ====================

export type PowerNodeType =
  | 'acinput'
  | 'dist'
  | 'ups'
  | 'pdu'
  | 'cabinet'
  | 'device';

export interface PowerTopologyNode {
  nodeId: string;
  nodeCode: string;
  nodeName: string;
  nodeType: PowerNodeType | string;
  assetId: string | null;
  assetName: string | null;
  ratedValue: number | null;
  currentValue: number | null;
  loadRate: number | null;
  status: string;
  children?: PowerTopologyNode[];
}

export interface PowerTopologyResult {
  rootId: string | null;
  list: PowerTopologyNode[];
  total: number;
}

export interface PowerCapacityItem {
  nodeId: string;
  nodeName: string;
  nodeType: PowerNodeType | string;
  circuitCode?: string | null;
  circuitName?: string | null;
  /** ratedValue/currentValue 的单位：A（电流口径）或 kW（功率口径） */
  unit?: 'A' | 'kW' | string | null;
  ratedValue: number | null;
  currentValue: number | null;
  loadRate: number | null;
  marginPct: number | null;
  level: 'ample' | 'attention' | 'warning' | 'critical' | 'unconfigured' | string;
  status: 'ok' | 'unconfigured' | string;
}

export interface PowerCapacityResult {
  list: PowerCapacityItem[];
  summary: {
    total: number;
    ample: number;
    attention: number;
    warning: number;
    critical: number;
    unconfigured: number;
  };
  sampleTime: string | null;
}

export interface PowerImpactResult {
  nodeId: string;
  affectedAssets: number;
  affectedCabinets: number;
  affectedLoadKw: number | null;
  loadRatioPct: number | null;
  suggestions: string[];
  evidence: Record<string, unknown>;
}

export interface PowerTopologyEdge {
  id: number;
  srcType: string;
  srcId: string;
  dstType: string;
  dstId: string;
  relType: string;
  source: string;
  createTime: string | null;
  updateTime: string | null;
}

export interface PowerTopologyCompleteness {
  total: number;
  covered: number;
  completenessPct: number | null;
  roots: string[];
  missing: string[];
  missingCount: number;
  orphanEdges: number;
}

// ==================== 供电路径根因分析 ====================

export interface PowerRcaEvidence {
  type: string;
  ref: string | null;
  value?: number | null;
  summary: string;
  [key: string]: unknown;
}

export interface PowerRcaCause {
  code: string;
  level: 'critical' | 'warning' | 'info' | string;
  title: string;
  summary: string;
  nodeId: string | null;
  nodeName: string | null;
  evidence: PowerRcaEvidence[];
}

export interface PowerRcaPathNode {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: string;
  loadRate: number | null;
  marginPct: number | null;
  configured: boolean;
}

export interface PowerRcaResult {
  nodeId: string;
  generatedAt: string;
  /** 供电路径：根（进线）→ 目标节点 */
  path: PowerRcaPathNode[];
  causes: PowerRcaCause[];
  totalCauses: number;
  summary: {
    critical: number;
    warning: number;
    info: number;
    level: 'critical' | 'warning' | 'info' | 'ok' | string;
  };
  sampleTime: string | null;
  evidence: Record<string, unknown>;
}

// ==================== 容量规划 ====================

export interface PowerCapacityPlanItem {
  assetId: string;
  assetName: string | null;
  metricCode: string;
  threshold: number;
  currentValue: number | null;
  slope: number | null;
  r2: number | null;
  daysToCross: number | null;
  projectedDate: string | null;
  riskLevel: 'critical' | 'warning' | 'attention' | 'none' | string;
  status: 'ok' | 'degraded' | 'insufficient' | string;
  recommendation: string;
  evidence: Record<string, unknown>;
}

export interface PowerCapacityPlanResult {
  horizonDays: number;
  windowDays: number;
  list: PowerCapacityPlanItem[];
  summary: {
    total: number;
    insufficient: number;
    critical: number;
    warning: number;
    attention: number;
    none: number;
    horizonDays: number;
    earliestDate: string | null;
  };
  generatedAt: string;
}

// ==================== 操作审计 ====================

export interface PowerAuditLog {
  id: number;
  operator: string;
  roleCode: string | null;
  action: string;
  resource: string | null;
  method: string | null;
  path: string | null;
  result: string;
  errorCode: string | null;
  ip: string | null;
  costMs: number | null;
  requestId: string | null;
  createTime: string | null;
}

export interface PowerAuditPage {
  list: PowerAuditLog[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PowerAuditQuery {
  page?: number;
  pageSize?: number;
  operator?: string;
  action?: string;
  result?: string;
  from?: string;
  to?: string;
  keyword?: string;
}

// ==================== 能耗与指标曲线 ====================

export type PowerEnergyDim = 'datacenter' | 'pod' | 'cabinet' | 'circuit' | 'asset';

export interface PowerEnergyItem {
  dimKey: string;
  dimName: string;
  date: string;
  energyKwh: number;
  peakKwh?: number | null;
  flatKwh?: number | null;
  valleyKwh?: number | null;
  cost?: number | null;
}

export interface PowerEnergyResult {
  dim: PowerEnergyDim | string;
  from: string;
  to: string;
  metricCode?: string;
  list: PowerEnergyItem[];
  totalKwh: number;
}

export interface PowerEnergyQuery {
  dim: PowerEnergyDim | string;
  from: string;
  to: string;
}

export interface PowerMetricPoint {
  time: string;
  min: number | null;
  max: number | null;
  avg: number | null;
  last: number | null;
  count: number;
}

export interface PowerMetricQueryResult {
  step: number;
  mode: string;
  from: string;
  to: string;
  points: PowerMetricPoint[];
}

export interface PowerMetricQuery {
  assetId: string;
  metricCode: string;
  from?: string;
  to?: string;
  step?: string;
}

export interface PowerMetricSeriesResult {
  metricCode: string;
  result: PowerMetricQueryResult;
}

// ==================== 控制审批 ====================

export type PowerControlAction = 'on' | 'off' | 'reset';

export interface PowerControlRecord {
  id: number;
  requestId: string;
  assetId: string;
  assetName?: string | null;
  targetType: string;
  targetKey: string;
  action: PowerControlAction | string;
  reason: string;
  riskLevel: PowerLevel;
  approvalStatus: 'pending' | 'approved' | 'rejected' | string;
  applicant: string;
  approver: string | null;
  approveTime: string | null;
  executeStatus:
    | 'pending'
    | 'running'
    | 'success'
    | 'failed'
    | 'rolled_back'
    | string;
  dryRun: boolean;
  beforeState: string | null;
  afterState: string | null;
  resultMessage: string | null;
  executeTime: string | null;
  createTime: string;
}

export interface PowerControlPage {
  list: PowerControlRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PowerControlQuery {
  page?: number;
  pageSize?: number;
  assetId?: string;
  approvalStatus?: string;
  executeStatus?: string;
}

export interface PowerControlApplyInput {
  /** 幂等号：由前端生成，重复提交返回同一条记录 */
  requestId: string;
  assetId: string;
  targetType: 'outlet' | 'breaker' | 'ups' | string;
  targetKey: string;
  action: PowerControlAction;
  reason: string;
}

export interface PowerControlApproveInput {
  approved: boolean;
  comment?: string;
}

export interface PowerControlExecuteInput {
  dryRun?: boolean;
}

export interface PowerControlRollbackInput {
  /** 回退原因，写入审计与控制记录 */
  reason: string;
}
