/** 审计与回溯接口（A4-F2 / A4-F3） */
import { apiPath } from '../route-paths';
import { algoAuthHeaders, algoRequest } from './client';
import type { AlgoAuditEventPage, AlgoAuditEventQuery } from './types';

export function getAlgoAuditEvents(
  params: AlgoAuditEventQuery = {},
): Promise<AlgoAuditEventPage> {
  return algoRequest<AlgoAuditEventPage>('/audit/events', { params });
}

/** 流式 CSV：需携带身份头，因此走 fetch + Blob（viewer 无 algo:export 会 403） */
export async function downloadAlgoAuditCsv(query: AlgoAuditEventQuery = {}): Promise<void> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, String(value));
    }
  }
  const suffix = search.toString() ? `?${search.toString()}` : '';
  const response = await fetch(`${apiPath('algo', '/audit/export')}${suffix}`, {
    headers: algoAuthHeaders(),
  });
  if (!response.ok) {
    let message = '审计记录导出失败';
    try {
      const payload = await response.json();
      message = payload?.errorMessage || message;
    } catch {
      // 非 JSON 响应保留默认提示
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `algo-audit-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
