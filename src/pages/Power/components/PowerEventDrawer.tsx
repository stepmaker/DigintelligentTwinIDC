import { Badge, Descriptions, Drawer, Empty, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import {
  getPowerCircuit,
  getPowerCircuitEvents,
  getPowerCircuitPoints,
} from '@/services/power';
import type {
  PowerPointValue,
  PowerCircuit,
  PowerEvent,
} from '@/services/power';
import PowerMetricChart from './PowerMetricChart';
import { formatNumber, loadRateColor } from './PowerPolling';

interface PowerEventDrawerProps {
  open: boolean;
  circuitId?: number;
  onClose: () => void;
}

const QUALITY_META: Record<string, { color: string; text: string }> = {
  good: { color: 'success', text: '正常' },
  bad: { color: 'error', text: '坏值' },
  stale: { color: 'warning', text: '陈旧' },
};

const METRIC_OPTIONS: Record<string, { code: string; label: string; unit?: string }[]> = {
  acinput: [
    { code: 'pw_acin_u_a', label: 'A 相电压', unit: 'V' },
    { code: 'pw_acin_u_b', label: 'B 相电压', unit: 'V' },
    { code: 'pw_acin_u_c', label: 'C 相电压', unit: 'V' },
    { code: 'pw_acin_freq', label: '频率', unit: 'Hz' },
    { code: 'pw_acin_pf', label: '功率因数' },
    { code: 'pw_acin_p_total', label: '进线总功率', unit: 'kW' },
  ],
  dist: [
    { code: 'pw_dist_i', label: '回路电流', unit: 'A' },
    { code: 'pw_dist_load_rate', label: '负载率', unit: '%' },
    { code: 'pw_dist_p', label: '回路功率', unit: 'kW' },
  ],
  ups: [
    { code: 'pw_ups_out_p', label: '输出功率', unit: 'kW' },
    { code: 'pw_ups_in_i', label: '输入电流', unit: 'A' },
    { code: 'pw_ups_load_rate', label: '负载率', unit: '%' },
    { code: 'pw_ups_mode', label: '运行模式' },
  ],
  pdu: [
    { code: 'pw_pdu_cabinet_power', label: '机柜功率', unit: 'kW' },
    { code: 'pw_pdu_branch_i', label: '支路电流', unit: 'A' },
  ],
  gen: [
    { code: 'pw_gen_p', label: '发电功率', unit: 'kW' },
    { code: 'pw_gen_water_temp', label: '水温', unit: '℃' },
    { code: 'pw_gen_oil_pressure', label: '油压', unit: 'kPa' },
    { code: 'pw_gen_speed', label: '转速', unit: 'rpm' },
    { code: 'pw_gen_fuel_level', label: '油位', unit: '%' },
  ],
  spd: [
    { code: 'pw_spd_strike_count', label: '雷击计数', unit: '次' },
    { code: 'pw_ground_resistance', label: '接地电阻', unit: 'Ω' },
  ],
};

export default function PowerEventDrawer({
  open,
  circuitId,
  onClose,
}: PowerEventDrawerProps) {
  const [circuit, setCircuit] = useState<PowerCircuit>();
  const [points, setPoints] = useState<PowerPointValue[]>([]);
  const [events, setEvents] = useState<PowerEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState('points');

  const load = useCallback(async () => {
    if (!circuitId) return;
    setLoading(true);
    try {
      const [detail, pointResult, eventResult] = await Promise.all([
        getPowerCircuit(circuitId),
        getPowerCircuitPoints(circuitId),
        getPowerCircuitEvents(circuitId, { page: 1, pageSize: 20 }),
      ]);
      setCircuit(detail);
      setPoints(pointResult.list);
      setEvents(eventResult.list);
    } finally {
      setLoading(false);
    }
  }, [circuitId]);

  useEffect(() => {
    if (open && circuitId) {
      setTab('points');
      load();
    }
  }, [open, circuitId, load]);

  const metrics =
    METRIC_OPTIONS[circuit?.circuitType || 'dist'] || METRIC_OPTIONS.dist;

  return (
    <Drawer
      title={circuit ? circuit.circuitName || circuit.circuitCode : '回路详情'}
      width={720}
      open={open}
      onClose={onClose}
      loading={loading}
      extra={
        circuit ? (
          <Tag color={circuit.status === 0 ? 'error' : 'success'}>
            {circuit.status === 0 ? '异常' : '正常'}
          </Tag>
        ) : null
      }
    >
      {circuit ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="回路编码">{circuit.circuitCode}</Descriptions.Item>
            <Descriptions.Item label="回路类型">{circuit.circuitType}</Descriptions.Item>
            <Descriptions.Item label="所属资产">
              {circuit.assetName || circuit.assetId}
            </Descriptions.Item>
            <Descriptions.Item label="冗余组">
              {circuit.redundancyGroup || '--'}
            </Descriptions.Item>
            <Descriptions.Item label="额定电流">
              {formatNumber(circuit.ratedCurrent)} A
            </Descriptions.Item>
            <Descriptions.Item label="当前电流">
              {formatNumber(circuit.currentValue)} A
            </Descriptions.Item>
            <Descriptions.Item label="电压">
              {formatNumber(circuit.voltage)} V
            </Descriptions.Item>
            <Descriptions.Item label="功率">
              {formatNumber(circuit.powerKw)} kW
            </Descriptions.Item>
            <Descriptions.Item label="负载率">
              {circuit.loadRate === null ? (
                '--'
              ) : (
                <Tag color={loadRateColor(circuit.loadRate)}>
                  {formatNumber(circuit.loadRate)}%
                </Tag>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="采样时间">
              {circuit.sampleTime || '--'}
            </Descriptions.Item>
          </Descriptions>

          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={[
              {
                key: 'points',
                label: `测点 (${points.length})`,
                children: (
                  <Table
                    size="small"
                    rowKey="pointCode"
                    dataSource={points}
                    pagination={{ pageSize: 10, size: 'small' }}
                    columns={[
                      { title: '点位', dataIndex: 'pointName', key: 'pointName' },
                      { title: '编码', dataIndex: 'pointCode', key: 'pointCode' },
                      {
                        title: '值',
                        key: 'value',
                        render: (_: unknown, row: PowerPointValue) =>
                          `${row.valueNum ?? row.valueText ?? '--'}${row.unit ? ` ${row.unit}` : ''}`,
                      },
                      {
                        title: '质量',
                        dataIndex: 'quality',
                        key: 'quality',
                        width: 90,
                        render: (quality: string) => {
                          const meta = QUALITY_META[quality] || QUALITY_META.good;
                          return <Tag color={meta.color}>{meta.text}</Tag>;
                        },
                      },
                      {
                        title: '计量口径',
                        key: 'role',
                        width: 150,
                        render: (_: unknown, row: PowerPointValue) => (
                          <Space size={4}>
                            <Tag>{row.meterRole || 'branch'}</Tag>
                            <Tag>{row.loadClass || 'other'}</Tag>
                          </Space>
                        ),
                      },
                      { title: '采样时间', dataIndex: 'collectTime', key: 'collectTime' },
                    ]}
                  />
                ),
              },
              {
                key: 'trend',
                label: '趋势',
                children: <PowerMetricChart assetId={circuit.assetId} metrics={metrics} />,
              },
              {
                key: 'events',
                label: `事件 (${events.length})`,
                children:
                  events.length === 0 ? (
                    <Empty description="暂无电源事件" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                  ) : (
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      {events.map((event) => (
                        <div key={event.id}>
                          <Space size={8} wrap>
                            <Badge
                              status={
                                event.eventLevel === 'critical'
                                  ? 'error'
                                  : event.eventLevel === 'major'
                                    ? 'warning'
                                    : 'processing'
                              }
                            />
                            <Typography.Text strong>{event.eventTime}</Typography.Text>
                            <Tag>{event.eventType}</Tag>
                            <Tag color="blue">{event.source}</Tag>
                          </Space>
                          <div style={{ marginLeft: 18 }}>
                            <Typography.Text type="secondary">
                              {event.content || '--'}
                              {event.beforeValue || event.afterValue
                                ? `（${event.beforeValue || '--'} → ${event.afterValue || '--'}）`
                                : ''}
                            </Typography.Text>
                          </div>
                        </div>
                      ))}
                    </Space>
                  ),
              },
            ]}
          />
        </Space>
      ) : (
        <Empty description="未选择回路" />
      )}
    </Drawer>
  );
}
