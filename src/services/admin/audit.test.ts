import { request } from '@umijs/max';
import { describe, expect, it, vi } from 'vitest';
import type { AuditLog } from './types';
import {
  buildAuditCsv,
  buildAuditExcel,
  fetchAuditLogs,
  filterAuditLogs,
} from './audit';

vi.mock('@umijs/max', () => ({ request: vi.fn() }));

const logs: AuditLog[] = [
  {
    id: 'audit-1',
    time: '2026-11-15T01:02:03.000Z',
    operator: 'admin',
    action: 'update',
    targetType: 'workorder',
    targetId: 'Incident::1',
    detail: '修改 <标题>，"测试"',
    before: '{"title":"旧标题"}',
    after: '{"title":"新标题"}',
  },
];

describe('合规审计导出', () => {
  it('生成带 BOM 并正确转义的 CSV', () => {
    const csv = buildAuditCsv(logs);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Incident::1"');
    expect(csv).toContain('"修改 <标题>，""测试"""');
    expect(csv).toContain('"{""title"":""旧标题""}"');
  });

  it('生成可被 Excel 识别的 XML 工作簿并转义内容', () => {
    const excel = buildAuditExcel(logs);

    expect(excel).toContain('<?mso-application progid="Excel.Sheet"?>');
    expect(excel).toContain('<Worksheet ss:Name="审计日志">');
    expect(excel).toContain('修改 &lt;标题&gt;，&quot;测试&quot;');
    expect(excel).toContain('变更前');
    expect(excel).toContain('变更后');
  });

  it('按起止日期过滤日志，包含边界日期', () => {
    expect(filterAuditLogs(logs, '2026-11-15', '2026-11-15')).toHaveLength(1);
    expect(filterAuditLogs(logs, '2026-11-16', '2026-11-16')).toHaveLength(0);
  });

  it('向后端传递独立的工单 ID 和操作人筛选条件', async () => {
    vi.mocked(request).mockResolvedValueOnce({ success: true, data: [] });

    await fetchAuditLogs({ workOrderId: 'Incident::1', operator: 'admin' });

    expect(request).toHaveBeenCalledWith('/api/admin/audit-logs', {
      method: 'GET',
      params: { workOrderId: 'Incident::1', operator: 'admin' },
      skipErrorHandler: true,
    });
  });
});
