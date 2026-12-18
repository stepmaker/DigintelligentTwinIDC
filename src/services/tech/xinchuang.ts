/**
 * T4 信创适配与技术债务服务
 */
import { techRequest } from './client';
import type { TechDebt, TechDebtPage, TechXinchuangPage } from './types';

export const CPU_ARCH_OPTIONS = [
  { value: 'x86', label: 'x86' },
  { value: 'arm', label: 'ARM' },
  { value: 'loongarch', label: '龙芯 LoongArch' },
  { value: 'sw', label: '申威 SW' },
];

export const CRYPTO_OPTIONS = [
  { value: 'gm', label: '国密' },
  { value: 'standard', label: '标准加密' },
];

export const XC_STATUS_OPTIONS = [
  { value: 'adapted', label: '已适配' },
  { value: 'partial', label: '部分适配' },
  { value: 'not_adapted', label: '未适配' },
  { value: 'unknown', label: '未知' },
];

export const DEBT_LEVEL_OPTIONS = [
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
];

export const DEBT_STATUS_OPTIONS = [
  { value: 'open', label: '待处理' },
  { value: 'in_progress', label: '整改中' },
  { value: 'done', label: '已完成' },
  { value: 'accepted', label: '已接受' },
];

export function xcStatusLabel(value?: string | null): string {
  return XC_STATUS_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export function xcStatusColor(value?: string | null): string {
  if (value === 'adapted') return 'green';
  if (value === 'partial') return 'orange';
  if (value === 'not_adapted') return 'red';
  return 'default';
}

export function debtLevelLabel(value?: string | null): string {
  return DEBT_LEVEL_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export function debtLevelColor(value?: string | null): string {
  if (value === 'high') return 'red';
  if (value === 'medium') return 'orange';
  return 'blue';
}

export function debtStatusLabel(value?: string | null): string {
  return DEBT_STATUS_OPTIONS.find((option) => option.value === value)?.label || value || '-';
}

export interface TechXinchuangCreate {
  assetId: number;
  cpuArch: string;
  os: string;
  crypto: string;
  status: string;
  evidenceChecksum?: string;
  reportRef?: string;
}

export interface TechDebtCreate {
  assetId: number;
  level: string;
  description: string;
  remediation?: string;
  owner?: string;
  dueDate?: string;
}

export function fetchXinchuang(
  params: Record<string, unknown> = {},
): Promise<TechXinchuangPage> {
  return techRequest<TechXinchuangPage>('/xinchuang', { params });
}

export function saveXinchuang(
  payload: TechXinchuangCreate,
): Promise<{ record: unknown; note: string }> {
  return techRequest('/xinchuang', { method: 'POST', data: payload });
}

export function fetchDebts(params: Record<string, unknown> = {}): Promise<TechDebtPage> {
  return techRequest<TechDebtPage>('/debts', { params });
}

export function createDebt(
  payload: TechDebtCreate,
): Promise<{ debt: TechDebt; note: string }> {
  return techRequest('/debts', { method: 'POST', data: payload });
}

export function updateDebtStatus(
  debtNo: string,
  status: string,
): Promise<{ debt: TechDebt }> {
  return techRequest(`/debts/${encodeURIComponent(debtNo)}/status`, {
    method: 'POST',
    data: { status },
  });
}
