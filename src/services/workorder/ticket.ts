/**
 * 工单业务方法
 *
 * 所有页面组件通过这里的方法操作工单，不直接调用 itopRequest。
 * 本文件按照本机 iTop 3.3 的真实 REST 契约实现：
 *   1. 没有 core/search，列表查询走 core/get + OQL（key = "SELECT ..."）
 *   2. core/update、core/delete、core/apply_stimulus 都必须带 class / key / fields / comment
 *   3. iTop 没有自定义扩展字段，CI 绑定 / 告警 ID / 风险 / 回滚方案
 *      统一编码进 description 的 [DC3D_META]{...}[/DC3D_META] 块
 */

import { itopRequest, objectsToArray, splitItopKey, buildItopKey } from './itopClient';
import { request } from '@umijs/max';
import { getCabinets } from '@/services/idc/cabinet';
import { getDevices } from '@/services/idc/device';
import { appendAuditLog } from '@/services/admin/audit';
import { findSlaPolicyById } from '@/services/admin/standard';
import type {
  WorkOrder,
  TicketType,
  TicketFilter,
  TicketPageResult,
  CreateTicketParams,
  TicketHistoryEntry,
  TicketTransitionInput,
  CIBinding,
  TicketPriority,
  SlaInfo,
} from './types';
import {
  ITOP_CLASS,
  STATUS_DISPLAY,
  buildTicketAuditSnapshot,
  computePriority,
  classToTicketType,
  diffTicketAudit,
  parseStatus,
  validateTransition,
} from './types';

// ============================================================
// CI → 所属机房映射（数据权限过滤用，模块级缓存）
// ============================================================

let ciRoomMapPromise: Promise<Map<string, string>> | null = null;

/** 机柜/设备 ID → 机房 ID；设备经其机柜反查 */
function getCIRoomMap(): Promise<Map<string, string>> {
  if (!ciRoomMapPromise) {
    ciRoomMapPromise = Promise.all([
      getCabinets({ current: 1, pageSize: 1000 }),
      getDevices({ current: 1, pageSize: 1000 }),
    ])
      .then(([cabinetRes, deviceRes]) => {
        const map = new Map<string, string>();
        (cabinetRes?.data ?? []).forEach((cabinet) => {
          map.set(cabinet.id, cabinet.datacenterId);
        });
        (deviceRes?.data ?? []).forEach((device) => {
          const roomId = device.cabinetId
            ? map.get(device.cabinetId)
            : undefined;
          if (roomId) map.set(device.id, roomId);
        });
        return map;
      })
      .catch(() => new Map<string, string>());
  }
  return ciRoomMapPromise;
}

// ============================================================
// description 内的元数据块
// ============================================================

const META_START = '[DC3D_META]';
const META_END = '[/DC3D_META]';

interface TicketMeta {
  alarm?: string;
  risk?: 'high' | 'medium' | 'low';
  rollback?: string;
  requester?: string;
  assignee?: string;
  priority?: TicketPriority;
  ci?: CIBinding[];
  slaPolicyId?: string;
}

/** 去掉 iTop 自动转换出的 HTML 标签，保留纯文本 */
function stripHtml(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/** 从 description 中解析元数据块 */
function extractMeta(description?: unknown): { text: string; meta: TicketMeta } {
  if (!description || typeof description !== 'string') {
    return { text: '', meta: {} };
  }
  const re = /\[DC3D_META\]([\s\S]*?)\[\/DC3D_META\]/;
  const matched = description.match(re);
  if (!matched) {
    return { text: stripHtml(description), meta: {} };
  }
  let meta: TicketMeta = {};
  try {
    meta = JSON.parse(matched[1]);
  } catch {
    meta = {};
  }
  return {
    text: stripHtml(description.replace(re, '')).trim(),
    meta,
  };
}

/** 把业务描述 + 元数据块拼成 iTop description */
function buildDescription(text: string | undefined, meta: TicketMeta): string {
  const cleanMeta: Record<string, unknown> = {};
  Object.entries(meta).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value) && value.length === 0) return;
    cleanMeta[key] = value;
  });

  const parts: string[] = [];
  if (text) parts.push(text);
  if (Object.keys(cleanMeta).length > 0) {
    parts.push(`${META_START}${JSON.stringify(cleanMeta)}${META_END}`);
  }
  return parts.join('\n\n');
}

// ============================================================
// iTop 字段 → WorkOrder
// ============================================================

function toLevel(value: unknown): 1 | 2 | 3 | 4 {
  const n = Number(value);
  if (n >= 1 && n <= 4) return n as 1 | 2 | 3 | 4;
  return 3;
}

function parseITopDate(value: unknown): string | undefined {
  if (!value || typeof value !== 'string') return undefined;
  return value;
}

function computeSla(
  fields: Record<string, unknown>,
  slaPolicyId?: string,
  creationDate?: string,
): SlaInfo | undefined {
  let ttr = parseITopDate(fields.ttr_escalation_deadline);
  let tto = parseITopDate(fields.tto_escalation_deadline);
  const policy = findSlaPolicyById(slaPolicyId);
  const createdMs = creationDate
    ? new Date(creationDate.replace(' ', 'T')).getTime()
    : Number.NaN;

  // iTop 未配置 SLT 时，按标准管理中的策略生成同样的双倒计时。
  if (policy?.enabled && Number.isFinite(createdMs)) {
    if (!tto) {
      tto = new Date(
        createdMs + policy.responseMinutes * 60_000,
      ).toISOString();
    }
    if (!ttr) {
      ttr = new Date(createdMs + policy.resolveMinutes * 60_000).toISOString();
    }
  }
  if (!ttr && !tto) return undefined;

  const toMs = (v?: string) =>
    v ? new Date(v.replace(' ', 'T')).getTime() : undefined;
  const resolveMs = toMs(ttr);
  const responseMs = toMs(tto);
  const now = Date.now();
  const responseRemainingMs =
    responseMs !== undefined ? responseMs - now : undefined;
  const resolveRemainingMs = resolveMs !== undefined ? resolveMs - now : undefined;
  const remainingList = [resolveRemainingMs, responseRemainingMs].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  const minRemaining = remainingList.length ? Math.min(...remainingList) : 0;
  const warnPercent = (policy?.warnPercent ?? 25) / 100;
  const warning = policy
    ? (responseRemainingMs !== undefined &&
        responseRemainingMs <= policy.responseMinutes * 60_000 * warnPercent) ||
      (resolveRemainingMs !== undefined &&
        resolveRemainingMs <= policy.resolveMinutes * 60_000 * warnPercent)
    : minRemaining < 3600_000;

  return {
    responseDeadline: tto,
    resolveDeadline: ttr,
    responseRemainingMs,
    resolveRemainingMs,
    status: minRemaining < 0 ? 'breached' : warning ? 'warning' : 'normal',
  };
}

/** 把 iTop 原始对象转成前端统一的 WorkOrder */
function mapToWorkOrder(
  itopKey: string,
  fields: Record<string, unknown>,
  type: TicketType,
): WorkOrder {
  const itopStatus = (fields.status as string) || 'new';
  const display = STATUS_DISPLAY[itopStatus] ?? {
    label: itopStatus,
    color: 'default',
  };

  const { text, meta } = extractMeta(fields.description);

  const impact = toLevel(fields.impact);
  const urgency = toLevel(fields.urgency);
  const rawPriority = Number(fields.priority);
  const priority: TicketPriority =
    meta.priority ??
    ({
      impact,
      urgency,
      priority:
        Number.isFinite(rawPriority) && rawPriority >= 1 && rawPriority <= 5
          ? (rawPriority as 1 | 2 | 3 | 4 | 5)
          : computePriority(impact, urgency),
    } as TicketPriority);

  const assigneeName =
    (fields.agent_name as string) || meta.assignee || undefined;
  const requesterName =
    (fields.caller_name as string) ||
    meta.requester ||
    (fields.org_name as string) ||
    '未指定';
  // iTop 的 Change 有 creation_date（创建时间），而 Incident / UserRequest
  // 没有该字段，创建时间即 start_date（Ticket 基类在创建时写入）。
  const createTime =
    (fields.creation_date as string) ||
    (fields.start_date as string) ||
    (fields.last_update as string) ||
    new Date().toISOString();

  return {
    id: itopKey,
    itopKey,
    ref: (fields.ref as string) || undefined,
    type,
    title: (fields.title as string) || '(无标题)',
    description: text || undefined,
    ciBindings: meta.ci ?? [],
    itopStatus,
    statusLabel: display.label,
    statusColor: display.color,
    requester: requesterName,
    assignee: assigneeName,
    assigneeId:
      fields.agent_id && fields.agent_id !== '0'
        ? String(fields.agent_id)
        : undefined,
    priority,
    createTime,
    updateTime: (fields.last_update as string) || new Date().toISOString(),
    closeTime: (fields.close_date as string) || undefined,
    slaInfo: computeSla(fields, meta.slaPolicyId, createTime),
    slaPolicyId: meta.slaPolicyId,
    relatedAlarmId: meta.alarm,
    changeRisk:
      meta.risk || (fields.change_risk as WorkOrder['changeRisk']) || undefined,
    rollbackPlan:
      meta.rollback ||
      (fields.rollback_plan as string) ||
      (fields.fallback_plan as string) ||
      undefined,
    solution: (fields.solution as string) || undefined,
    startDate: (fields.start_date as string) || undefined,
    endDate: (fields.end_date as string) || undefined,
  };
}

/**
 * 业务操作人默认账号：创建工单时默认申请人，也是“我的待办”的归属人。
 * iTop 的 API 账号（ITOP_API_USER）通常是服务账号、没有关联 Person，不能用于统计归属。
 */
export const DEFAULT_OPERATOR = (process.env.ITOP_OPERATOR || 'admin').trim();

/**
 * 当前操作人在 iTop 中对应的处理人（登录名 + Person 显示名）。
 * 列表“我的待办”用名称集合比对，避免 mock 用户名与 iTop 显示名不一致导致恒为 0。
 */
export async function getCurrentAgent(): Promise<{
  id: string;
  name: string;
  login: string;
} | null> {
  const login = DEFAULT_OPERATOR;
  if (!login) return null;

  const id = await resolvePersonId(login);
  if (!id) return null;

  const res = await itopRequest({
    operation: 'core/get',
    class: 'Person',
    key: `SELECT Person WHERE id = ${Number(id)}`,
    output_fields: 'id,friendlyname',
    limit: 1,
  });
  const person = res.code === 0 ? objectsToArray(res)[0] : undefined;

  return {
    id,
    name: (person?.fields?.friendlyname as string) || login,
    login,
  };
}

// ============================================================
// Person / Organization 解析（iTop 外键必须是数字 ID）
// ============================================================

const personCache = new Map<string, string | null>();
let defaultOrgIdCache: string | null = null;

function escapeOql(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/** 把登录名 / 姓名解析成 iTop Person ID */
async function resolvePersonId(query?: string): Promise<string | null> {
  const keyword = (query || '').trim();
  if (!keyword) return null;
  if (/^\d+$/.test(keyword)) return keyword;
  if (personCache.has(keyword)) return personCache.get(keyword) ?? null;

  const escaped = escapeOql(keyword);

  // 1) 先按登录名查 UserLocal，取 contactid（即 Person ID）
  const userRes = await itopRequest({
    operation: 'core/get',
    class: 'UserLocal',
    key: `SELECT UserLocal WHERE login = '${escaped}'`,
    output_fields: 'id,login,contactid',
    limit: 1,
  });
  if (userRes.code === 0) {
    const user = objectsToArray(userRes)[0];
    const contactId = user?.fields?.contactid as string | undefined;
    if (contactId && contactId !== '0') {
      personCache.set(keyword, contactId);
      return contactId;
    }
  }

  // 2) 再按姓名模糊匹配 Person
  const personRes = await itopRequest({
    operation: 'core/get',
    class: 'Person',
    key: `SELECT Person WHERE friendlyname LIKE '%${escaped}%'`,
    limit: 1,
  });
  if (personRes.code === 0) {
    const person = objectsToArray(personRes)[0];
    if (person) {
      personCache.set(keyword, person.key);
      return person.key;
    }
  }

  personCache.set(keyword, null);
  return null;
}

/**
 * 把班组名称 / ID 解析成 iTop Team ID。
 * Change 的 ev_assign 会进入 assigned 状态，iTop 要求 team_id 必填。
 */
async function resolveTeamId(query?: string): Promise<string | null> {
  const keyword = (query || '').trim();
  if (/^\d+$/.test(keyword)) return keyword;

  const res = await itopRequest({
    operation: 'core/get',
    class: 'Team',
    key: keyword
      ? `SELECT Team WHERE friendlyname LIKE '%${escapeOql(keyword)}%'`
      : 'SELECT Team',
    output_fields: 'id,friendlyname',
    limit: 1,
  });
  if (res.code !== 0) return null;
  return objectsToArray(res)[0]?.key ?? null;
}

/** 获取默认组织 ID（创建工单必填） */
async function getDefaultOrgId(): Promise<string> {
  if (defaultOrgIdCache) return defaultOrgIdCache;

  const res = await itopRequest({
    operation: 'core/get',
    class: 'Organization',
    key: 'SELECT Organization',
    limit: 1,
  });
  const first = res.code === 0 ? objectsToArray(res)[0] : undefined;
  defaultOrgIdCache = first?.key ?? '1';
  return defaultOrgIdCache;
}

// ============================================================
// 查询
// ============================================================

function buildWhere(filter: TicketFilter): string {
  const clauses: string[] = [];

  if (filter.status && filter.status.length > 0) {
    const statusClause = filter.status
      .map((status) => `status = '${escapeOql(status)}'`)
      .join(' OR ');
    clauses.push(`(${statusClause})`);
  }

  if (filter.keyword && filter.keyword.trim()) {
    const kw = escapeOql(filter.keyword.trim());
    clauses.push(`(title LIKE '%${kw}%' OR description LIKE '%${kw}%')`);
  }

  return clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
}

/** 工单分页列表（带筛选） */
export async function listTickets(
  filter: TicketFilter,
): Promise<TicketPageResult> {
  // Ticket 基类查询不会返回子类字段（status/impact 等），因此必须按具体类分别查询
  const types: TicketType[] =
    filter.type && filter.type.length > 0
      ? filter.type
      : ['incident', 'change', 'service_request'];

  const where = buildWhere(filter);
  const offset = (filter.page - 1) * filter.pageSize;
  // 多类合并后无法用 iTop 的 page 参数，这里按“需要的前 N 条”拉取再前端切片
  const fetchLimit = Math.min(
    Math.max(filter.page * filter.pageSize, filter.pageSize),
    2000,
  );

  const results = await Promise.all(
    types.map(async (type) => {
      const className = ITOP_CLASS[type];
      const oql = `SELECT ${className}${where}`;

      const [pageRes, countRes] = await Promise.all([
        itopRequest({
          operation: 'core/get',
          class: className,
          key: oql,
          limit: fetchLimit,
          page: 1,
        }),
        itopRequest({
          operation: 'core/get',
          class: className,
          key: oql,
          output_fields: 'id',
          limit: 5000,
        }),
      ]);

      if (pageRes.code !== 0) {
        console.warn('[ticket] listTickets failed:', className, pageRes.message);
        return {
          items: [] as WorkOrder[],
          count: 0,
          error: `${className}: ${pageRes.message || '查询失败'}`,
        };
      }

      const items = objectsToArray(pageRes).map((obj) =>
        mapToWorkOrder(
          buildItopKey(obj.class, obj.key),
          obj.fields as Record<string, unknown>,
          classToTicketType(obj.class),
        ),
      );
      const count =
        countRes.code === 0 ? objectsToArray(countRes).length : items.length;

      return { items, count, error: '' };
    }),
  );

  let all = results.flatMap((result) => result.items);
  const serverCount = results.reduce((sum, result) => sum + result.count, 0);

  // 前端二次过滤（负责人 / CI / 时间范围）
  if (filter.assignee) {
    all = all.filter((wo) => wo.assignee === filter.assignee);
  }
  if (filter.ciId) {
    all = all.filter((wo) =>
      wo.ciBindings.some((ci) => ci.id === filter.ciId),
    );
  }
  // 数据权限：仅保留绑定授权机房 CI 的工单
  // 机柜 / 设备 CI 通过资产关系反查所属机房，避免只绑设备时被误过滤
  if (filter.roomIds?.length) {
    const roomIds = new Set(filter.roomIds);
    const ciRoomMap = await getCIRoomMap();
    all = all.filter((wo) =>
      wo.ciBindings.some((ci) => {
        if (ci.type === 'datacenter') return roomIds.has(ci.id);
        const roomId = ciRoomMap.get(ci.id);
        return !!roomId && roomIds.has(roomId);
      }),
    );
  }
  if (filter.startTime) {
    const start = new Date(filter.startTime).getTime();
    all = all.filter((wo) => new Date(wo.createTime).getTime() >= start);
  }
  if (filter.endTime) {
    const end = new Date(filter.endTime).getTime();
    all = all.filter((wo) => new Date(wo.createTime).getTime() <= end);
  }

  // 统一按创建时间倒序
  all.sort(
    (a, b) =>
      new Date(b.createTime.replace(' ', 'T')).getTime() -
      new Date(a.createTime.replace(' ', 'T')).getTime(),
  );

  const hasClientFilter = !!(
    filter.assignee ||
    filter.ciId ||
    filter.roomIds?.length ||
    filter.startTime ||
    filter.endTime
  );
  const total = hasClientFilter ? all.length : serverCount;
  const error = results
    .map((result) => result.error)
    .filter(Boolean)
    .join('; ');

  return {
    data: all.slice(offset, offset + filter.pageSize),
    total: Math.max(total, all.length),
    error: error || undefined,
  };
}

/** 获取单个工单详情 */
export async function getTicket(itopKey: string): Promise<WorkOrder | null> {
  const { className, id } = splitItopKey(itopKey);
  if (!className || !id) return null;

  const response = await itopRequest({
    operation: 'core/get',
    class: className,
    key: id,
  });

  if (response.code !== 0) {
    console.warn('[ticket] getTicket failed:', itopKey, response.message);
    return null;
  }

  const obj = objectsToArray(response)[0];
  if (!obj) return null;

  return mapToWorkOrder(
    buildItopKey(obj.class, obj.key),
    obj.fields as Record<string, unknown>,
    classToTicketType(obj.class),
  );
}

/**
 * 获取工单流转历史
 *
 * iTop 3.3 已移除 LogEntry 类，活动日志以 CaseLog 形式存在对象内部；
 * REST 返回的 private_log.entries 在 API 场景下为空。
 * 因此这里从工单自身的生命周期时间字段合成时间线，保证详情页有内容。
 */
export async function getTicketHistory(
  itopKey: string,
): Promise<TicketHistoryEntry[]> {
  const { className, id } = splitItopKey(itopKey);
  if (!className || !id) return [];

  const response = await itopRequest({
    operation: 'core/get',
    class: className,
    key: id,
  });
  if (response.code !== 0) return [];

  const obj = objectsToArray(response)[0];
  if (!obj) return [];

  const fields = obj.fields as Record<string, unknown>;
  const author =
    (fields.agent_name as string) || (fields.caller_name as string) || '系统';

  const entries: TicketHistoryEntry[] = [
    {
      date:
        (fields.creation_date as string) ||
        (fields.start_date as string) ||
        (fields.last_update as string) ||
        '',
      author,
      action: '创建工单',
      comment: (fields.title as string) || '',
    },
  ];

  const push = (date?: unknown, action?: string) => {
    if (typeof date === 'string' && date) {
      entries.push({ date, author, action: action || '', comment: '' });
    }
  };

  push(fields.assignment_date, '指派处理');
  push(fields.last_pending_date, '挂起');
  push(fields.resolution_date, '标记已解决');
  push(fields.close_date, '关闭工单');

  return entries
    .filter((entry) => entry.date)
    .sort(
      (a, b) =>
        new Date(a.date.replace(' ', 'T')).getTime() -
        new Date(b.date.replace(' ', 'T')).getTime(),
    );
}

// ============================================================
// 写操作
// ============================================================

const CREATE_COMMENT: Record<TicketType, string> = {
  incident: '通过 3D 数据中心创建故障工单',
  change: '通过 3D 数据中心创建变更工单',
  service_request: '通过 3D 数据中心创建服务请求',
};

/**
 * 变更工单闭环 → 资产变更：工单关闭时通知 CI 同步 webhook。
 * 仅变更工单（change）且状态进入 closed 时触发，异步不阻塞主流程。
 */
async function notifyCISync(workOrder: WorkOrder): Promise<void> {
  if (workOrder.type !== 'change') return;
  try {
    await request('/api/sync/ci-webhook', {
      method: 'POST',
      data: {
        ticketId: workOrder.itopKey,
        ticketType: workOrder.type,
        title: workOrder.title,
        ciBindings: workOrder.ciBindings,
        operator: workOrder.assignee || 'system',
      },
    });
  } catch (e) {
    console.warn('[ticket] CI 同步 webhook 通知失败（不影响工单关闭）:', e);
  }
}

/** 创建工单 */
export async function createTicket(
  params: CreateTicketParams,
): Promise<WorkOrder | null> {
  const className = ITOP_CLASS[params.type];
  const orgId = await getDefaultOrgId();

  const fields: Record<string, unknown> = {
    title: params.title,
    description: buildDescription(params.description, {
      alarm: params.relatedAlarmId,
      risk: params.changeRisk,
      rollback: params.rollbackPlan,
      requester: params.requester,
      assignee: params.assignee,
      priority: params.priority,
      ci: params.ciBindings,
      slaPolicyId: params.slaPolicyId,
    }),
    org_id: orgId,
  };

  if (params.type === 'change') {
    // Change 没有 impact/urgency/priority 字段
    fields.category = 'hardware';
    if (params.rollbackPlan) fields.fallback_plan = params.rollbackPlan;
  } else {
    fields.impact = params.priority.impact;
    fields.urgency = params.priority.urgency;
  }

  const callerId = await resolvePersonId(params.requester);
  if (callerId) fields.caller_id = callerId;

  if (params.assignee) {
    const agentId = await resolvePersonId(params.assignee);
    if (agentId) fields.agent_id = agentId;
  }

  const response = await itopRequest({
    operation: 'core/create',
    class: className,
    fields,
    comment: CREATE_COMMENT[params.type],
  });

  if (response.code !== 0) {
    console.error('[ticket] createTicket failed:', response.message);
    return null;
  }

  const obj = objectsToArray(response)[0];
  if (!obj) return null;

  const created = mapToWorkOrder(
    buildItopKey(obj.class, obj.key),
    obj.fields as Record<string, unknown>,
    params.type,
  );
  void appendAuditLog({
    action: 'create',
    targetType: 'workorder',
    targetId: created.itopKey,
    detail: `创建工单：${created.title}`,
    after: JSON.stringify(buildTicketAuditSnapshot(created)),
  });
  return created;
}

/** 更新工单可编辑字段（标题 / 描述 / 负责人） */
export async function updateTicket(
  itopKey: string,
  changes: Partial<Pick<WorkOrder, 'title' | 'description' | 'assignee'>>,
): Promise<boolean> {
  const { className, id } = splitItopKey(itopKey);
  if (!className || !id) return false;

  const current = await getTicket(itopKey);
  const fields: Record<string, unknown> = {};
  if (changes.title !== undefined) fields.title = changes.title;

  if (changes.description !== undefined || changes.assignee !== undefined) {
    fields.description = buildDescription(
      changes.description ?? current?.description,
      {
        assignee: changes.assignee ?? current?.assignee,
        alarm: current?.relatedAlarmId,
        risk: current?.changeRisk,
        rollback: current?.rollbackPlan,
        priority: current?.priority,
        ci: current?.ciBindings,
        requester: current?.requester,
        slaPolicyId: current?.slaPolicyId,
      },
    );
  }

  if (changes.assignee !== undefined) {
    const agentId = await resolvePersonId(changes.assignee);
    // 找不到 iTop Person 时，上方 META 中的负责人仍可用于前端展示。
    if (agentId) fields.agent_id = agentId;
  }

  if (Object.keys(fields).length === 0) return false;

  const response = await itopRequest({
    operation: 'core/update',
    class: className,
    key: id,
    fields,
    comment: '更新工单信息',
  });

  if (response.code === 0) {
    const after =
      (await getTicket(itopKey)) || ({ ...current, ...changes, itopKey } as Partial<WorkOrder>);
    const diff = diffTicketAudit(current || { itopKey }, after);
    const changedFields = Array.from(
      new Set([...Object.keys(diff.before), ...Object.keys(diff.after)]),
    );
    void appendAuditLog({
      action: 'update',
      targetType: 'workorder',
      targetId: itopKey,
      detail: `更新工单字段：${(changedFields.length ? changedFields : Object.keys(changes)).join('、')}`,
      before: JSON.stringify(diff.before),
      after: JSON.stringify(diff.after),
    });
  }
  return response.code === 0;
}

/**
 * 状态流转（iTop apply_stimulus）
 *
 * 注意：iTop 3.3 该动词强制要求 class / key / fields / comment 四个参数，
 * key 必须是纯数字 ID。
 */
export async function transitionTicket(
  itopKey: string,
  stimulus: string,
  comment?: string,
  input: TicketTransitionInput = {},
): Promise<boolean> {
  const { className, id } = splitItopKey(itopKey);
  if (!className || !id) return false;

  const current = await getTicket(itopKey);

  // P4-1 状态机前置校验：非法流转直接拒绝，避免越级/回退错乱
  if (current?.itopStatus) {
    const verdict = validateTransition(
      current.type || classToTicketType(className),
      parseStatus(current.itopStatus),
      stimulus,
      input,
    );
    if (!verdict.ok) {
      console.error('[ticket] transitionTicket rejected:', verdict.error);
      return false;
    }
  }

  const fields: Record<string, unknown> = {};
  if (input.solution) fields.solution = input.solution;
  if (input.startDate) fields.start_date = input.startDate;
  if (input.endDate) fields.end_date = input.endDate;
  if (input.assignee) {
    const agentId = await resolvePersonId(input.assignee);
    if (!agentId) {
      console.error('[ticket] transitionTicket failed: 找不到负责人', input.assignee);
      return false;
    }
    fields.agent_id = agentId;
  }

  // Change 状态机：new → ev_assign 会进入 assigned，iTop 强制要求
  // team_id / agent_id / changemanager_id；assigned → ev_plan 进入 planned，
  // 强制要求 start_date / end_date / fallback_plan。缺少时 iTop 直接报 100。
  if (className === 'Change' && stimulus === 'ev_assign') {
    const teamId = await resolveTeamId(input.teamName);
    if (!teamId) {
      console.error('[ticket] transitionTicket failed: 找不到处理班组', input.teamName);
      return false;
    }
    fields.team_id = teamId;

    const managerId = await resolvePersonId(
      input.changeManager || input.assignee || current?.assignee || DEFAULT_OPERATOR,
    );
    if (!managerId) {
      console.error('[ticket] transitionTicket failed: 找不到变更经理', input.changeManager);
      return false;
    }
    fields.changemanager_id = managerId;
  }

  if (className === 'Change' && stimulus === 'ev_plan') {
    const fallbackPlan =
      input.rollbackPlan?.trim() || current?.rollbackPlan?.trim() || '';
    if (!input.startDate || !input.endDate) {
      console.error('[ticket] transitionTicket failed: Change 规划必须填写计划开始/结束时间');
      return false;
    }
    if (!fallbackPlan) {
      console.error('[ticket] transitionTicket failed: Change 规划必须填写回滚方案（fallback_plan）');
      return false;
    }
    fields.fallback_plan = fallbackPlan;
  }

  const response = await itopRequest({
    operation: 'core/apply_stimulus',
    class: className,
    key: id,
    fields,
    stimulus,
    comment: comment || input.solution || `状态流转：${stimulus}`,
  });

  if (response.code !== 0) {
    console.error('[ticket] transitionTicket failed:', stimulus, response.message);
  } else {
    const returnedStatus = objectsToArray(response)[0]?.fields?.status as
      | string
      | undefined;
    const after = await getTicket(itopKey);
    const fallback: Partial<WorkOrder> = {
      ...current,
      itopKey,
      itopStatus: after?.itopStatus || returnedStatus || current?.itopStatus || '',
      assignee: input.assignee ?? current?.assignee,
      solution: input.solution ?? current?.solution,
      startDate: input.startDate ?? current?.startDate,
      endDate: input.endDate ?? current?.endDate,
    };
    const diff = diffTicketAudit(current || { itopKey }, after || fallback);
    void appendAuditLog({
      action: 'transition',
      targetType: 'workorder',
      targetId: itopKey,
      detail: `状态流转：${current?.statusLabel || current?.itopStatus || '未知'} → ${after?.statusLabel || returnedStatus || stimulus}${comment ? `（${comment}）` : ''}`,
      before: JSON.stringify(diff.before),
      after: JSON.stringify({ ...diff.after, stimulus }),
    });

    // 变更工单闭环 → 触发资产 CI 同步
    const finalStatus = parseStatus(after?.itopStatus || returnedStatus || '');
    if (current?.type === 'change' && finalStatus === 'closed') {
      void notifyCISync(after || ({ ...current, itopStatus: finalStatus } as WorkOrder));
    }
  }
  return response.code === 0;
}

/** 删除工单 */
export async function deleteTicket(itopKey: string): Promise<boolean> {
  const { className, id } = splitItopKey(itopKey);
  if (!className || !id) return false;

  const current = await getTicket(itopKey);
  const response = await itopRequest({
    operation: 'core/delete',
    class: className,
    key: id,
    comment: '删除工单',
  });
  if (response.code === 0) {
    void appendAuditLog({
      action: 'delete',
      targetType: 'workorder',
      targetId: itopKey,
      detail: `删除工单：${current?.title || itopKey}`,
      before: JSON.stringify(buildTicketAuditSnapshot(current || { itopKey })),
    });
  }
  return response.code === 0;
}
