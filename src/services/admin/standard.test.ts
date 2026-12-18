import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCatalog,
  createTicketTemplate,
  deleteCatalog,
  findSlaPolicyByPriority,
  getCatalogs,
  getEnabledCatalogs,
  getEnabledTicketTemplates,
  getTicketTemplates,
  isFrozenNow,
  updateCatalog,
  updateChangeWindow,
  updateSlaPolicy,
  updateTicketTemplate,
} from './standard';

describe('标准管理配置', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
        clear: () => values.clear(),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('支持服务目录 CRUD，并只向工单创建页提供启用项', () => {
    const created = createCatalog({
      category: '测试服务',
      ticketType: 'incident',
      defaultTeam: '测试班组',
      slaPolicyId: 'sla-p2',
      impact: 2,
      urgency: 2,
      enabled: true,
      sort: 99,
    });

    expect(getCatalogs().some((item) => item.id === created.id)).toBe(true);
    updateCatalog(created.id, { enabled: false, defaultTeam: '新班组' });
    expect(getEnabledCatalogs().some((item) => item.id === created.id)).toBe(false);
    expect(getCatalogs().find((item) => item.id === created.id)?.defaultTeam).toBe('新班组');

    deleteCatalog(created.id);
    expect(getCatalogs().some((item) => item.id === created.id)).toBe(false);
  });

  it('按优先级匹配启用中的 SLA 策略', () => {
    expect(findSlaPolicyByPriority(2)?.id).toBe('sla-p2');
    updateSlaPolicy('sla-p2', { enabled: false });
    expect(findSlaPolicyByPriority(2)).toBeUndefined();
  });

  it('按工单类型筛选启用模板', () => {
    const templates = getEnabledTicketTemplates('change');

    expect(templates.length).toBeGreaterThan(0);
    expect(templates.every((item) => item.ticketType === 'change' && item.enabled)).toBe(true);
    expect(getTicketTemplates().length).toBeGreaterThanOrEqual(3);
  });

  it('创建和更新模板后持久化 CI 配置', () => {
    const created = createTicketTemplate({
      name: '多层级 CI 模板',
      ticketType: 'incident',
      titleTemplate: '【故障】关联 CI 异常',
      ciBindings: [
        { type: 'datacenter', id: 'dc-001', name: '一号机房' },
        { type: 'cabinet', id: 'cab-001', name: 'A01 机柜' },
        { type: 'device', id: 'dev-001', name: '核心交换机' },
      ],
      enabled: true,
    });

    expect(
      getTicketTemplates().find((item) => item.id === created.id)?.ciBindings,
    ).toEqual(created.ciBindings);

    const updatedBindings = [
      { type: 'device' as const, id: 'dev-002', name: '备用交换机' },
    ];
    updateTicketTemplate(created.id, { ciBindings: updatedBindings });

    expect(
      getTicketTemplates().find((item) => item.id === created.id)?.ciBindings,
    ).toEqual(updatedBindings);
    const persisted = JSON.parse(
      window.localStorage.getItem('dc3d_admin_ticket_templates') || '[]',
    );
    expect(persisted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: created.id,
          ciBindings: updatedBindings,
        }),
      ]),
    );
  });

  it('冻结窗口启用后按当前时间和机房范围生效', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-16T02:00:00'));
    expect(isFrozenNow('dc-001')).toBe(false);

    updateChangeWindow('win-freeze', { enabled: true });
    expect(isFrozenNow('dc-001')).toBe(true);
  });
});
