import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Pagination,
  Select,
  Space,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { Download, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { downloadAlgoAuditCsv, getAlgoAuditEvents } from '@/services/algo/audit';
import type { AlgoAuditEvent, AlgoAuditEventQuery } from '@/services/algo/types';

const { RangePicker } = DatePicker;

const RESOURCE_OPTIONS = [
  'gate-runs',
  'gate-rules',
  'approvals',
  'releases',
  'assets',
  'packages',
  'explains',
  'evaluate',
  'audit',
].map((value) => ({ value, label: value }));

const ACTION_LABELS: Record<string, string> = {
  create: '创建',
  update: '更新',
  delete: '删除',
  execute: '执行',
  test: '测试',
  'bulk-create': '批量创建',
};

const RESULT_OPTIONS = [
  { value: 'success', label: '成功' },
  { value: 'fail', label: '失败' },
];

interface AuditFilters {
  operator?: string;
  resource?: string;
  action?: string;
  result?: 'success' | 'fail';
  keyword?: string;
  startTime?: string;
  endTime?: string;
}

function toQuery(filters: AuditFilters): AlgoAuditEventQuery {
  return {
    operator: filters.operator || undefined,
    resource: filters.resource || undefined,
    action: filters.action || undefined,
    result: filters.result || undefined,
    keyword: filters.keyword || undefined,
    startTime: filters.startTime || undefined,
    endTime: filters.endTime || undefined,
  };
}

export default function AlgoAuditPage() {
  useGovernanceIdentity();
  const access = useAccess();

  const [operator, setOperator] = useState('');
  const [resource, setResource] = useState<string>();
  const [action, setAction] = useState<string>();
  const [result, setResult] = useState<'success' | 'fail'>();
  const [keyword, setKeyword] = useState('');
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [applied, setApplied] = useState<AuditFilters>({});
  const [page, setPage] = useState(1);

  const [events, setEvents] = useState<AlgoAuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<{ sourceTable: string; computedAt: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await getAlgoAuditEvents({
        ...toQuery(applied),
        page,
        pageSize,
      });
      setEvents(payload.list);
      setTotal(payload.total);
      setMeta({ sourceTable: payload.sourceTable, computedAt: payload.computedAt });
      setError(undefined);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '审计记录加载失败');
    } finally {
      setLoading(false);
    }
  }, [applied, page]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSearch = () => {
    setApplied({
      operator: operator.trim() || undefined,
      resource,
      action: action?.trim() || undefined,
      result,
      keyword: keyword.trim() || undefined,
      startTime: range?.[0]?.format('YYYY-MM-DD'),
      endTime: range?.[1]?.format('YYYY-MM-DD'),
    });
    setPage(1);
  };

  const handleReset = () => {
    setOperator('');
    setResource(undefined);
    setAction(undefined);
    setResult(undefined);
    setKeyword('');
    setRange(null);
    setApplied({});
    setPage(1);
  };

  const handleExport = async () => {
    try {
      await downloadAlgoAuditCsv(toQuery(applied));
      message.success('审计记录已导出');
    } catch (exportError) {
      message.error(exportError instanceof Error ? exportError.message : '导出失败');
    }
  };

  return (
    <PageContainer
      subTitle="全流程操作留痕检索，支持导出 CSV 供等保审计"
      extra={
        <Space>
          <Button icon={<RefreshCw size={16} />} onClick={() => load()} loading={loading}>
            刷新
          </Button>
          {access.canAlgoExport ? (
            <Button type="primary" icon={<Download size={16} />} onClick={handleExport}>
              导出 CSV
            </Button>
          ) : (
            <Tooltip title="当前角色缺少 algo:export 权限">
              <Button icon={<Download size={16} />} disabled>
                导出 CSV
              </Button>
            </Tooltip>
          )}
        </Space>
      }
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="审计记录加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => load()}>
              重试
            </Button>
          }
        />
      ) : null}

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap size="middle">
          <Input
            style={{ width: 160 }}
            placeholder="操作人（精确匹配）"
            value={operator}
            allowClear
            onChange={(event) => setOperator(event.target.value)}
            onPressEnter={handleSearch}
          />
          <Select
            style={{ width: 170 }}
            placeholder="对象"
            allowClear
            value={resource}
            options={RESOURCE_OPTIONS}
            onChange={(value) => setResource(value)}
          />
          <Select
            style={{ width: 130 }}
            placeholder="动作"
            allowClear
            value={action}
            options={Object.entries(ACTION_LABELS).map(([value, label]) => ({
              value,
              label: `${label}（${value}）`,
            }))}
            onChange={(value) => setAction(value)}
          />
          <Select
            style={{ width: 120 }}
            placeholder="结果"
            allowClear
            value={result}
            options={RESULT_OPTIONS}
            onChange={(value) => setResult(value)}
          />
          <RangePicker
            value={range}
            onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)}
          />
          <Input
            style={{ width: 220 }}
            placeholder="路径关键字，如 gate-runs"
            value={keyword}
            allowClear
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={handleSearch}
          />
          <Button type="primary" icon={<Search size={16} />} onClick={handleSearch}>
            检索
          </Button>
          <Button onClick={handleReset}>重置</Button>
        </Space>
        {meta ? (
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
            数据源 {meta.sourceTable} · 截至 {meta.computedAt} · 共 {total} 条
          </Typography.Text>
        ) : null}
      </Card>

      <Card size="small" title="操作时间线">
        {events.length === 0 ? (
          <Empty description="暂无符合条件的审计记录；可放宽时间范围或清空筛选条件" />
        ) : (
          <Timeline
            items={events.map((event) => ({
              color: event.result === 'success' ? 'green' : 'red',
              children: (
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  <Space wrap size={8}>
                    <Typography.Text strong>{event.createTime}</Typography.Text>
                    <Tag color={event.result === 'success' ? 'green' : 'red'}>
                      {event.result === 'success' ? '成功' : '失败'}
                    </Tag>
                    <Tag>{ACTION_LABELS[event.action] || event.action}</Tag>
                    <Typography.Text>
                      {event.operator}
                      {event.roleCode ? `（${event.roleCode}）` : ''}
                    </Typography.Text>
                    <Typography.Text type="secondary">
                      {event.resource || '-'}
                    </Typography.Text>
                  </Space>
                  <Typography.Text code style={{ fontSize: 12 }}>
                    {event.method || 'GET'} {event.path || '-'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    耗时 {event.costMs === null ? '-' : `${event.costMs} ms`} · 来源{' '}
                    {event.ip || '-'}
                    {event.errorCode ? ` · 错误码 ${event.errorCode}` : ''}
                    {event.requestId ? ` · traceId ${event.requestId}` : ''}
                  </Typography.Text>
                </Space>
              ),
            }))}
          />
        )}
        {total > pageSize ? (
          <Pagination
            style={{ textAlign: 'right', marginTop: 8 }}
            current={page}
            pageSize={pageSize}
            total={total}
            showSizeChanger={false}
            showTotal={(count) => `共 ${count} 条`}
            onChange={(nextPage) => setPage(nextPage)}
          />
        ) : null}
      </Card>
    </PageContainer>
  );
}
