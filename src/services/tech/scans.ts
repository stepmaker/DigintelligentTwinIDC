/**
 * T3 供应链服务：扫描导入 / 漏洞处置 / 许可证策略 / 例外 / 基线纳管
 */
import { techRequest } from './client';
import type {
  TechBaseline,
  TechBaselineCreate,
  TechBaselineMatrix,
  TechBaselinePage,
  TechBaselinePrecheck,
  TechException,
  TechExceptionCreate,
  TechExceptionPage,
  TechLicenseRule,
  TechScan,
  TechScanDetail,
  TechScanImportPayload,
  TechScanImportResult,
  TechScanPage,
  TechVulnerability,
  TechVulnerabilityPage,
  TechVulnHandle,
} from './types';

export const SCAN_TARGET_TYPES = [
  { value: 'image', label: '镜像' },
  { value: 'package', label: '安装包' },
  { value: 'code', label: '代码' },
  { value: 'container', label: '容器' },
];

export const SEVERITY_OPTIONS = [
  { value: 'critical', label: '严重' },
  { value: 'high', label: '高危' },
  { value: 'medium', label: '中危' },
  { value: 'low', label: '低危' },
];

export const VULN_STATUS_OPTIONS = [
  { value: 'open', label: '待处置' },
  { value: 'mitigating', label: '处置中' },
  { value: 'fixed', label: '已修复' },
  { value: 'accepted', label: '风险接受' },
  { value: 'closed', label: '已闭环' },
];

export const LICENSE_POLICY_OPTIONS = [
  { value: 'allow', label: '允许' },
  { value: 'review', label: '评审' },
  { value: 'deny', label: '禁止' },
];

export const LICENSE_TRANSMISSION_OPTIONS = [
  { value: 'strong', label: '强传染' },
  { value: 'weak', label: '弱传染' },
  { value: 'none', label: '无' },
];

export const EXCEPTION_SCOPE_OPTIONS = [
  { value: 'asset', label: '资产' },
  { value: 'version', label: '版本' },
  { value: 'baseline', label: '基线' },
  { value: 'vulnerability', label: '漏洞' },
  { value: 'license', label: '许可证' },
];

export const EXCEPTION_STATUS_OPTIONS = [
  { value: 'active', label: '生效中' },
  { value: 'expired', label: '已过期' },
  { value: 'revoked', label: '已撤销' },
];

export const ENVIRONMENT_OPTIONS = [
  { value: 'prod', label: '生产' },
  { value: 'staging', label: '预发' },
  { value: 'test', label: '测试' },
];

export function severityLabel(value?: string | null): string {
  return SEVERITY_OPTIONS.find((o) => o.value === value)?.label || value || '-';
}

export function vulnStatusLabel(value?: string | null): string {
  return VULN_STATUS_OPTIONS.find((o) => o.value === value)?.label || value || '-';
}

export function licensePolicyLabel(value?: string | null): string {
  return LICENSE_POLICY_OPTIONS.find((o) => o.value === value)?.label || value || '-';
}

export function environmentLabel(value?: string | null): string {
  return ENVIRONMENT_OPTIONS.find((o) => o.value === value)?.label || value || '-';
}

export function severityColor(value?: string | null): string {
  switch (value) {
    case 'critical':
      return 'red';
    case 'high':
      return 'volcano';
    case 'medium':
      return 'orange';
    case 'low':
      return 'blue';
    default:
      return 'default';
  }
}

export function licensePolicyColor(value?: string | null): string {
  switch (value) {
    case 'deny':
      return 'red';
    case 'review':
      return 'orange';
    case 'allow':
      return 'green';
    default:
      return 'default';
  }
}

export function exceptionStatusColor(value?: string | null): string {
  switch (value) {
    case 'active':
      return 'green';
    case 'expired':
      return 'default';
    case 'revoked':
      return 'red';
    default:
      return 'default';
  }
}

export async function fetchScans(
  params: Record<string, unknown> = {},
): Promise<TechScanPage> {
  return techRequest<TechScanPage>('/scans', { params });
}

export async function fetchScan(scanNo: string): Promise<TechScanDetail> {
  return techRequest<TechScanDetail>(`/scans/${encodeURIComponent(scanNo)}`);
}

export async function computeScanChecksum(
  payload: Record<string, unknown>,
): Promise<{ evidenceChecksum: string }> {
  return techRequest('/scans/checksum', { method: 'POST', data: payload });
}

export async function importScan(
  payload: TechScanImportPayload,
): Promise<TechScanImportResult> {
  return techRequest('/scans/import', { method: 'POST', data: payload });
}

export async function fetchVulnerabilities(
  params: Record<string, unknown> = {},
): Promise<TechVulnerabilityPage> {
  return techRequest<TechVulnerabilityPage>('/vulnerabilities', { params });
}

export async function handleVulnerability(
  id: number,
  payload: TechVulnHandle,
): Promise<{ vulnerability: TechVulnerability; note: string }> {
  return techRequest(`/vulnerabilities/${id}/handle`, { method: 'POST', data: payload });
}

export async function fetchLicenseRules(
  params: Record<string, unknown> = {},
): Promise<{ list: TechLicenseRule[]; summary: Record<string, number> }> {
  return techRequest('/licenses/rules', { params });
}

export async function createLicenseRule(
  payload: Partial<TechLicenseRule> & { licenseCode: string },
): Promise<{ rule: TechLicenseRule }> {
  return techRequest('/licenses/rules', { method: 'POST', data: payload });
}

export async function updateLicenseRule(
  code: string,
  payload: Partial<TechLicenseRule>,
): Promise<{ rule: TechLicenseRule }> {
  return techRequest(`/licenses/rules/${encodeURIComponent(code)}`, {
    method: 'PUT',
    data: payload,
  });
}

export async function fetchExceptions(
  params: Record<string, unknown> = {},
): Promise<TechExceptionPage> {
  return techRequest<TechExceptionPage>('/exceptions', { params });
}

export async function createException(
  payload: TechExceptionCreate,
): Promise<{ exception: TechException; note: string }> {
  return techRequest('/exceptions', { method: 'POST', data: payload });
}

export async function approveException(
  exceptionNo: string,
): Promise<{ exception: TechException; note: string }> {
  return techRequest(`/exceptions/${encodeURIComponent(exceptionNo)}/approve`, {
    method: 'POST',
  });
}

export async function revokeException(
  exceptionNo: string,
): Promise<{ exception: TechException; note: string }> {
  return techRequest(`/exceptions/${encodeURIComponent(exceptionNo)}/revoke`, {
    method: 'POST',
  });
}

export async function fetchBaselines(
  params: Record<string, unknown> = {},
): Promise<TechBaselinePage> {
  return techRequest<TechBaselinePage>('/baselines', { params });
}

/** T4 基线矩阵：环境 × 资产，标出偏离 */
export async function fetchBaselineMatrix(
  params: Record<string, unknown> = {},
): Promise<TechBaselineMatrix> {
  return techRequest<TechBaselineMatrix>('/baselines/matrix', { params });
}

export async function precheckBaseline(
  payload: TechBaselineCreate,
): Promise<TechBaselinePrecheck> {
  return techRequest('/baselines/precheck', { method: 'POST', data: payload });
}

export async function createBaseline(
  payload: TechBaselineCreate,
): Promise<{ baseline: TechBaseline; precheck: TechBaselinePrecheck; note: string }> {
  return techRequest('/baselines', { method: 'POST', data: payload });
}
