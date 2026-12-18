import { powerRequest } from './client';
import type { PowerAuditPage, PowerAuditQuery } from './types';

/** 电源操作审计（控制申请/审批/执行与 /api/power/v1 写操作） */
export function getPowerAuditLogs(
  params: PowerAuditQuery = {},
): Promise<PowerAuditPage> {
  return powerRequest<PowerAuditPage>('/audit', { params });
}
