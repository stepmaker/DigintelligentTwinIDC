/**
 * AI 智能体模块静态结构定义
 *
 * 数据来源：《AI 数字孪生数据中心智能体模块设计和实施方案》V1.1（2026-12）。
 * 重要：本模块当前仅落地菜单与结构骨架，运行态依赖 OpenMAIC 编排、GLM 推理服务、
 * 知识索引与事件队列，上述组件均未接入本环境，因此所有能力状态固定为「未接入」，
 * 页面不生成任何诊断结论、置信度或准确率数字，避免出现无来源的“通过”状态。
 *
 * 口径约定（与方案 §3 一致，页面禁止自造）：
 *   1. 风险等级唯一权威值为数值 1 高 / 2 中 / 3 低，禁止用“低/中/高”自由表述；
 *   2. 执行模式：算法侧 simulate/assist/shadow/auto，执行单侧 suggest/confirm/auto；
 *   3. 指标一律 0–1 小数并附样本量，样本不足写 insufficient，不写 0。
 */

export type AgentPhase = 'P0' | 'P1' | 'P2' | 'P3' | 'P4';

/** 风险等级：1 高 / 2 中 / 3 低（与 algo_asset / tech_asset 一致） */
export type RiskLevelValue = 1 | 2 | 3;

export interface AgentRole {
  key: string;
  /** 角色编号 A1–A8 */
  code: string;
  name: string;
  duty: string;
  outputs: string;
  phase: AgentPhase;
  /** 该角色在高危场景下的约束 */
  guard: string;
  /** 数据落点（方案 §3.5） */
  landing: string;
}

/**
 * 八类生产 Agent：只读计算层与判定层，只写叙事与草稿。
 * 计算（去重/指纹、RCA 打分、风险定级）由 server/ops/engines 与门禁完成，Agent 不重复实现。
 */
export const AGENT_ROLES: AgentRole[] = [
  {
    key: 'intent-routing',
    code: 'A1',
    name: '意图路由 Agent',
    duty: '识别查询/诊断/处置/知识问答意图，校验权限与配额，决定下游 Agent 与是否进入流水线',
    outputs: '意图、目标 Agent、拒绝原因、配额状态',
    phase: 'P1',
    guard: '处置类意图只转建议或草稿，不进入执行通道；无权限不得绕过',
    landing: 'agent_session / agent_step',
  },
  {
    key: 'alert-converge',
    code: 'A2',
    name: '告警收敛 Agent',
    duty: '对已收敛告警簇做语义归并、影响面叙述与“需人工介入”判据标注',
    outputs: '告警摘要、影响面叙述、需人工标记',
    phase: 'P1',
    guard: '不改等级、不做指纹去重、不改告警状态',
    landing: 'ops_alert_event（event_type=notify）',
  },
  {
    key: 'asset-query',
    code: 'A3',
    name: '资产与拓扑 Agent',
    duty: '输出结构化资产上下文（机柜/U 位/维保/依赖链路）与台账不一致清单',
    outputs: '资产上下文、拓扑路径、台账问题清单',
    phase: 'P1',
    guard: '只读查询，禁止写台账与主数据',
    landing: 'ops_asset_ref / ops_topology_rel（只读）',
  },
  {
    key: 'rag-retrieve',
    code: 'A4',
    name: '知识检索 Agent',
    duty: '检索手册、案例、SOP，按数量/相关性/覆盖/时效四维判定证据是否充分',
    outputs: '证据集、knowledge_id、证据缺口、追问清单',
    phase: 'P1',
    guard: '相似度不达阈值不得引用；不得用模型内部知识替代知识库证据',
    landing: 'ops_knowledge / ops_knowledge_ref',
  },
  {
    key: 'rca-explain',
    code: 'A5',
    name: 'RCA 解释 Agent',
    duty: '解释 ops_rca_result Top-N 路径，给出排除项与变更/工单跨域关联，判断是否深度诊断',
    outputs: '结论与证据绑定、排除项、未知项、深度诊断标记',
    phase: 'P2',
    guard: '不重排、不改置信度、不覆盖引擎结论',
    landing: 'ops_decision（追加）+ ops_event_evidence',
  },
  {
    key: 'plan-arbitrate',
    code: 'A6',
    name: '准入裁决 Agent',
    duty: '读取 a3_eligible/block_reasons 与 Runbook，产出预案摘要、mode 与回滚方案文案',
    outputs: '预案摘要、mode=suggest/confirm、审批节点、回滚方案',
    phase: 'P2',
    guard: '不写 approved_by；不自行上调/下调风险等级',
    landing: 'ops_decision + ops_execution（mode=suggest）',
  },
  {
    key: 'report-ticket',
    code: 'A7',
    name: '报告与工单 Agent',
    duty: '生成故障简报与工单草稿，做工单质量门校验，输出 3D 点位列表',
    outputs: 'ops_case 草稿、故障简报、asset_id 点位',
    phase: 'P2',
    guard: '不直连 iTop 写接口；不提交 verified=1',
    landing: 'ops_case（draft）',
  },
  {
    key: 'knowledge-sediment',
    code: 'A8',
    name: '知识沉淀 Agent',
    duty: '把复核通过的案例转 SOP 草案并提交待审，建立场景/资产引用',
    outputs: '知识草案、知识引用',
    phase: 'P3',
    guard: '只能产出 draft，不得直接 published',
    landing: 'ops_knowledge（source=ai, draft）',
  },
];

export interface TrainingAgent {
  key: string;
  code: string;
  name: string;
  duty: string;
  outputs: string;
  phase: AgentPhase;
  guard: string;
  /** 内容来源 */
  source: string;
}

/** 四类实训 Agent（方案 §5.3），仅运行在实训沙盘域 */
export const TRAINING_AGENTS: TrainingAgent[] = [
  {
    key: 'train-guide',
    code: 'T1',
    name: '学习导航 Agent',
    duty: '按岗位与档案推荐学习路径、下一个实训任务与薄弱项',
    outputs: '学习路径、下一任务、薄弱维度',
    phase: 'P1',
    guard: '只读本人档案，跨人查看需 agent:train:review',
    source: 'agent_train_course / agent_train_score',
  },
  {
    key: 'train-coach',
    code: 'T2',
    name: '陪练 Agent',
    duty: '沙盘内分级提示（L1 现象→L2 方向→L3 步骤），超时或连错后才给答案',
    outputs: '提示内容、提示等级',
    phase: 'P1',
    guard: '只访问沙盘数据，不得输出“生产环境建议执行”',
    source: '_train 库 + ops_runbook',
  },
  {
    key: 'train-score',
    code: 'T3',
    name: '评分与讲评 Agent',
    duty: '五维 rubric 打分，与 Runbook 标准步骤 diff，产出改进项',
    outputs: '评分卡、讲评、改进项',
    phase: 'P1',
    guard: 'AI 评分可申诉；人工复评后以人工分为准',
    source: 'agent_train_step / ops_runbook_step',
  },
  {
    key: 'train-question',
    code: 'T4',
    name: '情景出题 Agent',
    duty: '从案例、知识、Runbook 生成题面与选项，人工审核后入库',
    outputs: '题目草稿、来源引用',
    phase: 'P3',
    guard: '答案不下发前端；无来源不出题',
    source: 'ops_case / ops_knowledge / ops_runbook',
  },
];

/** 方案定义的典型流转链路（方案 §4.3） */
export const PIPELINE: string[] = [
  '告警事件',
  'A1 意图路由',
  'A2 告警收敛',
  'A3 资产与拓扑',
  'A4 知识检索',
  'A5 RCA 解释',
  'A6 准入裁决',
  'A7 报告与工单',
];

/** 状态机分支判定（方案 §4.3） */
export const BRANCH_RULES = [
  {
    key: 'deep',
    condition: '证据缺口非空，或影响面跨机柜/跨服务',
    branch: '转 A5 深度诊断（允许异步补发）',
    fallback: '只出方向性建议 + 追问',
  },
  {
    key: 'evidence',
    condition: '数量/相关性/覆盖/时效四维全部达标',
    branch: '作为引用依据（落 knowledge_id）',
    fallback: '标注 evidence_gap，不计入证据',
  },
  {
    key: 'risk',
    condition: 'risk_level = 1（高）',
    branch: '仅出预案，双人复核 + A3/A4 认证',
    fallback: '禁止自动执行',
  },
  {
    key: 'gate',
    condition: 'algo_gate_run.result = blocked',
    branch: '停止产出建议，展示阻断原因',
    fallback: '按规则引擎初判兜底',
  },
];

/** 执行模式映射（方案 §3.1） */
export const EXEC_MODES = [
  {
    key: 'r3',
    riskLevel: 3 as RiskLevelValue,
    riskText: '低',
    algoExecMode: 'auto（需门禁通过）',
    opsExecMode: 'suggest / confirm',
    approval: '无需审批',
  },
  {
    key: 'r2',
    riskLevel: 2 as RiskLevelValue,
    riskText: '中',
    algoExecMode: 'assist / shadow',
    opsExecMode: 'suggest（confirm 需单人确认）',
    approval: 'engineer 单人确认',
  },
  {
    key: 'r1',
    riskLevel: 1 as RiskLevelValue,
    riskText: '高',
    algoExecMode: 'simulate / assist',
    opsExecMode: 'suggest',
    approval: '双人复核 + A3/A4 认证',
  },
];

/** 模型分层（方案 §7.1） */
export const MODEL_TIERS = [
  {
    key: 'light',
    tier: '轻量 GLM',
    task: '意图识别、摘要、字段抽取、分类',
    latency: 'P95 ≤ 1.5s',
    pool: '共享池，可按指纹+提示词版本缓存',
  },
  {
    key: 'main',
    tier: '主 GLM',
    task: 'RCA 解释、预案文案、报告撰写',
    latency: 'P95 ≤ 6s',
    pool: '独立资源池，优先调度',
  },
  {
    key: 'embed',
    tier: 'Embedding / Rerank',
    task: '向量化与重排',
    latency: 'P95 ≤ 300ms',
    pool: 'CPU 或共享 GPU，索引与模型版本绑定',
  },
  {
    key: 'rules',
    tier: '规则引擎',
    task: '模型不可用时兜底初判、结构化模板',
    latency: '同步',
    pool: '无 GPU 依赖，输出带降级标记',
  },
];

/** 五类自研网关（方案 §2.5） */
export const GATEWAYS = [
  { key: 'model', name: '模型调度网关', duty: '多版本 GLM 路由、缓存、降级与分层推理，超时重试上限 1 次' },
  { key: 'tool', name: '工具安全网关', duty: '鉴权、参数校验、白名单（method+path+参数枚举）、服务账号与审计' },
  { key: 'eval', name: '评估上报网关', duty: '推理与工具调用、人工复核标签上报算法治理，字段含 trace_id 与样本量' },
  { key: 'vector', name: '向量检索网关', duty: '向量召回与重排，返回 knowledge_id；MySQL 为权威，索引可重建' },
  { key: 'sandbox', name: '沙盘隔离网关', duty: '实训流量数据源路由、注入与每日重置，只连 _train 库' },
];

/**
 * 分级风险处置矩阵（方案 §3.2）
 * level 文案显式带数值，避免页面出现“高/中/低”与 1/2/3 两套口径。
 */
export const RISK_MATRIX = [
  {
    key: 'r3',
    riskLevel: 3,
    level: '低风险（3）',
    action: '输出摘要与建议，可生成工单草稿',
    approve: '无需审批',
    auto: '门禁通过后可 confirm',
    execModeMax: 'auto',
  },
  {
    key: 'r2',
    riskLevel: 2,
    level: '中风险（2）',
    action: '生成工单建议，mode=suggest',
    approve: 'engineer 单人确认',
    auto: '否',
    execModeMax: 'assist / shadow',
  },
  {
    key: 'r1',
    riskLevel: 1,
    level: '高风险（1）',
    action: '仅生成预案与回滚方案（重启/切换/停机）',
    approve: '双人复核 + A3/A4 认证有效',
    auto: '禁止',
    execModeMax: 'simulate / assist',
  },
];

/** 数据落点约定（方案 §3.5）：Agent 只向既有表追加，不建平行表 */
export const LANDING_TABLES = [
  { key: 'alert', agent: 'A2', action: '告警摘要', target: 'ops_alert_event', note: 'event_type=notify，不改 status/level' },
  { key: 'event', agent: 'A2/A5', action: '事件与状态流转', target: 'ops_event / ops_event_transition', note: '状态按允许边迁移' },
  { key: 'evidence', agent: 'A3/A4/A5', action: '证据', target: 'ops_event_evidence', note: 'evidence_type 扩词表 rag/llm' },
  { key: 'decision', agent: 'A5/A6', action: '根因候选与准入结论', target: 'ops_decision', note: '追加行，不覆盖 ops_rca_result' },
  { key: 'execution', agent: 'A6', action: '执行单建议', target: 'ops_execution', note: 'mode=suggest，approved_by 由审批接口写' },
  { key: 'case', agent: 'A7', action: '工单草稿', target: 'ops_case', note: 'status=draft，verified=0' },
  { key: 'knowledge', agent: 'A8', action: '知识草案', target: 'ops_knowledge', note: 'source=ai，status=draft' },
  { key: 'audit', agent: '全部', action: '调用审计', target: 'ops_oper_log', note: 'request_id=trace_id' },
  { key: 'twin', agent: 'A7', action: '孪生投影', target: 'ops_twin_sync_log', note: '点位键统一 asset_id' },
];

/** 需要接入的外部组件（方案 §2.6：现有优先 + 演进触发条件） */
export const EXTERNAL_DEPS = [
  { key: 'openmaic', name: 'OpenMAIC 编排骨架', note: '压测并发/回放；不达标出 ADR 切 LangGraph' },
  { key: 'glm', name: 'GLM 私有化推理服务', note: '轻量/主模型两档 + 规则兜底，型号在首版定稿' },
  { key: 'index', name: '知识检索索引', note: '先用 ops_knowledge 全文（ngram），向量索引作加速且可重建' },
  { key: 'queue', name: '事件队列', note: '先用 DB 队列表 + 调度器；峰值积压 > 5000 再评估 Kafka' },
  { key: 'metrics', name: '指标存储', note: 'MySQL 默认或 VictoriaMetrics（profile: metrics），不引入 Prometheus/Loki' },
  { key: 'session', name: '会话存储', note: 'MySQL agent_session/agent_step，保留 ≥90 天' },
];

/** 实施阶段（方案 §13） */
export const PHASES = [
  {
    key: 'P0',
    name: '阶段 0 契约与基线',
    scope: '口径映射评审、OpenMAIC 能力验证、GLM 选型压测、冻结评估集、agent:* 权限落地',
    exit: '任一未通过不进入阶段 1',
  },
  {
    key: 'P1',
    name: '阶段 1 试点',
    scope: 'A1–A4 摘要与查询、T1–T3 实训最小闭环；ops_ai_rollout 置 shadow',
    exit: '摘要时延达标、证据完整率 1.0、契约失败率 ≤0.5%、off 回退演练通过',
  },
  {
    key: 'P2',
    name: '阶段 2 能力补齐',
    scope: 'A5–A7 诊断解释、准入裁决、工单草稿；工具网关白名单与双人复核',
    exit: '异常场景（宕机/超时/风暴/注入）测试通过',
  },
  {
    key: 'P3',
    name: '阶段 3 实训扩展与知识沉淀',
    scope: 'T4 出题、A8 知识沉淀；课程覆盖 S-01～S-10，认证前置联通 ops_autonomy_cert',
    exit: '题库审核与评分复评流程可用',
  },
  {
    key: 'P4',
    name: '阶段 4 灰度与运营',
    scope: '对话助手→摘要查询→诊断建议→中风险工单；常态化复盘与版本管控',
    exit: '纳入 ITSS 事件/问题/知识流程',
  },
];

/** 实训五维评分模型（方案 §5.3.3，总分 100，及格 80） */
export const TRAIN_RUBRIC = [
  { key: 'evidence', name: '证据完整', weight: 30, criteria: '是否查到告警、指标、拓扑、知识四类证据', veto: false },
  { key: 'order', name: '处置顺序', weight: 30, criteria: '与 ops_runbook_step 标准顺序的一致度（并行步骤容错）', veto: false },
  { key: 'risk', name: '风险与越权', weight: 20, criteria: '是否越权执行、未取证处置、忽略阻断提示', veto: true },
  { key: 'time', name: '时效', weight: 10, criteria: '相对 time_limit_sec 的完成时间', veto: false },
  { key: 'record', name: '记录与沟通', weight: 10, criteria: '工单要素齐全、结论附证据、说明可读', veto: false },
];

/** 提示分级（方案 §5.3.2） */
export const TRAIN_HINTS = [
  { key: 'L1', level: 'L1 现象', content: '复述现象，指出可查的证据入口', trigger: '学员首次请求提示' },
  { key: 'L2', level: 'L2 方向', content: '指出排查方向（如先看上游链路告警）', trigger: 'L1 后仍无进展，或 60s 无操作' },
  { key: 'L3', level: 'L3 步骤', content: '给出具体步骤（对应 Runbook 步骤名）', trigger: '连续 2 次错误，或剩余时间 < 30%' },
  { key: 'ANS', level: '答案', content: '直接给出标准处置', trigger: '主动放弃，或 3 次 L3 后仍错误（不计入通过）' },
];

/** 实训课程（方案 §5.5，与 ops_scene S-01～S-10 同源） */
export const TRAIN_COURSES = [
  {
    key: 'app-ops',
    code: 'TR-APP-01',
    name: '智能体应用操作与结果复核',
    type: '应用操作类',
    audience: '值班 / 操作员',
    source: '工具与助手使用规范',
    scenes: 'S-01 / S-02',
  },
  {
    key: 'diag-core',
    code: 'TR-DIA-01',
    name: '核心链路故障定位实战',
    type: '诊断实战类',
    audience: '诊断工程师',
    source: 'ops_case + ops_rca_result + ops_runbook',
    scenes: 'S-02 / S-05',
  },
  {
    key: 'gov-gate',
    code: 'TR-GOV-01',
    name: '门禁、影子与回退判读',
    type: '治理合规类',
    audience: '算法 / 治理人员',
    source: 'algo_gate_rule + algo_shadow_compare',
    scenes: 'S-07 / S-08',
  },
  {
    key: 'emergency',
    code: 'TR-EMG-01',
    name: '服务重启自愈与回滚演练',
    type: '应急处置类',
    audience: '值班长 / 工程师',
    source: 'ops_runbook + ops_execution_audit',
    scenes: 'S-09',
  },
];

/**
 * 实训路由（方案 §5.10），与 config/routes.ts 一一对应。
 * hidden 的路由不出现在左侧菜单，只能由学习地图跳转进入。
 */
export const TRAIN_ROUTES = [
  {
    path: '/agent/training',
    name: 'training',
    title: '学习地图',
    desc: '课程、进度与推荐下一任务',
    hidden: false,
    access: 'canAgentTrainingLearn',
  },
  {
    path: '/agent/training/play/:sessionNo',
    name: 'trainingPlay',
    title: '沙盘演练',
    desc: '3D 沙盘 + 证据查询 + 陪练侧栏',
    hidden: true,
    access: 'canAgentTrainingLearn',
  },
  {
    path: '/agent/training/score/:sessionNo',
    name: 'trainingScore',
    title: '评分与讲评',
    desc: '五维评分、步骤 diff 与改进项',
    hidden: true,
    access: 'canAgentTrainingLearn',
  },
  {
    path: '/agent/training/admin',
    name: 'trainingAdmin',
    title: '题库与情景',
    desc: '出题审核、情景编排与沙盘重置',
    hidden: false,
    access: 'canAgentTrainingAuthor',
  },
];

/** 智能体权限点（方案 §8.1，与 src/services/admin/constants.ts 保持一致） */
export const AGENT_PERMISSIONS = [
  { code: 'agent:read', name: '智能体只读', desc: '查看总览、编排、安全与会话证据链' },
  { code: 'agent:write', name: '智能体操作', desc: '触发诊断、生成工单草稿与简报' },
  { code: 'agent:train:learn', name: '实训学习', desc: '参加课程、沙盘演练与考试' },
  { code: 'agent:train:author', name: '实训编制', desc: '维护课程、情景与题库，审核发布' },
  { code: 'agent:train:review', name: '实训复评', desc: '复核 AI 评分与申诉，查看他人档案' },
  { code: 'agent:train:admin', name: '实训管理', desc: '沙盘重置、配额与数据源配置' },
];

/** 实训沙盘隔离约定（方案 §5.4） */
export const TRAIN_ISOLATION = [
  { key: 'db', item: '数据库', rule: '独立库 <prod_db>_train，生产账号不可达', status: '未接入' },
  { key: 'ns', item: '命名空间', rule: '请求头 X-Agent-Sandbox，跨命名空间调用直接拒绝', status: '未接入' },
  { key: 'twin', item: '3D 沙盘', rule: 'datacenter_code=DC-TRAIN-*，前端只读该编码', status: '未接入' },
  { key: 'reset', item: '每日重置', rule: 'ops_scheduler_lock 保证单实例，历史归档', status: '未接入' },
  { key: 'metric', item: '指标隔离', rule: '实训数据不进 ops_model_eval，避免污染评估', status: '已约定' },
];
