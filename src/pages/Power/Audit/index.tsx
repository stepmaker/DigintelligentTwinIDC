import { PageContainer } from '@ant-design/pro-components';
import { Alert, Card, Input, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useCallback, useState } from 'react';
import { getPowerAuditLogs, getPowerEvents } from '@/services/power';
import type { PowerAuditLog, PowerEvent } from '@/services/power';
import { usePowerPolling } from '../components/PowerPolling';

const RESULT_META: Record<string, { color: string; text: string }> = {
  success: { color: 'success', text: '成功' },
  fail: { color: 'error', text: '失败' },
  rejected: { color: 'warning', text: '已驳回' },
};

const EVENT_LEVEL_META: Record<string, { color: string; text: string }> = {
  info: { color: 'default', text: '提示' },
  warning: { color: 'warning', text: '一般' },
  major: { color: 'orange', text: '重要' },
  critical: { color: 'error', text: '严重' },
};

const EVENT_TYPE_OPTIONS = [
  { value: 'switch', label: '开关变位' },
  { value: 'startup', label: '启动记录' },
  { value: 'protection', label: '保护动作' },
  { value: 'transfer', label: '切换' },
  { value: 'lightning', label: '雷击' },
  { value: 'control', label: '控制回执' },
];

export default function PowerAuditPage() {
  const [tab, setTab] = useState('logs');

  // 操作日志
  const [page, setPage] = useState(1);
  const [operator, setOperator] = useState('');
  const [action, setAction] = useState<string | undefined>();
  const [result, setResult] = useState<string | undefined>();

  const logLoader = useCallback(
    () =>
      getPowerAuditLogs({
        page,
        pageSize: 20,
        operator: operator || undefined,
        action,
        result,
      }),
    [page, operator, action, result],
  );

  const logs = usePowerPolling(logLoader, {
    intervalMs: 60000,
    deps: [page, operator, action, result],
  });

  // 电源事件时间线
  const [eventPage, setEventPage] = useState(1);
  const [eventType, setEventType] = useState<string | undefined>();
  const [eventLevel, setEventLevel] = useState<string | undefined>();
  const [eventKeyword, setEventKeyword] = useState('');

  const eventLoader = useCallback(
    () =>
      getPowerEvents({
        page: eventPage,
        pageSize: 20,
        eventType,
        eventLevel,
        keyword: eventKeyword || undefined,
      }),
    [eventPage, eventType, eventLevel, eventKeyword],
  );

  const events = usePowerPolling(eventLoader, {
    intervalMs: 60000,
    deps: [eventPage, eventType, eventLevel, eventKeyword],
  });

  const logColumns = [
    { title: '时间', dataIndex: 'createTime', key: 'createTime', width: 170 },
    { title: '操作人', dataIndex: 'operator', key: 'operator', width: 110 },
    { title: '角色', dataIndex: 'roleCode', key: 'roleCode', width: 100 },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      width: 200,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '请求',
      key: 'request',
      render: (_: unknown, row: PowerAuditLog) => (
        <div>
          <Typography.Text>
            {row.method} {row.path}
          </Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.requestId || '--'}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '结果',
      dataIndex: 'result',
      key: 'result',
      width: 100,
      render: (value: string) => {
        const meta = RESULT_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '错误码 / 耗时',
      key: 'detail',
      width: 140,
      render: (_: unknown, row: PowerAuditLog) => (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {row.errorCode || '--'} / {row.costMs === null ? '--' : `${row.costMs}ms`}
        </Typography.Text>
      ),
    },
    { title: 'IP', dataIndex: 'ip', key: 'ip', width: 130 },
  ];

  const eventColumns = [
    { title: '发生时间', dataIndex: 'eventTime', key: 'eventTime', width: 170 },
    {
      title: '资产 / 回路',
      key: 'asset',
      render: (_: unknown, row: PowerEvent) => (
        <div>
          <Typography.Text strong>{row.assetName || row.assetId}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.circuitCode || '--'} · {row.eventNo}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'eventType',
      key: 'eventType',
      width: 110,
      render: (value: string) => {
        const label = EVENT_TYPE_OPTIONS.find((item) => item.value === value)?.label;
        return <Tag>{label || value}</Tag>;
      },
    },
    {
      title: '级别',
      dataIndex: 'eventLevel',
      key: 'eventLevel',
      width: 90,
      render: (value: string) => {
        const meta = EVENT_LEVEL_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '变化',
      key: 'value',
      width: 160,
      render: (_: unknown, row: PowerEvent) =>
        row.beforeValue || row.afterValue
          ? `${row.beforeValue ?? '--'} → ${row.afterValue ?? '--'}`
          : '--',
    },
    {
      title: '内容',
      dataIndex: 'content',
      key: 'content',
      ellipsis: true,
      render: (value: string | null) => value || '--',
    },
    { title: '来源', dataIndex: 'source', key: 'source', width: 120 },
  ];

  return (
    <PageContainer
      title="操作审计"
      subTitle="电源管理 · 控制申请/审批/执行与写操作留痕、电源事件时间线"
    >
      {logs.error ? (
        <Alert
          type="error"
          showIcon
          message="审计加载失败"
          description={logs.error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'logs',
            label: '操作日志',
            children: (
              <Card
                size="small"
                title="电源操作日志"
                extra={<Typography.Link onClick={logs.refresh}>刷新</Typography.Link>}
              >
                <Space wrap style={{ marginBottom: 12 }}>
                  <Input.Search
                    allowClear
                    placeholder="操作人"
                    style={{ width: 180 }}
                    onSearch={(value) => {
                      setPage(1);
                      setOperator(value);
                    }}
                  />
                  <Select
                    allowClear
                    placeholder="动作"
                    style={{ width: 200 }}
                    value={action}
                    onChange={(value) => {
                      setPage(1);
                      setAction(value);
                    }}
                    options={[
                      { value: 'power.control.apply', label: '控制申请' },
                      { value: 'power.control.approve', label: '控制审批' },
                      { value: 'power.control.execute', label: '控制执行' },
                      { value: 'create', label: '新增' },
                      { value: 'update', label: '修改' },
                    ]}
                  />
                  <Select
                    allowClear
                    placeholder="结果"
                    style={{ width: 120 }}
                    value={result}
                    onChange={(value) => {
                      setPage(1);
                      setResult(value);
                    }}
                    options={[
                      { value: 'success', label: '成功' },
                      { value: 'fail', label: '失败' },
                      { value: 'rejected', label: '已驳回' },
                    ]}
                  />
                </Space>
                <Table
                  size="small"
                  loading={logs.loading}
                  rowKey="id"
                  columns={logColumns}
                  dataSource={logs.data?.list || []}
                  pagination={{
                    current: page,
                    pageSize: 20,
                    total: logs.data?.total || 0,
                    showTotal: (count) => `共 ${count} 条日志`,
                    onChange: setPage,
                  }}
                />
                <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
                  未审批执行会被拒绝并留痕；预执行也会记录回执，便于核对。
                </Typography.Paragraph>
              </Card>
            ),
          },
          {
            key: 'events',
            label: '电源事件',
            children: (
              <Card
                size="small"
                title="电源事件时间线"
                extra={<Typography.Link onClick={events.refresh}>刷新</Typography.Link>}
              >
                {events.error ? (
                  <Alert type="error" showIcon message={events.error} style={{ marginBottom: 12 }} />
                ) : null}
                <Space wrap style={{ marginBottom: 12 }}>
                  <Input.Search
                    allowClear
                    placeholder="内容 / 资产 / 回路"
                    style={{ width: 220 }}
                    onSearch={(value) => {
                      setEventPage(1);
                      setEventKeyword(value);
                    }}
                  />
                  <Select
                    allowClear
                    placeholder="事件类型"
                    style={{ width: 150 }}
                    value={eventType}
                    onChange={(value) => {
                      setEventPage(1);
                      setEventType(value);
                    }}
                    options={EVENT_TYPE_OPTIONS}
                  />
                  <Select
                    allowClear
                    placeholder="级别"
                    style={{ width: 120 }}
                    value={eventLevel}
                    onChange={(value) => {
                      setEventPage(1);
                      setEventLevel(value);
                    }}
                    options={Object.entries(EVENT_LEVEL_META).map(([value, meta]) => ({
                      value,
                      label: meta.text,
                    }))}
                  />
                </Space>
                <Table
                  size="small"
                  loading={events.loading}
                  rowKey="id"
                  columns={eventColumns}
                  dataSource={events.data?.list || []}
                  pagination={{
                    current: eventPage,
                    pageSize: 20,
                    total: events.data?.total || 0,
                    showTotal: (count) => `共 ${count} 条事件`,
                    onChange: setEventPage,
                  }}
                />
              </Card>
            ),
          },
        ]}
      />
    </PageContainer>
  );
}
