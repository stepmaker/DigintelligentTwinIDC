import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  message,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DependencyAuditReport,
  DependencyEntry,
  DependencyScope,
  LicenseStatus,
} from '@/services/admin';
import {
  buildDependencyAuditHtml,
  downloadTextFile,
  fetchDependencyAudit,
} from '@/services/admin';

const STATUS_META: Record<LicenseStatus, { label: string; color: string }> = {
  allowed: { label: '允许', color: 'green' },
  unknown: { label: '待确认', color: 'gold' },
  denied: { label: '禁止', color: 'red' },
};

const SCOPE_LABEL: Record<DependencyScope, string> = {
  production: '生产',
  development: '开发',
};

const DependencyAudit: React.FC = () => {
  const [report, setReport] = useState<DependencyAuditReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<LicenseStatus | undefined>();
  const [scope, setScope] = useState<DependencyScope | undefined>();
  const [keyword, setKeyword] = useState('');

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setReport(await fetchDependencyAudit(refresh));
    } catch {
      message.error('依赖审计结果加载失败，可执行 npm run audit:deps 生成');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const dataSource = useMemo(() => {
    const entries = report?.entries ?? [];
    const text = keyword.trim().toLowerCase();
    return entries.filter((entry) => {
      if (status && entry.status !== status) return false;
      if (scope && entry.scope !== scope) return false;
      if (!text) return true;
      return (
        entry.name.toLowerCase().includes(text) ||
        entry.license.toLowerCase().includes(text)
      );
    });
  }, [report, status, scope, keyword]);

  const columns = [
    { title: '依赖', dataIndex: 'name', width: 260, ellipsis: true },
    { title: '版本', dataIndex: 'version', width: 140, ellipsis: true },
    {
      title: '范围',
      dataIndex: 'scope',
      width: 90,
      render: (value: DependencyScope) => (
        <Tag color={value === 'production' ? 'blue' : 'default'}>
          {SCOPE_LABEL[value]}
        </Tag>
      ),
    },
    { title: '协议', dataIndex: 'license', width: 170, ellipsis: true },
    {
      title: '结论',
      dataIndex: 'status',
      width: 100,
      render: (value: LicenseStatus) => (
        <Tag color={STATUS_META[value].color}>{STATUS_META[value].label}</Tag>
      ),
    },
    { title: '说明', dataIndex: 'reason', ellipsis: true },
  ];

  return (
    <PageContainer
      extra={
        <Space wrap>
          <Button
            icon={<Download size={14} />}
            disabled={!report}
            onClick={() => {
              if (!report) return;
              downloadTextFile(
                `dependency-audit-${report.generatedAt.slice(0, 10)}.html`,
                buildDependencyAuditHtml(report),
                'text/html;charset=utf-8',
              );
            }}
          >
            导出 HTML 报告
          </Button>
          <Button
            icon={<Download size={14} />}
            disabled={!report}
            onClick={() => {
              if (!report) return;
              downloadTextFile(
                `dependency-audit-${report.generatedAt.slice(0, 10)}.json`,
                JSON.stringify(report, null, 2),
                'application/json;charset=utf-8',
              );
            }}
          >
            导出 JSON
          </Button>
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={() => load(true)}
          >
            重新扫描
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        icon={<ShieldCheck size={16} />}
        style={{ marginBottom: 16 }}
        message="自主可控依赖审计"
        description="扫描 package.json 全部依赖并读取本地 node_modules 的 license 字段，不访问 npm registry，可离线执行。构建期可运行 npm run audit:deps，发现 GPL / LGPL / 闭源依赖时中断。"
      />

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic title="依赖总数" value={report?.total ?? 0} />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic
              title="允许"
              value={report?.allowed ?? 0}
              valueStyle={{ color: '#3f8600' }}
            />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic
              title="禁止"
              value={report?.denied ?? 0}
              valueStyle={{ color: report?.denied ? '#cf1322' : '#3f8600' }}
            />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic
              title="待确认"
              value={report?.unknown ?? 0}
              valueStyle={{ color: report?.unknown ? '#faad14' : '#3f8600' }}
            />
          </Card>
        </Col>
      </Row>

      {report && report.denied > 0 && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={`发现 ${report.denied} 个禁止协议依赖，必须移除后再交付`}
        />
      )}
      {report?.unknown ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={`${report.unknown} 个依赖协议待人工确认（未声明或不在白名单），建议补充 license 后复核`}
        />
      ) : null}

      <Card
        title={
          <Space>
            <span>依赖清单</span>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              扫描时间：
              {report?.generatedAt?.replace('T', ' ').slice(0, 19) || '—'}
            </Typography.Text>
          </Space>
        }
        extra={
          <Space wrap>
            <Select
              allowClear
              placeholder="结论"
              style={{ width: 120 }}
              value={status}
              options={(Object.keys(STATUS_META) as LicenseStatus[]).map(
                (value) => ({ value, label: STATUS_META[value].label }),
              )}
              onChange={setStatus}
            />
            <Select
              allowClear
              placeholder="范围"
              style={{ width: 110 }}
              value={scope}
              options={[
                { value: 'production', label: '生产' },
                { value: 'development', label: '开发' },
              ]}
              onChange={setScope}
            />
            <Input.Search
              allowClear
              placeholder="搜索依赖或协议"
              style={{ width: 220 }}
              onSearch={setKeyword}
            />
            <Tag color="blue">共 {dataSource.length} 条</Tag>
          </Space>
        }
      >
        <Table<DependencyEntry>
          rowKey="name"
          loading={loading}
          dataSource={dataSource}
          columns={columns}
          pagination={{ pageSize: 12, showSizeChanger: false }}
          scroll={{ x: 900 }}
        />
      </Card>
    </PageContainer>
  );
};

export default DependencyAudit;
