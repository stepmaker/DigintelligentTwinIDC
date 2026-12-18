import { PageContainer } from '@ant-design/pro-components';
import { Column, Line } from '@ant-design/charts';
import {
  Alert,
  Card,
  Col,
  Descriptions,
  Empty,
  Progress,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getPowerCapacity,
  getPowerCapacityPlan,
  getPowerEnergy,
  getPowerHealth,
  getPowerPueTrend,
} from '@/services/power';
import type {
  PowerCapacityItem,
  PowerCapacityPlanItem,
  PowerCapacityPlanResult,
  PowerEnergyItem,
  PowerEnergyResult,
  PowerHealthResult,
  PowerPueTrendResult,
  PowerPuePoint,
} from '@/services/power';
import { formatNumber, usePowerPolling } from '../components/PowerPolling';

const LEVEL_META: Record<string, { color: string; text: string }> = {
  ample: { color: 'success', text: '充裕' },
  attention: { color: 'processing', text: '关注' },
  warning: { color: 'warning', text: '预警' },
  critical: { color: 'error', text: '紧张' },
  unconfigured: { color: 'default', text: '未配置' },
};

const PLAN_METRIC_TEXT: Record<string, string> = {
  pw_ups_load_rate: 'UPS 负载率',
  pw_dist_load_rate: '配电负载率',
};

const PLAN_RISK_META: Record<string, { color: string; text: string }> = {
  critical: { color: 'error', text: '30 天内' },
  warning: { color: 'warning', text: '90 天内' },
  attention: { color: 'processing', text: '规划内' },
  none: { color: 'default', text: '暂无越限' },
};

const DIM_OPTIONS = [
  { label: '全站', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '资产', value: 'asset' },
];

export default function PowerAnalysisPage() {
  const [dim, setDim] = useState('datacenter');
  const [energy, setEnergy] = useState<PowerEnergyResult>();
  const [energyLoading, setEnergyLoading] = useState(false);
  const [energyError, setEnergyError] = useState('');
  const [pueTrend, setPueTrend] = useState<PowerPueTrendResult>();
  const [pueLoading, setPueLoading] = useState(false);
  const [planHorizon, setPlanHorizon] = useState(180);
  const [plan, setPlan] = useState<PowerCapacityPlanResult>();
  const [planLoading, setPlanLoading] = useState(false);

  const loadPlan = useCallback(async () => {
    setPlanLoading(true);
    try {
      setPlan(await getPowerCapacityPlan({ horizonDays: planHorizon }));
    } catch {
      setPlan(undefined);
    } finally {
      setPlanLoading(false);
    }
  }, [planHorizon]);

  useEffect(() => {
    loadPlan();
  }, [loadPlan]);

  const loader = useCallback(async () => {
    const [capacity, health] = await Promise.all([
      getPowerCapacity(),
      getPowerHealth(),
    ]);
    return { capacity, health };
  }, []);

  const { data, loading, error, refresh } = usePowerPolling(loader, {
    intervalMs: 60000,
  });

  useEffect(() => {
    let active = true;
    setEnergyLoading(true);
    const to = dayjs();
    const from = to.subtract(6, 'day');
    getPowerEnergy({
      dim,
      from: `${from.format('YYYY-MM-DD')} 00:00:00`,
      to: `${to.format('YYYY-MM-DD')} 23:59:59`,
    })
      .then((result) => {
        if (active) {
          setEnergy(result);
          setEnergyError('');
        }
      })
      .catch((err: Error) => {
        if (active) setEnergyError(err.message || '能耗加载失败');
      })
      .finally(() => {
        if (active) setEnergyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dim]);

  useEffect(() => {
    let active = true;
    setPueLoading(true);
    const to = dayjs();
    const from = to.subtract(6, 'day');
    getPowerPueTrend({
      from: `${from.format('YYYY-MM-DD')} 00:00:00`,
      to: `${to.format('YYYY-MM-DD')} 23:59:59`,
    })
      .then((result) => {
        if (active) setPueTrend(result);
      })
      .catch(() => {
        if (active) setPueTrend(undefined);
      })
      .finally(() => {
        if (active) setPueLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const energyChart = useMemo(() => {
    const list: PowerEnergyItem[] = energy?.list || [];
    if (dim === 'datacenter') {
      return list.map((item) => ({ date: item.date, energy: item.energyKwh }));
    }
    const byDate = new Map<string, number>();
    for (const item of list) {
      byDate.set(item.date, (byDate.get(item.date) || 0) + item.energyKwh);
    }
    return [...byDate.entries()]
      .map(([date, value]) => ({ date, energy: Math.round(value * 1000) / 1000 }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [energy, dim]);

  const health: PowerHealthResult | undefined = data?.health;
  const summary = data?.capacity.summary;

  const capacityColumns = [
    {
      title: '节点 / 回路',
      key: 'node',
      render: (_: unknown, row: PowerCapacityItem) => (
        <div>
          <Typography.Text strong>{row.circuitName || row.nodeName}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.circuitCode || row.nodeId} · {row.nodeType}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '额定 / 当前',
      key: 'value',
      width: 180,
      render: (_: unknown, row: PowerCapacityItem) =>
        row.unit ? (
          <span>
            {formatNumber(row.ratedValue)} / {formatNumber(row.currentValue)} {row.unit}
          </span>
        ) : (
          <Typography.Text type="secondary">未配置额定值</Typography.Text>
        ),
    },
    {
      title: '负载率',
      dataIndex: 'loadRate',
      key: 'loadRate',
      width: 190,
      sorter: (a: PowerCapacityItem, b: PowerCapacityItem) =>
        (a.loadRate || 0) - (b.loadRate || 0),
      render: (value: number | null) =>
        value === null ? (
          '--'
        ) : (
          <Progress
            percent={Math.min(100, Math.round(value))}
            size="small"
            status={value >= 90 ? 'exception' : value >= 80 ? 'active' : 'normal'}
            format={() => `${formatNumber(value, 1)}%`}
          />
        ),
    },
    {
      title: '裕度',
      dataIndex: 'marginPct',
      key: 'marginPct',
      width: 100,
      render: (value: number | null) => (value === null ? '--' : `${formatNumber(value)}%`),
    },
    {
      title: '等级',
      dataIndex: 'level',
      key: 'level',
      width: 100,
      render: (value: string) => {
        const meta = LEVEL_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
  ];

  const planColumns = [
    {
      title: '资产 / 指标',
      key: 'asset',
      render: (_: unknown, row: PowerCapacityPlanItem) => (
        <div>
          <Typography.Text strong>{row.assetName || row.assetId}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {PLAN_METRIC_TEXT[row.metricCode] || row.metricCode} · 阈值 {row.threshold}%
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '当前负载率',
      dataIndex: 'currentValue',
      key: 'currentValue',
      width: 110,
      render: (value: number | null) =>
        value === null ? '--' : `${formatNumber(value, 1)}%`,
    },
    {
      title: '预计越限',
      dataIndex: 'projectedDate',
      key: 'projectedDate',
      width: 120,
      render: (value: string | null) => value || '--',
    },
    {
      title: '剩余天数',
      dataIndex: 'daysToCross',
      key: 'daysToCross',
      width: 100,
      render: (value: number | null) => (value === null ? '--' : `${value} 天`),
    },
    {
      title: '风险',
      dataIndex: 'riskLevel',
      key: 'riskLevel',
      width: 100,
      render: (value: string) => {
        const meta = PLAN_RISK_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '建议',
      dataIndex: 'recommendation',
      key: 'recommendation',
    },
  ];

  return (
    <PageContainer
      title="能效与容量"
      subTitle="电源管理 · 容量裕度、PUE/能耗趋势与健康度扣分"
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="能效数据加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic title="回路总数" value={summary?.total ?? 0} />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic title="充裕" value={summary?.ample ?? 0} valueStyle={{ color: '#3f8600' }} />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic
              title="关注"
              value={summary?.attention ?? 0}
              valueStyle={{ color: '#1677ff' }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic
              title="预警"
              value={summary?.warning ?? 0}
              valueStyle={{ color: '#d48806' }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic
              title="紧张"
              value={summary?.critical ?? 0}
              valueStyle={{ color: '#cf1322' }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic title="未配置" value={summary?.unconfigured ?? 0} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card
            size="small"
            title="容量裕度排行"
            extra={<Typography.Link onClick={refresh}>刷新</Typography.Link>}
          >
            <Table
              size="small"
              loading={loading}
              rowKey={(row: PowerCapacityItem) => `${row.nodeId}-${row.circuitCode || ''}`}
              columns={capacityColumns}
              dataSource={data?.capacity.list || []}
              pagination={{ pageSize: 10, showTotal: (count) => `共 ${count} 条` }}
            />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card
            size="small"
            title="电源健康度"
            extra={health?.version ? <Tag>{health.version}</Tag> : null}
          >
            {health ? (
              <>
                <Statistic
                  title="综合健康分"
                  value={health.score}
                  suffix="分"
                  valueStyle={{ color: health.score < 60 ? '#cf1322' : undefined }}
                />
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                  采样时间：{health.sampleTime || '--'}
                </Typography.Paragraph>
                {health.deductions.length > 0 ? (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {health.deductions.map((item) => (
                      <div key={`${item.reason}-${item.evidence}`}>
                        <Space size={8} wrap>
                          <Tag color="error">-{item.points}</Tag>
                          <Typography.Text>{item.reason}</Typography.Text>
                        </Space>
                        <div>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            证据：{item.evidence}
                          </Typography.Text>
                        </div>
                      </div>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">暂无扣分项</Typography.Text>
                )}
              </>
            ) : (
              <Empty description="暂无健康度数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="容量规划"
        style={{ marginTop: 16 }}
        extra={
          <Segmented
            size="small"
            value={planHorizon}
            onChange={(value) => setPlanHorizon(Number(value))}
            options={[
              { label: '90 天', value: 90 },
              { label: '180 天', value: 180 },
              { label: '365 天', value: 365 },
            ]}
          />
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Tag>共 {plan?.summary.total ?? 0} 条负载率序列</Tag>
          <Tag color="error">30 天内越限 {plan?.summary.critical ?? 0}</Tag>
          <Tag color="warning">90 天内越限 {plan?.summary.warning ?? 0}</Tag>
          <Tag>暂无越限 {plan?.summary.none ?? 0}</Tag>
          <Tag>样本不足 {plan?.summary.insufficient ?? 0}</Tag>
          {plan?.summary.earliestDate ? (
            <Tag color="processing">最早越限 {plan.summary.earliestDate}</Tag>
          ) : null}
        </Space>
        <Table
          size="small"
          loading={planLoading}
          rowKey={(row: PowerCapacityPlanItem) => `${row.assetId}-${row.metricCode}`}
          columns={planColumns}
          dataSource={plan?.list || []}
          pagination={{ pageSize: 10, showTotal: (count) => `共 ${count} 条` }}
          locale={{ emptyText: '暂无 UPS/配电负载率日序列（需 ops_metric_rollup 中有 pw_ups_load_rate / pw_dist_load_rate）' }}
        />
      </Card>

      <Card
        size="small"
        title="PUE 日趋势（近 7 天）"
        style={{ marginTop: 16 }}
        extra={
          pueTrend?.current ? <Tag>{pueTrend.current.note}</Tag> : null
        }
      >
        {pueLoading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Typography.Text type="secondary">加载 PUE 趋势...</Typography.Text>
          </div>
        ) : (pueTrend?.list || []).filter((item) => item.pue !== null).length === 0 ? (
          <Empty description="暂无 PUE 趋势（需 rollup 中同时存在总表与 IT 计量点）" />
        ) : (
          <>
            <Line
              data={(pueTrend?.list || [])
                .filter((item) => item.pue !== null)
                .map((item) => ({ date: item.date, pue: item.pue }))}
              xField="date"
              yField="pue"
              height={220}
              smooth
              style={{ lineWidth: 2 }}
            />
            <Row gutter={[16, 8]} style={{ marginTop: 8 }}>
              <Col xs={12} sm={6}>
                <Statistic
                  title="当前 PUE"
                  value={pueTrend?.current.pue ?? 0}
                  valueStyle={{ color: (pueTrend?.current.pue ?? 0) > 1.6 ? '#cf1322' : undefined }}
                  formatter={() =>
                    pueTrend?.current.pue === null || pueTrend?.current.pue === undefined
                      ? '--'
                      : formatNumber(pueTrend.current.pue, 2)
                  }
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="总功率"
                  value={formatNumber(pueTrend?.current.totalPowerKw)}
                  suffix="kW"
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="IT 功率"
                  value={formatNumber(pueTrend?.current.itPowerKw)}
                  suffix="kW"
                />
              </Col>
              <Col xs={12} sm={6}>
                <Space size={[4, 4]} wrap>
                  <Tag color="processing">
                    IT {formatNumber(pueTrend?.current.breakdown.it)} kW
                  </Tag>
                  <Tag color="cyan">
                    制冷 {formatNumber(pueTrend?.current.breakdown.cooling)} kW
                  </Tag>
                  <Tag color="orange">
                    损耗 {formatNumber(pueTrend?.current.breakdown.loss)} kW
                  </Tag>
                  <Tag>其他 {formatNumber(pueTrend?.current.breakdown.other)} kW</Tag>
                </Space>
              </Col>
            </Row>
            {pueTrend?.current.note ? (
              <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 8 }}>
                口径：{pueTrend.current.note}
              </Typography.Paragraph>
            ) : null}
            <Table
              size="small"
              title={() => 'PUE 计量点清单（可追溯到测点与采样时间）'}
              rowKey={(row: PowerPuePoint) => `${row.assetId}-${row.pointCode}`}
              dataSource={pueTrend?.current.points || []}
              pagination={{ pageSize: 5, size: 'small' }}
              locale={{
                emptyText: '未配置 meter_role/load_class 计量点，PUE 显示 -- 且不参与计算',
              }}
              columns={[
                { title: '计量点', dataIndex: 'pointCode', key: 'pointCode' },
                { title: '资产', dataIndex: 'assetId', key: 'assetId', width: 140 },
                {
                  title: '计量角色',
                  dataIndex: 'meterRole',
                  key: 'meterRole',
                  width: 100,
                  render: (value: string) => <Tag>{value}</Tag>,
                },
                {
                  title: '负载分类',
                  dataIndex: 'loadClass',
                  key: 'loadClass',
                  width: 100,
                  render: (value: string) => <Tag>{value}</Tag>,
                },
                {
                  title: '功率 (kW)',
                  dataIndex: 'valueNum',
                  key: 'valueNum',
                  width: 110,
                  render: (value: number | null) => formatNumber(value),
                },
                {
                  title: '采样时间',
                  dataIndex: 'collectTime',
                  key: 'collectTime',
                  width: 170,
                  render: (value: string | null) => value || '--',
                },
              ]}
            />
          </>
        )}
      </Card>

      <Card
        size="small"
        title="能耗趋势（近 7 天）"
        style={{ marginTop: 16 }}
        extra={
          <Segmented
            size="small"
            value={dim}
            onChange={(value) => setDim(String(value))}
            options={DIM_OPTIONS}
          />
        }
      >
        {energyError ? (
          <Alert type="error" showIcon message={energyError} />
        ) : energyLoading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Typography.Text type="secondary">加载能耗数据...</Typography.Text>
          </div>
        ) : energyChart.length === 0 ? (
          <Empty description="暂无能耗数据（需 ops_metric_rollup 中有 pw_* 指标）" />
        ) : (
          <>
            <Column
              data={energyChart}
              xField="date"
              yField="energy"
              height={240}
              axis={{ y: { labelFormatter: (value: number) => `${value}` } }}
              style={{ fill: '#1677ff' }}
            />
            <Descriptions size="small" column={2} style={{ marginTop: 12 }}>
              <Descriptions.Item label="统计维度">{energy?.dim}</Descriptions.Item>
              <Descriptions.Item label="总能耗">
                {formatNumber(energy?.totalKwh, 3)} kWh
              </Descriptions.Item>
              <Descriptions.Item label="时间范围">
                {energy?.from} ~ {energy?.to}
              </Descriptions.Item>
              <Descriptions.Item label="指标">{energy?.metricCode}</Descriptions.Item>
            </Descriptions>
          </>
        )}
      </Card>
    </PageContainer>
  );
}
