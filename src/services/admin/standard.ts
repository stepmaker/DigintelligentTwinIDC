/**
 * 后台管理模块 · 标准管理（服务目录 / SLA / 变更窗口 / 工单模板）
 *
 * Mock 阶段使用 localStorage，后续接真实后端只替换本文件。
 */
import {
  DEFAULT_CATALOGS,
  DEFAULT_CHANGE_WINDOWS,
  DEFAULT_SLA_POLICIES,
  DEFAULT_TICKET_TEMPLATES,
} from './constants';
import { readStore, STORAGE_KEYS, writeStore } from './storage';
import type {
  ChangeWindow,
  ServiceCatalogItem,
  SlaPolicy,
  TicketTemplate,
} from './types';

// ---------- 服务目录 ----------

export function getCatalogs(): ServiceCatalogItem[] {
  return readStore<ServiceCatalogItem[]>(
    STORAGE_KEYS.catalogs,
    DEFAULT_CATALOGS,
  ).sort((a, b) => a.sort - b.sort);
}

export function getEnabledCatalogs(): ServiceCatalogItem[] {
  return getCatalogs().filter((item) => item.enabled);
}

export function saveCatalogs(items: ServiceCatalogItem[]): void {
  writeStore(STORAGE_KEYS.catalogs, items);
}

export function createCatalog(
  input: Omit<ServiceCatalogItem, 'id'>,
): ServiceCatalogItem {
  const item: ServiceCatalogItem = { ...input, id: `cat-${Date.now()}` };
  saveCatalogs([...getCatalogs(), item]);
  return item;
}

export function updateCatalog(id: string, patch: Partial<ServiceCatalogItem>): void {
  saveCatalogs(
    getCatalogs().map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  );
}

export function deleteCatalog(id: string): void {
  saveCatalogs(getCatalogs().filter((item) => item.id !== id));
}

// ---------- SLA 策略 ----------

export function getSlaPolicies(): SlaPolicy[] {
  return readStore<SlaPolicy[]>(
    STORAGE_KEYS.slaPolicies,
    DEFAULT_SLA_POLICIES,
  ).sort((a, b) => a.priority - b.priority);
}

export function saveSlaPolicies(items: SlaPolicy[]): void {
  writeStore(STORAGE_KEYS.slaPolicies, items);
}

export function createSlaPolicy(input: Omit<SlaPolicy, 'id'>): SlaPolicy {
  const item: SlaPolicy = { ...input, id: `sla-${Date.now()}` };
  saveSlaPolicies([...getSlaPolicies(), item]);
  return item;
}

export function updateSlaPolicy(id: string, patch: Partial<SlaPolicy>): void {
  saveSlaPolicies(
    getSlaPolicies().map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  );
}

export function deleteSlaPolicy(id: string): void {
  saveSlaPolicies(getSlaPolicies().filter((item) => item.id !== id));
}

/** 按优先级找 SLA 策略 */
export function findSlaPolicyByPriority(priority: number): SlaPolicy | undefined {
  return getSlaPolicies().find(
    (item) => item.enabled && item.priority === priority,
  );
}

export function findSlaPolicyById(id?: string): SlaPolicy | undefined {
  if (!id) return undefined;
  return getSlaPolicies().find((item) => item.id === id);
}

// ---------- 变更窗口 ----------

export function getChangeWindows(): ChangeWindow[] {
  return readStore<ChangeWindow[]>(
    STORAGE_KEYS.changeWindows,
    DEFAULT_CHANGE_WINDOWS,
  );
}

export function saveChangeWindows(items: ChangeWindow[]): void {
  writeStore(STORAGE_KEYS.changeWindows, items);
}

export function createChangeWindow(
  input: Omit<ChangeWindow, 'id'>,
): ChangeWindow {
  const item: ChangeWindow = { ...input, id: `win-${Date.now()}` };
  saveChangeWindows([...getChangeWindows(), item]);
  return item;
}

export function updateChangeWindow(
  id: string,
  patch: Partial<ChangeWindow>,
): void {
  saveChangeWindows(
    getChangeWindows().map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  );
}

export function deleteChangeWindow(id: string): void {
  saveChangeWindows(getChangeWindows().filter((item) => item.id !== id));
}

/** 判断当前时间是否处于冻结期 */
export function isFrozenNow(roomId?: string): boolean {
  const now = new Date();
  const weekday = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  return getChangeWindows().some((window) => {
    if (!window.enabled || !window.freeze) return false;
    if (!window.weekdays.includes(weekday)) return false;
    if (roomId && window.roomIds.length && !window.roomIds.includes(roomId)) {
      return false;
    }
    const [startH, startM] = window.startTime.split(':').map(Number);
    const [endH, endM] = window.endTime.split(':').map(Number);
    return minutes >= startH * 60 + startM && minutes <= endH * 60 + endM;
  });
}

// ---------- 工单模板 ----------

export function getTicketTemplates(): TicketTemplate[] {
  return readStore<TicketTemplate[]>(
    STORAGE_KEYS.ticketTemplates,
    DEFAULT_TICKET_TEMPLATES,
  ).map((item) => ({ ...item, ciBindings: item.ciBindings ?? [] }));
}

export function getEnabledTicketTemplates(
  type?: TicketTemplate['ticketType'],
): TicketTemplate[] {
  return getTicketTemplates().filter(
    (item) => item.enabled && (!type || item.ticketType === type),
  );
}

export function saveTicketTemplates(items: TicketTemplate[]): void {
  writeStore(STORAGE_KEYS.ticketTemplates, items);
}

export function createTicketTemplate(
  input: Omit<TicketTemplate, 'id'>,
): TicketTemplate {
  const item: TicketTemplate = { ...input, id: `tpl-${Date.now()}` };
  saveTicketTemplates([...getTicketTemplates(), item]);
  return item;
}

export function updateTicketTemplate(
  id: string,
  patch: Partial<TicketTemplate>,
): void {
  saveTicketTemplates(
    getTicketTemplates().map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  );
}

export function deleteTicketTemplate(id: string): void {
  saveTicketTemplates(getTicketTemplates().filter((item) => item.id !== id));
}
