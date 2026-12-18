import { Column, Heatmap, Pie } from '@ant-design/charts';
import { PageContainer } from '@ant-design/pro-components';
import { useModel } from '@umijs/max';
import {
  Button,
  Card,
  Col,
  Empty,
  message,
  Row,
  Space,
  Spin,
  Statistic,
  Typography,
} from 'antd';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WorkOrder } from '@/services/workorder';
import {
  buildSlaHeatmap,
  buildTicketTrend,
  buildTypeDistribution,
  listTickets,
  summarizeTickets,
} from '@/services/workorder';

const SAMPLE_SIZE = 500;

const Stats: React.FC = () => {
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  const roomIds =
    currentUser?.dataScope?.type === 'rooms'
      ? currentUser.dataScope.roomIds
      : undefined;

  const [tickets, setTickets] = useState<WorkOrder[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchTickets = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listTickets({
        page: 1,
        pageSize: SAMPLE_SIZE,
        roomIds,
      });
      setTickets(result.data);
      if (result.error) {
        message.error(`统计数据加载不完整：${result.error}`);
      }
    } catch {
      message.error('统计数据加载失败，请检查 iTop 服务');
      setTickets([]);
    } finally {
      setLoading(false);
    }
  }, [roomIds]);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  const summary = useMemo(() => summarizeTickets(tickets), [tickets]);
  const trend = useMemo(() => buildTicketTrend(tickets, 14), [tickets]);
  const typeSlices = useMemo(() => buildTypeDistribution(tickets), [tickets]);
  const heatCells = useMemo(() => buildSlaHeatmap(tickets), [tickets]);

  return (
    <PageContainer
      extra={
        <Button
          icon={<RefreshCw size={14} />}
          loading={loading}
          onClick={fetchTickets}
        >
          刷新
        </Button>
      }
    >
      <Spin spinning={loading}>
        <Row gutter={16} style={{ marginBottom: 16 }}>
          <Col xs={12} lg={6}>
            <Card>
              <Statistic title="工单总量" value={summary.total} />
            </Card>
          </Col>
          <Col xs={12} lg={6}>
            <Card>
              <Statistic
                title="未闭环"
                value={summary.open}
                valueStyle={{ color: '#1677ff' }}
              />
            </Card>
          </Col>
          <Col xs={12} lg={6}>
            <Card>
              <Statistic
                title="SLA 达成率"
                value={summary.slaRate}
                suffix="%"
                valueStyle={{
                  color: summary.slaRate >= 95 ? '#3f8600' : '#faad14',
                }}
              />
            </Card>
          </Col>
          <Col xs={12} lg={6}>
            <Card>
              <Statistic
                title="SLA 超时"
                value={summary.breached}
                valueStyle={{ color: summary.breached ? '#cf1322' : '#3f8600' }}
              />
            </Card>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col xs={24} lg={14}>
            <Card title="近 14 天工单量趋势">
              {trend.every((point) => point.count === 0) ? (
                <Empty description="暂无工单数据" />
              ) : (
                <Column
                  data={trend}
                  xField="date"
                  yField="count"
                  height={280}
                  axis={{ x: { labelAutoRotate: false } }}
                />
              )}
            </Card>
          </Col>
          <Col xs={24} lg={10}>
            <Card title="工单类型分布">
              {summary.total === 0 ? (
                <Empty description="暂无工单数据" />
              ) : (
                <Pie
                  data={typeSlices.filter((slice) => slice.value > 0)}
                  angleField="value"
                  colorField="label"
                  height={280}
                  innerRadius={0.55}
                  label={{ text: 'value', position: 'outside' }}
                />
              )}
            </Card>
          </Col>
        </Row>

        <Card
          title="SLA 达成率热力图（类型 × 优先级）"
          style={{ marginTop: 16 }}
        >
          {heatCells.length === 0 ? (
            <Empty description="暂无带 SLA 的工单数据" />
          ) : (
            <Heatmap
              data={heatCells}
              xField="typeLabel"
              yField="priorityLabel"
              colorField="rate"
              height={260}
            />
          )}
          <Space direction="vertical" size={2}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              统计范围：最近 {SAMPLE_SIZE} 条工单（受数据权限约束）；达成率 =
              （有 SLA 工单数 - 超时数）/ 有 SLA 工单数。
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              热力图数值为达成率百分比，颜色越深表示达成率越高；无 SLA
              数据的类型/优先级组合不展示。
            </Typography.Text>
          </Space>
        </Card>
      </Spin>
    </PageContainer>
  );
};

export default Stats;
