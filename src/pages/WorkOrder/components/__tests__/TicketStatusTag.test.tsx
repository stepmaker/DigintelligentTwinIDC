import { render, screen } from '@testing-library/react';
import TicketStatusTag from '../TicketStatusTag';

describe('TicketStatusTag', () => {
  test('已知状态显示中文 label', () => {
    render(<TicketStatusTag itopStatus="assigned" />);
    expect(screen.getByText('已分派')).toBeInTheDocument();
  });

  test('其他已知状态正常渲染', () => {
    render(<TicketStatusTag itopStatus="closed" />);
    expect(screen.getByText('已闭环')).toBeInTheDocument();
  });

  test('未知状态 fallback 显示原始值', () => {
    render(<TicketStatusTag itopStatus="CustomStateX" />);
    expect(screen.getByText('CustomStateX')).toBeInTheDocument();
  });

  test('空状态不崩溃', () => {
    render(<TicketStatusTag />);
    expect(screen.getByText('未知')).toBeInTheDocument();
  });
});
