/**
 * @see https://umijs.org/docs/max/access#access
 */
import { getRoleCode, hasPerm } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin/constants';

export default function access(
  initialState: { currentUser?: API.CurrentUser } | undefined,
) {
  const { currentUser } = initialState ?? {};
  const role = getRoleCode(currentUser);
  return {
    // 后台管理：管理员可写，工程师只读
    canAdmin: role === 'admin' || role === 'engineer',
    canWriteAdmin: hasPerm(currentUser, PERMISSIONS.ADMIN_WRITE),
    // 工单按钮级权限
    canCreateWorkOrder: hasPerm(currentUser, PERMISSIONS.WORKORDER_CREATE),
    // 智慧运维：按角色判定（与方案 7.1 / 0.11 一致），viewer 不进入
    canOps: role === 'admin' || role === 'engineer' || role === 'operator',
    canOpsWrite: hasPerm(currentUser, PERMISSIONS.OPS_WRITE),
    canOpsExecute: hasPerm(currentUser, PERMISSIONS.OPS_EXECUTE),
    canOpsExport: hasPerm(currentUser, PERMISSIONS.OPS_EXPORT),
    canOpsAlertAck: hasPerm(currentUser, PERMISSIONS.OPS_ALERT_ACK),
    canTransitionWorkOrder: hasPerm(
      currentUser,
      PERMISSIONS.WORKORDER_TRANSITION,
    ),
    canApproveWorkOrder: hasPerm(currentUser, PERMISSIONS.WORKORDER_APPROVE),
    // 电源管理：一级模块，viewer 可只读；控制与导出按权限点
    canPower:
      role === 'admin' ||
      role === 'engineer' ||
      role === 'operator' ||
      role === 'viewer',
    canPowerWrite: hasPerm(currentUser, PERMISSIONS.POWER_WRITE),
    canPowerExecute: hasPerm(currentUser, PERMISSIONS.POWER_EXECUTE),
    canPowerExport: hasPerm(currentUser, PERMISSIONS.POWER_EXPORT),
    // 算法治理：一级治理域，四角色均可只读；写/执行/导出按权限点
    canAlgo:
      role === 'admin' ||
      role === 'engineer' ||
      role === 'operator' ||
      role === 'viewer',
    canAlgoWrite: hasPerm(currentUser, PERMISSIONS.ALGO_WRITE),
    canAlgoExecute: hasPerm(currentUser, PERMISSIONS.ALGO_EXECUTE),
    canAlgoExport: hasPerm(currentUser, PERMISSIONS.ALGO_EXPORT),
    // 技术治理：一级治理域，四角色均可只读；写/执行/导出按权限点
    canTech:
      role === 'admin' ||
      role === 'engineer' ||
      role === 'operator' ||
      role === 'viewer',
    canTechRead: hasPerm(currentUser, PERMISSIONS.TECH_READ),
    canTechWrite: hasPerm(currentUser, PERMISSIONS.TECH_WRITE),
    canTechExecute: hasPerm(currentUser, PERMISSIONS.TECH_EXECUTE),
    canTechExport: hasPerm(currentUser, PERMISSIONS.TECH_EXPORT),
    // AI 智能体模块（方案 V1.1 §8.1）：模块可见按角色，写操作与实训权限按权限点
    canAgent:
      role === 'admin' ||
      role === 'engineer' ||
      role === 'operator' ||
      role === 'viewer',
    canAgentRead: hasPerm(currentUser, PERMISSIONS.AGENT_READ),
    canAgentWrite: hasPerm(currentUser, PERMISSIONS.AGENT_WRITE),
    canAgentTrainingLearn: hasPerm(currentUser, PERMISSIONS.AGENT_TRAIN_LEARN),
    canAgentTrainingAuthor: hasPerm(currentUser, PERMISSIONS.AGENT_TRAIN_AUTHOR),
    canAgentTrainingReview: hasPerm(currentUser, PERMISSIONS.AGENT_TRAIN_REVIEW),
    canAgentTrainingAdmin: hasPerm(currentUser, PERMISSIONS.AGENT_TRAIN_ADMIN),
    // 合规导出 / 资产编辑（Phase 3/4 使用）
    canExportAudit: hasPerm(currentUser, PERMISSIONS.AUDIT_EXPORT),
    canEditAsset: hasPerm(currentUser, PERMISSIONS.ASSET_EDIT),
  };
}
