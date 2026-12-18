import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Input,
  message,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AuditLog as AuditLogType } from '@/services/admin';
import { fetchAuditLogs } from '@/services/admin';

const ACTION_COLOR: Record<string, string> = {
  create: 'green',
  update: 'blue',
  transition: 'processing',
  delete: 'red',
  export: 'purple',
  login: 'default',
  ci_sync_trigger: 'gold',
};

const ACTION_OPTIONS = [
  { value: 'create', label: '创建' },
  { value: 'update', label: '更新' },
  { value: 'transition', label: '状态流转' },
  { value: 'delete', label: '删除' },
  { value: 'export', label: '导出' },
  { value: 'login', label: '登录' },
  { value: 'ci_sync_trigger', label: 'CI 同步触发' },
];

const formatTime = (value: string) => value.replace('T', ' ').slice(0, 19);

const formatAuditValue = (value?: string) => {
  if (!value) return '—';
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
};

const AuditLogPage: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogType[]>([]);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [action, setAction] = useState<string | undefined>();
  const [workOrderId, setWorkOrderId] = useState('');
  const [operator, setOperator] = useState('');
  const [keyword, setKeyword] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setLogs(
        await fetchAuditLogs({
          start: range?.[0]?.format('YYYY-MM-DD'),
          end: range?.[1]?.format('YYYY-MM-DD'),
          action,
          workOrderId: workOrderId.trim() || undefined,
          operator: operator.trim() || undefined,
          keyword: keyword.trim() || undefined,
        }),
      );
    } catch {
      message.error('审计日志加载失败，请检查后端服务');
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [range, action, workOrderId, operator, keyword]);

  useEffect(() => {
    reload();
  }, [reload]);

  const dataSource = logs;

  const columns = [
    {
      title: '时间',
      dataIndex: 'time',
      width: 180,
      render: (value: string) => formatTime(value),
    },
    { title: '操作人', dataIndex: 'operator', width: 110 },
    {
      title: '操作类型',
      dataIndex: 'action',
      width: 110,
      render: (value: string) => (
        <Tag color={ACTION_COLOR[value] || 'default'}>
          {ACTION_OPTIONS.find((item) => item.value === value)?.label || value}
        </Tag>
      ),
    },
    { title: '对象类型', dataIndex: 'targetType', width: 110 },
    { title: '对象标识', dataIndex: 'targetId', width: 180 },
    { title: '详情', dataIndex: 'detail' },
  ];

  return (
    <PageContainer
      extra={
        <Button icon={<RefreshCw size={14} />} onClick={reload}>
          刷新
        </Button>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="审计日志（只读）"
        description="记录工单创建、更新、状态流转、删除与合规导出操作；日志只追加，不提供删除入口。"
      />
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <DatePicker.RangePicker
            value={range as any}
            onChange={(value) => setRange(value as any)}
          />
          <Select
            allowClear
            placeholder="操作类型"
            style={{ width: 140 }}
            value={action}
            options={ACTION_OPTIONS}
            onChange={setAction}
          />
          <Input
            allowClear
            placeholder="工单 ID"
            style={{ width: 180 }}
            value={workOrderId}
            onChange={(event) => setWorkOrderId(event.target.value)}
          />
          <Input
            allowClear
            placeholder="操作人"
            style={{ width: 140 }}
            value={operator}
            onChange={(event) => setOperator(event.target.value)}
          />
          <Input
            allowClear
            placeholder="搜索操作人 / 工单号 / 详情"
            style={{ width: 240 }}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Tag color="blue">共 {dataSource.length} 条</Tag>
        </Space>
        <Table<AuditLogType>
          rowKey="id"
          dataSource={dataSource}
          columns={columns}
          loading={loading}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          expandable={{
            rowExpandable: (record) => Boolean(record.before || record.after),
            expandedRowRender: (record) => (
              <Space align="start" size={24} wrap>
                <div>
                  <strong>变更前</strong>
                  <pre style={{ maxWidth: 560, whiteSpace: 'pre-wrap' }}>
                    {formatAuditValue(record.before)}
                  </pre>
                </div>
                <div>
                  <strong>变更后</strong>
                  <pre style={{ maxWidth: 560, whiteSpace: 'pre-wrap' }}>
                    {formatAuditValue(record.after)}
                  </pre>
                </div>
              </Space>
            ),
          }}
          scroll={{ x: 1000 }}
        />
      </Card>
    </PageContainer>
  );
};

export default AuditLogPage;
