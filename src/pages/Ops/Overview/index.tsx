import { PageContainer } from '@ant-design/pro-components';
import { history } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Progress,
  Row,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import {
  Activity,
  AlertTriangle,
  Bell,
  Database,
  RefreshCw,
  Server,
  Thermometer,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { getOverviewSummary, type OverviewSummary } from '@/services/ops/overview';

type RecentAlert = OverviewSummary['recentAlerts'][number];

const levelConfig: Record<string, { color: string; text: string }> = {
  critical: { color: 'error', text: '紧急' },
  major: { color: 'volcano', text: '重大' },
  warning: { color: 'warning', text: '警告' },
  info: { color: 'processing', text: '提示' },
};

const domainLabels: Record<string, string> = {
  device: '设备',
  donghuan: '动环',
  storage: '存储',
  network: '网络',
  security: '安全',
  compute: '算力',
  unknown: '未分类',
};

const cardStyle: CSSProperties = {
  height: '100%',
};

const metricLabelStyle: CSSProperties = {
  color: 'rgba(0,0,0,0.45)',
  fontSize: 13,
};

const Overview: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getOverviewSummary();
      setSummary(data);
      setError(null);
      setLastUpdated(new Date().toLocaleTimeString('zh-CN'));
    } catch (fetchError) {
      setError((fetchError as Error).message || '获取运维总览失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const timer = setInterval(() => fetchData(true), 30000);
    return () => clearInterval(timer);
  }, [fetchData]);

  const domainTotal =
    summary?.domains.reduce((acc, item) => acc + item.total, 0) || 0;
  const storageUsedRate = summary?.storage.avgUsedRate ?? null;

  return (
    <PageContainer
      header={{
        title: '运维总览',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">资产映射</Tag>
            <Tag color="blue">告警记录</Tag>
            <Tag color="blue">采集任务</Tag>
            <Tag color="blue">动环点位</Tag>
          </Space>
        ),
      }}
      extra={[
        <span key="time" style={metricLabelStyle}>
          {lastUpdated ? `${lastUpdated} 更新` : ''}
        </span>,
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => fetchData()}
          loading={loading}
        >
          刷新
        </Button>,
      ]}
    >
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="总览数据加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => fetchData()}>
              重试
            </Button>
          }
        />
      )}

      <Spin spinning={loading && !summary}>
        <Row gutter={[16, 16]}>
          <Col xs={24} sm={12} lg={8} xl={5}>
            <Card style={cardStyle}>
              <Space align="start">
                <Server size={22} color="#1677ff" />
                <div>
                  <div style={metricLabelStyle}>设备总数</div>
                  <div style={{ fontSize: 30, fontWeight: 600 }}>
                    {summary?.devices.total ?? '-'}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    告警设备 {summary?.devices.alerting ?? 0} 台 · 严重{' '}
                    {summary?.devices.critical ?? 0} 台
                  </div>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={8} xl={5}>
            <Card style={cardStyle}>
              <Space align="start">
                <Bell size={22} color="#f5222d" />
                <div>
                  <div style={metricLabelStyle}>活跃告警</div>
                  <div style={{ fontSize: 30, fontWeight: 600 }}>
                    {summary?.alerts.active ?? '-'}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    未确认 {summary?.alerts.pending ?? 0} 条 · 已确认{' '}
                    {summary?.alerts.acknowledged ?? 0} 条
                  </div>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={8} xl={5}>
            <Card style={cardStyle}>
              <Space align="start">
                <Activity size={22} color="#52c41a" />
                <div>
                  <div style={metricLabelStyle}>采集任务</div>
                  <div style={{ fontSize: 30, fontWeight: 600 }}>
                    {summary?.collect.tasks ?? '-'}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    运行中 {summary?.collect.runningTasks ?? 0} · 失败{' '}
                    {summary?.collect.failedTasks ?? 0}
                  </div>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={8} xl={5}>
            <Card style={cardStyle}>
              <Space align="start">
                <Thermometer size={22} color="#fa8c16" />
                <div>
                  <div style={metricLabelStyle}>动环点位</div>
                  <div style={{ fontSize: 30, fontWeight: 600 }}>
                    {summary?.donghuan.points ?? '-'}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    异常 {summary?.donghuan.abnormalPoints ?? 0} 个 · 回路{' '}
                    {summary?.donghuan.powerCircuits ?? 0} 条
                  </div>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <Card style={cardStyle}>
              <Space align="start">
                <Database size={22} color="#722ed1" />
                <div>
                  <div style={metricLabelStyle}>
                    存储池 {summary?.storage.pools ?? 0} 个
                  </div>
                  <Progress
                    percent={Math.round(storageUsedRate ?? 0)}
                    size="small"
                    status={
                      (storageUsedRate ?? 0) >= 85 ? 'exception' : 'normal'
                    }
                  />
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    已用 {summary?.storage.usedGb ?? '-'} GB / 共{' '}
                    {summary?.storage.totalGb ?? '-'} GB
                  </div>
                </div>
              </Space>
            </Card>
          </Col>

          <Col xs={24} lg={8}>
            <Card title="告警级别分布" style={cardStyle}>
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {Object.entries(levelConfig).map(([level, config]) => {
                  const count =
                    summary?.alerts.byLevel[
                      level as keyof OverviewSummary['alerts']['byLevel']
                    ] ?? 0;
                  const percent = summary?.alerts.active
                    ? Math.round((count / summary.alerts.active) * 100)
                    : 0;
                  return (
                    <div key={level}>
                      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                        <Tag color={config.color}>{config.text}</Tag>
                        <span style={{ fontSize: 13, color: 'rgba(0,0,0,0.65)' }}>
                          {count} 条
                        </span>
                      </Space>
                      <Progress
                        percent={percent}
                        size="small"
                        showInfo={false}
                        strokeColor={
                          config.color === 'error'
                            ? '#f5222d'
                            : config.color === 'volcano'
                              ? '#fa541c'
                              : config.color === 'warning'
                                ? '#faad14'
                                : '#1677ff'
                        }
                      />
                    </div>
                  );
                })}
              </Space>
            </Card>
          </Col>

          <Col xs={24} lg={8}>
            <Card title="设备域分布" style={cardStyle}>
              {summary && summary.domains.length > 0 ? (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {summary.domains.map((item) => (
                    <div key={item.domainCode}>
                      <Space
                        style={{ width: '100%', justifyContent: 'space-between' }}
                      >
                        <span>
                          {domainLabels[item.domainCode] || item.domainCode}
                        </span>
                        <span style={{ fontSize: 13, color: 'rgba(0,0,0,0.65)' }}>
                          {item.total} 台
                        </span>
                      </Space>
                      <Progress
                        percent={
                          domainTotal
                            ? Math.round((item.total / domainTotal) * 100)
                            : 0
                        }
                        size="small"
                        showInfo={false}
                      />
                    </div>
                  ))}
                </Space>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无资产数据" />
              )}
            </Card>
          </Col>

          <Col xs={24} lg={8}>
            <Card title="采集与动环健康" style={cardStyle}>
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <div>
                  <div style={metricLabelStyle}>采集数据源</div>
                  <Space size={8}>
                    <Tag color="blue">共 {summary?.collect.sources ?? 0}</Tag>
                    <Tag color="green">
                      启用 {summary?.collect.enabledSources ?? 0}
                    </Tag>
                    <Tag color="red">
                      异常 {summary?.collect.failedSources ?? 0}
                    </Tag>
                  </Space>
                </div>
                <div>
                  <div style={metricLabelStyle}>最近采集日志</div>
                  <div>
                    {summary?.collect.lastLogTime
                      ? new Date(summary.collect.lastLogTime).toLocaleString('zh-CN')
                      : '暂无记录'}
                  </div>
                </div>
                <div>
                  <div style={metricLabelStyle}>动环异常点位</div>
                  <Space size={8}>
                    <Tag color="red">
                      异常 {summary?.donghuan.abnormalPoints ?? 0}
                    </Tag>
                    <Tag color="orange">
                      配电异常 {summary?.donghuan.abnormalPowerCircuits ?? 0}
                    </Tag>
                    <Tag>
                      最高负载{' '}
                      {summary?.donghuan.maxLoadRate === null ||
                      summary?.donghuan.maxLoadRate === undefined
                        ? '-'
                        : `${summary.donghuan.maxLoadRate}%`}
                    </Tag>
                  </Space>
                </div>
                <div>
                  <div style={metricLabelStyle}>最近点位采集</div>
                  <div>
                    {summary?.donghuan.lastCollectTime
                      ? new Date(
                          summary.donghuan.lastCollectTime,
                        ).toLocaleString('zh-CN')
                      : '暂无记录'}
                  </div>
                </div>
              </Space>
            </Card>
          </Col>

          <Col xs={24}>
            <Card
              title={
                <Space>
                  <AlertTriangle size={16} />
                  最新活跃告警
                </Space>
              }
              extra={
                <Button type="link" onClick={() => history.push('/ops/alert')}>
                  进入告警中心
                </Button>
              }
            >
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={summary?.recentAlerts || []}
                locale={{ emptyText: '暂无活跃告警' }}
                columns={[
                  {
                    title: '级别',
                    dataIndex: 'level',
                    key: 'level',
                    width: 90,
                    render: (level: string) => (
                      <Tag color={levelConfig[level]?.color}>
                        {levelConfig[level]?.text || level}
                      </Tag>
                    ),
                  },
                  {
                    title: '告警',
                    key: 'alert',
                    render: (_: unknown, record: RecentAlert) => (
                      <Tooltip title={record.alertNo}>
                        <span>{record.metricCode || record.alertNo}</span>
                      </Tooltip>
                    ),
                  },
                  {
                    title: '设备',
                    key: 'asset',
                    render: (_: unknown, record: RecentAlert) => (
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: 0 }}
                        onClick={() =>
                          history.push(
                            `/ops/alert?assetId=${encodeURIComponent(record.assetId)}`,
                          )
                        }
                      >
                        {record.assetName || record.assetId}
                      </Button>
                    ),
                  },
                  {
                    title: '最后发生',
                    dataIndex: 'lastTime',
                    key: 'lastTime',
                    width: 200,
                    render: (time: string) =>
                      time ? new Date(time).toLocaleString('zh-CN') : '-',
                  },
                ]}
              />
            </Card>
          </Col>
        </Row>
      </Spin>
    </PageContainer>
  );
};

export default Overview;
