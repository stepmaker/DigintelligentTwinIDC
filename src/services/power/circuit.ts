import { powerRequest } from './client';
import type {
  PowerCircuit,
  PowerCircuitPage,
  PowerCircuitPointsResult,
  PowerCircuitQuery,
  PowerEventPage,
  PowerEventQuery,
} from './types';

/** 回路列表（进线/配电/UPS/PDU/油机/防雷/机柜） */
export function getPowerCircuits(
  params: PowerCircuitQuery = {},
): Promise<PowerCircuitPage> {
  return powerRequest<PowerCircuitPage>('/circuits', { params });
}

/** 回路详情与实时值 */
export function getPowerCircuit(
  circuitId: number | string,
): Promise<PowerCircuit> {
  return powerRequest<PowerCircuit>(`/circuits/${circuitId}`);
}

/** 回路当前测点值 */
export function getPowerCircuitPoints(
  circuitId: number | string,
): Promise<PowerCircuitPointsResult> {
  return powerRequest<PowerCircuitPointsResult>(
    `/circuits/${circuitId}/points`,
  );
}

/** 电源事件（开关变位、保护、切换、雷击、控制回执） */
export function getPowerCircuitEvents(
  circuitId: number | string,
  params: PowerEventQuery = {},
): Promise<PowerEventPage> {
  return powerRequest<PowerEventPage>(`/circuits/${circuitId}/events`, {
    params,
  });
}

/** 全站电源事件时间线（审计页） */
export function getPowerEvents(params: PowerEventQuery = {}): Promise<PowerEventPage> {
  return powerRequest<PowerEventPage>('/events', { params });
}
