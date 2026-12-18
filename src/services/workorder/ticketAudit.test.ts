import { describe, expect, it } from 'vitest';
import type { WorkOrder } from './types';
import { buildTicketAuditSnapshot, diffTicketAudit } from './types';

const baseTicket: WorkOrder = {
  id: 'Incident::1',
  itopKey: 'Incident::1',
  ref: 'I-000001',
  type: 'incident',
  title: 'UPS 告警',
  description: 'UPS 温度异常',
  ciBindings: [{ type: 'device', id: 'device-1', name: 'UPS-01' }],
  itopStatus: 'new',
  statusLabel: '待处理',
  statusColor: 'default',
  requester: 'admin',
  assignee: '配电运维组',
  priority: { impact: 1, urgency: 1, priority: 1 },
  createTime: '2026-11-15T00:00:00.000Z',
  updateTime: '2026-11-15T00:00:00.000Z',
  slaPolicyId: 'sla-p1',
  relatedAlarmId: 'AL-001',
  changeRisk: 'high',
  rollbackPlan: '恢复原配置',
};

describe('工单全字段审计', () => {
  it('快照保留全部业务字段并排除展示和技术字段', () => {
    const snapshot = buildTicketAuditSnapshot({
      ...baseTicket,
      slaInfo: { status: 'normal' },
    });

    expect(snapshot).toMatchObject({
      itopKey: 'Incident::1',
      title: 'UPS 告警',
      slaPolicyId: 'sla-p1',
      relatedAlarmId: 'AL-001',
      changeRisk: 'high',
      rollbackPlan: '恢复原配置',
    });
    expect(snapshot.ciBindings).toEqual(baseTicket.ciBindings);
    expect(snapshot).not.toHaveProperty('id');
    expect(snapshot).not.toHaveProperty('statusLabel');
    expect(snapshot).not.toHaveProperty('statusColor');
    expect(snapshot).not.toHaveProperty('slaInfo');
    expect(snapshot).not.toHaveProperty('updateTime');
  });

  it('差异包含嵌套字段和新增字段的前后值', () => {
    const after: WorkOrder = {
      ...baseTicket,
      assignee: '当班工程师',
      ciBindings: [
        { type: 'device', id: 'device-1', name: 'UPS-01' },
        { type: 'cabinet', id: 'cabinet-1', name: 'A01' },
      ],
      solution: '更换风扇后恢复',
      updateTime: '2026-11-15T01:00:00.000Z',
      slaInfo: { status: 'warning' },
    };

    const diff = diffTicketAudit(baseTicket, after);

    expect(diff.before).toEqual({
      assignee: '配电运维组',
      ciBindings: baseTicket.ciBindings,
    });
    expect(diff.after).toEqual({
      assignee: '当班工程师',
      ciBindings: after.ciBindings,
      solution: '更换风扇后恢复',
    });
  });

  it('无业务字段变化时不生成审计差异', () => {
    const diff = diffTicketAudit(baseTicket, {
      ...baseTicket,
      statusLabel: '其他展示文字',
      updateTime: '2026-11-15T02:00:00.000Z',
    });

    expect(diff).toEqual({ before: {}, after: {} });
  });
});
