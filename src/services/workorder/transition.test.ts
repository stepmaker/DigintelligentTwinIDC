import { describe, expect, it } from 'vitest';
import { getTransitions, parseStatus, validateTransition } from './types';

describe('工单状态机前置校验（P4-1）', () => {
  it('拒绝当前状态不允许的流转', () => {
    const verdict = validateTransition('incident', 'new', 'ev_resolve');
    expect(verdict.ok).toBe(false);
    expect(verdict.error).toContain('不允许');
  });

  it('拒绝越级关闭（resolved 才能 close）', () => {
    const verdict = validateTransition('incident', 'assigned', 'ev_close');
    expect(verdict.ok).toBe(false);
  });

  it('标记已解决必须填写处理说明', () => {
    const missing = validateTransition('incident', 'assigned', 'ev_resolve');
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('处理说明');

    const filled = validateTransition('incident', 'assigned', 'ev_resolve', {
      solution: '重启服务并观察 10 分钟，指标恢复正常',
    });
    expect(filled.ok).toBe(true);
  });

  it('变更规划必须填写回滚方案', () => {
    const missing = validateTransition('change', 'assigned', 'ev_plan', {
      startDate: '2026-12-02 10:00:00',
      endDate: '2026-12-02 12:00:00',
    });
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('回滚方案');

    const filled = validateTransition('change', 'assigned', 'ev_plan', {
      startDate: '2026-12-02 10:00:00',
      endDate: '2026-12-02 12:00:00',
      rollbackPlan: '执行失败时回滚固件版本并重启交换机',
    });
    expect(filled.ok).toBe(true);
  });

  it('合法流转与状态机定义一致', () => {
    for (const type of ['incident', 'change', 'service_request'] as const) {
      const statuses = ['new', 'assigned', 'resolved'] as const;
      for (const status of statuses) {
        const options = getTransitions(type, status);
        for (const option of options) {
          const input =
            option.stimulus === 'ev_resolve'
              ? { solution: '已恢复' }
              : option.stimulus === 'ev_plan'
                ? { rollbackPlan: '回滚固件版本' }
                : {};
          const verdict = validateTransition(
            type,
            status,
            option.stimulus,
            input,
          );
          expect(verdict.ok).toBe(true);
        }
      }
    }
  });

  it('解析未知状态时回落到 new 且不会误判为合法流转', () => {
    expect(parseStatus('unknown-status')).toBe('new');
    expect(validateTransition('incident', parseStatus('unknown-status'), 'ev_apply_stimulus').ok).toBe(false);
  });
});
