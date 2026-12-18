import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PriorityMatrix from '../PriorityMatrix';

describe('PriorityMatrix', () => {
  test('渲染 4×4 共 16 个优先级格子', () => {
    render(<PriorityMatrix />);
    expect(screen.getAllByRole('button')).toHaveLength(16);
  });

  test('影响 1 × 紧急 2 自动计算 P2', () => {
    const onChange = vi.fn();
    render(<PriorityMatrix onChange={onChange} />);
    fireEvent.click(
      screen.getByRole('button', { name: '影响 1 × 紧急 2，优先级 P2' }),
    );
    expect(onChange).toHaveBeenCalledWith({ impact: 1, urgency: 2, priority: 2 });
  });

  test('影响 3 × 紧急 2 自动计算 P3', () => {
    const onChange = vi.fn();
    render(<PriorityMatrix onChange={onChange} />);
    fireEvent.click(
      screen.getByRole('button', { name: '影响 3 × 紧急 2，优先级 P3' }),
    );
    expect(onChange).toHaveBeenCalledWith({ impact: 3, urgency: 2, priority: 3 });
  });

  test('选中格子高亮且禁用时不触发回调', () => {
    const onChange = vi.fn();
    render(
      <PriorityMatrix
        value={{ impact: 1, urgency: 1, priority: 1 }}
        onChange={onChange}
        disabled
      />,
    );
    const selected = screen.getByRole('button', {
      name: '影响 1 × 紧急 1，优先级 P1',
    });
    expect(selected).toBeDisabled();
    expect(selected.style.border).toContain('2px');
    fireEvent.click(selected);
    expect(onChange).not.toHaveBeenCalled();
  });
});
