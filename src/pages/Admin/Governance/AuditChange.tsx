import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Progress,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  BIZ_TYPE_OPTIONS,
  CHANGE_TYPE_OPTIONS,
  OPERATION_ACTION_OPTIONS,
  RESOURCE_OPTIONS,
  RESULT_OPTIONS,
  getChangeDetail,
  getChangeStats,
  getChanges,
  getOperationLogStats,
  getOperationLogs,
} from '@/services/governance/audit';
import type {
  ChangeQuery,
  ChangeRecord,
  ChangeStats,
  OperationLog,
  OperationLogQuery,
  OperationLogStats,
} from '@/services/governance/types';

const BIZ_TYPE_LABEL = Object.fromEntries(
  BIZ_TYPE_OPTIONS.map((item) => [item.value, item.label]),
);
const CHANGE_TYPE_META: Record<string, { color: string; text: string }> = {
  create: { color: 'green', text: '创建' },
  update: { color: 'blue', text: '修改' },
  delete: { color: 'red', text: '删除' },
  enable: { color: 'cyan', text: '启用' },
  disable: { color: 'orange', text: '停用' },
};
const ACTION_LABEL = Object.fromEntries(
  OPERATION_ACTION_OPTIONS.map((item) => [item.value, item.label]),
);
const RESOURCE_LABEL = Object.fromEntries(
  RESOURCE_OPTIONS.map((item) => [item.value, item.label]),
);

interface DiffRow {
  field: string;
  before: string;
  after: string;
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '-';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function buildDiff(record: ChangeRecord | null): DiffRow[] {
  if (!record) return [];
  const before = record.before || {};
  const after = record.after || {};
  const fields = [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].sort();
  return fields
    .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
    .map((field) => ({
      field,
      before: formatValue(before[field]),
      after: formatValue(after[field]),
    }));
}

const timeRangeColumn = <T,>(title: string): ProColumns<T> => ({
  title,
  dataIndex: 'timeRange',
  valueType: 'dateTimeRange',
  hideInTable: true,
  search: {
    transform: (value) => ({
      startTime: value?.[0],
      endTime: value?.[1],
    }),
  },
});

const diffColumns: TableColumnsType<DiffRow> = [
  { title: '字段', dataIndex: 'field', width: 180 },
  {
    title: '变更前',
    dataIndex: 'before',
    render: (value) => (
      <Typography.Text type="secondary" style={{ wordBreak: 'break-all' }}>
        {value}
      </Typography.Text>
    ),
  },
  {
    title: '变更后',
    dataIndex: 'after',
    render: (value) => (
      <Typography.Text strong style={{ wordBreak: 'break-all' }}>
        {value}
      </Typography.Text>
    ),
  },
];

/** 通用分布展示：按计数降序渲染标签 + 进度条 */
const Distribution: React.FC<{
  title: string;
  data: Record<string, number> | undefined;
  labelMap?: Record<string, string>;
  color?: string;
}> = ({ title, data, labelMap, color = '#1677ff' }) => {
  const entries = Object.entries(data || {}).sort((a, b) => b[1] - a[1]);
  const max = entries.reduce((acc, [, value]) => Math.max(acc, value), 0);
  return (
    <Card size="small" title={title} style={{ height: '100%' }}>
      {entries.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />
      ) : (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          {entries.slice(0, 8).map(([key, value]) => (
            <div key={key}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography.Text>{labelMap?.[key] || key}</Typography.Text>
                <Typography.Text strong>{value}</Typography.Text>
              </div>
              <Progress
                percent={max > 0 ? Math.round((value / max) * 100) : 0}
                showInfo={false}
                strokeColor={color}
                size="small"
              />
            </div>
          ))}
        </Space>
      )}
    </Card>
  );
};

const AuditChange: React.FC = () => {
  useGovernanceIdentity();
  const changeActionRef = useRef<ActionType | undefined>(undefined);
  const logActionRef = useRef<ActionType | undefined>(undefined);
  const [activeKey, setActiveKey] = useState('changes');
  const [detail, setDetail] = useState<ChangeRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [changeStats, setChangeStats] = useState<ChangeStats | null>(null);
  const [logStats, setLogStats] = useState<OperationLogStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const loadChangeStats = async (params: ChangeQuery = {}) => {
    setStatsLoading(true);
    try {
      setChangeStats(await getChangeStats(params));
    } catch {
      setChangeStats(null);
    } finally {
      setStatsLoading(false);
    }
  };

  const loadLogStats = async (params: OperationLogQuery = {}) => {
    setStatsLoading(true);
    try {
      setLogStats(await getOperationLogStats(params));
    } catch {
      setLogStats(null);
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    loadChangeStats();
    loadLogStats();
  }, []);

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      setDetail(await getChangeDetail(id));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setDetailLoading(false);
    }
  };

  const changeColumns: ProColumns<ChangeRecord>[] = [
    {
      title: '业务类型',
      dataIndex: 'bizType',
      width: 130,
      valueType: 'select',
      fieldProps: { options: BIZ_TYPE_OPTIONS, showSearch: true },
      render: (_, record) => BIZ_TYPE_LABEL[record.bizType] || record.bizType,
    },
    { title: '业务ID', dataIndex: 'bizId', width: 100, valueType: 'digit' },
    {
      title: '变更类型',
      dataIndex: 'changeType',
      width: 110,
      valueType: 'select',
      fieldProps: { options: CHANGE_TYPE_OPTIONS },
      render: (_, record) => {
        const meta = CHANGE_TYPE_META[record.changeType] || {
          color: 'default',
          text: record.changeType,
        };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '操作人', dataIndex: 'operator', width: 120 },
    timeRangeColumn<ChangeRecord>('操作时间'),
    { title: '操作时间', dataIndex: 'operateTime', width: 170, hideInSearch: true },
    {
      title: '备注',
      dataIndex: 'remark',
      hideInSearch: true,
      ellipsis: true,
      render: (_, record) => record.remark || '-',
    },
    {
      title: '操作',
      valueType: 'option',
      width: 90,
      render: (_, record) => [
        <Button key="detail" type="link" size="small" onClick={() => openDetail(record.id)}>
          详情
        </Button>,
      ],
    },
  ];

  const logColumns: ProColumns<OperationLog>[] = [
    { title: '操作人', dataIndex: 'operator', width: 120 },
    {
      title: '角色',
      dataIndex: 'roleCode',
      width: 100,
      hideInSearch: true,
      render: (_, record) => record.roleCode || '-',
    },
    {
      title: '动作',
      dataIndex: 'action',
      width: 100,
      valueType: 'select',
      fieldProps: { options: OPERATION_ACTION_OPTIONS },
      render: (_, record) => ACTION_LABEL[record.action] || record.action,
    },
    {
      title: '资源',
      dataIndex: 'resource',
      width: 120,
      valueType: 'select',
      fieldProps: { options: RESOURCE_OPTIONS },
      render: (_, record) => RESOURCE_LABEL[record.resource] || record.resource,
    },
    {
      title: '结果',
      dataIndex: 'result',
      width: 90,
      valueType: 'select',
      fieldProps: { options: RESULT_OPTIONS },
      render: (_, record) =>
        record.result === 'success' ? (
          <Tag color="green">成功</Tag>
        ) : (
          <Tag color="red">失败</Tag>
        ),
    },
    {
      title: '请求路径',
      dataIndex: 'path',
      ellipsis: true,
      copyable: true,
      hideInSearch: true,
    },
    { title: '方法', dataIndex: 'method', width: 80, hideInSearch: true },
    {
      title: '错误码',
      dataIndex: 'errorCode',
      width: 100,
      hideInSearch: true,
      render: (_, record) => record.errorCode || '-',
    },
    {
      title: '耗时',
      dataIndex: 'costMs',
      width: 90,
      hideInSearch: true,
      render: (_, record) =>
        record.costMs === null || record.costMs === undefined ? '-' : `${record.costMs} ms`,
    },
    { title: '操作时间', dataIndex: 'createTime', width: 170, hideInSearch: true },
  ];

  const timeRange = timeRangeColumn<OperationLog>('时间范围');

  return (
    <PageContainer subTitle="追溯数据标准、元数据、资产台账与权限配置的操作留痕，支持前后快照对比">
      <Card size="small" style={{ marginBottom: 16 }} loading={statsLoading}>
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="变更总数"
              value={changeStats?.total ?? 0}
              valueStyle={{ color: '#1677ff' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="今日变更"
              value={changeStats?.today ?? 0}
              valueStyle={{ color: '#52c41a' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="日志总数"
              value={logStats?.total ?? 0}
              valueStyle={{ color: '#722ed1' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="操作成功率"
              value={logStats?.successRate ?? 0}
              suffix="%"
              valueStyle={{ color: (logStats?.successRate ?? 0) >= 99 ? '#52c41a' : '#faad14' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="平均耗时"
              value={logStats?.avgCostMs ?? 0}
              suffix="ms"
              valueStyle={{ color: '#13c2c2' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="失败操作"
              value={logStats?.byResult?.fail ?? 0}
              valueStyle={{ color: (logStats?.byResult?.fail ?? 0) > 0 ? '#ff4d4f' : '#52c41a' }}
            />
          </Col>
        </Row>
      </Card>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={24} md={8}>
          <Distribution
            title="业务类型分布"
            data={changeStats?.byBizType}
            labelMap={BIZ_TYPE_LABEL}
            color="#1677ff"
          />
        </Col>
        <Col xs={24} md={8}>
          <Distribution
            title="变更类型分布"
            data={changeStats?.byChangeType}
            labelMap={Object.fromEntries(
              CHANGE_TYPE_OPTIONS.map((item) => [item.value, item.label]),
            )}
            color="#52c41a"
          />
        </Col>
        <Col xs={24} md={8}>
          <Distribution
            title="操作资源分布"
            data={logStats?.byResource}
            labelMap={RESOURCE_LABEL}
            color="#722ed1"
          />
        </Col>
      </Row>

      <Tabs
        activeKey={activeKey}
        onChange={setActiveKey}
        items={[
          {
            key: 'changes',
            label: '变更审计',
            children: (
              <ProTable<ChangeRecord, ChangeQuery>
                rowKey="id"
                actionRef={changeActionRef}
                columns={changeColumns}
                headerTitle="变更记录"
                search={{ labelWidth: 'auto' }}
                pagination={{ pageSize: 10, showSizeChanger: true }}
                request={async (params) => {
                  const query: ChangeQuery = {
                    page: params.current,
                    pageSize: params.pageSize,
                    bizType: params.bizType,
                    bizId: params.bizId,
                    changeType: params.changeType,
                    operator: params.operator,
                    startTime: params.startTime,
                    endTime: params.endTime,
                  };
                  const { page, pageSize, ...filters } = query;
                  loadChangeStats(filters);
                  try {
                    const result = await getChanges(query);
                    return { data: result.list, total: result.total, success: true };
                  } catch (error) {
                    message.error((error as Error).message);
                    return { data: [], total: 0, success: false };
                  }
                }}
              />
            ),
          },
          {
            key: 'logs',
            label: '操作日志',
            children: (
              <ProTable<OperationLog, OperationLogQuery>
                rowKey="id"
                actionRef={logActionRef}
                columns={[...logColumns, timeRange]}
                headerTitle="操作日志"
                search={{ labelWidth: 'auto' }}
                pagination={{ pageSize: 10, showSizeChanger: true }}
                request={async (params) => {
                  const query: OperationLogQuery = {
                    page: params.current,
                    pageSize: params.pageSize,
                    operator: params.operator,
                    action: params.action,
                    resource: params.resource,
                    result: params.result,
                    startTime: params.startTime,
                    endTime: params.endTime,
                  };
                  const { page, pageSize, ...filters } = query;
                  loadLogStats(filters);
                  try {
                    const result = await getOperationLogs(query);
                    return { data: result.list, total: result.total, success: true };
                  } catch (error) {
                    message.error((error as Error).message);
                    return { data: [], total: 0, success: false };
                  }
                }}
              />
            ),
          },
        ]}
      />

      <Drawer
        title={`变更详情 · ${detail?.bizType ?? ''} #${detail?.bizId ?? ''}`}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={860}
        destroyOnHidden
        loading={detailLoading}
      >
        {detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="业务类型">
                {BIZ_TYPE_LABEL[detail.bizType] || detail.bizType}
              </Descriptions.Item>
              <Descriptions.Item label="业务ID">{detail.bizId}</Descriptions.Item>
              <Descriptions.Item label="变更类型">
                {CHANGE_TYPE_META[detail.changeType]?.text || detail.changeType}
              </Descriptions.Item>
              <Descriptions.Item label="操作人">{detail.operator}</Descriptions.Item>
              <Descriptions.Item label="操作时间">{detail.operateTime}</Descriptions.Item>
              <Descriptions.Item label="备注">{detail.remark || '-'}</Descriptions.Item>
            </Descriptions>

            <Table<DiffRow>
              rowKey="field"
              size="small"
              title={() => '字段差异'}
              dataSource={buildDiff(detail)}
              pagination={false}
              columns={diffColumns}
              locale={{ emptyText: '无字段差异' }}
            />

            <div>
              <Typography.Text strong>原始快照</Typography.Text>
              <Space size={16} align="start" style={{ width: '100%', marginTop: 8 }}>
                <div style={{ flex: 1 }}>
                  <Typography.Text type="secondary">before</Typography.Text>
                  <pre
                    style={{
                      margin: 0,
                      maxHeight: 320,
                      overflow: 'auto',
                      padding: 12,
                      background: '#fafafa',
                      borderRadius: 6,
                    }}
                  >
                    {JSON.stringify(detail.before, null, 2)}
                  </pre>
                </div>
                <div style={{ flex: 1 }}>
                  <Typography.Text type="secondary">after</Typography.Text>
                  <pre
                    style={{
                      margin: 0,
                      maxHeight: 320,
                      overflow: 'auto',
                      padding: 12,
                      background: '#fafafa',
                      borderRadius: 6,
                    }}
                  >
                    {JSON.stringify(detail.after, null, 2)}
                  </pre>
                </div>
              </Space>
            </div>
          </Space>
        ) : null}
      </Drawer>
    </PageContainer>
  );
};

export default AuditChange;
