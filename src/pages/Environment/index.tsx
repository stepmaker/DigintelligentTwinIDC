import { PageContainer } from '@ant-design/pro-components';
import { Link } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import { AlertTriangle, BatteryCharging, Gauge, RefreshCw, Thermometer, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  getDonghuanPoints,
  type DonghuanPoint,
} from '@/services/ops/donghuan';

const pointTypeLabels: Record<string, string> = {
  temperature: '温度',
  humidity: '湿度',
  voltage: '电压',
  current: '电流',
  power: '功率',
  water: '漏水',
  smoke: '烟雾',
  door: '门禁',
};

const pointStatus = (status: number) =>
  status === 0
    ? { color: 'red', text: '异常' }
    : { color: 'green', text: '正常' };

/**
 * 动环运维：只保留温湿度/漏水/烟感/门禁等动环点位。
 * 电源、电池、PUE 已迁入一级模块 /power（P1-7），此处仅提供深链入口。
 */
const Environment: React.FC = () => {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [points, setPoints] = useState<DonghuanPoint[]>([]);
  const [total, setTotal] = useState(0);
  const [abnormal, setAbnormal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [pointType, setPointType] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [keyword, setKeyword] = useState('');

  const fetchPoints = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getDonghuanPoints({
        page,
        pageSize,
        pointType: pointType || undefined,
        status: statusFilter || undefined,
        keyword: keyword || undefined,
      });
      setPoints(res.list);
      setTotal(res.total);
      setAbnormal(res.abnormal);
      setError(null);
    } catch (fetchError) {
      setError((fetchError as Error).message || '获取动环点位失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, pointType, statusFilter, keyword]);

  useEffect(() => {
    fetchPoints();
  }, [fetchPoints]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') fetchPoints();
    }, 30000);
    return () => clearInterval(timer);
  }, [fetchPoints]);

  const columns = [
    {
      title: '点位',
      key: 'point',
      render: (_: unknown, record: DonghuanPoint) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.pointName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.pointCode}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'pointType',
      key: 'pointType',
      width: 90,
      render: (type: string) => <Tag>{pointTypeLabels[type] || type}</Tag>,
    },
    {
      title: '采集值',
      key: 'value',
      width: 130,
      render: (_: unknown, record: DonghuanPoint) => (
        <span style={{ fontWeight: 500 }}>
          {record.valueNum ?? record.valueText ?? '-'}
          {record.unit ? ` ${record.unit}` : ''}
        </span>
      ),
    },
    {
      title: '所属资产',
      key: 'asset',
      width: 180,
      render: (_: unknown, record: DonghuanPoint) => (
        <span>
          {record.assetName || record.assetId}
          {record.datacenterCode && (
            <Tag style={{ marginLeft: 8 }}>{record.datacenterCode}</Tag>
          )}
        </span>
      ),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: (time: string | null) =>
        time ? new Date(time).toLocaleString('zh-CN') : '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (status: number) => {
        const config = pointStatus(status);
        return <Tag color={config.color}>{config.text}</Tag>;
      },
    },
  ];

  return (
    <PageContainer
      header={{
        title: '动环运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">动环点位</Tag>
            <Tag>电源已迁至一级模块</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button key="refresh" icon={<RefreshCw size={14} />} onClick={fetchPoints}>
          刷新
        </Button>,
      ]}
    >
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={error}
          action={
            <Button size="small" onClick={fetchPoints}>
              重试
            </Button>
          }
        />
      )}

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic title="动环点位" value={total} prefix={<Thermometer size={18} />} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic
              title="异常点位"
              value={abnormal}
              valueStyle={{ color: abnormal > 0 ? '#cf1322' : undefined }}
              prefix={<AlertTriangle size={18} />}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="电源数据已迁移" style={{ marginBottom: 16 }}>
        <Space size={16} wrap>
          <Link to="/power/topology">
            <Zap size={14} /> 供电拓扑
          </Link>
          <Link to="/power/battery">
            <BatteryCharging size={14} /> 蓄电池
          </Link>
          <Link to="/power/analysis">
            <Gauge size={14} /> 能效与容量（PUE）
          </Link>
        </Space>
        <div style={{ marginTop: 8, fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
          动环页不再查询 /ops/donghuan/power、/batteries、/pue；电源数据统一走 /api/power/v1。
        </div>
      </Card>

      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="点位名 / 编码 / 资产"
            style={{ width: 240 }}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onSearch={() => {
              setPage(1);
              fetchPoints();
            }}
          />
          <Select
            allowClear
            style={{ width: 130 }}
            placeholder="点位类型"
            value={pointType || undefined}
            onChange={(value) => {
              setPage(1);
              setPointType(value || '');
            }}
          >
            {Object.entries(pointTypeLabels).map(([value, label]) => (
              <Select.Option key={value} value={value}>
                {label}
              </Select.Option>
            ))}
          </Select>
          <Select
            allowClear
            style={{ width: 120 }}
            placeholder="状态"
            value={statusFilter || undefined}
            onChange={(value) => {
              setPage(1);
              setStatusFilter(value || '');
            }}
          >
            <Select.Option value="1">正常</Select.Option>
            <Select.Option value="0">异常</Select.Option>
          </Select>
          {abnormal > 0 && (
            <Tooltip title="当前筛选下异常点位数">
              <Tag color="red">{abnormal} 个异常</Tag>
            </Tooltip>
          )}
        </Space>
        <Table
          loading={loading}
          columns={columns}
          dataSource={points}
          rowKey="id"
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (count) => `共 ${count} 个点位`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>
    </PageContainer>
  );
};

export default Environment;
