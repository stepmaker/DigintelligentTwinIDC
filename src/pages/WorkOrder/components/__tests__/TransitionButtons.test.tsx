import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import type { WorkOrder } from '@/services/workorder/types';
import TransitionButtons from '../TransitionButtons';

const makeWorkOrder = (status: string): WorkOrder => ({
  id: `Incident::1-${status}`,
  itopKey: 'Incident::1',
  type: 'incident',
  title: '组件测试工单',
  description: '',
  ciBindings: [],
  itopStatus: status,
  statusLabel: status,
  statusColor: 'default',
  requester: 'admin',
  priority: { impact: 3, urgency: 3, priority: 4 },
  createTime: '2026-01-01 00:00:00',
  updateTime: '2026-01-01 00:00:00',
});

describe('TransitionButtons', () => {
  test('新建故障工单指派时提交负责人', async () => {
    const onTransition = vi.fn();
    render(
      <TransitionButtons
        workOrder={makeWorkOrder('new')}
        onTransition={onTransition}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '指 派' }));
    fireEvent.change(screen.getByPlaceholderText('iTop 登录名或姓名，例如 admin'), {
      target: { value: 'admin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => {
      expect(onTransition).toHaveBeenCalledWith('ev_assign', {
        assignee: 'admin',
      });
    });
  }, 20000);

  test('解决故障工单时提交解决方案', async () => {
    const onTransition = vi.fn();
    render(
      <TransitionButtons
        workOrder={makeWorkOrder('assigned')}
        onTransition={onTransition}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '标记已解决' }));
    fireEvent.change(screen.getByPlaceholderText('记录处理步骤与恢复结果'), {
      target: { value: '服务已恢复' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => {
      expect(onTransition).toHaveBeenCalledWith('ev_resolve', {
        solution: '服务已恢复',
      });
    });
  }, 20000);

  test('已关闭工单无可用操作', () => {
    const onTransition = vi.fn();
    render(
      <TransitionButtons
        workOrder={makeWorkOrder('closed')}
        onTransition={onTransition}
      />,
    );
    expect(screen.getByRole('button', { name: '无可用操作' })).toBeDisabled();
    expect(onTransition).not.toHaveBeenCalled();
  });
});
