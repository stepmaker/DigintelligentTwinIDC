/**
 * T4 技术治理业务数据 CSV 导出（资产 / 漏洞 / 变更）
 * 需 tech:export 权限；viewer 会收到 403。
 */
import { apiPath } from '../route-paths';
import { techAuthHeaders } from './client';

export type TechExportType = 'assets' | 'vulnerabilities' | 'changes';

export const EXPORT_TYPE_OPTIONS: { value: TechExportType; label: string }[] = [
  { value: 'assets', label: '技术资产' },
  { value: 'vulnerabilities', label: '漏洞清单' },
  { value: 'changes', label: '变更单' },
];

export async function downloadTechExport(type: TechExportType): Promise<void> {
  const response = await fetch(
    `${apiPath('tech', '/export')}?type=${encodeURIComponent(type)}`,
    { headers: techAuthHeaders() },
  );
  if (!response.ok) {
    let errorMessage = '导出失败';
    try {
      const payload = await response.json();
      errorMessage = payload?.errorMessage || errorMessage;
    } catch {
      // 非 JSON 响应保留默认提示
    }
    throw new Error(errorMessage);
  }
  const blob = await response.blob();
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `tech-${type}-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
