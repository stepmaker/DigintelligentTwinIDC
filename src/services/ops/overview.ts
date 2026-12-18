/**
 * 运维总览服务
 */
import { opsRequest } from './client';

export interface OverviewSummary {
  devices: { total: number; alerting: number; critical: number };
  alerts: {
    active: number;
    pending: number;
    acknowledged: number;
    byLevel: { critical: number; major: number; warning: number; info: number };
  };
  collect: {
    sources: number;
    enabledSources: number;
    failedSources: number;
    tasks: number;
    enabledTasks: number;
    runningTasks: number;
    failedTasks: number;
    lastLogTime: string | null;
  };
  donghuan: {
    points: number;
    abnormalPoints: number;
    lastCollectTime: string | null;
    powerCircuits: number;
    abnormalPowerCircuits: number;
    maxLoadRate: number | null;
  };
  storage: {
    pools: number;
    totalGb: number | null;
    usedGb: number | null;
    avgUsedRate: number | null;
  };
  domains: { domainCode: string; total: number }[];
  datacenters: { datacenterCode: string; total: number }[];
  recentAlerts: {
    id: number;
    alertNo: string;
    assetId: string;
    assetName: string | null;
    level: string;
    metricCode: string | null;
    lastTime: string;
  }[];
  generatedAt: string;
  cacheTtlSec: number;
  cached: boolean;
}

export function getOverviewSummary(): Promise<OverviewSummary> {
  return opsRequest<OverviewSummary>('/overview/summary');
}
