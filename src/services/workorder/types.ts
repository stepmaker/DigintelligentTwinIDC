/**
 * 工单模块 · 类型定义
 *
 * 本模块统一前端业务类型，隔离 iTop 原始类型差异。
 * 所有页面组件只消费这里定义的类型，不直接引用 iTop 字段名。
 *
 * 注意：状态机与字段名均以本机 iTop 3.3 实际数据模型为准
 * （见 datamodels/2.x/itop-incident-mgmt-itil、itop-request-mgmt-itil、itop-change-mgmt）。
 */

// ============================================================
// iTop REST API 原始请求/响应
// ============================================================

/** iTop REST API 请求体（JSON 编码后作为 json_data 表单字段提交） */
export interface ITopRequest {
  operation:
    | 'core/create'
    | 'core/update'
    | 'core/get'
    | 'core/get_related'
    | 'core/delete'
    | 'core/apply_stimulus';
  class?: string;
  /** core/get 时是 OQL 查询或对象 ID；core/update/delete/apply_stimulus 时是对象 ID */
  key?: string;
  fields?: Record<string, unknown>;
  output_fields?: string;
  stimulus?: string;
  comment?: string;
  limit?: number;
  page?: number;
  [key: string]: unknown;
}

/** iTop 返回的单个对象 */
export interface ITopObject<T = Record<string, unknown>> {
  class: string;
  key: string; // iTop 内部数字 key（如 "12"）
  fields: T;
}

/** iTop REST API 响应 */
export interface ITopResponse<T = Record<string, unknown>> {
  code: number; // 0 = success，其他 = 失败
  message: string | null;
  objects?: Record<string, ITopObject<T>> | null;
}

// ============================================================
// 前端统一业务类型
// ============================================================

/** 工单类型（对应 iTop 三类 Ticket） */
export type TicketType = 'incident' | 'change' | 'service_request';

/**
 * 统一后的状态枚举（直接使用 iTop 状态机 machine id）
 *
 * Incident / UserRequest: new, assigned, escalated_tto, escalated_ttr,
 *                         pending, waiting_for_approval, approved,
 *                         resolved, closed
 * Change:                 new, assigned, planned, approved, rejected, closed
 */
export type TicketStatus =
  | 'new'
  | 'assigned'
  | 'escalated_tto'
  | 'escalated_ttr'
  | 'pending'
  | 'waiting_for_approval'
  | 'approved'
  | 'planned'
  | 'in_progress'
  | 'resolved'
  | 'verification'
  | 'delivered'
  | 'closed'
  | 'rejected';

/** CI 绑定（用 3d-datacenter 资产主键，不依赖 iTop CI id） */
export interface CIBinding {
  type: 'datacenter' | 'cabinet' | 'device';
  id: string; // 3d-datacenter 的 UUID 主键
  name: string; // 创建时快照显示名
}

/** 优先级（影响度 × 紧急度 → 矩阵算出 priority） */
export interface TicketPriority {
  impact: 1 | 2 | 3 | 4;
  urgency: 1 | 2 | 3 | 4;
  priority: 1 | 2 | 3 | 4 | 5;
}

/** SLA 信息（倒计时用） */
export interface SlaInfo {
  responseDeadline?: string;
  resolveDeadline?: string;
  responseRemainingMs?: number;
  resolveRemainingMs?: number;
  status: 'normal' | 'warning' | 'breached';
}

/** 前端统一工单对象 */
export interface WorkOrder {
  // 核心标识
  id: string; // 前端唯一 ID（暂用 itopKey）
  itopKey: string; // 形如 "Incident::12"
  ref?: string; // iTop 工单号，如 "I-000003"
  type: TicketType;

  // 基本信息
  title: string;
  description?: string;
  ciBindings: CIBinding[];

  // 状态（iTop 原始 + 前端统一显示）
  itopStatus: string; // iTop 状态 machine id，如 "assigned"
  statusLabel: string; // 前端中文显示
  statusColor: string; // antd Tag color

  // 人员
  requester: string;
  assignee?: string;
  /** 负责人 iTop Person ID；名称不可靠时用于精确比对（如“我的待办”） */
  assigneeId?: string;
  participants?: string[];

  // 优先级
  priority: TicketPriority;

  // 时间
  createTime: string;
  updateTime: string;
  closeTime?: string;
  slaInfo?: SlaInfo;
  /** 创建时采用的标准管理 SLA 策略 */
  slaPolicyId?: string;

  // 扩展字段（iTop 无自定义字段，统一编码在 description 的 META 块里）
  relatedAlarmId?: string;
  changeRisk?: 'high' | 'medium' | 'low';
  rollbackPlan?: string;
  solution?: string;
  startDate?: string;
  endDate?: string;

  // 父子关联（预留）
  parentKey?: string;
  relatedTicketKeys?: string[];
}

/** 创建工单参数 */
export interface CreateTicketParams {
  type: TicketType;
  title: string;
  description?: string;
  ciBindings: CIBinding[];
  priority: TicketPriority;
  requester: string;
  assignee?: string;
  relatedAlarmId?: string;
  changeRisk?: 'high' | 'medium' | 'low';
  rollbackPlan?: string;
  slaPolicyId?: string;
}

/** 工单列表过滤参数 */
export interface TicketFilter {
  type?: TicketType[];
  status?: TicketStatus[];
  assignee?: string;
  ciId?: string;
  /** 数据权限：仅返回绑定这些机房 CI 的工单 */
  roomIds?: string[];
  keyword?: string;
  startTime?: string;
  endTime?: string;
  page: number;
  pageSize: number;
}

/** 分页返回 */
export interface TicketPageResult {
  data: WorkOrder[];
  total: number;
  /** 部分或全部 iTop 查询失败时的错误信息 */
  error?: string;
}

/** 工单流转历史条目 */
export interface TicketHistoryEntry {
  date: string;
  author: string;
  action: string;
  comment: string;
}

// ============================================================
// 流转操作（Transition）
// ============================================================

/** 单个可执行的状态流转操作 */
export interface TransitionOption {
  stimulus: string; // iTop apply_stimulus 的 stimulus 参数
  label: string; // 前端按钮文字
  confirmMessage?: string; // 二次确认弹窗内容
}

/** 状态流转时由用户补充的业务字段 */
export interface TicketTransitionInput {
  assignee?: string;
  solution?: string;
  startDate?: string;
  endDate?: string;
  /** 变更工单规划时必填（iTop Change 的 fallback_plan） */
  rollbackPlan?: string;
  /** 变更工单指派时的处理班组名称/ID（iTop 要求 team_id） */
  teamName?: string;
  /** 变更工单指派时的变更经理（iTop 要求 changemanager_id） */
  changeManager?: string;
}

/**
 * 每种工单类型 × 每种状态 → 可用操作列表
 *
 * 来源：本机 iTop 3.3 实际状态机
 *  Incident / UserRequest:
 *    new → ev_assign → assigned
 *    assigned → ev_resolve / ev_pending / ev_reassign
 *    pending → ev_assign → assigned
 *    waiting_for_approval → ev_approve → approved / ev_reject → rejected
 *    approved → ev_assign → assigned
 *    resolved → ev_close → closed / ev_reopen → assigned
 *  Change:
 *    new → ev_assign → assigned
 *    assigned → ev_plan → planned
 *    planned → ev_approve → approved / ev_reject → rejected
 *    approved → ev_finish → closed
 *    rejected → ev_reopen → new
 */
export const TRANSITION_MAP: Record<
  TicketType,
  Partial<Record<TicketStatus, TransitionOption[]>>
> = {
  incident: {
    new: [{ stimulus: 'ev_assign', label: '指派' }],
    escalated_tto: [{ stimulus: 'ev_assign', label: '指派' }],
    assigned: [
      { stimulus: 'ev_resolve', label: '标记已解决' },
      { stimulus: 'ev_pending', label: '挂起', confirmMessage: '确认挂起此工单？' },
      { stimulus: 'ev_reassign', label: '改派' },
    ],
    escalated_ttr: [
      { stimulus: 'ev_resolve', label: '标记已解决' },
      { stimulus: 'ev_pending', label: '挂起', confirmMessage: '确认挂起此工单？' },
      { stimulus: 'ev_reassign', label: '改派' },
    ],
    pending: [{ stimulus: 'ev_assign', label: '恢复处理' }],
    resolved: [
      { stimulus: 'ev_close', label: '关闭' },
      { stimulus: 'ev_reopen', label: '重新打开' },
    ],
    closed: [],
    rejected: [],
  },
  change: {
    new: [{ stimulus: 'ev_assign', label: '指派' }],
    assigned: [{ stimulus: 'ev_plan', label: '提交规划' }],
    planned: [
      { stimulus: 'ev_approve', label: '审批通过' },
      { stimulus: 'ev_reject', label: '驳回', confirmMessage: '确认驳回此变更工单？' },
    ],
    approved: [{ stimulus: 'ev_finish', label: '实施完成并关闭' }],
    rejected: [{ stimulus: 'ev_reopen', label: '重新打开' }],
    closed: [],
  },
  service_request: {
    new: [{ stimulus: 'ev_assign', label: '指派' }],
    escalated_tto: [{ stimulus: 'ev_assign', label: '指派' }],
    assigned: [
      { stimulus: 'ev_resolve', label: '标记已解决' },
      { stimulus: 'ev_pending', label: '挂起', confirmMessage: '确认挂起此工单？' },
      { stimulus: 'ev_reassign', label: '改派' },
    ],
    escalated_ttr: [
      { stimulus: 'ev_resolve', label: '标记已解决' },
      { stimulus: 'ev_pending', label: '挂起', confirmMessage: '确认挂起此工单？' },
      { stimulus: 'ev_reassign', label: '改派' },
    ],
    waiting_for_approval: [
      { stimulus: 'ev_approve', label: '审批通过' },
      { stimulus: 'ev_reject', label: '驳回', confirmMessage: '确认驳回此请求？' },
    ],
    approved: [{ stimulus: 'ev_assign', label: '指派处理' }],
    pending: [{ stimulus: 'ev_assign', label: '恢复处理' }],
    resolved: [
      { stimulus: 'ev_close', label: '关闭' },
      { stimulus: 'ev_reopen', label: '重新打开' },
    ],
    closed: [],
    rejected: [{ stimulus: 'ev_reopen', label: '重新打开' }],
  },
};

// ============================================================
// iTop 状态 → 前端统一显示名
// ============================================================

/** iTop 状态 machine id → 前端显示配置 */
export const STATUS_DISPLAY: Record<string, { label: string; color: string }> = {
  new: { label: '待处理', color: 'default' },
  assigned: { label: '已分派', color: 'blue' },
  pending: { label: '挂起中', color: 'orange' },
  waiting_for_approval: { label: '待审批', color: 'orange' },
  approved: { label: '已审批', color: 'cyan' },
  planned: { label: '已规划', color: 'geekblue' },
  in_progress: { label: '处理中', color: 'processing' },
  resolved: { label: '待验收', color: 'cyan' },
  verification: { label: '验证中', color: 'cyan' },
  delivered: { label: '待确认', color: 'cyan' },
  closed: { label: '已闭环', color: 'green' },
  rejected: { label: '已驳回', color: 'red' },
  escalated_tto: { label: '响应超时', color: 'volcano' },
  escalated_ttr: { label: '解决超时', color: 'volcano' },
};

/** 从 iTop 状态值解析成 TicketStatus 枚举值 */
export function parseStatus(itopStatus: string): TicketStatus {
  const s = (itopStatus || '').toLowerCase().trim();
  if (s in STATUS_DISPLAY) return s as TicketStatus;
  // 兼容历史/英文显示名
  const normalized = s.replace(/\s+/g, '_');
  if (normalized.includes('escalated_tto')) return 'escalated_tto';
  if (normalized.includes('escalated_ttr')) return 'escalated_ttr';
  if (normalized.includes('waiting_for_approval')) return 'waiting_for_approval';
  if (normalized.includes('in_progress') || normalized.includes('approved'))
    return 'approved';
  if (normalized.includes('pending')) return 'pending';
  if (normalized.includes('resolved')) return 'resolved';
  if (normalized.includes('closed')) return 'closed';
  if (normalized.includes('rejected')) return 'rejected';
  if (normalized.includes('planned')) return 'planned';
  if (normalized.includes('assigned')) return 'assigned';
  return 'new';
}

/**
 * iTop 复合 key（如 "Change::19"）含冒号，直接放进 URL 路径时，
 * Windows 下的 dev server 会把它当非法文件名解析并返回 504，导致详情页白屏。
 * 这里用 URL 安全的 "~" 作为分隔符做路径编码。
 */
export function toTicketPathKey(itopKey: string): string {
  return (itopKey || '').replace(/::/g, '~');
}

/** 将路径中的工单 key 还原成 iTop 复合 key（兼容旧的 Change::19 形式） */
export function fromTicketPathKey(param: string): string {
  return (param || '').replace(/~/g, '::');
}

// ============================================================
// iTop 类名映射
// ============================================================

/** 前端 TicketType → iTop Ticket class 名 */
export const ITOP_CLASS: Record<TicketType, string> = {
  incident: 'Incident',
  change: 'Change',
  // iTop 3.x 中没有 ServiceRequest 类，用户请求就是 UserRequest
  service_request: 'UserRequest',
};

/** iTop class 名 → 前端 TicketType */
export function classToTicketType(className: string): TicketType {
  if (className === 'Change') return 'change';
  if (className === 'UserRequest') return 'service_request';
  return 'incident';
}

/** 工单类型显示配置 */
export const TICKET_TYPE_DISPLAY: Record<
  TicketType,
  { label: string; color: string }
> = {
  incident: { label: '故障', color: 'red' },
  change: { label: '变更', color: 'blue' },
  service_request: { label: '请求', color: 'green' },
};

// ============================================================
// 优先级矩阵
// ============================================================

/**
 * 根据 Impact × Urgency 自动算 Priority（1-5）
 * 矩阵数值固定，与 iTop 标准对齐：
 *     U1  U2  U3  U4
 * I1  1   2   3   4
 * I2  2   2   3   4
 * I3  3   3   4   5
 * I4  4   4   5   5
 */
export function computePriority(
  impact: 1 | 2 | 3 | 4,
  urgency: 1 | 2 | 3 | 4,
): 1 | 2 | 3 | 4 | 5 {
  const matrix: Record<number, Record<number, 1 | 2 | 3 | 4 | 5>> = {
    1: { 1: 1, 2: 2, 3: 3, 4: 4 },
    2: { 1: 2, 2: 2, 3: 3, 4: 4 },
    3: { 1: 3, 2: 3, 3: 4, 4: 5 },
    4: { 1: 4, 2: 4, 3: 5, 4: 5 },
  };
  return matrix[impact]?.[urgency] ?? 3;
}

/** 根据 TicketStatus + TicketType 查可用的流转操作 */
export function getTransitions(
  type: TicketType,
  status: TicketStatus,
): TransitionOption[] {
  return TRANSITION_MAP[type]?.[status] ?? [];
}

/** 状态流转校验结果 */
export interface TransitionValidation {
  ok: boolean;
  error?: string;
}

/**
 * 校验状态流转是否合法，并按流转类型强制必填业务字段（P4-1）。
 *
 * 规则：
 *   1. stimulus 必须在当前状态允许的流转列表内，否则拒绝（防越级/回退错乱）；
 *   2. 「标记已解决」必须填写处理说明 solution，作为后续验收依据；
 *   3. 「变更规划」必须提供回滚方案 rollbackPlan（Change 强制 fallback_plan）。
 */
export function validateTransition(
  type: TicketType,
  status: TicketStatus,
  stimulus: string,
  input: TicketTransitionInput = {},
): TransitionValidation {
  const allowed = getTransitions(type, status);
  if (!allowed.some((option) => option.stimulus === stimulus)) {
    const label = STATUS_DISPLAY[status]?.label || status;
    return {
      ok: false,
      error: `当前状态「${label}」不允许执行该操作（stimulus=${stimulus}）`,
    };
  }
  if (stimulus === 'ev_resolve' && !input.solution?.trim()) {
    return { ok: false, error: '标记已解决必须填写处理说明（solution）' };
  }
  if (stimulus === 'ev_plan' && !input.rollbackPlan?.trim()) {
    return { ok: false, error: '变更规划必须填写回滚方案（rollbackPlan）' };
  }
  return { ok: true };
}

/** 优先级数值 → 展示颜色（1 最紧急） */
export function priorityColor(priority: number): string {
  if (priority <= 1) return '#cf1322';
  if (priority === 2) return '#fa541c';
  if (priority === 3) return '#faad14';
  if (priority === 4) return '#52c41a';
  return '#8c8c8c';
}

// ============================================================
// 工单审计快照与字段差异
// ============================================================

export type TicketAuditSnapshot = Record<string, unknown>;

const NON_BUSINESS_AUDIT_FIELDS = new Set([
  'id',
  'statusLabel',
  'statusColor',
  'slaInfo',
  'updateTime',
]);

/** 提取完整业务字段，排除展示字段和自动更新的技术字段。 */
export function buildTicketAuditSnapshot(
  ticket: Partial<WorkOrder>,
): TicketAuditSnapshot {
  return Object.fromEntries(
    Object.entries(ticket).filter(
      ([field, value]) =>
        !NON_BUSINESS_AUDIT_FIELDS.has(field) && value !== undefined,
    ),
  );
}

/** 比较操作前后的完整快照，只保留实际发生变化的字段。 */
export function diffTicketAudit(
  beforeTicket: Partial<WorkOrder>,
  afterTicket: Partial<WorkOrder>,
): { before: TicketAuditSnapshot; after: TicketAuditSnapshot } {
  const before = buildTicketAuditSnapshot(beforeTicket);
  const after = buildTicketAuditSnapshot(afterTicket);
  const changedBefore: TicketAuditSnapshot = {};
  const changedAfter: TicketAuditSnapshot = {};
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);

  fields.forEach((field) => {
    if (JSON.stringify(before[field]) === JSON.stringify(after[field])) return;
    if (before[field] !== undefined) changedBefore[field] = before[field];
    if (after[field] !== undefined) changedAfter[field] = after[field];
  });

  return { before: changedBefore, after: changedAfter };
}
