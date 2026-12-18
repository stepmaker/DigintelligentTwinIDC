import { powerRequest } from './client';
import type {
  PowerBattery,
  PowerBatteryInput,
  PowerBatteryPage,
  PowerBatteryQuery,
} from './types';

/** 电池台账与健康分 */
export function getPowerBatteries(
  params: PowerBatteryQuery = {},
): Promise<PowerBatteryPage> {
  return powerRequest<PowerBatteryPage>('/batteries', { params });
}

/** 电池台账登记（按 assetId + batteryCode 幂等） */
export function savePowerBattery(
  data: PowerBatteryInput,
): Promise<PowerBattery> {
  return powerRequest<PowerBattery>('/batteries', {
    method: 'POST',
    data,
  });
}

/** 电池台账修改 */
export function updatePowerBattery(
  id: number | string,
  data: Partial<PowerBatteryInput>,
): Promise<PowerBattery> {
  return powerRequest<PowerBattery>(`/batteries/${id}`, {
    method: 'PUT',
    data,
  });
}
