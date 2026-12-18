import { Line } from '@ant-design/charts';
import { Empty, Segmented, Space, Spin, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { queryPowerMetric } from '@/services/power';
import type { PowerMetricPoint } from '@/services/power';
import { formatNumber } from './PowerPolling';

export interface PowerMetricOption {
  code: string;
  label: string;
  unit?: string;
}

interface PowerMetricChartProps {
  assetId?: string;
  metrics: PowerMetricOption[];
  height?: number;
}

/**
 * 电源指标趋势：数据来自 /api/ops/v1/metrics/query（方案 10.3 允许复用运维曲线）。
 * 坏值不参与均值展示，缺数据时显示空态，不补 0。
 */
export default function PowerMetricChart({
  assetId,
  metrics,
  height = 220,
}: PowerMetricChartProps) {
  const [metricCode, setMetricCode] = useState(metrics[0]?.code);
  const [points, setPoints] = useState<PowerMetricPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const current = useMemo(
    () => metrics.find((item) => item.code === metricCode),
    [metrics, metricCode],
  );

  useEffect(() => {
    if (!assetId || !metricCode) {
      setPoints([]);
      return;
    }
    let active = true;
    setLoading(true);
    const to = dayjs();
    const from = to.subtract(6, 'hour');
    queryPowerMetric({
      assetId,
      metricCode,
      from: from.format('YYYY-MM-DD HH:mm:ss'),
      to: to.format('YYYY-MM-DD HH:mm:ss'),
      step: '5m',
    })
      .then((result) => {
        if (!active) return;
        setPoints(result.points || []);
        setError('');
      })
      .catch((err: Error) => {
        if (active) setError(err.message || '曲线加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [assetId, metricCode]);

  const chartData = points
    .filter((point) => point.avg !== null && point.avg !== undefined)
    .map((point) => ({
      time: dayjs(point.time).format('MM-DD HH:mm'),
      value: point.avg as number,
    }));

  return (
    <div>
      <Space wrap style={{ marginBottom: 8 }}>
        {metrics.length > 1 ? (
          <Segmented
            size="small"
            value={metricCode}
            onChange={(value) => setMetricCode(String(value))}
            options={metrics.map((item) => ({ label: item.label, value: item.code }))}
          />
        ) : (
          <Typography.Text strong>{metrics[0]?.label}</Typography.Text>
        )}
        {current?.unit ? <Typography.Text type="secondary">{current.unit}</Typography.Text> : null}
      </Space>
      <Spin spinning={loading}>
        {!assetId ? (
          <Empty description="请选择回路查看趋势" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : error ? (
          <Empty description={error} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : chartData.length === 0 ? (
          <Empty description="暂无曲线数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <>
            <Line
              data={chartData}
              xField="time"
              yField="value"
              height={height}
              smooth
              axis={{
                y: {
                  labelFormatter: (value: number) => formatNumber(value, 1),
                },
              }}
              tooltip={{ title: (d: { time: string }) => d.time }}
              style={{ lineWidth: 2 }}
            />
            <Typography.Text type="secondary">
              近 6 小时 · 5 分钟聚合 · 坏值不参与均值
            </Typography.Text>
          </>
        )}
      </Spin>
    </div>
  );
}
