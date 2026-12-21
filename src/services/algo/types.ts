/** 算法治理接口数据契约（与 server/algo 返回结构保持一致） */

export interface AlgoRiskDistribution {
  high: number;
  medium: number;
  low: number;
}

export interface AlgoOverview {
  includeDemo: boolean;
  windowDays: number;
  assets: {
    total: number;
    byRisk: AlgoRiskDistribution;
    byLifecycle: Record<string, number>;
    byExecMode: Record<string, number>;
  };
  approvals: { pending: number };
  gates: {
    total: number;
    pass: number;
    blocked: number;
    insufficient: number;
    /** 无判定样本时为 null，页面必须显示“样本不足”而非 0 */
    passRate: number | null;
  };
  drift: {
    ok: number;
    watch: number;
    drift: number;
    insufficient: number;
    latestAt: string | null;
  };
  releases: { shadow: number; canary: number; active: number };
  consistency: {
    total: number;
    pass: number;
    fail: number;
    notReady: number;
    ok: boolean;
  };
  generatedAt: string;
  cacheTtlSec: number;
  cached: boolean;
}

export type AlgoConsistencyStatus = 'pass' | 'fail' | 'not_ready';

export interface AlgoConsistencyItem {
  code: string;
  name: string;
  phase: string;
  status: AlgoConsistencyStatus;
  failureCount: number;
  detail: string | null;
  suggestion?: string | null;
  evidence?: Record<string, unknown> | null;
}

export interface AlgoConsistencyResult {
  items: AlgoConsistencyItem[];
  summary: {
    total: number;
    pass: number;
    fail: number;
    notReady: number;
    ok: boolean;
  };
  checkedAt: string;
  cached: boolean;
}

export interface AlgoPaged<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AlgoAssetSummary {
  id: number;
  modelId: number;
  algoCode: string;
  kind: string;
  riskLevel: number;
  execMode: string;
  bizScene: string | null;
  assetScope: unknown;
  ownerName: string;
  ownerDept: string | null;
  repoUrl: string | null;
  commitSha: string | null;
  envBaseline: string | null;
  tags: unknown;
  lifecycleStatus: string;
  createTime: string;
  updateTime: string;
  updateBy: string;
  modelName: string;
  sceneCode: string;
  sceneName: string | null;
  modelType: string;
  modelVersion: string;
  modelStatus: string;
  datasetId: number | null;
  description: string | null;
}

export interface AlgoAssetFeature {
  code: string;
  name: string;
  version: number;
  status: number;
  sceneCode: string | null;
  featureType: string;
}

export interface AlgoAssetDataset {
  id: number;
  datasetCode: string;
  datasetName: string;
  version: number;
  status: string;
  checksum: string | null;
  sampleCount: number;
  positiveCount: number;
  negativeCount: number;
}

export interface AlgoAssetPackage {
  id: number;
  packageNo: string;
  modelVersion: string;
  packageUri: string | null;
  runtimeType: string;
  entrypoint: string | null;
  requirementsChecksum: string | null;
  verifyStatus: string;
  verifyTime: string | null;
  createTime: string;
  createBy: string;
}

export interface AlgoGateRunItem {
  id: number;
  gateRunNo: string;
  modelVersion: string;
  result: string;
  blockedReasons: string | null;
  executedBy: string;
  executedAt: string;
}

export interface AlgoApprovalItem {
  id: number;
  approvalNo: string;
  conclusion: string;
  riskLevel: number;
  itopChangeId: string | null;
  expireAt: string | null;
  createTime: string;
  createBy: string;
}

export interface AlgoReleaseItem {
  id: number;
  releaseNo: string;
  channel: string;
  modelVersion: string;
  packageNo: string | null;
  startedAt: string;
  endedAt: string | null;
  operatorName: string;
  reason: string | null;
}

export interface AlgoEvaluationItem {
  id: number;
  evalNo: string;
  accuracy: number | null;
  recall: number | null;
  falsePositiveRate: number | null;
  latencyMs: number | null;
  sampleCount: number;
  evaluatedBy: string;
  createTime: string;
}

export interface AlgoDriftItem {
  driftNo: string;
  status: string;
  driftScore: number | null;
  sampleCount: number;
  windowStart: string | null;
  windowEnd: string | null;
  computedAt: string;
}

export interface AlgoLineageItem {
  batchId: string;
  jobType: string;
  upstreamType: string;
  upstreamId: string;
  downstreamType: string;
  downstreamId: string;
  createTime: string;
}

export interface AlgoLifecycleEvent {
  time: string;
  type: 'asset' | 'package' | 'gate' | 'approval' | 'release';
  title: string;
  detail: string | null;
  operator: string;
}

export interface AlgoAssetDetail {
  asset: AlgoAssetSummary;
  features: AlgoAssetFeature[];
  dataset: AlgoAssetDataset | null;
  packages: AlgoAssetPackage[];
  gateRuns: AlgoGateRunItem[];
  approvals: AlgoApprovalItem[];
  releases: AlgoReleaseItem[];
  evaluations: AlgoEvaluationItem[];
  drift: AlgoDriftItem[];
  lineage: AlgoLineageItem[];
  lifecycle: AlgoLifecycleEvent[];
  lifecycleNext: string[];
}

export interface AlgoLifecycleResult {
  algoCode: string;
  lifecycleStatus: string;
  nextStatuses: string[];
  events: AlgoLifecycleEvent[];
}

export interface AlgoManifestSummary {
  algoCode: string | null;
  version: string | null;
  kind: string | null;
  runtimeType: string | null;
  entrypoint: string | null;
  envBaseline: string | null;
  riskLevel: number | null;
  execMode: string | null;
  featureCount: number;
  datasetCount: number;
  metrics: Record<string, number>;
  requirementsLength: number;
  explainEndpoint: string | null;
}

export type AlgoVerifyCheckResult = 'pass' | 'fail' | 'skipped';

export interface AlgoVerifyCheck {
  key: string;
  name: string;
  result: AlgoVerifyCheckResult;
  message: string;
  detail?: unknown;
}

export interface AlgoVerifyDetail {
  verifiedAt: string;
  checks: AlgoVerifyCheck[];
}

export interface AlgoPackageItem {
  id: number;
  packageNo: string;
  modelId: number;
  modelCode: string;
  modelName: string;
  sceneCode: string;
  modelVersion: string;
  packageUri: string | null;
  runtimeType: string;
  entrypoint: string | null;
  requirementsChecksum: string | null;
  verifyStatus: string;
  verifyTime: string | null;
  verifyDetail: AlgoVerifyDetail | null;
  manifest: AlgoManifestSummary;
  createTime: string;
  createBy: string;
}

export interface AlgoVerifyResult {
  packageNo: string;
  verifyStatus: string;
  verifyTime: string;
  checks: AlgoVerifyCheck[];
}

/** ---------------- A2 准入门禁与审批 ---------------- */

export interface AlgoGateRule {
  id: number;
  ruleCode: string;
  ruleName: string;
  gateType: string;
  metricCode: string;
  compareOp: string;
  thresholdValue: number | null;
  scopeType: string;
  scopeValue: string | null;
  requiredFlag: number;
  version: number;
  status: number;
  note: string | null;
  createBy: string;
  createTime: string;
  updateBy: string;
  updateTime: string;
  latest: boolean;
}

export type AlgoGateCheckStatus = 'pass' | 'fail' | 'missing' | 'not_applicable';

export interface AlgoGateCheck {
  ruleCode: string;
  ruleName: string;
  gateType: string;
  metricCode: string;
  compareOp: string;
  thresholdValue: number | null;
  required: boolean;
  version: number;
  actual: number | boolean | null;
  status: AlgoGateCheckStatus;
  message: string;
  suggestion: string | null;
}

export interface AlgoGateTraceCheck {
  key: string;
  name: string;
  status: 'ok' | 'missing';
  message: string;
}

export interface AlgoGateReason {
  ruleCode: string | null;
  ruleName: string;
  gateType: string | null;
  message: string;
  suggestion: string;
}

export interface AlgoGateSummary {
  total: number;
  pass: number;
  fail: number;
  missing: number;
  notApplicable: number;
}

export interface AlgoGateRunSummary {
  id: number;
  gateRunNo: string;
  algoCode: string;
  modelName: string;
  modelVersion: string;
  datasetId: number | null;
  result: string;
  summary: AlgoGateSummary;
  blockedReasonText: string | null;
  executedBy: string;
  executedAt: string;
  expireAt: string | null;
  expired: boolean;
}

export interface AlgoGateRunDetail extends AlgoGateRunSummary {
  modelId: number;
  currentVersion: string;
  riskLevel: number | null;
  lifecycleStatus: string | null;
  ownerName: string | null;
  dataset: {
    id: number;
    code: string;
    name: string;
    version: number | null;
    checksum: string | null;
  } | null;
  featureVersions: Array<{ code: string; version: number }>;
  commitSha: string | null;
  packageChecksum: string | null;
  checks: AlgoGateCheck[];
  traceability: AlgoGateTraceCheck[];
  metrics: Record<string, unknown>;
  blockedReasons: AlgoGateReason[];
  lifecycle: {
    previous: string;
    current: string;
    changed: boolean;
    steps: string[];
    note: string | null;
  } | null;
  notification: {
    target: string;
    channel: string;
    message: string;
    at: string;
  } | null;
  approval: {
    id: number;
    approvalNo: string;
    conclusion: string;
    riskLevel: number;
    expireAt: string | null;
    createTime: string;
    createBy: string;
  } | null;
  replayed?: boolean;
}

export interface AlgoApprovalReviewer {
  user: string;
  role: string;
  conclusion: 'approve' | 'reject';
  at: string;
  comment: string | null;
}

export interface AlgoApprovalItem {
  id: number;
  approvalNo: string;
  gateRunId: number;
  gateRunNo: string;
  gateResult: string;
  algoCode: string;
  modelName: string;
  modelVersion: string;
  currentVersion: string;
  riskLevel: number;
  itopChangeId: string | null;
  conclusion: string;
  reason: string | null;
  reviewers: AlgoApprovalReviewer[];
  progress: {
    required: number;
    approved: number;
    remaining: number;
    reviewers: AlgoApprovalReviewer[];
  };
  required: number;
  expireAt: string | null;
  expired: boolean;
  executedAt: string;
  blockedReasonText: string | null;
  createTime: string;
  createBy: string;
}

export interface AlgoApprovalDetail {
  approval: AlgoApprovalItem;
  gateRun: AlgoGateRunDetail;
}

/** ---------------- A3 发布 / 影子 / 目录 / 归因 ---------------- */

export type AlgoReleaseChannel = 'shadow' | 'canary' | 'active' | 'rolled_back' | 'retired';
export type AlgoShadowStatus = 'ok' | 'watch' | 'drift' | 'insufficient';

export interface AlgoReleaseRow {
  id: number;
  releaseNo: string;
  modelId: number;
  algoCode: string;
  modelName: string;
  modelVersion: string;
  currentVersion: string;
  riskLevel: number | null;
  lifecycleStatus: string;
  sceneCode: string;
  channel: AlgoReleaseChannel;
  grayRuleId: number | null;
  grayRatio: number | null;
  grayMode: string | null;
  approvalId: number | null;
  approvalExpireAt: string | null;
  approvalConclusion: string | null;
  approvalNo: string | null;
  previousReleaseId: number | null;
  previousReleaseNo: string | null;
  startedAt: string;
  endedAt: string | null;
  operatorName: string;
  reason: string | null;
  createTime: string;
  createBy: string;
}

export interface AlgoShadowCompareRow {
  id: number;
  releaseId: number;
  windowStart: string;
  windowEnd: string;
  prodCount: number;
  shadowCount: number;
  diffCount: number;
  diffRate: number | null;
  decisionImpact: boolean;
  status: AlgoShadowStatus;
  detail: unknown | null;
  reportedBy: string;
  createTime: string;
}

export interface AlgoReleaseDetail extends AlgoReleaseRow {
  shadowCompares: AlgoShadowCompareRow[];
  previousChannel?: AlgoReleaseChannel;
  shadowStatus?: AlgoShadowStatus;
}

export interface AlgoCatalogRow {
  algoCode: string;
  modelName: string;
  modelId: number;
  modelVersion: string;
  sceneCode: string;
  riskLevel: number;
  execMode: string;
  kind: string;
  envBaseline: string;
  runtimeType: string;
  entrypoint: string;
  approvalNo: string | null;
  approvalExpireAt: string | null;
  callUrl: string;
}

export interface AlgoExplainTopKItem {
  feature: string;
  contribution: number;
  direction: 'up' | 'down' | 'neutral';
}

export interface AlgoExplainRow {
  id: number;
  algoCode: string;
  modelVersion: string;
  riskLevel: number | null;
  lifecycleStatus: string;
  method: string;
  sampleRef: string | null;
  topk: AlgoExplainTopKItem[];
  checksum: string;
  explainTime: string;
  createTime: string;
  createBy: string;
}

export interface AlgoExplainLatest {
  exists: boolean;
  requiresExplain: boolean;
  riskLevel: number;
  retentionDaysLeft: number | null;
  latest: AlgoExplainRow | null;
}

export interface AlgoExplainAuditItem {
  assetCode: string;
  modelName: string;
  version: string;
  riskLevel: number;
  lifecycleStatus: string;
  requiresExplain: boolean;
  hasExplain: boolean;
  explainTime: string | null;
  method: string | null;
  checksum: string | null;
  topkCount: number;
  retentionDaysLeft: number | null;
  /** 一级风险且缺失归因 → 门禁阻断 */
  blocker: boolean;
}

export interface AlgoExplainAudit {
  total: number;
  withExplain: number;
  missing: number;
  items: AlgoExplainAuditItem[];
}

/** ---------------- A4 评估漂移与审计回溯 ---------------- */

export interface AlgoEvaluateMetrics {
  accuracy: number | null;
  recall: number | null;
  falsePositiveRate: number | null;
  latencyMs: number | null;
}

export type AlgoDriftStatus = 'ok' | 'watch' | 'drift' | 'insufficient';
export type AlgoRetrainStatus = 'pending' | 'approved' | 'rejected' | 'published' | 'cancelled';

export interface AlgoDriftRecord {
  id: number;
  driftNo: string;
  modelCode: string;
  modelVersion: string;
  sceneCode: string;
  baselineAccuracy: number | null;
  currentAccuracy: number | null;
  driftScore: number | null;
  threshold: number | null;
  status: AlgoDriftStatus | string;
  sampleCount: number;
  windowStart: string | null;
  windowEnd: string | null;
  computedAt: string | null;
  /** drift 结论时为 true：需重跑门禁 */
  needsGateRerun: boolean;
  gateHint: string | null;
}

export interface AlgoRetrainRecord {
  id: number;
  requestNo: string;
  modelCode: string;
  sceneCode: string;
  driftId: number | null;
  triggerType: string;
  status: AlgoRetrainStatus | string;
  reason: string | null;
  requestedBy: string;
  approvedBy: string | null;
  publishedVersion: string | null;
  createTime: string;
  updateTime: string;
}

export interface AlgoEvaluateScene {
  sceneCode: string;
  sceneName: string | null;
  evalCount: number;
  modelCount: number;
  sampleCount: number;
  avgAccuracy: number | null;
  driftCount: number;
  watchCount: number;
}

export interface AlgoEvaluateSummary {
  sourceTable: string;
  computedAt: string;
  windowDays: number;
  windowStart: string;
  filters: { sceneCode: string | null; algoCode: string | null; includeDemo: boolean };
  totals: {
    evalCount: number;
    modelCount: number;
    sampleCount: number;
    latestAt: string | null;
    hasData: boolean;
  };
  metrics: AlgoEvaluateMetrics;
  latestMetrics: {
    modelCount: number;
    sampleCount: number;
    latestAt: string | null;
    metrics: AlgoEvaluateMetrics;
  };
  drift: {
    total: number;
    ok: number;
    watch: number;
    drift: number;
    insufficient: number;
    latestAt: string | null;
    needsGateRerun: number;
  };
  driftList: AlgoDriftRecord[];
  retrain: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    published: number;
    cancelled: number;
  };
  retrainList: AlgoRetrainRecord[];
  scenes: AlgoEvaluateScene[];
  empty: boolean;
}

export interface AlgoEvaluateHistoryItem {
  id: number;
  evalNo: string;
  modelId: number;
  algoCode: string;
  modelName: string;
  sceneCode: string;
  modelVersion: string;
  datasetId: number | null;
  accuracy: number | null;
  recall: number | null;
  falsePositiveRate: number | null;
  latencyMs: number | null;
  sampleCount: number;
  evalChecksum: string;
  evaluatedBy: string;
  createTime: string;
  drift: AlgoDriftRecord | null;
  links: { opsModel: string; opsAdaptive: string; gate: string };
}

export interface AlgoEvaluateHistory {
  sourceTable: string;
  computedAt: string;
  windowDays: number;
  windowStart: string;
  list: AlgoEvaluateHistoryItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AlgoAuditEvent {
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
  createTime: string;
}

export interface AlgoAuditEventQuery {
  operator?: string;
  resource?: string;
  action?: string;
  result?: 'success' | 'fail';
  keyword?: string;
  requestId?: string;
  startTime?: string;
  endTime?: string;
  page?: number;
  pageSize?: number;
}

export interface AlgoAuditEventPage {
  sourceTable: string;
  computedAt: string;
  filters: Record<string, string | null>;
  list: AlgoAuditEvent[];
  total: number;
  page: number;
  pageSize: number;
}

/** ---------------- A5 算法血缘 ---------------- */

export interface AlgoLineageNode {
  nodeType: string;
  nodeId: string;
  label: string;
  details: Record<string, unknown>;
  mapped: boolean;
}

export interface AlgoLineageEdge {
  batchId: string;
  jobType: string;
  upstreamType: string;
  upstreamId: string;
  downstreamType: string;
  downstreamId: string;
  createTime: string;
}

export interface AlgoAssetLineage {
  algoCode: string;
  model: {
    nodeType: string;
    nodeId: string;
    modelCode: string;
    modelName: string;
    modelVersion: string;
  };
  upstream: {
    features: AlgoLineageNode[];
    datasets: AlgoLineageNode[];
  };
  downstream: {
    releases: AlgoLineageNode[];
    assets: AlgoLineageNode[];
  };
  edges: AlgoLineageEdge[];
  reported: boolean;
  hint: string | null;
  sourceTable: string;
  computedAt: string;
}

export interface AlgoLineageReportResult {
  algoCode: string;
  modelId: number;
  batchId: string;
  edgeCount: number;
  written: number;
  skipped: number;
  nodes: {
    features: number;
    datasets: number;
    releases: number;
    assets: number;
  };
}
