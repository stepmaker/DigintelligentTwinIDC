import { powerRequest } from './client';
import type {
  PowerModuleHealth,
  PowerOverview,
  PowerOverviewParams,
} from './types';

/** 模块健康检查：DB / 调度 / 采集 */
export function getPowerModuleHealth(): Promise<PowerModuleHealth> {
  return powerRequest<PowerModuleHealth>('/health');
}

/** 电源总览：总负载、IT 负载、PUE、容量水位、健康度、告警与数据质量 */
export function getPowerOverview(
  params: PowerOverviewParams = {},
): Promise<PowerOverview> {
  return powerRequest<PowerOverview>('/overview', { params });
}
