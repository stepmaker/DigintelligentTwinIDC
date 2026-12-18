import { opsRequest } from '../ops/client';
import { powerRequest } from './client';
import type {
  PowerEnergyQuery,
  PowerEnergyResult,
  PowerHealthResult,
  PowerMetricQuery,
  PowerMetricQueryResult,
  PowerMetricSeriesResult,
  PowerPueTrendResult,
} from './types';

/** 电源健康度与扣分证据 */
export function getPowerHealth(params: { assetId?: string } = {}): Promise<PowerHealthResult> {
  return powerRequest<PowerHealthResult>('/analysis/health', { params });
}

/** 分时能耗（按机房/POD/机柜/回路/资产） */
export function getPowerEnergy(params: PowerEnergyQuery): Promise<PowerEnergyResult> {
  return powerRequest<PowerEnergyResult>('/analysis/energy', { params });
}

/** PUE 日趋势与当前分项/计量点 */
export function getPowerPueTrend(params: {
  from?: string;
  to?: string;
  assetId?: string;
} = {}): Promise<PowerPueTrendResult> {
  return powerRequest<PowerPueTrendResult>('/analysis/pue', { params });
}

/**
 * 单指标曲线：复用运维指标存储（/api/ops/v1/metrics/query）
 * 电源页面不重复实现时序查询。
 */
export function queryPowerMetric(
  params: PowerMetricQuery,
): Promise<PowerMetricQueryResult> {
  return opsRequest<PowerMetricQueryResult>('/metrics/query', { params });
}

/** 多指标曲线：并发查询后按 metricCode 汇总 */
export async function queryPowerMetrics(params: {
  assetId: string;
  metricCodes: string[];
  from?: string;
  to?: string;
  step?: string;
}): Promise<PowerMetricSeriesResult[]> {
  const { metricCodes, ...rest } = params;
  return Promise.all(
    metricCodes.map(async (metricCode) => ({
      metricCode,
      result: await queryPowerMetric({ ...rest, metricCode }),
    })),
  );
}
