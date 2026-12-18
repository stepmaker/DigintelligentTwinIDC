/**
 * 技术治理审计与回溯（T0 可用：只读 ops_oper_log，按 resource=tech-* 检索与导出）
 */
import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { Download, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { downloadTechAuditCsv, getTechAuditEvents } from '@/services/tech/audit';
import type { TechAuditEvent, TechAuditEventQuery } from '@/services/tech/types';

const { RangePicker } = DatePicker;

const RESOURCE_OPTIONS = [
  'tech-assets',
  'tech-admissions',
  'tech-baselines',
  'tech-changes',
  'tech-scans',
  'tech-vulnerabilities',
  'tech-licenses',
  'tech-debts',
  'tech-xinchuang',
  'tech-exceptions',
].map((value) => ({ value, label: value }));

const RESULT_OPTIONS = [
  { value: 'success', label: '成功' },
  { value: 'fail', label: '失败' },
];

const ACTION_LABELS: Record<string, string> = {
  create: '创建',
  update: '更新',
  delete: '删除',
  execute: '执行',
};

const columns: ColumnsType<TechAuditEvent> = [
  { title: '时间', dataIndex: 'createTime', width: 170 },
  { title: '操作人', dataIndex: 'operator', width: 110 },
  { title: '角色', dataIndex: 'roleCode', width: 90 },
  {
    title: '动作',
    dataIndex: 'action',
    width: 90,
    render: (value: string) => ACTION_LABELS[value] || value || '-',
  },
  { title: '对象', dataIndex: 'resource', width: 160 },
  { title: '方法', dataIndex: 'method', width: 80 },
  { title: '路径', dataIndex: 'path', ellipsis: true },
  {
    title: '结果',
    dataIndex: 'result',
    width: 90,
    render: (value: string) =>
      value === 'success' ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag>,
  },
  { title: '错误码', dataIndex: 'errorCode', width: 120 },
  { title: '耗时(ms)', dataIndex: 'costMs', width: 100 },
];

export default function TechAuditPage() {
  useGovernanceIdentity();
  const access = useAccess();

  const [operator, setOperator] = useState('');
  const [resource, setResource] = useState<string>();
  const [result, setResult] = useState<'success' | 'fail'>();
  const [keyword, setKeyword] = useState('');
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [applied, setApplied] = useState<TechAuditEventQuery>({});
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [list, setList] = useState<TechAuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getTechAuditEvents({ ...applied, page, pageSize });
      setList(data.list);
      setTotal(data.total);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '审计检索失败');
      setList([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [applied, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSearch = () => {
    setPage(1);
    setApplied({
      operator: operator.trim() || undefined,
      resource,
      result,
      keyword: keyword.trim() || undefined,
      startTime: range?.[0]?.format('YYYY-MM-DD'),
      endTime: range?.[1]?.format('YYYY-MM-DD'),
    });
  };

  const onExport = async () => {
    try {
      await downloadTechAuditCsv(applied);
      message.success('导出已开始');
    } catch (exportError) {
      message.error(exportError instanceof Error ? exportError.message : '导出失败');
    }
  };

  return (
    <PageContainer
      subTitle="写操作审计（复用 ops_oper_log，不新建存储）"
      extra={[
        access.canTechExport ? (
          <Button key="export" icon={<Download size={16} />} onClick={() => void onExport()}>
            导出 CSV
          </Button>
        ) : null,
      ]}
    >
      <Alert
        type="info"
        showIcon
        message="审计口径"
        description="仅检索 resource 以 tech 开头的事件；导出含 UTF-8 BOM，需 tech:export 权限。"
        style={{ marginBottom: 16 }}
      />

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Input
            allowClear
            style={{ width: 160 }}
            placeholder="操作人"
            value={operator}
            onChange={(event) => setOperator(event.target.value)}
          />
          <Select
            allowClear
            style={{ width: 190 }}
            placeholder="对象"
            options={RESOURCE_OPTIONS}
            value={resource}
            onChange={setResource}
          />
          <Select
            allowClear
            style={{ width: 120 }}
            placeholder="结果"
            options={RESULT_OPTIONS}
            value={result}
            onChange={setResult}
          />
          <Input
            allowClear
            style={{ width: 220 }}
            placeholder="路径关键字"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <RangePicker value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />
          <Button type="primary" icon={<Search size={16} />} onClick={onSearch}>
            查询
          </Button>
          <Button icon={<RefreshCw size={16} />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </Card>

      {error ? (
        <Alert type="error" showIcon message="审计检索失败" description={error} style={{ marginBottom: 16 }} />
      ) : null}

      <Card size="small">
        <Table<TechAuditEvent>
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={list}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: false,
            onChange: (nextPage) => setPage(nextPage),
            showTotal: (value) => `共 ${value} 条`,
          }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          T4 起已覆盖资产、准入、基线、变更、信创、债务、供应链与例外等写操作；仅检索 resource 以 tech 开头的事件。
        </Typography.Text>
      </Card>
    </PageContainer>
  );
}
