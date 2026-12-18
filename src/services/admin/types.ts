import type { CIBinding } from '@/services/workorder';

/**
 * 后台管理模块 · 类型定义
 *
 * 本阶段（Phase 2）数据均保存在 localStorage Mock，
 * 后续接真实后端时只需替换 services/admin 层实现，页面不动。
 */

/** 预设角色编码 */
export type RoleCode = 'admin' | 'engineer' | 'operator' | 'viewer';

/** 数据权限范围 */
export interface DataScope {
  type: 'all' | 'rooms' | 'teams';
  /** 允许访问的机房 ID（dc-*） */
  roomIds?: string[];
  /** 允许访问的班组 ID（预留） */
  teamIds?: string[];
}

/** 后台用户 */
export interface AdminUser {
  id: string;
  username: string;
  name: string;
  email?: string;
  department?: string;
  role: RoleCode;
  status: 'active' | 'disabled';
  dataScope: DataScope;
  createdAt?: string;
}

/** 角色 */
export interface Role {
  code: RoleCode;
  name: string;
  description?: string;
  permissions: string[];
  /** 内置角色不可删除 */
  builtin?: boolean;
}

/** 权限项定义 */
export interface PermissionDefinition {
  code: string;
  name: string;
  group: string;
  description?: string;
}

/** 菜单树节点 */
export interface MenuNode {
  key: string;
  title: string;
  path?: string;
  children?: MenuNode[];
}

/** 数据标准域 */
export type DataStandardDomain = 'room' | 'resource' | 'power' | 'network';

/** 数据标准字段类型 */
export type DataStandardType = 'string' | 'number' | 'boolean' | 'enum' | 'date';

/** 数据标准项（机房 / 资源 / 电源 / 网络统一标准） */
export interface DataStandard {
  id: string;
  /** 所属数据域 */
  domain: DataStandardDomain;
  /** 标准编码，域内唯一 */
  code: string;
  /** 标准名称 */
  name: string;
  /** 所属分类 */
  category: string;
  /** 字段类型 */
  dataType: DataStandardType;
  /** 计量单位 */
  unit?: string;
  /** 取值范围 / 枚举值，如 18-27、A|B|C */
  valueRange?: string;
  /** 是否必填 */
  required: boolean;
  /** 是否启用 */
  enabled: boolean;
  /** 标准版本 */
  version: string;
  /** 标准说明 */
  description?: string;
  /** 最近更新时间 */
  updatedAt: string;
}

/** CI 同步日志 */
export interface SyncLog {
  id: string;
  startedAt: string;
  finishedAt?: string;
  mode: 'full' | 'incremental';
  created: number;
  updated: number;
  failed: number;
  status: 'running' | 'success' | 'partial' | 'failed';
  message?: string;
}

/** CI 同步状态 */
export interface SyncState {
  /** 最近一次同步完成时间 */
  lastSyncAt: string | null;
  /** 已同步 CI 数量 */
  syncedCount: number;
  /** 是否有同步任务正在执行 */
  running: boolean;
}

// ============================================================
// Phase 3：标准管理
// ============================================================

export type TicketTypeCode = 'incident' | 'change' | 'service_request';

/** 服务目录 */
export interface ServiceCatalogItem {
  id: string;
  category: string;
  ticketType: TicketTypeCode;
  defaultTeam: string;
  /** 关联 SLA 策略 */
  slaPolicyId?: string;
  /** 默认影响度 / 紧急度，用于自动带出优先级 */
  impact?: 1 | 2 | 3 | 4;
  urgency?: 1 | 2 | 3 | 4;
  description?: string;
  enabled: boolean;
  sort: number;
}

/** SLA 策略（按优先级） */
export interface SlaPolicy {
  id: string;
  name: string;
  priority: 1 | 2 | 3 | 4 | 5;
  responseMinutes: number;
  resolveMinutes: number;
  /** 剩余百分比低于该值时预警 */
  warnPercent: number;
  enabled: boolean;
}

/** 变更窗口 */
export interface ChangeWindow {
  id: string;
  name: string;
  /** 0=周日 … 6=周六 */
  weekdays: number[];
  startTime: string;
  endTime: string;
  roomIds: string[];
  freeze: boolean;
  enabled: boolean;
}

/** 工单模板 */
export interface TicketTemplate {
  id: string;
  name: string;
  ticketType: TicketTypeCode;
  titleTemplate: string;
  descriptionTemplate?: string;
  ciBindings: CIBinding[];
  slaPolicyId?: string;
  enabled: boolean;
}

// ============================================================
// Phase 3：合规管理
// ============================================================

/** 审计日志 */
export interface AuditLog {
  id: string;
  time: string;
  operator: string;
  /** create / update / transition / export / login 等 */
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  before?: string;
  after?: string;
}
