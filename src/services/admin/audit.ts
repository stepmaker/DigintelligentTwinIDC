/**
 * 后台管理模块 · 合规审计
 *
 * 审计日志由后端持久化（GET/POST /api/admin/audit-logs），
 * 前端只负责查询、展示与导出，不再写入 localStorage。
 */
import { request } from '@umijs/max';
import { readStore, STORAGE_KEYS, writeStore } from './storage';
import type { AuditLog } from './types';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

export interface AuditLogQuery {
  start?: string;
  end?: string;
  action?: string;
  workOrderId?: string;
  operator?: string;
  keyword?: string;
  limit?: number;
}

/** 记录当前操作人（登录后由 app.tsx 写入，仅用于随请求上报） */
export function setAuditOperator(operator: string): void {
  writeStore(STORAGE_KEYS.auditOperator, operator);
}

export function getAuditOperator(): string {
  return readStore<string>(STORAGE_KEYS.auditOperator, 'system');
}

/** 从后端查询审计日志（按时间倒序） */
export async function fetchAuditLogs(
  query?: AuditLogQuery,
): Promise<AuditLog[]> {
  const response = await request<ApiResponse<AuditLog[]>>(
    '/api/admin/audit-logs',
    {
      method: 'GET',
      params: query,
      skipErrorHandler: true,
    },
  );
  return response?.data ?? [];
}

/** 追加一条审计日志（后端持久化） */
export async function appendAuditLog(
  input: Omit<AuditLog, 'id' | 'time' | 'operator'> & {
    operator?: string;
    time?: string;
  },
): Promise<AuditLog | null> {
  try {
    const response = await request<ApiResponse<AuditLog>>(
      '/api/admin/audit-logs',
      {
        method: 'POST',
        data: {
          ...input,
          operator: input.operator || getAuditOperator(),
        },
        skipErrorHandler: true,
      },
    );
    return response?.data ?? null;
  } catch (error) {
    // 审计写入失败不阻断主业务，仅记录告警
    console.warn('[audit] 审计日志写入失败:', error);
    return null;
  }
}

/** CSV 单元格转义 */
function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

/** 生成审计日志 CSV（带 BOM，Excel 可直接打开） */
export function buildAuditCsv(logs: AuditLog[]): string {
  const header = ['时间', '操作人', '操作类型', '对象类型', '对象标识', '详情', '变更前', '变更后'];
  const rows = logs.map((log) => [
    log.time.replace('T', ' ').slice(0, 19),
    log.operator,
    log.action,
    log.targetType,
    log.targetId,
    log.detail,
    log.before,
    log.after,
  ]);
  return `\uFEFF${[header, ...rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n')}`;
}

/** 生成 Excel 2003 XML 工作簿，无需引入在线服务或额外依赖。 */
export function buildAuditExcel(logs: AuditLog[]): string {
  const header = ['时间', '操作人', '操作类型', '对象类型', '对象标识', '详情', '变更前', '变更后'];
  const rows = logs.map((log) => [
    log.time.replace('T', ' ').slice(0, 19),
    log.operator,
    log.action,
    log.targetType,
    log.targetId,
    log.detail,
    log.before ?? '',
    log.after ?? '',
  ]);
  const xmlRows = [header, ...rows]
    .map(
      (row) =>
        `<Row>${row
          .map(
            (cell) =>
              `<Cell><Data ss:Type="String">${escapeHtml(cell)}</Data></Cell>`,
          )
          .join('')}</Row>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="审计日志"><Table>${xmlRows}</Table></Worksheet>
</Workbook>`;
}

/** 触发浏览器下载（离线可用，不依赖第三方库） */
export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** HTML 转义（合规报告拼接用） */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 按时间范围过滤（前端二次筛选） */
export function filterAuditLogs(
  logs: AuditLog[],
  start?: string,
  end?: string,
): AuditLog[] {
  const startMs = start ? new Date(`${start}T00:00:00`).getTime() : null;
  const endMs = end ? new Date(`${end}T23:59:59`).getTime() : null;
  return logs.filter((log) => {
    const time = new Date(log.time).getTime();
    if (startMs !== null && time < startMs) return false;
    if (endMs !== null && time > endMs) return false;
    return true;
  });
}
