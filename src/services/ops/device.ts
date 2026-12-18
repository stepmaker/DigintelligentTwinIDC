/**
 * 设备运维服务（快照 / 故障台账）
 */
import { opsRequest } from './client';

export interface OpsPage<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DeviceSnapshot {
  assetId: string;
  assetName: string | null;
  domainCode: string | null;
  datacenterCode: string | null;
  cabinetCode: string | null;
  powerStatus: string | null;
  cpuUsage: number | null;
  memoryUsage: number | null;
  diskUsage: number | null;
  powerSupply: string | null;
  fanStatus: string | null;
  temperature: number | null;
  firmware: string | null;
  model: string | null;
  vendor: string | null;
  collectTime: string;
}

export interface DeviceFault {
  id: number;
  faultNo: string;
  assetId: string;
  assetName: string | null;
  domainCode: string | null;
  faultType: string;
  level: string;
  description: string;
  discoverTime: string;
  repairTime: string | null;
  repairOperator: string | null;
  spareParts: string | null;
  ticketId: string | null;
  status: 'open' | 'repairing' | 'closed';
  remark: string | null;
  createTime: string;
  updateTime: string;
}

export function getDeviceSnapshots(params: {
  page?: number;
  pageSize?: number;
  domain?: string;
  datacenterId?: string;
  keyword?: string;
}): Promise<OpsPage<DeviceSnapshot>> {
  return opsRequest<OpsPage<DeviceSnapshot>>('/device/snapshots', { params });
}

export function getDeviceFaults(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  level?: string;
  domain?: string;
  assetId?: string;
  keyword?: string;
}): Promise<OpsPage<DeviceFault>> {
  return opsRequest<OpsPage<DeviceFault>>('/device/faults', { params });
}

// ==================== 备件台账（P2） ====================

export interface SparePart {
  id: number;
  spareNo: string;
  spareName: string;
  model: string | null;
  vendor: string | null;
  quantity: number;
  unit: string;
  minQuantity: number;
  lowStock: boolean;
  location: string | null;
  status: number;
  remark: string | null;
  updateTime: string;
}

export interface SparePartPage extends OpsPage<SparePart> {
  lowStockCount: number;
}

export interface FaultSpareUse {
  id: number;
  faultId: number;
  spareId: number;
  spareNo: string;
  spareName: string | null;
  quantity: number;
  unit: string | null;
  createTime: string;
  createBy: string;
}

export function getSpareParts(params: {
  page?: number;
  pageSize?: number;
  status?: number;
  lowStock?: string;
  keyword?: string;
}): Promise<SparePartPage> {
  return opsRequest<SparePartPage>('/device/spare-parts', { params });
}

export function createSparePart(data: Partial<SparePart>): Promise<SparePart> {
  return opsRequest<SparePart>('/device/spare-parts', { method: 'POST', data });
}

export function updateSparePart(
  id: number,
  data: Partial<SparePart>,
): Promise<SparePart> {
  return opsRequest<SparePart>(`/device/spare-parts/${id}`, {
    method: 'PUT',
    data,
  });
}

export function deleteSparePart(id: number): Promise<{ id: number }> {
  return opsRequest<{ id: number }>(`/device/spare-parts/${id}`, {
    method: 'DELETE',
  });
}

export function getFaultSpareParts(faultId: number): Promise<FaultSpareUse[]> {
  return opsRequest<FaultSpareUse[]>(`/device/faults/${faultId}/spare-parts`);
}

export function useFaultSparePart(
  faultId: number,
  data: { spareId: number; quantity: number },
): Promise<{ faultId: number; spareId: number; quantity: number; remaining: number }> {
  return opsRequest(`/device/faults/${faultId}/spare-parts`, {
    method: 'POST',
    data,
  });
}
