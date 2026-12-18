/**
 * 将当前登录用户写入治理请求头
 *
 * 同步写入而非 useEffect：ProTable 首次请求发生在挂载阶段，
 * 必须在此之前完成身份设置，避免首个请求使用默认身份。
 */
import { useModel } from '@umijs/max';
import { setAlgoIdentity } from '@/services/algo/client';
import { setGovernanceIdentity } from '@/services/governance/client';
import { setOpsIdentity } from '@/services/ops/client';
import { setPowerIdentity } from '@/services/power/client';
import { setTechIdentity } from '@/services/tech/client';

export function useGovernanceIdentity(): API.CurrentUser | undefined {
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;

  setGovernanceIdentity(currentUser);
  setOpsIdentity(currentUser);
  setPowerIdentity(currentUser);
  setAlgoIdentity(currentUser);
  setTechIdentity(currentUser);

  return currentUser;
}
