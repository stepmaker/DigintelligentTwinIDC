/**
 * 运维报表服务（日报 / 容量 / 故障 / 告警汇总 / CSV 导出）
 */
import { apiPath } from '../route-paths';
import { createTraceId } from '@/utils/trace';
import { opsAuthHeaders, opsRequest } from './client';

export type ReportExportType = 'alerts' | 'faults';

export interface DailyAlertStat {
  level: string;
  status: number;
  cnt: number;
}

export interface DailyFaultStat {
  domain_code: string | null;
  fault_type: string;
  status: string;
  cnt: number;
}

export interface DailyCollectStat {
  task_id: number | null;
  status: string;
  cnt: number;
  success: number | null;
  fail: number | null;
}

export interface DailyReport {
  day: string;
  alertStats: DailyAlertStat[];
  faultStats: DailyFaultStat[];
  collectStats: DailyCollectStat[];
  activeAlertCount: number;
}

export interface CapacityPoolRow {
  asset_id: string;
  pool_id: string | null;
  pool_name: string | null;
  total_gb: number | null;
  used_gb: number | null;
  used_rate: number | null;
}

export interface CapacityReport {
  storage: {
    pools: CapacityPoolRow[];
    diskHealth: Array<{ health_status: string; cnt: number }>;
  };
  compute: {
    usage: Array<{
      node_type: string | null;
      avg_cpu: number | null;
      avg_mem: number | null;
      node_cnt: number;
    }>;
  };
  network: {
    portStats: Array<{ oper_status: string | null; cnt: number }>;
  };
  alerts: {
    density: Array<{
      domain_code: string | null;
      total: number;
      critical: number;
      active: number;
    }>;
  };
}

export interface FaultReportRow {
  fault_no: string;
  asset_id: string;
  asset_name: string | null;
  domain_code: string | null;
  fault_type: string;
  level: string;
  status: string;
  discover_time: string;
  repair_time: string | null;
  ticket_id: string | null;
}

export interface FaultReport {
  byDomain: Array<{ domain_code: string | null; cnt: number }>;
  byType: Array<{ fault_type: string; level: string; cnt: number }>;
  byStatus: Array<{ status: string; cnt: number }>;
  trend: Array<{ day: string; cnt: number }>;
  list: FaultReportRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AlertsSummary {
  levelAgg: Array<{
    level: string;
    total: number;
    unacked: number;
    acked: number;
    cleared: number;
    closed: number;
  }>;
  domainAgg: Array<{
    domain_code: string | null;
    total: number;
    active: number;
    ticketed: number;
  }>;
  topRules: Array<{
    rule_code: string;
    rule_name: string;
    level: string;
    domain_code: string;
    alert_cnt: number;
  }>;
  recentEvents: Array<{
    event_type: string;
    alert_id: number;
    detail: string | null;
    create_time: string;
    alert_no: string;
    level: string;
    domain_code: string;
  }>;
}

export function getDailyReport(day?: string): Promise<DailyReport> {
  return opsRequest<DailyReport>('/reports/daily', { params: { day } });
}

export function getCapacityReport(): Promise<CapacityReport> {
  return opsRequest<CapacityReport>('/reports/capacity');
}

export function getFaultReport(params?: {
  page?: number;
  pageSize?: number;
  from?: string;
  to?: string;
}): Promise<FaultReport> {
  return opsRequest<FaultReport>('/reports/faults', { params });
}

export function getAlertsSummary(): Promise<AlertsSummary> {
  return opsRequest<AlertsSummary>('/reports/alerts-summary');
}

/**
 * 下载 CSV 导出（需 ops:export）。
 *
 * 导出接口直接返回 text/csv，而非统一 JSON 信封，故此处绕过 opsRequest，
 * 但仍复用同一身份请求头，保证鉴权一致。
 */
export async function downloadReportCsv(params: {
  type: ReportExportType;
  from?: string;
  to?: string;
}): Promise<void> {
  const search = new URLSearchParams({ type: params.type });
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);

  const response = await fetch(
    `${apiPath('ops', '/reports/export')}?${search}`,
    {
      headers: { ...opsAuthHeaders(), 'X-Trace-Id': createTraceId() },
    },
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text.slice(0, 200) || `导出失败(${response.status})`);
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `ops_${params.type}_${Date.now()}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.URL.revokeObjectURL(url);
}
