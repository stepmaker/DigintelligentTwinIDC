import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import SlaTimeline from '../SlaTimeline';

describe('SlaTimeline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('空 SLA 渲染占位', () => {
    render(<SlaTimeline />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  test('紧凑倒计时每秒递减', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00'));
    render(
      <SlaTimeline
        compact
        slaInfo={{
          resolveDeadline: '2026-01-01T00:01:10',
          status: 'normal',
        }}
      />,
    );
    expect(screen.getByText('1m 10s')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('1m 9s')).toBeInTheDocument();
  });

  test('超时显示红色已超时', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:02:00'));
    render(
      <SlaTimeline
        compact
        slaInfo={{
          responseDeadline: '2026-01-01T00:01:00',
          status: 'breached',
        }}
      />,
    );
    expect(screen.getByText('已超时')).toHaveStyle({ color: '#ff4d4f' });
  });
});
