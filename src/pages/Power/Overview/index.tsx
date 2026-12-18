import { PageContainer } from '@ant-design/pro-components';
import { Alert, Card, Col, Row, Space, Spin, Table, Tag, Typography } from 'antd';
import { getPowerOverview } from '@/services/power';
import { usePowerPolling } from '../components/PowerPolling';

const CAPACITY_META: Record<string, { text: string; color: string }> = {
  ample: { text: '充裕', color: 'success' },
  attention: { text: '关注', color: 'processing' },
  warning: { text: '预警', color: 'warning' },
  critical: { text: '紧张', color: 'error' },
  unconfigured: { text: '未配置', color: 'default' },
};

function numberText(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '--';
  return value.toFixed(digits);
}

function MetricCard(props: { title: string; value: string; suffix?: string }) {
  return (
    <Card size="small">
      <Typography.Text type="secondary">{props.title}</Typography.Text>
      <div style={{ marginTop: 8, fontSize: 24, fontWeight: 600, lineHeight: 1.2 }}>
        {props.value}
        {props.suffix ? (
          <span style={{ fontSize: 13, fontWeight: 400, marginLeft: 4 }}>
            {props.suffix}
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export default function PowerOverviewPage() {
  // 30s 轮询，页面隐藏时暂停（方案 10.3）
  const { data, loading, error } = usePowerPolling(() => getPowerOverview(), {
    intervalMs: 30000,
  });

  const capacity = data?.capacity;
  const capacityMeta = CAPACITY_META[capacity?.level || 'unconfigured'];

  return (
    <PageContainer
      title="电源总览"
      subTitle="一级模块 · 与数字运维同级 · 数据来源：电源管理服务接口"
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="电源总览加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Spin spinning={loading}>
        <Row gutter={[16, 16]}>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <MetricCard title="总负载" value={numberText(data?.loadKw)} suffix="kW" />
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <MetricCard title="IT 负载" value={numberText(data?.itLoadKw)} suffix="kW" />
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <MetricCard title="PUE" value={numberText(data?.pue)} />
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <Card size="small">
              <Typography.Text type="secondary">容量裕度</Typography.Text>
              <div style={{ marginTop: 8, fontSize: 24, fontWeight: 600, lineHeight: 1.2 }}>
                {numberText(capacity?.marginPct)}%
              </div>
              <Tag color={capacityMeta.color} style={{ marginTop: 6 }}>
                {capacityMeta.text}
              </Tag>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <MetricCard title="电源健康度" value={numberText(data?.health?.score, 0)} suffix="分" />
          </Col>
          <Col xs={24} sm={12} lg={8} xl={4}>
            <Card size="small">
              <Typography.Text type="secondary">活跃告警</Typography.Text>
              <div style={{ marginTop: 8, fontSize: 24, fontWeight: 600, lineHeight: 1.2 }}>
                {data?.alerts?.unconfirmed ?? 0}
                <span style={{ fontSize: 13, fontWeight: 400, marginLeft: 4 }}>未确认</span>
              </div>
              <Space size={4} wrap style={{ marginTop: 6 }}>
                <Tag color="error">严重 {data?.alerts?.critical ?? 0}</Tag>
                <Tag color="warning">重要 {data?.alerts?.major ?? 0}</Tag>
                <Tag>一般 {data?.alerts?.warning ?? 0}</Tag>
              </Space>
            </Card>
          </Col>
        </Row>

        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <Col xs={24} lg={12}>
            <Card size="small" title="数据质量">
              <Space size={12} wrap>
                <Tag color="success">正常 {data?.quality?.ok ?? 0}</Tag>
                <Tag color="error">坏值 {data?.quality?.bad ?? 0}</Tag>
                <Tag color="warning">陈旧 {data?.quality?.stale ?? 0}</Tag>
                <Typography.Text type="secondary">
                  采样时间：{data?.sampleTime || '--'}
                </Typography.Text>
              </Space>
              <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
                坏值与陈旧点位不参与越限告警判定，仅触发数据质量类事件。
              </Typography.Paragraph>
            </Card>
          </Col>
          <Col xs={24} lg={12}>
            <Card
              size="small"
              title="健康度扣分明细"
              extra={
                data?.health?.version ? (
                  <Typography.Text type="secondary">
                    算法版本 {data.health.version}
                  </Typography.Text>
                ) : null
              }
            >
              {data?.health?.deductions?.length ? (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {data.health.deductions.map((item) => (
                    <div key={`${item.reason}-${item.evidence}`}>
                      <Space size={8} wrap>
                        <Tag color="error">-{item.points}</Tag>
                        <Typography.Text>{item.reason}</Typography.Text>
                      </Space>
                      <div>
                        <Typography.Text type="secondary">证据：{item.evidence}</Typography.Text>
                      </div>
                    </div>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">暂无扣分项</Typography.Text>
              )}
            </Card>
          </Col>
        </Row>

        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <Col span={24}>
            <Card
              size="small"
              title="PUE 口径与分项"
              extra={
                data?.pueDetail ? (
                  <Tag>计量点 {data.pueDetail.totalPointCount} 个</Tag>
                ) : null
              }
            >
              {data?.pueDetail ? (
                <>
                  <Space size={12} wrap style={{ marginBottom: 8 }}>
                    <Tag color="processing">IT {numberText(data.pueDetail.breakdown.it)} kW</Tag>
                    <Tag color="cyan">制冷 {numberText(data.pueDetail.breakdown.cooling)} kW</Tag>
                    <Tag color="orange">损耗 {numberText(data.pueDetail.breakdown.loss)} kW</Tag>
                    <Tag>其他 {numberText(data.pueDetail.breakdown.other)} kW</Tag>
                  </Space>
                  <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                    口径：{data.pueDetail.note}
                  </Typography.Paragraph>
                  <Table
                    size="small"
                    rowKey={(row) => `${row.assetId}-${row.pointCode}`}
                    dataSource={data.pueDetail.points}
                    pagination={{ pageSize: 5, size: 'small' }}
                    columns={[
                      { title: '计量点', dataIndex: 'pointCode', key: 'pointCode' },
                      { title: '资产', dataIndex: 'assetId', key: 'assetId' },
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
                        render: (value: number | null) => numberText(value),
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
              ) : (
                <Typography.Text type="secondary">
                  暂无 PUE 口径明细（未配置 power 计量点）
                </Typography.Text>
              )}
            </Card>
          </Col>
        </Row>
      </Spin>
    </PageContainer>
  );
}
