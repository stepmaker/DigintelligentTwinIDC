/** 技术治理审计检索与导出 */
import { apiPath } from '../route-paths';
import { techAuthHeaders, techRequest } from './client';
import type { TechAuditEventPage, TechAuditEventQuery } from './types';

export function getTechAuditEvents(
  params: TechAuditEventQuery = {},
): Promise<TechAuditEventPage> {
  return techRequest<TechAuditEventPage>('/audit/events', { params });
}

/** 流式 CSV：需携带身份头，因此走 fetch + Blob（viewer 无 tech:export 会 403） */
export async function downloadTechAuditCsv(
  query: TechAuditEventQuery = {},
): Promise<void> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, String(value));
    }
  }
  const suffix = search.toString() ? `?${search.toString()}` : '';
  const response = await fetch(`${apiPath('tech', '/audit/export')}${suffix}`, {
    headers: techAuthHeaders(),
  });
  if (!response.ok) {
    let errorMessage = '审计记录导出失败';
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
  link.download = `tech-audit-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
