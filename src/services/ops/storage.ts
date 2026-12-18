/**
 * 存储运维服务（存储池 / 磁盘 / IO）
 */
import { opsRequest } from './client';
import type { OpsPage } from './device';

export interface StoragePool {
  id: number;
  assetId: string;
  assetName: string | null;
  poolId: string | null;
  poolName: string | null;
  totalGb: number | null;
  usedGb: number | null;
  usedRate: number | null;
  status: string | null;
  collectTime: string | null;
}

export interface StorageDisk {
  id: number;
  assetId: string;
  assetName: string | null;
  slot: string | null;
  diskType: string | null;
  capacityGb: number | null;
  healthStatus: string | null;
  serialNumber: string | null;
  collectTime: string | null;
}

export interface StorageIo {
  id: number;
  assetId: string;
  assetName: string | null;
  diskKey: string | null;
  readIops: number | null;
  writeIops: number | null;
  readMbps: number | null;
  writeMbps: number | null;
  latencyMs: number | null;
  collectTime: string | null;
}

export interface StorageDiskPage extends OpsPage<StorageDisk> {
  failedCount: number;
  warningCount: number;
}

export function getStoragePools(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  status?: string;
  keyword?: string;
}): Promise<OpsPage<StoragePool>> {
  return opsRequest<OpsPage<StoragePool>>('/storage/pools', { params });
}

export function getStorageDisks(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  healthStatus?: string;
  diskType?: string;
  keyword?: string;
}): Promise<StorageDiskPage> {
  return opsRequest<StorageDiskPage>('/storage/disks', { params });
}

export function getStorageIo(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  from?: string;
  to?: string;
  keyword?: string;
}): Promise<OpsPage<StorageIo>> {
  return opsRequest<OpsPage<StorageIo>>('/storage/io', { params });
}

// ==================== 坏盘 / 重构事件（P2） ====================

export interface StorageDiskEvent {
  id: number;
  eventNo: string;
  assetId: string;
  assetName: string | null;
  slot: string | null;
  diskKey: string | null;
  eventType: 'bad_disk' | 'rebuild_start' | 'rebuild_done' | 'predict_fail' | string;
  severity: string;
  progress: number | null;
  description: string | null;
  eventTime: string;
  status: 'open' | 'closed' | string;
  updateTime: string;
}

export interface StorageDiskEventPage extends OpsPage<StorageDiskEvent> {
  summary: { openCount: number; badDiskCount: number; rebuildCount: number };
}

export function getDiskEvents(params: {
  page?: number;
  pageSize?: number;
  assetId?: string;
  eventType?: string;
  status?: string;
  from?: string;
  to?: string;
  keyword?: string;
}): Promise<StorageDiskEventPage> {
  return opsRequest<StorageDiskEventPage>('/storage/disk-events', { params });
}

export function createDiskEvent(
  data: Partial<StorageDiskEvent> & { assetId: string; eventType: string },
): Promise<StorageDiskEvent> {
  return opsRequest<StorageDiskEvent>('/storage/disk-events', {
    method: 'POST',
    data,
  });
}

export function updateDiskEvent(
  id: number,
  data: Partial<StorageDiskEvent>,
): Promise<StorageDiskEvent> {
  return opsRequest<StorageDiskEvent>(`/storage/disk-events/${id}`, {
    method: 'PUT',
    data,
  });
}
