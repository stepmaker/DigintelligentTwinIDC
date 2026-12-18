import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 电源页面统一轮询。
 *
 * 约定（方案 10.3）：默认 30s 轮询；页面隐藏时暂停，恢复可见后立即补一次。
 * 首次加载展示 loading，后续轮询静默刷新，避免整页闪烁。
 */
export function usePowerPolling<T>(
  loader: () => Promise<T>,
  options: { intervalMs?: number; deps?: unknown[] } = {},
) {
  const { intervalMs = 30000, deps = [] } = options;
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let active = true;

    const run = async (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      try {
        const result = await loaderRef.current();
        if (!active) return;
        setData(result);
        setError('');
      } catch (err) {
        if (!active) return;
        setError((err as Error).message || '加载失败');
      } finally {
        if (active && showLoading) setLoading(false);
      }
    };

    run(true);

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') run(false);
    }, intervalMs);

    const onVisible = () => {
      if (document.visibilityState === 'visible') run(false);
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, tick, ...deps]);

  const refresh = useCallback(() => setTick((value) => value + 1), []);

  return { data, loading, error, refresh };
}

export function formatNumber(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '--';
  return Number(value).toFixed(digits);
}

export function loadRateColor(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'default';
  if (value >= 90) return 'red';
  if (value >= 80) return 'volcano';
  if (value >= 60) return 'orange';
  return 'green';
}
