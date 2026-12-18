import { powerRequest } from './client';
import type {
  PowerControlApplyInput,
  PowerControlApproveInput,
  PowerControlExecuteInput,
  PowerControlPage,
  PowerControlQuery,
  PowerControlRecord,
  PowerControlRollbackInput,
} from './types';

/** 控制申请列表 */
export function getPowerControls(
  params: PowerControlQuery = {},
): Promise<PowerControlPage> {
  return powerRequest<PowerControlPage>('/control', { params });
}

/** 控制申请（requestId 幂等） */
export function applyPowerControl(
  data: PowerControlApplyInput,
): Promise<PowerControlRecord> {
  return powerRequest<PowerControlRecord>('/control/apply', {
    method: 'POST',
    data,
  });
}

/** 审批控制申请（操作人与审批人不得相同） */
export function approvePowerControl(
  id: number | string,
  data: PowerControlApproveInput,
): Promise<PowerControlRecord> {
  return powerRequest<PowerControlRecord>(`/control/${id}/approve`, {
    method: 'POST',
    data,
  });
}

/** 执行控制（默认 dry-run；已执行成功时返回上次结果） */
export function executePowerControl(
  id: number | string,
  data: PowerControlExecuteInput = {},
): Promise<PowerControlRecord> {
  return powerRequest<PowerControlRecord>(`/control/${id}/execute`, {
    method: 'POST',
    data,
  });
}

/** 回退已成功的控制（记录原因并写审计） */
export function rollbackPowerControl(
  id: number | string,
  data: PowerControlRollbackInput,
): Promise<PowerControlRecord> {
  return powerRequest<PowerControlRecord>(`/control/${id}/rollback`, {
    method: 'POST',
    data,
  });
}
