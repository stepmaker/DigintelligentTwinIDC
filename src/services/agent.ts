/**
 * AI Agent 模块前端 API 封装
 *
 * 后端：server/agent/index.js → 挂载 /api/agent/v1
 * 契约见 API_BASE.agent 于 src/services/route-paths.ts
 */
import { request } from '@umijs/max';
import { apiPath } from './route-paths';
import { type ApiEnvelope, requestEnvelope } from './response';
import { opsAuthHeaders } from './ops/client';

// ==================== 类型定义 ====================

export type AgentStage = 'detect' | 'notify' | 'user' | 'drill';

export interface AgentEventRequest {
  /** 告警/事件唯一编号（必填） */
  eventNo: string;
  /** 触发阶段 */
  stage: AgentStage;
  /** 链路追踪 ID，可选 */
  traceId?: string;
  /** 是否沙盘域 */
  sandbox?: boolean;
  /** 上下文（顶层字段或嵌套 context 均可，后端会合并） */
  context?: Record<string, unknown>;
  /** 兼容后端顶层字段 */
  eventType?: string;
  symptom?: string;
  alertLevel?: string | number;
  assetName?: string;
  assetId?: string;
}

export type AgentStatus =
  | 'pending'
  | 'routing'
  | 'running'
  | 'completed'
  | 'failed'
  | 'degraded';

export type AgentIntent = 'summarize' | 'query_asset' | 'query_knowledge' | 'clarify';

export interface AgentSession {
  id: number;
  trace_id: string;
  event_no: string;
  stage: AgentStage;
  idempotency_key: string;
  intent: AgentIntent | null;
  intent_confidence: number | null;
  need_clarify: number;
  sandbox: number;
  model_version: string | null;
  prompt_version: string | null;
  status: AgentStatus;
  latency_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  degraded?: number;
  summary?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  create_time: string;
  update_time: string;
}

export interface AgentSessionStep {
  id: number;
  session_id: number;
  step_no: number;
  agent_code: string;
  action: string;
  input_payload: unknown;
  output_payload: unknown;
  status: string;
  latency_ms: number | null;
  error_code: string | null;
  create_time: string;
}

export interface AgentSummaryResult {
  summary: string;
  modelVersion?: string;
  promptVersion?: string;
  degraded?: boolean;
  degradedReason?: string;
  errorCode?: string;
  latencyMs?: number;
}

export interface AgentStats {
  total: number;
  byStatus: Record<string, number>;
  byIntent: Record<string, number>;
  avgLatency: number | null;
  degradedCount: number;
}

export interface AgentPromptEntry {
  prompt_code: string;
  version: number;
  template?: string;
  status: string;
}

export interface AgentLLMHealth {
  ok: boolean;
  latencyMs?: number;
  model?: { name: string; provider?: string; level?: string; tts_est?: number };
  provider?: string;
  url?: string;
  error?: string;
  errors?: { provider: string; message: string }[];
}

export interface AgentEventsResponse {
  session: {
    id: number;
    traceId: string;
    eventNo: string;
    stage: AgentStage;
    sandbox: boolean;
    status: AgentStatus;
    intent: AgentIntent;
    intentConfidence: number;
    needClarify: boolean;
  };
  summary: AgentSummaryResult | null;
  intentDebug?: unknown;
  reused?: boolean;
}

export interface AgentSessionsResponse {
  rows: AgentSession[];
  limit: number;
  offset: number;
}

export interface AgentSessionDetail {
  session: AgentSession;
  steps: AgentSessionStep[];
}

// ==================== P2 诊断解释 ====================

export interface AgentDiagnoseRequest {
  eventNo?: string;
  alertId?: number;
  assetId?: string;
  alertLevel?: string | number;
  symptom?: string;
  assetName?: string;
  context?: Record<string, unknown>;
}

export interface AgentDiagnoseClaim {
  claim: string;
  confidence: number;
  evidence_ids: string[];
}

export interface AgentDiagnoseExplain {
  agent: string; // 'A5'
  intent: string;
  latencyMs: number;
  degraded: boolean;
  degradedReason?: string;
  summary: string;
  claims: AgentDiagnoseClaim[];
  excluded: { item: string; reason: string }[];
  unknown: string[];
  evidence: { id: string; source: string; content: string }[];
  engineDump: {
    rca: { candidates?: unknown[]; topCandidate?: unknown; total?: number } | null;
    impact: { affected_services?: unknown[]; criticality?: string } | null;
  } | null;
}

export interface AgentDiagnoseDecision {
  agent: string; // 'A6'
  latencyMs: number;
  degraded: boolean;
  degradedReason?: string;
  mode: 'suggest' | 'confirm';
  decision: 'allow' | 'block';
  confidence: number;
  reasons: string[];
  block_reasons: string[];
}

export interface AgentDiagnoseDraft {
  agent: string; // 'A7'
  latencyMs: number;
  degraded: boolean;
  title: string;
  status: 'draft';
  verified: false;
  severity: string;
  source: string;
  generatedAt: string;
  summary: string;
  rootCauseClaims: AgentDiagnoseClaim[];
  excludedCauses: { item: string; reason: string }[];
  unknowns: string[];
  affectedServices: { name: string; criticality: string }[];
  decision: { mode: string; verdict: string; confidence: number; blockReasons: string[] };
  recommendations: { type: string; priority: string; text: string }[];
  rollbackPoints: { action: string; note?: string; target?: unknown; risk: string }[];
  evidenceRefs: string[];
  qualityGate: { passed: boolean; issues: string[] };
  engineDump: unknown | null;
}

export interface AgentDiagnoseResponse {
  session: { id: number; traceId: string; status: string } | null;
  explain: AgentDiagnoseExplain | null;
  decision: AgentDiagnoseDecision | null;
  draft: AgentDiagnoseDraft | null;
  latencyMs: number;
  degraded: boolean;
}

// ==================== HTTP 客户端 ====================

/** Agent 域通用请求（风格对齐 opsRequest / algoRequest） */
async function agentRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    params?: object;
    data?: unknown;
    headers?: Record<string, string>;
    sandbox?: boolean;
  } = {},
): Promise<T> {
  const sandboxHeader: Record<string, string> = {};
  if (options.sandbox) sandboxHeader['X-Sandbox'] = '1';

  return requestEnvelope(() =>
    request<ApiEnvelope<T>>(apiPath('agent', path), {
      method: options.method || 'GET',
      params: options.params,
      data: options.data,
      skipErrorHandler: true,
      headers: {
        ...opsAuthHeaders(),
        ...sandboxHeader,
        ...(options.headers || {}),
      },
    }),
  );
}

// ==================== API 函数 ====================

/**
 * 触发 Agent 事件（A1 路由 → A2 摘要）
 * POST /events
 */
export function triggerAgentEvent(req: AgentEventRequest): Promise<AgentEventsResponse> {
  const { sandbox, ...body } = req;
  return agentRequest<AgentEventsResponse>('/events', {
    method: 'POST',
    data: body,
    sandbox,
  });
}

/**
 * 会话列表
 * GET /sessions
 */
export function getAgentSessions(params?: {
  status?: AgentStatus;
  intent?: AgentIntent;
  sandbox?: '0' | '1';
  limit?: number;
  offset?: number;
}): Promise<AgentSessionsResponse> {
  return agentRequest<AgentSessionsResponse>('/sessions', {
    params: params as Record<string, unknown>,
  });
}

/**
 * 单会话详情（含 agent_step 明细）
 * GET /sessions/:id
 */
export function getAgentSession(id: number): Promise<AgentSessionDetail> {
  return agentRequest<AgentSessionDetail>(`/sessions/${id}`);
}

/**
 * 强制重跑会话
 * POST /sessions/:id/rerun
 */
export function rerunAgentSession(
  id: number,
): Promise<{ session: AgentSession; summary: AgentSummaryResult | null; rerun: boolean }> {
  return agentRequest(`/sessions/${id}/rerun`, { method: 'POST' });
}

// ==================== P2 诊断解释 API ====================

/**
 * A5+A6+A7 聚合诊断
 * POST /diagnose
 */
export function triggerAgentDiagnose(
  req: AgentDiagnoseRequest,
): Promise<AgentDiagnoseResponse> {
  return agentRequest<AgentDiagnoseResponse>('/diagnose', {
    method: 'POST',
    data: req,
  });
}

// ==================== P3 实训 API ====================

export interface TrainCourse {
  id: number;
  course_code: string;
  title: string;
  description?: string;
  difficulty: number;
  pass_score: number;
  status: string;
}

export interface TrainScenario {
  id: number;
  course_id: number;
  scenario_code: string;
  title: string;
  points_total: number;
  status: string;
}

export interface TrainQuestion {
  id: number;
  question_code: string;
  scenario_id?: number;
  question_type: 'mcq' | 'multi' | 'text';
  title: string;
  options?: string[] | null;
  point_value: number;
  source_required: string;
  difficulty: number;
  status: 'draft' | 'pending' | 'published' | 'rejected';
  // 注意：answer 永远不下发
}

export interface TrainSession {
  id: number;
  session_no: string;
  user_id: string;
  user_name: string;
  course_id?: number;
  scenario_id: number;
  mode: 'play' | 'exam';
  status: 'playing' | 'completed' | 'abandoned';
  score_total?: number;
  score_gained?: number;
  started_at: string;
  finished_at?: string;
}

export interface TrainStep {
  id: number;
  train_session_id: number;
  step_no: number;
  question_id?: number;
  user_action: string;
  score_gained: number;
  latency_ms: number;
}

export interface TrainScore {
  id: number;
  train_session_id: number;
  score_total: number;
  score_gained: number;
  score_pct: number;
  pass_flag: boolean;
  review_status: 'final' | 'pending' | 'overridden' | 'appealed';
}

// GET /train/courses
export function getTrainCourses(): Promise<TrainCourse[]> {
  return agentRequest<TrainCourse[]>('/train/courses');
}

// GET /train/scenarios
export function getTrainScenarios(courseId?: number): Promise<TrainScenario[]> {
  const q = courseId ? `?courseId=${courseId}` : '';
  return agentRequest<TrainScenario[]>(`/train/scenarios${q}`);
}

// GET /train/questions（GET 不下发 answer）
export function getTrainQuestions(scenarioId?: number): Promise<TrainQuestion[]> {
  const q = scenarioId ? `?scenarioId=${scenarioId}` : '';
  return agentRequest<TrainQuestion[]>(`/train/questions${q}`);
}

// POST /train/questions（创建草稿）
export function createTrainQuestion(req: {
  scenario_id: number;
  question_type: 'mcq' | 'multi' | 'text';
  title: string;
  answer?: string;
  point_value?: number;
  source_required?: string;
  created_by?: string;
}): Promise<{ id: number; question_code: string; status: string }> {
  return agentRequest('/train/questions', { method: 'POST', data: req });
}

// POST /train/sessions/start
export function startTrainSession(req: {
  scenarioId: number;
  userId?: string;
  userName?: string;
  mode?: 'play' | 'exam';
}): Promise<{ id: number; session_no: string; questions: TrainQuestion[] }> {
  return agentRequest('/train/sessions/start', { method: 'POST', data: req });
}

// POST /train/sessions/:id/answer
export function answerTrainStep(sessionId: number, req: {
  questionId: number;
  stepNo: number;
  userInput: unknown;
}): Promise<{ score_gained: number; feedback: string; score_total: number }> {
  return agentRequest(`/train/sessions/${sessionId}/answer`, { method: 'POST', data: req });
}

// POST /train/sessions/:id/finish
export function finishTrainSession(sessionId: number): Promise<{
  score_total: number;
  score_gained: number;
  score_pct: number;
  pass_flag: boolean;
}> {
  return agentRequest(`/train/sessions/${sessionId}/finish`, { method: 'POST' });
}

// GET /train/sessions
export function getTrainSessions(userId?: string): Promise<TrainSession[]> {
  const q = userId ? `?userId=${encodeURIComponent(userId)}` : '';
  return agentRequest<TrainSession[]>(`/train/sessions${q}`);
}

// POST /train/questions/:id/review
export function reviewTrainQuestion(
  id: number,
  action: 'approve' | 'reject' | 'submit',
  note?: string,
): Promise<{ id: number; status: string }> {
  return agentRequest(`/train/questions/${id}/review`, {
    method: 'POST',
    data: { action, note, by: 'admin' },
  });
}

// ----- Training Admin CRUD（题库/情景/课程/runbook）-----
export function createTrainCourse(data: Partial<TrainCourse>): Promise<{ id: number; course_code: string }> {
  return agentRequest('/train/courses', { method: 'POST', data });
}
export function updateTrainCourse(id: number, data: Partial<TrainCourse>): Promise<{ id: number }> {
  return agentRequest(`/train/courses/${id}`, { method: 'PUT', data });
}
export function deleteTrainCourse(id: number): Promise<{ id: number }> {
  return agentRequest(`/train/courses/${id}`, { method: 'DELETE' });
}

export function createTrainScenario(data: Partial<TrainScenario>): Promise<{ id: number; scenario_code: string }> {
  return agentRequest('/train/scenarios', { method: 'POST', data });
}
export function updateTrainScenario(id: number, data: Partial<TrainScenario>): Promise<{ id: number }> {
  return agentRequest(`/train/scenarios/${id}`, { method: 'PUT', data });
}
export function deleteTrainScenario(id: number): Promise<{ id: number }> {
  return agentRequest(`/train/scenarios/${id}`, { method: 'DELETE' });
}

export function updateTrainQuestion(id: number, data: Partial<TrainQuestion>): Promise<{ id: number }> {
  return agentRequest(`/train/questions/${id}`, { method: 'PUT', data });
}
export function deleteTrainQuestion(id: number): Promise<{ id: number }> {
  return agentRequest(`/train/questions/${id}`, { method: 'DELETE' });
}
export function importTrainQuestions(questions: Partial<TrainQuestion>[]): Promise<{ imported: number; failed: number; total: number }> {
  return agentRequest('/train/questions/import', { method: 'POST', data: { questions } });
}
/** 直接访问下载，返回文件内容（调用方用 window.open 或 fetch） */
export function getTrainQuestionsExportUrl() {
  return '/api/agent/v1/train/questions/export';
}

export function listRunbooks(scenarioId?: number): Promise<Runbook[]> {
  const q = scenarioId ? `?scenarioId=${scenarioId}` : '';
  return agentRequest(`/train/runbooks${q}`);
}
export function uploadRunbook(data: { fileName: string; base64: string; scenarioId?: number; title?: string; desc?: string }): Promise<{ id: number; stored_name: string; file_size: number }> {
  return agentRequest('/train/runbooks/upload', { method: 'POST', data });
}
export function deleteRunbook(id: number): Promise<{ id: number }> {
  return agentRequest(`/train/runbooks/${id}`, { method: 'DELETE' });
}
export function getRunbookDownloadUrl(storedName: string) {
  return `/api/agent/v1/train/runbooks/file/${storedName}`;
}

export interface Runbook {
  id: number; scenario_id: number | null; title: string; description: string;
  file_name: string; stored_name: string; file_size: number;
  uploaded_by: string; status: string; create_time: string; url: string;
}

/** Agent 运行态统计 */
export function getAgentStats(): Promise<AgentStats> {
  return agentRequest<AgentStats>('/stats/summary');
}

/**
 * LLM 健康探测
 * GET /llm/health
 */
export function getAgentLLMHealth(): Promise<AgentLLMHealth> {
  return agentRequest<AgentLLMHealth>('/llm/health');
}

/**
 * 评估上报
 * POST /eval
 */
export function reportAgentEval(params: {
  traceId: string;
  eventNo: string;
  intent?: string;
  expectedSummary?: string;
  actualSummary?: string;
  score?: number;
}): Promise<{ accepted: boolean }> {
  return agentRequest<{ accepted: boolean }>('/eval', { method: 'POST', data: params });
}

// ==================== P4: 灰度与持续运营 ====================

// --- P4-01 灰度规则 ---
export interface GrayStage {
  code: string;
  name: string;
  desc: string;
}

export interface GrayRule {
  code: string;
  name: string;
  currentStage: string;
  ratio: number; // 0~1
  running: boolean;
  updatedAt?: string;
}

export interface GrayRulesResponse {
  stages: GrayStage[];
  datacenters: GrayRule[];
  updatedAt: string;
}

/** GET /gray/rules */
export function getGrayRules(datacenter?: string): Promise<GrayRulesResponse> {
  const q = datacenter ? `?datacenter=${encodeURIComponent(datacenter)}` : '';
  return agentRequest<GrayRulesResponse>(`/gray/rules${q}`);
}

/** POST /gray/rules */
export function updateGrayRule(params: {
  datacenter: string;
  stage?: string;
  ratio?: number;
  running?: boolean;
}): Promise<GrayRule> {
  return agentRequest<GrayRule>('/gray/rules', { method: 'POST', data: params });
}

// --- P4-02 运营指标 ---
export interface AgentOpsMetrics {
  windowDays: number;
  sampleCount: number;
  insufficient: boolean;
  callCount: number;
  callRate: number;
  latencyMs: { avg: number | null; p95: number | null };
  successRate: number;
  failRate: number;
  degradeRate: number;
  evidenceCompleteRate: number;
  adoptedRate: number;
  noAnswerRate: number;
  costEstimate: { totalTokens: number; totalCostYuan: number };
  byIntent: Record<string, number>;
  byDatacenter: Record<string, number>;
  generatedAt: string;
}

/** GET /metrics/ops */
export function getAgentOpsMetrics(windowDays?: number): Promise<AgentOpsMetrics> {
  const q = windowDays ? `?windowDays=${windowDays}` : '';
  return agentRequest<AgentOpsMetrics>(`/metrics/ops${q}`);
}

// --- P4-03 月度复盘 ---
export interface AgentMonthlyReport {
  reportNo: string;
  periodKey: string; // "2026-12"
  periodStart: string;
  periodEnd: string;
  status: 'draft' | 'published';
  generatedAt: string;
  metrics: {
    callCount: number;
    avgLatencyMs: number | null;
    p95LatencyMs: number | null;
    evidenceCompleteRate: number;
    failRate: number;
    noAnswerRate: number;
    costEstimate: { totalTokens: number; totalCostYuan: number };
  };
  findings: { code: string; message: string; severity: string }[];
  improvements: { item: string; status: 'open' | 'closed' }[];
  conclusion: string;
}

export interface AgentMonthlyReportsResponse {
  list: AgentMonthlyReport[];
  total: number;
}

/** GET /reports/monthly */
export function getAgentMonthlyReports(): Promise<AgentMonthlyReportsResponse> {
  return agentRequest<AgentMonthlyReportsResponse>('/reports/monthly');
}

/** POST /reports/monthly/generate */
export function generateAgentMonthlyReport(yearMonth?: string): Promise<AgentMonthlyReport> {
  return agentRequest<AgentMonthlyReport>('/reports/monthly/generate', {
    method: 'POST',
    data: { yearMonth },
  });
}

/** GET /reports/monthly/:ym */
export function getAgentMonthlyReport(ym: string): Promise<AgentMonthlyReport> {
  return agentRequest<AgentMonthlyReport>(`/reports/monthly/${ym}`);
}

// --- P4-04 Bad case 回流 ---
export interface BadCaseItem {
  sessionId: number;
  eventNo: string;
  status: string;
  intent: string | null;
  confidence: number | null;
  latencyMs: number | null;
  needFlowback: number;
  createTime: string;
}

export interface BadCasesResponse {
  list: BadCaseItem[];
  total: number;
}

/** GET /cases/bad */
export function getBadCases(): Promise<BadCasesResponse> {
  return agentRequest<BadCasesResponse>('/cases/bad');
}

/** POST /cases/:sessionId/flowback */
export function flowbackBadCase(
  sessionId: number,
  params: { reason: string; action?: string; by?: string },
): Promise<{ accepted: boolean; record: unknown }> {
  return agentRequest(`/cases/${sessionId}/flowback`, { method: 'POST', data: params });
}

// --- P4-05 版本台账 ---
export interface AlgoAssetItem {
  asset_code: string;
  asset_name: string;
  asset_type: string;
  version: string;
  lifecycle_status: string;
  risk_level: number;
  gate_passed: number;
  create_time: string;
}

export interface AlgoAssetsResponse {
  list: AlgoAssetItem[];
  total: number;
}

/** GET /algo-assets */
export function getAgentAlgoAssets(): Promise<AlgoAssetsResponse> {
  return agentRequest<AlgoAssetsResponse>('/algo-assets');
}

// --- P4-06 自身监控 ---
export interface SelfMonitorThreshold {
  code: string;
  name: string;
  current: number;
  unit: string;
  remark: string;
}

/** GET /self-monitor/thresholds */
export function getSelfMonitorThresholds(): Promise<{ list: SelfMonitorThreshold[] }> {
  return agentRequest('/self-monitor/thresholds');
}

/** PUT /self-monitor/thresholds */
export function updateSelfMonitorThreshold(
  code: string,
  value: number,
): Promise<SelfMonitorThreshold> {
  return agentRequest<SelfMonitorThreshold>('/self-monitor/thresholds', {
    method: 'PUT',
    data: { code, value },
  });
}

// --- P4-07 ITSS 映射 ---
export interface ItssMappingItem {
  flow: string;
  agentAction: string;
  itopAction: string;
  status: 'connected' | 'manual';
}

/** GET /itss/mapping */
export function getItssMapping(): Promise<{ list: ItssMappingItem[]; updatedAt: string }> {
  return agentRequest('/itss/mapping');
}

// --- P4-08 回退演练 ---
export type RolloutMode = 'on' | 'off' | 'shadow';

/** POST /rollout/toggle */
export function toggleRollout(mode: RolloutMode): Promise<{ mode: RolloutMode; switchedAt: string }> {
  return agentRequest('/rollout/toggle', { method: 'POST', data: { mode } });
}

// --- Pipeline CRUD（Orchestration Tab1） ---
export interface PipelineNode {
  id: number;
  name: string;
  skill_code: string;
  stage: 'L0' | 'L1' | 'L2' | 'L3' | string;
  order: number;
  enabled: boolean;
}
export function getPipeline(): Promise<{ list: PipelineNode[]; total: number }> {
  return agentRequest('/pipeline');
}
export function createPipeline(data: Omit<PipelineNode, 'id'>): Promise<{ id: number }> {
  return agentRequest('/pipeline', { method: 'POST', data });
}
export function updatePipeline(id: number, data: Partial<PipelineNode>): Promise<{ id: number }> {
  return agentRequest(`/pipeline/${id}`, { method: 'PUT', data });
}
export function deletePipeline(id: number): Promise<{ id: number; deleted: true }> {
  return agentRequest(`/pipeline/${id}`, { method: 'DELETE' });
}
export function importPipeline(list: Omit<PipelineNode, 'id'>[]): Promise<{ imported: number; total: number }> {
  return agentRequest('/pipeline/import', { method: 'POST', data: { list } });
}
export function getPipelineExportUrl() {
  return '/api/agent/v1/pipeline/export';
}
export function deleteGrayRule(datacenter: string): Promise<{ datacenter: string; deleted: true }> {
  return agentRequest(`/gray/rules/${encodeURIComponent(datacenter)}`, { method: 'DELETE' });
}
export function importGrayRules(rules: GrayRule[]): Promise<{ imported: number; total: number }> {
  return agentRequest('/gray/rules/import', { method: 'POST', data: { rules } });
}
export function getGrayRulesExportUrl() {
  return '/api/agent/v1/gray/rules/export';
}
export function getBadCaseDetail(sessionId: number): Promise<{ session: any; messages: any[]; traces: any[] }> {
  return agentRequest(`/cases/bad/${sessionId}`);
}
export function getBadCasesExportUrl() {
  return '/api/agent/v1/cases/bad/export';
}

// ==================== Security 安全策略 ====================
export interface AlgoAsset {
  asset_code: string;
  asset_name: string;
  asset_type: string;
  version: string;
  lifecycle_status: string;
  risk_level: number;
  gate_passed: number;
  create_time: string;
}
export function getAlgoAssets(): Promise<{ list: AlgoAsset[]; total: number }> {
  return agentRequest('/algo-assets');
}
export function createAlgoAsset(data: Omit<AlgoAsset, 'create_time'>): Promise<AlgoAsset> {
  return agentRequest('/algo-assets', { method: 'POST', data });
}
export function updateAlgoAsset(code: string, patch: Partial<AlgoAsset>): Promise<AlgoAsset> {
  return agentRequest(`/algo-assets/${encodeURIComponent(code)}`, { method: 'PUT', data: patch });
}
export function deleteAlgoAsset(code: string): Promise<{ asset_code: string; deleted: true }> {
  return agentRequest(`/algo-assets/${encodeURIComponent(code)}`, { method: 'DELETE' });
}
export function importAlgoAssets(list: Omit<AlgoAsset, 'create_time'>[]): Promise<{ imported: number; skipped: number; total: number }> {
  return agentRequest('/algo-assets/import', { method: 'POST', data: { list } });
}
export function getAlgoAssetsExportUrl() {
  return '/api/agent/v1/algo-assets/export';
}

export interface SelfThreshold {
  code: string;
  name: string;
  current: number;
  unit: string;
  remark: string;
}
export function getSelfThresholds(): Promise<{ list: SelfThreshold[] }> {
  return agentRequest('/self-monitor/thresholds');
}
export function updateSelfThreshold(code: string, value: number): Promise<SelfThreshold> {
  return agentRequest('/self-monitor/thresholds', { method: 'PUT', data: { code, value } });
}

export interface SelfAlert {
  id: number;
  level: string;
  metric: string;
  message: string;
  value: number;
  threshold: number;
  time: string;
}
export function getSelfAlerts(): Promise<{ list: SelfAlert[]; total: number }> {
  return agentRequest('/self-monitor/alerts');
}
export function deleteSelfAlert(id: number): Promise<{ id: number; deleted: true }> {
  return agentRequest(`/self-monitor/alerts/${id}`, { method: 'DELETE' });
}

export interface AuditLog {
  id: number;
  trace_id: string;
  session_id: number;
  action: string;
  target: string;
  user: string;
  risk_level: number;
  verdict: string;
  cost_ms: number;
  created_at: string;
  detail: any;
}
export function getAuditLogs(params?: { action?: string; verdict?: string; risk_level?: number; limit?: number }): Promise<{ list: AuditLog[]; total: number }> {
  return agentRequest('/audit-logs', { params });
}
export function getAuditLogDetail(traceId: string): Promise<AuditLog> {
  return agentRequest(`/audit-logs/${traceId}`);
}
export function getAuditLogsExportUrl() {
  return '/api/agent/v1/audit-logs/export';
}

// ==================== P4 User Interactive ====================

// ---------- 智能对话 ----------
export interface ChatMessage {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  degraded?: boolean;
  latency_ms?: number;
  trace_id?: string;
  create_time?: string;
}

export interface ChatSession {
  id: number;
  title: string;
  user_id?: string;
  sandbox?: number;
  status?: string;
  create_time?: string;
  update_time?: string;
}

export interface ChatReply {
  sessionId: number;
  traceId: string;
  reply: string;
  degraded: boolean;
  latencyMs: number;
  title: string;
}

/** POST /chat — 发起对话 */
export function chatAgent(params: {
  question: string;
  sessionId?: number;
  context?: string;
  sandbox?: boolean;
}): Promise<ChatReply> {
  return agentRequest<ChatReply>('/chat', { method: 'POST', data: params });
}

/** GET /chat/history — 会话列表 */
export function getChatHistory(params?: {
  keyword?: string;
  page?: number;
  size?: number;
}): Promise<{ list: ChatSession[]; page: number; size: number; total: number }> {
  const qs = new URLSearchParams();
  if (params?.keyword) qs.set('keyword', params.keyword);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.size) qs.set('size', String(params.size));
  const q = qs.toString();
  return agentRequest(`/chat/history${q ? '?' + q : ''}`);
}

/** GET /chat/history/:id — 消息流 */
export function getChatSession(id: number): Promise<{ session: ChatSession | null; messages: ChatMessage[] }> {
  return agentRequest(`/chat/history/${id}`);
}

/** DELETE /chat/history/:id */
export function deleteChatSession(id: number): Promise<{ deleted: boolean; id: number }> {
  return agentRequest(`/chat/history/${id}`, { method: 'DELETE' });
}

/** POST /chat/history/:id/rerun */
export function rerunChatSession(id: number): Promise<{ rerun: boolean; sessionId: number; reply: string; degraded: boolean; latencyMs: number }> {
  return agentRequest(`/chat/history/${id}/rerun`, { method: 'POST' });
}

// ---------- 模型管理 ----------
export interface AgentModel {
  id: number;
  name: string;
  displayName: string;
  provider: string;
  level?: string;
  tier?: string;
  isActive?: boolean;
  enabled?: boolean;
  model_type?: string;
  latency_ms?: number;
  note?: string;
}

/** GET /models */
export function getAgentModels(): Promise<{ list: AgentModel[]; total: number }> {
  return agentRequest('/models');
}

/** POST /models */
export function createAgentModel(params: {
  name: string;
  displayName?: string;
  provider: string;
  level?: string;
  tier?: string;
  model_type?: string;
  note?: string;
}): Promise<{ id: number; name: string; provider: string }> {
  return agentRequest('/models', { method: 'POST', data: params });
}

/** PUT /models/:id */
export function updateAgentModel(id: number, params: { displayName?: string; enabled?: boolean; note?: string }): Promise<{ id: number; updated: boolean }> {
  return agentRequest(`/models/${id}`, { method: 'PUT', data: params });
}

/** DELETE /models/:id */
export function deleteAgentModel(id: number): Promise<{ id: number; deleted: boolean }> {
  return agentRequest(`/models/${id}`, { method: 'DELETE' });
}

/** POST /models/:id/activate */
export function activateAgentModel(id: number): Promise<{ id: number; activated: boolean }> {
  return agentRequest(`/models/${id}/activate`, { method: 'POST' });
}

// ---------- 技能管理 ----------
export interface AgentSkill {
  code: string;
  name: string;
  enabled: boolean;
  risk_level?: number;
  note?: string;
}

/** GET /skills */
export function getAgentSkills(): Promise<{ list: AgentSkill[]; total: number }> {
  return agentRequest('/skills');
}

/** POST /skills/:code/toggle */
export function toggleAgentSkill(code: string, enabled: boolean): Promise<{ code: string; enabled: boolean }> {
  return agentRequest(`/skills/${code}/toggle`, { method: 'POST', data: { enabled } });
}

// ---------- 提示词库 ----------
export interface AgentPrompt {
  id: number;
  title: string;
  tag?: string;
  content: string;
  enabled?: boolean;
  use_count?: number;
  create_time?: string;
  update_time?: string;
}

/** GET /prompts */
export function getAgentPrompts(params?: {
  keyword?: string;
  tag?: string;
  page?: number;
  size?: number;
}): Promise<{ list: AgentPrompt[]; page: number; size: number; total: number }> {
  const qs = new URLSearchParams();
  if (params?.keyword) qs.set('keyword', params.keyword);
  if (params?.tag) qs.set('tag', params.tag);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.size) qs.set('size', String(params.size));
  const q = qs.toString();
  return agentRequest(`/prompts${q ? '?' + q : ''}`);
}

/** POST /prompts */
export function createAgentPrompt(params: {
  title: string;
  tag?: string;
  content: string;
  enabled?: boolean;
}): Promise<{ id: number; title: string; tag: string }> {
  return agentRequest('/prompts', { method: 'POST', data: params });
}

/** PUT /prompts/:id */
export function updateAgentPrompt(id: number, params: Partial<AgentPrompt>): Promise<{ id: number; updated: boolean }> {
  return agentRequest(`/prompts/${id}`, { method: 'PUT', data: params });
}

/** DELETE /prompts/:id */
export function deleteAgentPrompt(id: number): Promise<{ id: number; deleted: boolean }> {
  return agentRequest(`/prompts/${id}`, { method: 'DELETE' });
}
