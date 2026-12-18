/** 技术治理接口类型（T0：总览 / 机检 / 审计） */

export type TechCheckStatus = 'pass' | 'fail' | 'not_ready';

export interface TechConsistencyItem {
  code: string;
  name: string;
  phase: string;
  status: TechCheckStatus;
  failureCount: number;
  detail?: string | null;
  suggestion?: string | null;
  evidence?: Record<string, unknown> | null;
}

export interface TechConsistencySummary {
  total: number;
  pass: number;
  fail: number;
  notReady: number;
  ok: boolean;
}

export interface TechConsistencyResult {
  items: TechConsistencyItem[];
  summary: TechConsistencySummary;
  checkedAt: string;
  cached?: boolean;
}

export interface TechOverviewAssets {
  total: number;
  byCategory: Record<string, number>;
  byCriticality: { high: number; medium: number; low: number };
  byStatus: Record<string, number>;
  available: boolean;
}

export interface TechOverviewVulnerabilities {
  total: number;
  open: number;
  highOpen: number;
  bySeverity: Record<string, number>;
  available: boolean;
}

export interface TechOverview {
  windowDays: number;
  assets: TechOverviewAssets;
  risks: {
    vulnerabilities: TechOverviewVulnerabilities;
    licenseDenyRules: number;
  };
  debts: {
    total: number;
    overdue: number;
    byStatus: Record<string, number>;
    available: boolean;
  };
  xinchuang: {
    total: number;
    evidenceMissing: number;
    byStatus: Record<string, number>;
    available: boolean;
  };
  scans: { total: number; latestScanTime: string | null; available: boolean };
  todos: {
    pendingAdmissions: number;
    pendingChanges: number;
    activeExceptions: number;
    expiringExceptions: number;
  };
  consistency: TechConsistencySummary;
  generatedAt?: string;
  cacheTtlSec?: number;
  cached?: boolean;
}

export interface TechAuditEvent {
  id: number;
  operator: string | null;
  roleCode: string | null;
  action: string | null;
  resource: string | null;
  method: string | null;
  path: string | null;
  result: string | null;
  errorCode: string | null;
  ip: string | null;
  costMs: number | null;
  requestId: string | null;
  createTime: string | null;
}

export interface TechAuditEventQuery {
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

export interface TechAuditEventPage {
  sourceTable: string;
  computedAt: string;
  list: TechAuditEvent[];
  total: number;
  page: number;
  pageSize: number;
}

/** T2 准入门禁规则 */
export interface TechGateRule {
  id: number;
  ruleCode: string;
  ruleName: string;
  dimension: 'security' | 'license' | 'xinchuang' | 'ops' | 'compliance' | 'performance';
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'exists' | 'missing';
  threshold: string;
  required: boolean;
  weight: number;
  enabled: boolean;
  description?: string | null;
  createTime?: string | null;
  updateTime?: string | null;
}

export interface TechGateRulePage {
  list: TechGateRule[];
  total: number;
}

/** 许可证策略 */
export interface TechLicenseRule {
  licenseCode: string;
  transmissionType: 'strong' | 'weak' | 'none';
  policy: 'allow' | 'review' | 'deny';
  riskLevel: 1 | 2 | 3;
}

/** 预检结论 */
export type TechAutoResult = 'pass' | 'blocked' | 'insufficient';

/** 门禁规则评估明细 */
export interface TechGateItem {
  ruleCode: string;
  ruleName?: string;
  field: string;
  operator: string;
  threshold: string;
  actual: unknown;
  required: boolean;
  pass: boolean;
  kind: 'pass' | 'blocked' | 'insufficient' | 'manual';
  reason: string;
  fixSuggestion?: string | null;
}

/** 评分维度 */
export interface TechScoreDimension {
  code: string;
  name: string;
  weight: number;
  score: number; // 0-100
}

/** 准入申报 */
export interface TechAdmission {
  applyNo: string;
  assetCode?: string | null;
  assetName: string;
  category: string;
  providerType?: string | null;
  version?: string | null;
  purpose?: string | null;
  criticality?: 'high' | 'medium' | 'low' | null;
  xinchuangFlag?: boolean | null;
  licenseCodes?: string[] | null;
  sbomPresent?: boolean | null;
  signatureStatus?: string | null;
  eolDays?: number | null;
  vulnerabilitySummary?: { criticalOpen: number; highOpen: number; totalOpen: number } | null;
  conclusion: 'pending' | 'approved' | 'rejected';
  autoCheckResult?: TechAutoResult | null;
  autoCheckJson?: {
    result: TechAutoResult;
    items: TechGateItem[];
    summary: { blocked: number; insufficient: number; passed: number };
    license?: { policy: string; denyCodes: string[]; reviewCodes: string[] };
    manualIssues?: unknown[];
  } | null;
  manualScores?: TechScoreDimension[] | null;
  totalScore?: number | null;
  itopTicketId?: string | null;
  itopReason?: string | null;
  appliedBy?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  rejectReason?: string | null;
  expireAt?: string | null;
  createTime?: string | null;
  updateTime?: string | null;
}

export interface TechAdmissionCreate {
  assetCode?: string;
  assetName: string;
  category: string;
  providerType?: string;
  version?: string;
  purpose?: string;
  criticality?: 'high' | 'medium' | 'low';
  xinchuangFlag?: boolean;
  licenseCodes?: string[];
  sbomPresent?: boolean;
  signatureStatus?: string;
  eolDays?: number;
  vulnerabilitySummary?: { criticalOpen: number; highOpen: number; totalOpen: number };
}

export interface TechAdmissionListQuery {
  conclusion?: 'pending' | 'approved' | 'rejected';
  keyword?: string;
  appliedBy?: string;
  startTime?: string;
  endTime?: string;
  page?: number;
  pageSize?: number;
}

export interface TechAdmissionPage {
  list: TechAdmission[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TechAdmissionReview {
  action: 'approve' | 'reject';
  rejectReason?: string;
}

/** T3 严重级别 */
export type TechSeverity = 'critical' | 'high' | 'medium' | 'low';
export type TechVulnStatus = 'open' | 'mitigating' | 'fixed' | 'accepted' | 'closed';

/** T3 扫描批次 */
export interface TechScan {
  id: number;
  scanNo: string;
  targetType: string;
  targetRef: string;
  targetDigest?: string | null;
  scanner: string;
  scannerVersion?: string | null;
  ruleVersion?: string | null;
  scanTime: string;
  sbom?: unknown;
  licenses?: unknown;
  cves?: unknown;
  evidenceChecksum: string;
  source: string;
  importedBy?: string | null;
  createTime?: string | null;
}

export interface TechScanSummary {
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export interface TechScanListItem extends TechScan {
  sbomSummary?: { componentCount: number | null } | null;
  vulnSummary?: TechScanSummary;
  licenseCount: number;
}

export interface TechScanPage {
  list: TechScanListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TechLicenseResolution {
  policy: 'allow' | 'review' | 'deny' | null;
  denyCodes: string[];
  reviewCodes: string[];
}

export interface TechScanDetail {
  scan: TechScan;
  vulnerabilities: TechVulnerability[];
  vulnSummary: TechScanSummary;
  license: TechLicenseResolution;
}

export interface TechScanImportPayload {
  scanNo: string;
  targetType: string;
  targetRef: string;
  targetDigest?: string;
  scanner: string;
  scannerVersion?: string;
  ruleVersion?: string;
  scanTime: string;
  sbom?: unknown;
  licenses?: unknown;
  cves?: unknown;
  evidenceChecksum: string;
  source?: string;
}

export interface TechScanImportResult {
  scan: TechScan;
  assetId: number | null;
  insertedVulns: number;
  vulnSummary: TechScanSummary;
  license: TechLicenseResolution;
  nextAction: string;
}

/** T3 漏洞 */
export interface TechVulnerability {
  id: number;
  scanId: number;
  scanNo?: string | null;
  assetId?: number | null;
  assetCode?: string | null;
  cveId: string;
  severity: TechSeverity;
  component?: string | null;
  componentVersion?: string | null;
  fixedVersion?: string | null;
  status: TechVulnStatus;
  dueDate?: string | null;
  ticketId?: string | null;
  handledBy?: string | null;
  handledAt?: string | null;
  evidence?: string | null;
  createTime?: string | null;
  updateTime?: string | null;
}

export interface TechVulnerabilityPage {
  list: TechVulnerability[];
  total: number;
  page: number;
  pageSize: number;
  severities: string[];
  statuses: string[];
}

export interface TechVulnHandle {
  status: TechVulnStatus;
  ticketId?: string;
  evidence?: string;
  dueDate?: string;
}

/** T3 例外 */
export type TechExceptionStatus = 'active' | 'expired' | 'revoked';

export interface TechException {
  id: number;
  exceptionNo: string;
  scopeType: 'asset' | 'version' | 'baseline' | 'vulnerability' | 'license';
  scopeRef: string;
  reason: string;
  riskLevel: 1 | 2 | 3;
  approver?: string | null;
  approvedAt?: string | null;
  expireAt: string;
  status: TechExceptionStatus;
  effectiveStatus: TechExceptionStatus;
  active: boolean;
  createBy?: string | null;
  createTime?: string | null;
}

export interface TechExceptionPage {
  list: TechException[];
  total: number;
  page: number;
  pageSize: number;
  scopeTypes: string[];
  statuses: string[];
}

export interface TechExceptionCreate {
  scopeType: string;
  scopeRef: string;
  reason: string;
  riskLevel?: number;
  approver?: string;
  expireAt: string;
}

/** T3 基线 */
export interface TechBaseline {
  id: number;
  environment: 'prod' | 'staging' | 'test';
  assetId: number;
  assetCode?: string | null;
  assetName?: string | null;
  baselineVersion: string;
  enforced: boolean;
  effectiveFrom: string;
  changeNo?: string | null;
  createBy?: string | null;
  createTime?: string | null;
}

export interface TechBaselinePage {
  list: TechBaseline[];
  total: number;
  page: number;
  pageSize: number;
  environments: string[];
}

export interface TechBaselineCreate {
  environment: string;
  assetId: number;
  baselineVersion: string;
  changeNo?: string;
  enforced?: boolean;
}

export interface TechBaselineBlocker {
  code: string;
  message: string;
  evidence?: Record<string, unknown> | unknown;
  waived?: number;
  fixSuggestion?: string;
}

export interface TechBaselinePrecheck {
  pass: boolean;
  blockers: TechBaselineBlocker[];
}

/** T4 基线矩阵 */
export interface TechBaselineMatrixCell {
  baselineId: number;
  baselineVersion: string;
  enforced: boolean;
  effectiveFrom: string;
  changeNo?: string | null;
  drift: boolean;
}

export interface TechBaselineMatrixItem {
  assetId: number;
  assetCode: string;
  assetName: string;
  criticality: number;
  lifecycleStatus: string;
  currentVersion?: string | null;
  cells: Record<string, TechBaselineMatrixCell | null>;
  driftEnvironments: string[];
}

export interface TechBaselineMatrix {
  list: TechBaselineMatrixItem[];
  summary: {
    totalAssets: number;
    baselined: number;
    drifted: number;
    unbaselined: number;
  };
  total: number;
  page: number;
  pageSize: number;
  environments: string[];
}

/** T4 变更单 */
export type TechChangeApprovalStatus = 'pending' | 'approved' | 'rejected';
export type TechChangeExecuteStatus = 'pending' | 'success' | 'failed' | 'rolled_back';

export interface TechChangeImpact {
  totalEdges: number;
  upstreamEdges: number;
  downstreamEdges: number;
}

export interface TechChange {
  id: number;
  changeNo: string;
  assetId: number;
  assetCode?: string | null;
  assetName?: string | null;
  criticality?: number | null;
  environment: 'prod' | 'staging' | 'test';
  changeType: 'upgrade' | 'config' | 'rollback' | 'retire';
  fromVersion?: string | null;
  toVersion: string;
  riskLevel: 1 | 2 | 3;
  impact?: TechChangeImpact | null;
  rollbackPlan: string;
  approvalStatus: TechChangeApprovalStatus;
  itopTicketId?: string | null;
  executeStatus: TechChangeExecuteStatus;
  executedAt?: string | null;
  executedBy?: string | null;
  reason?: string | null;
  createBy?: string | null;
  createTime?: string | null;
}

export interface TechChangePage {
  list: TechChange[];
  total: number;
  page: number;
  pageSize: number;
  environments: string[];
  itopConfigured: boolean;
}

/** T4 信创适配 */
export type TechXinchuangStatus = 'adapted' | 'partial' | 'not_adapted' | 'unknown';

export interface TechXinchuang {
  id: number;
  assetId: number;
  assetCode?: string | null;
  assetName?: string | null;
  cpuArch: string;
  os: string;
  crypto: string;
  status: TechXinchuangStatus;
  evidenceChecksum?: string | null;
  evidenceValid: boolean;
  reportRef?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  createTime?: string | null;
}

export interface TechXinchuangPage {
  list: TechXinchuang[];
  total: number;
  page: number;
  pageSize: number;
  summary: Record<string, { total: number; byOs: Record<string, { total: number; byStatus: Record<string, number> }> }>;
  cpuArchs: string[];
  cryptoTypes: string[];
  statuses: string[];
}

/** T4 技术债务 */
export interface TechDebt {
  id: number;
  debtNo: string;
  assetId: number;
  assetCode?: string | null;
  assetName?: string | null;
  level: 'high' | 'medium' | 'low';
  description: string;
  remediation?: string | null;
  owner?: string | null;
  dueDate?: string | null;
  status: 'open' | 'in_progress' | 'done' | 'accepted';
  overdue: boolean;
  acceptedBy?: string | null;
  createTime?: string | null;
}

export interface TechDebtPage {
  list: TechDebt[];
  total: number;
  page: number;
  pageSize: number;
  summary: { total: number; overdue: number; byStatus: Record<string, number> };
  levels: string[];
  statuses: string[];
}
