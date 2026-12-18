/**
 * 工单统计聚合（纯函数，供 Stats 页面与单元测试复用）
 */
import {
  parseStatus,
  TICKET_TYPE_DISPLAY,
  type TicketType,
  type WorkOrder,
} from './types';

export interface TrendPoint {
  date: string;
  count: number;
}

export interface TypeSlice {
  type: TicketType;
  label: string;
  value: number;
}

export interface SlaHeatCell {
  typeLabel: string;
  priorityLabel: string;
  rate: number;
  total: number;
  breached: number;
}

export interface TicketStatsSummary {
  total: number;
  open: number;
  closed: number;
  breached: number;
  slaRate: number;
  typeSlices: TypeSlice[];
}

const CLOSED_STATUSES = new Set(['closed', 'rejected']);

const TYPE_KEYS: TicketType[] = ['incident', 'change', 'service_request'];

/** 本地时区的 YYYY-MM-DD */
export function toDateKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function isClosedTicket(ticket: WorkOrder): boolean {
  return CLOSED_STATUSES.has(parseStatus(ticket.itopStatus));
}

/** 最近 N 天每日新建量（含 0 值日期，按时间正序） */
export function buildTicketTrend(
  tickets: WorkOrder[],
  days = 14,
  now: Date = new Date(),
): TrendPoint[] {
  const buckets = new Map<string, number>();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    date.setDate(date.getDate() - offset);
    buckets.set(toDateKey(date), 0);
  }

  tickets.forEach((ticket) => {
    const key = toDateKey(ticket.createTime);
    if (buckets.has(key)) {
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
  });

  return [...buckets.entries()].map(([date, count]) => ({ date, count }));
}

/** 工单类型分布 */
export function buildTypeDistribution(tickets: WorkOrder[]): TypeSlice[] {
  return TYPE_KEYS.map((type) => ({
    type,
    label: TICKET_TYPE_DISPLAY[type].label,
    value: tickets.filter((ticket) => ticket.type === type).length,
  }));
}

/** SLA 达成率热力图：类型 × 优先级 */
export function buildSlaHeatmap(tickets: WorkOrder[]): SlaHeatCell[] {
  const cells: SlaHeatCell[] = [];

  TYPE_KEYS.forEach((type) => {
    ([1, 2, 3, 4, 5] as const).forEach((priority) => {
      const matched = tickets.filter(
        (ticket) =>
          ticket.type === type &&
          ticket.priority.priority === priority &&
          Boolean(ticket.slaInfo),
      );
      if (matched.length === 0) return;

      const breached = matched.filter(
        (ticket) => ticket.slaInfo?.status === 'breached',
      ).length;
      cells.push({
        typeLabel: TICKET_TYPE_DISPLAY[type].label,
        priorityLabel: `P${priority}`,
        total: matched.length,
        breached,
        rate: Math.round(((matched.length - breached) / matched.length) * 100),
      });
    });
  });

  return cells;
}

/** 顶层汇总指标 */
export function summarizeTickets(tickets: WorkOrder[]): TicketStatsSummary {
  const total = tickets.length;
  const closed = tickets.filter(isClosedTicket).length;
  const withSla = tickets.filter((ticket) => Boolean(ticket.slaInfo));
  const breached = withSla.filter(
    (ticket) => ticket.slaInfo?.status === 'breached',
  ).length;

  return {
    total,
    open: total - closed,
    closed,
    breached,
    slaRate: withSla.length
      ? Math.round(((withSla.length - breached) / withSla.length) * 100)
      : 100,
    typeSlices: buildTypeDistribution(tickets),
  };
}
