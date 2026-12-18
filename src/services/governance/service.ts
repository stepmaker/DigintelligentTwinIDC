/**
 * 资产台账、统计与导出服务（S3）
 */
import { dgDownload, dgRequest } from './client';
import type { AssetLedgerRow, LedgerQuery, PageResult } from './types';

/**
 * 资产口径：entity_type 仅取 datacenter / cabinet / device；
 * 服务器与网络设备均属 device，需通过 itop_class 进一步区分（Server / NetworkDevice）。
 */
export const ENTITY_TYPE_OPTIONS = [
  { label: '数据中心/机房', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '设备（服务器/网络）', value: 'device' },
];

export const ITOP_CLASS_OPTIONS = [
  { label: '机房 Datacenter', value: 'Datacenter' },
  { label: '机柜 Rack', value: 'Rack' },
  { label: '服务器 Server', value: 'Server' },
  { label: '网络设备 NetworkDevice', value: 'NetworkDevice' },
  { label: '交换机 Switch', value: 'Switch' },
  { label: '路由器 Router', value: 'Router' },
  { label: '防火墙 Firewall', value: 'Firewall' },
  { label: '负载均衡 LoadBalancer', value: 'LoadBalancer' },
  { label: '连接 Link', value: 'Link' },
];

export const QUALITY_STATUS_OPTIONS = [
  { label: '未校验', value: 'unchecked' },
  { label: '通过', value: 'pass' },
  { label: '告警', value: 'warn' },
  { label: '失败', value: 'fail' },
];

export const QUALITY_STATUS_COLORS: Record<string, string> = {
  unchecked: 'default',
  pass: 'green',
  warn: 'orange',
  fail: 'red',
};

export const ITOP_CLASS_TO_ENTITY: Record<string, string> = {
  Datacenter: 'datacenter',
  Rack: 'cabinet',
  Server: 'device',
  NetworkDevice: 'device',
  Switch: 'device',
  Router: 'device',
  Firewall: 'device',
  LoadBalancer: 'device',
  Link: 'connection',
};

export interface LedgerStats {
  total: number;
  byEntityType: Record<string, number>;
  byItopClass: Record<string, number>;
  byDatacenter: Record<string, number>;
  byCabinet: Record<string, number>;
  byQuality: Record<string, number>;
  byStatus: Record<string, number>;
}

export function getLedgerStats() {
  return dgRequest<LedgerStats>('/ledger/stats');
}

export function getLedger(params: LedgerQuery = {}) {
  return dgRequest<PageResult<AssetLedgerRow>>('/ledger', { params });
}

export function exportLedger(params: LedgerQuery = {}) {
  return dgDownload('/ledger/export', params);
}
