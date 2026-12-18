import { powerRequest } from './client';
import type {
  PowerCapacityPlanResult,
  PowerCapacityResult,
  PowerImpactResult,
  PowerRcaResult,
  PowerTopologyCompleteness,
  PowerTopologyEdge,
  PowerTopologyResult,
} from './types';

/** 供电拓扑树（市电 → 配电 → UPS → 列头柜 → PDU → 机柜） */
export function getPowerTopology(params: { rootId?: string } = {}): Promise<PowerTopologyResult> {
  return powerRequest<PowerTopologyResult>('/topology', { params });
}

/** 容量裕度（按节点或全站） */
export function getPowerCapacity(params: { nodeId?: string } = {}): Promise<PowerCapacityResult> {
  return powerRequest<PowerCapacityResult>('/capacity', { params });
}

/** 故障影响推演 */
export function runPowerImpact(data: { nodeId: string }): Promise<PowerImpactResult> {
  return powerRequest<PowerImpactResult>('/impact', {
    method: 'POST',
    data,
  });
}

/** 拓扑补边（power:write） */
export function addPowerTopologyEdge(data: {
  srcId: string;
  dstId: string;
  srcType?: string;
  dstType?: string;
}): Promise<PowerTopologyEdge> {
  return powerRequest<PowerTopologyEdge>('/topology/edges', {
    method: 'POST',
    data,
  });
}

/** 拓扑完整率：缺失入边的供电资产与孤立边 */
export function getPowerTopologyCompleteness(): Promise<PowerTopologyCompleteness> {
  return powerRequest<PowerTopologyCompleteness>('/topology/completeness');
}

/** 供电路径根因分析：沿 power_feed 上溯并输出可疑根因 */
export function getPowerRca(params: { nodeId: string }): Promise<PowerRcaResult> {
  return powerRequest<PowerRcaResult>('/rca', { params });
}

/** 容量规划：UPS/配电负载率外推越限日期 */
export function getPowerCapacityPlan(
  params: { horizonDays?: number; assetId?: string } = {},
): Promise<PowerCapacityPlanResult> {
  return powerRequest<PowerCapacityPlanResult>('/capacity/plan', { params });
}
