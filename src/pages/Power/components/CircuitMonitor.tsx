import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useState } from 'react';
import { getPowerCircuits } from '@/services/power';
import type { PowerCircuit } from '@/services/power';
import PowerEventDrawer from './PowerEventDrawer';
import { formatNumber, loadRateColor, usePowerPolling } from './PowerPolling';

interface CircuitMonitorProps {
  circuitType: string;
  title: string;
  subTitle?: string;
  description?: string;
}

/**
 * 回路监控通用页：市电进线 / 低压配电 / UPS / PDU / 油机 / 防雷共用。
 * 数据只走 /api/power/v1/circuits，30s 轮询，页面隐藏暂停。
 */
export default function CircuitMonitor({
  circuitType,
  title,
  subTitle,
  description,
}: CircuitMonitorProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<number | undefined>();
  const [activeId, setActiveId] = useState<number>();

  const loader = useCallback(
    () =>
      getPowerCircuits({
        circuitType,
        page,
        pageSize,
        keyword: keyword || undefined,
        status,
      }),
    [circuitType, page, pageSize, keyword, status],
  );

  const { data, loading, error, refresh } = usePowerPolling(loader, {
    deps: [circuitType, page, pageSize, keyword, status],
  });

  const columns = [
    {
      title: '回路',
      key: 'circuit',
      render: (_: unknown, row: PowerCircuit) => (
        <div>
          <Typography.Text strong>{row.circuitName || row.circuitCode}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.circuitCode}
              {row.parentCircuit ? ` · 上级 ${row.parentCircuit}` : ''}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '所属资产',
      key: 'asset',
      width: 180,
      render: (_: unknown, row: PowerCircuit) => row.assetName || row.assetId,
    },
    {
      title: '冗余组',
      dataIndex: 'redundancyGroup',
      key: 'redundancyGroup',
      width: 90,
      render: (value: string | null) => value || '--',
    },
    {
      title: '额定电流 (A)',
      dataIndex: 'ratedCurrent',
      key: 'ratedCurrent',
      width: 120,
      render: (value: number | null) => formatNumber(value),
    },
    {
      title: '当前电流 (A)',
      dataIndex: 'currentValue',
      key: 'currentValue',
      width: 120,
      render: (value: number | null) => formatNumber(value),
    },
    {
      title: '功率 (kW)',
      dataIndex: 'powerKw',
      key: 'powerKw',
      width: 110,
      render: (value: number | null) => formatNumber(value),
    },
    {
      title: '负载率',
      dataIndex: 'loadRate',
      key: 'loadRate',
      width: 110,
      sorter: (a: PowerCircuit, b: PowerCircuit) =>
        (a.loadRate || 0) - (b.loadRate || 0),
      render: (value: number | null) =>
        value === null ? '--' : <Tag color={loadRateColor(value)}>{formatNumber(value)}%</Tag>,
    },
    {
      title: '采样时间',
      dataIndex: 'sampleTime',
      key: 'sampleTime',
      width: 170,
      render: (value: string | null) => value || '--',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: number) => (
        <Tag color={value === 0 ? 'error' : 'success'}>{value === 0 ? '异常' : '正常'}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 80,
      render: (_: unknown, row: PowerCircuit) => (
        <Typography.Link onClick={() => setActiveId(row.id)}>详情</Typography.Link>
      ),
    },
  ];

  return (
    <PageContainer title={title} subTitle={subTitle || '电源管理 · 数据来源：电源管理服务接口'}>
      {error ? (
        <Alert
          type="error"
          showIcon
          message={`${title}加载失败`}
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={8}>
          <Card size="small">
            <Statistic title="回路总数" value={data?.total ?? 0} />
          </Card>
        </Col>
        <Col xs={12} sm={8}>
          <Card size="small">
            <Statistic
              title="异常回路"
              value={data?.abnormal ?? 0}
              valueStyle={{ color: (data?.abnormal ?? 0) > 0 ? '#cf1322' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title="最高负载率"
              value={formatNumber(data?.maxLoadRate)}
              suffix="%"
              valueStyle={{
                color: (data?.maxLoadRate ?? 0) >= 80 ? '#cf1322' : undefined,
              }}
            />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={description || '回路清单'}
        extra={<Typography.Link onClick={refresh}>刷新</Typography.Link>}
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            placeholder="回路编码 / 名称 / 资产"
            style={{ width: 240 }}
            onSearch={(value) => {
              setPage(1);
              setKeyword(value);
            }}
          />
          <Select
            allowClear
            placeholder="状态"
            style={{ width: 120 }}
            value={status}
            onChange={(value) => {
              setPage(1);
              setStatus(value);
            }}
            options={[
              { value: 1, label: '正常' },
              { value: 0, label: '异常' },
            ]}
          />
        </Space>
        <Table
          size="small"
          loading={loading}
          rowKey="id"
          columns={columns}
          dataSource={data?.list || []}
          pagination={{
            current: page,
            pageSize,
            total: data?.total || 0,
            showSizeChanger: true,
            showTotal: (count) => `共 ${count} 条回路`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      <PowerEventDrawer
        open={activeId !== undefined}
        circuitId={activeId}
        onClose={() => setActiveId(undefined)}
      />
    </PageContainer>
  );
}
