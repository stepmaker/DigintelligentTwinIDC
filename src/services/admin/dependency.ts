/**
 * 自主可控 · 依赖协议审计（前端查询与报告导出）
 *
 * 协议判定逻辑位于 ./licensePolicy，供前端、Mock 接口与审计脚本共用。
 */
import { request } from '@umijs/max';
import {
  escapeAuditText,
  summarizeDependencyAudit,
  type DependencyAuditReport,
} from './licensePolicy';

export * from './licensePolicy';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  errorMessage?: string;
}

/** 查询依赖审计结果（由 mock / 生产 mock-server 扫描 node_modules 生成） */
export async function fetchDependencyAudit(
  refresh = false,
): Promise<DependencyAuditReport> {
  const response = await request<ApiResponse<DependencyAuditReport>>(
    '/api/admin/dependency-audit',
    {
      method: 'GET',
      params: refresh ? { refresh: 1 } : undefined,
      skipErrorHandler: true,
    },
  );
  return response?.data ?? summarizeDependencyAudit([]);
}

/** 导出为可归档的 HTML 审计报告 */
export function buildDependencyAuditHtml(
  report: DependencyAuditReport,
): string {
  const rows = report.entries
    .map((entry) => {
      const color =
        entry.status === 'denied'
          ? '#cf1322'
          : entry.status === 'unknown'
            ? '#faad14'
            : '#3f8600';
      const label =
        entry.status === 'denied'
          ? '禁止'
          : entry.status === 'unknown'
            ? '待确认'
            : '允许';
      return `<tr><td>${escapeAuditText(entry.name)}</td><td>${escapeAuditText(
        entry.version,
      )}</td><td>${
        entry.scope === 'production' ? '生产' : '开发'
      }</td><td>${escapeAuditText(entry.license)}</td><td style="color:${color}">${label}</td><td>${escapeAuditText(
        entry.reason,
      )}</td></tr>`;
    })
    .join('');

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>依赖协议审计报告</title>
<style>
body{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;padding:24px;color:#1f1f1f}
h1{font-size:20px}table{border-collapse:collapse;width:100%;font-size:13px}
th,td{border:1px solid #d9d9d9;padding:6px 8px;text-align:left}
th{background:#fafafa}
</style></head><body>
<h1>依赖协议审计报告</h1>
<p>生成时间：${escapeAuditText(report.generatedAt)}；总依赖 ${report.total} 个，允许 ${report.allowed}，禁止 ${report.denied}，待确认 ${report.unknown}。</p>
<p>判定依据：MIT / Apache / BSD / ISC 等宽松协议允许；GPL、LGPL 禁止；AGPL 仅限内部独立部署；UNLICENSED 视为闭源。</p>
<table><thead><tr><th>依赖</th><th>版本</th><th>范围</th><th>协议</th><th>结论</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}
