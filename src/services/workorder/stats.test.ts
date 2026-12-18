import { describe, expect, it } from 'vitest';
import {
  buildSlaHeatmap,
  buildTicketTrend,
  buildTypeDistribution,
  summarizeTickets,
  toDateKey,
} from './stats';
import type { WorkOrder } from './types';

function makeTicket(overrides: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id: 'Incident::1',
    itopKey: 'Incident::1',
    type: 'incident',
    title: '测试工单',
    ciBindings: [],
    itopStatus: 'new',
    statusLabel: '待处理',
    statusColor: 'default',
    requester: 'admin',
    priority: { impact: 3, urgency: 3, priority: 3 },
    createTime: '2026-11-15T08:00:00.000Z',
    updateTime: '2026-11-15T08:00:00.000Z',
    ...overrides,
  };
}

describe('工单统计聚合', () => {
  it('按本地日期生成连续趋势，包含 0 值日期', () => {
    const now = new Date(2026, 10, 15, 12, 0, 0);
    const trend = buildTicketTrend(
      [
        makeTicket({ itopKey: 'a', createTime: new Date(2026, 10, 15, 9).toISOString() }),
        makeTicket({ itopKey: 'b', createTime: new Date(2026, 10, 14, 9).toISOString() }),
        makeTicket({ itopKey: 'c', createTime: new Date(2026, 10, 14, 18).toISOString() }),
      ],
      3,
      now,
    );

    expect(trend).toEqual([
      { date: '2026-11-13', count: 0 },
      { date: '2026-11-14', count: 2 },
      { date: '2026-11-15', count: 1 },
    ]);
  });

  it('按类型统计分布并保留 0 值类型', () => {
    const slices = buildTypeDistribution([
      makeTicket({ type: 'incident' }),
      makeTicket({ itopKey: 'x', type: 'change' }),
      makeTicket({ itopKey: 'y', type: 'change' }),
    ]);

    expect(slices).toEqual([
      { type: 'incident', label: '故障', value: 1 },
      { type: 'change', label: '变更', value: 2 },
      { type: 'service_request', label: '请求', value: 0 },
    ]);
  });

  it('按类型与优先级计算 SLA 达成率，跳过无 SLA 组合', () => {
    const cells = buildSlaHeatmap([
      makeTicket({
        itopKey: 'p1-ok',
        priority: { impact: 1, urgency: 1, priority: 1 },
        slaInfo: { status: 'normal' },
      }),
      makeTicket({
        itopKey: 'p1-bad',
        priority: { impact: 1, urgency: 1, priority: 1 },
        slaInfo: { status: 'breached' },
      }),
      makeTicket({ itopKey: 'no-sla' }),
    ]);

    expect(cells).toEqual([
      { typeLabel: '故障', priorityLabel: 'P1', rate: 50, total: 2, breached: 1 },
    ]);
  });

  it('汇总工单总数、未闭环数与整体 SLA 达成率', () => {
    const summary = summarizeTickets([
      makeTicket({ itopKey: 'a', slaInfo: { status: 'normal' } }),
      makeTicket({
        itopKey: 'b',
        itopStatus: 'closed',
        slaInfo: { status: 'normal' },
      }),
      makeTicket({
        itopKey: 'c',
        type: 'change',
        slaInfo: { status: 'breached' },
      }),
    ]);

    expect(summary.total).toBe(3);
    expect(summary.open).toBe(2);
    expect(summary.closed).toBe(1);
    expect(summary.breached).toBe(1);
    expect(summary.slaRate).toBe(67);
  });

  it('日期键使用本地时区且非法时间返回空串', () => {
    expect(toDateKey(new Date(2026, 0, 2, 23, 30))).toBe('2026-01-02');
    expect(toDateKey('not-a-date')).toBe('');
  });
});
