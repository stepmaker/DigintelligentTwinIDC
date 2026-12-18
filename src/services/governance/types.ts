/**
 * 数据治理模块 · 类型定义（S1 数据标准）
 */

export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DataDict {
  id: number;
  domainCode: string;
  dictCode: string;
  dictName: string;
  status: number;
  remark?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface DictItem {
  id: number;
  dictId: number;
  itemValue: string;
  itemLabel: string;
  sortNo: number;
  status: number;
}

/** 字典解析结果：字典元信息 + 启用字典项（按 sortNo 升序） */
export interface ResolvedDict extends DataDict {
  items: DictItem[];
}

export interface CodeSpec {
  id: number;
  specCode: string;
  specName: string;
  targetEntity: string;
  targetField: string;
  regex: string;
  prefix?: string | null;
  minLen?: number | null;
  maxLen?: number | null;
  example?: string | null;
  status: number;
}

export interface ValueRange {
  id: number;
  rangeCode: string;
  rangeName: string;
  targetEntity: string;
  targetField: string;
  rangeType: 'enum' | 'number' | 'date';
  enumValues?: string[] | null;
  minValue?: number | null;
  maxValue?: number | null;
  status: number;
}

export type RuleType =
  | 'required'
  | 'unique'
  | 'range'
  | 'regex'
  | 'enum'
  | 'cross_source'
  | 'timeliness'
  | 'accessibility';

export interface BusinessRule {
  id: number;
  ruleCode: string;
  ruleName: string;
  ruleType: RuleType;
  targetEntity: string;
  ruleConfig: Record<string, unknown>;
  weight: number;
  status: number;
}

export interface RuleIssue {
  index: number;
  field: string;
  value: unknown;
  message: string;
}

export interface RuleTestResult {
  ruleCode?: string;
  ruleName?: string;
  ruleType: RuleType;
  total: number;
  pass: number;
  fail: number;
  skipped: boolean;
  score: number;
  issues: RuleIssue[];
}

export interface PageQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
}

export interface DictQuery extends PageQuery {
  domainCode?: string;
  status?: number;
}

export interface CodeSpecQuery extends PageQuery {
  targetEntity?: string;
  status?: number;
}

export interface ValueRangeQuery extends PageQuery {
  targetEntity?: string;
  rangeType?: string;
}

export interface RuleQuery extends PageQuery {
  ruleType?: string;
  targetEntity?: string;
}

// ==================== S2 元数据 ====================

export interface MetadataSource {
  id: number;
  sourceCode: string;
  sourceName: string;
  sourceType: 'itop' | 'local';
  baseUrl?: string | null;
  authUser?: string | null;
  authSecretEnv?: string | null;
  status: number;
  lastTestTime?: string | null;
  lastTestResult?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface SourceTestResult {
  reachable: boolean;
  message: string;
  costMs: number;
}

export interface CollectTask {
  id: number;
  taskCode: string;
  taskName: string;
  sourceId: number;
  sourceName?: string | null;
  targetClasses: string;
  collectMode: 'full' | 'incremental';
  intervalMin: number;
  status: number;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  lastStatus?: string | null;
  lastError?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface CollectRunResult {
  batchId: string;
  logId: number;
  totalCount: number;
  successCount: number;
  failedCount: number;
  /** 按引用机房编码自动注册的机房资产数 */
  datacenterCount?: number;
  costMs: number;
  mode: string;
}

export interface CollectLog {
  id: number;
  taskId: number;
  taskName?: string | null;
  batchId: string;
  triggerType: string;
  runStatus: string;
  totalCount: number;
  successCount: number;
  failedCount: number;
  costMs?: number | null;
  errorMessage?: string | null;
  startTime: string;
  endTime?: string | null;
}

/** §8.8 数据分类分级：L1 公开 / L2 内部 / L3 敏感 / L4 核心 */
export type DataLevel = 'L1' | 'L2' | 'L3' | 'L4';

export interface MetadataColumn {
  id: number;
  metadataId: number;
  colCode: string;
  colName: string;
  dataType: string;
  dataLevel?: DataLevel;
  length?: number | null;
  nullable: number;
  isUnique: number;
  isPk: number;
  remark?: string | null;
}

export interface MetadataTag {
  id: number;
  tagCode: string;
  tagName: string;
  tagGroup?: string | null;
  color?: string | null;
}

export interface MetadataEntity {
  id: number;
  sourceId: number;
  sourceName?: string | null;
  sourceCode?: string | null;
  entityCode: string;
  entityName: string;
  itopClass?: string | null;
  owner?: string | null;
  dataLevel?: DataLevel;
  qualityScore?: number | null;
  columnCount?: number;
  lastSyncTime?: string | null;
  createTime?: string;
  updateTime?: string;
  tags?: MetadataTag[];
}

export interface MetadataDetail extends MetadataEntity {
  columns: MetadataColumn[];
  tags: MetadataTag[];
}

export interface TagItem {
  id: number;
  tagCode: string;
  tagName: string;
  tagGroup?: string | null;
  color?: string | null;
  usageCount?: number;
  createTime?: string;
  updateTime?: string;
}

export interface SourceQuery extends PageQuery {
  sourceType?: string;
  status?: number;
}

export interface TaskQuery extends PageQuery {
  sourceId?: number;
  status?: number;
}

export interface CollectLogQuery extends PageQuery {
  taskId?: number;
  runStatus?: string;
  batchId?: string;
}

export interface MetadataQuery extends PageQuery {
  sourceId?: number;
  entityCode?: string;
  itopClass?: string;
  tagId?: number;
  dataLevel?: DataLevel;
}

export interface TagQuery extends PageQuery {
  tagGroup?: string;
}

// ==================== S3 台账与审计 ====================

export interface AssetLedgerRow {
  id: number;
  entityType: string;
  externalId: string;
  itopClass?: string | null;
  assetCode?: string | null;
  assetName?: string | null;
  serialNumber?: string | null;
  managementIp?: string | null;
  datacenterCode?: string | null;
  cabinetCode?: string | null;
  uStart?: number | null;
  uEnd?: number | null;
  status?: string | null;
  owner?: string | null;
  qualityStatus: 'unchecked' | 'pass' | 'warn' | 'fail' | string;
  lastSyncTime?: string | null;
  createTime?: string;
  updateTime?: string;
}

export interface LedgerQuery extends PageQuery {
  entityType?: string;
  itopClass?: string;
  datacenterCode?: string;
  cabinetCode?: string;
  qualityStatus?: string;
  status?: string;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface ChangeRecord {
  id: number;
  bizType: string;
  bizId: number;
  changeType: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  operator: string;
  operateTime: string;
  remark?: string | null;
}

export interface ChangeQuery extends PageQuery {
  bizType?: string;
  bizId?: number;
  changeType?: string;
  operator?: string;
  startTime?: string;
  endTime?: string;
}

export interface OperationLog {
  id: number;
  operator: string;
  roleCode?: string | null;
  action: string;
  resource: string;
  method: string;
  path: string;
  result: 'success' | 'fail' | string;
  errorCode?: string | null;
  ip?: string | null;
  costMs?: number | null;
  requestId?: string | null;
  createTime: string;
}

export interface OperationLogQuery extends PageQuery {
  operator?: string;
  roleCode?: string;
  action?: string;
  resource?: string;
  result?: string;
  startTime?: string;
  endTime?: string;
}

export interface ChangeStats {
  total: number;
  today: number;
  byBizType: Record<string, number>;
  byChangeType: Record<string, number>;
  byOperator: Record<string, number>;
  last7Days: { date: string; count: number }[];
}

export interface OperationLogStats {
  total: number;
  today: number;
  successRate: number;
  avgCostMs: number | null;
  byResult: Record<string, number>;
  byAction: Record<string, number>;
  byResource: Record<string, number>;
  byOperator: Record<string, number>;
}

// ==================== S2 外部导入 ====================
export interface ImportTemplateColumn {
  code: string;
  name: string;
  required: boolean;
  type: string;
  dict?: string | null;
  example?: string | null;
}

export interface ImportTemplate {
  entityCode: string;
  entityName: string;
  entityType: string;
  itopClass?: string | null;
  templateVersion: string;
  columns: ImportTemplateColumn[];
}

export interface ImportErrorRow {
  id?: number;
  importId?: number;
  rowNo: number;
  fieldName?: string | null;
  cellValue?: string | null;
  errorCode: string;
  errorMessage: string;
}

export interface ImportTask {
  id: number;
  importCode: string;
  entityCode: string;
  sourceId: number;
  importMode: string;
  fileName: string;
  fileSize: number;
  templateVersion: string;
  totalCount: number;
  validCount: number;
  invalidCount: number;
  insertCount: number;
  updateCount: number;
  skipCount: number;
  runStatus: string;
  errorSummary?: string | null;
  operator: string;
  startTime?: string | null;
  endTime?: string | null;
  createTime: string;
  updateTime?: string;
  costMs?: number;
  errors?: ImportErrorRow[];
}

export interface ImportQuery extends PageQuery {
  entityCode?: string;
  runStatus?: string;
  sourceId?: number;
}
