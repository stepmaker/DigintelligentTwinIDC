import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  message,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { FileText, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import type { AuditLog } from '@/services/admin';
import {
  appendAuditLog,
  downloadTextFile,
  escapeHtml,
  fetchAuditLogs,
  PERMISSIONS,
} from '@/services/admin';
import type { WorkOrder } from '@/services/workorder';
import {
  listTickets,
  parseStatus,
  TICKET_TYPE_DISPLAY,
} from '@/services/workorder';

const TYPE_KEYS = ['incident', 'change', 'service_request'] as const;

const ComplianceReport: React.FC = () => {
  const { hasPerm } = usePermission();
  const canExport = hasPerm(PERMISSIONS.AUDIT_EXPORT);
  const [range, setRange] = useState<[Dayjs, Dayjs]>([
    dayjs().startOf('month'),
    dayjs().endOf('day'),
  ]);
  const [tickets, setTickets] = useState<WorkOrder[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [result, logs] = await Promise.all([
        listTickets({
          page: 1,
          pageSize: 500,
          startTime: range[0].startOf('day').toISOString(),
          endTime: range[1].endOf('day').toISOString(),
        }),
        fetchAuditLogs({
          start: range[0].format('YYYY-MM-DD'),
          end: range[1].format('YYYY-MM-DD'),
        }),
      ]);
      setTickets(result.data);
      setAuditLogs(logs);
    } catch {
      setTickets([]);
      setAuditLogs([]);
      message.error('数据加载失败，请检查后端服务与 iTop');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  const summary = useMemo(() => {
    const typeCount = TYPE_KEYS.reduce(
      (acc, type) => {
        acc[type] = tickets.filter((item) => item.type === type).length;
        return acc;
      },
      {} as Record<(typeof TYPE_KEYS)[number], number>,
    );
    const resolved = tickets.filter((item) =>
      ['resolved', 'closed'].includes(parseStatus(item.itopStatus)),
    ).length;
    const breached = tickets.filter(
      (item) => item.slaInfo?.status === 'breached',
    ).length;
    const alarm = tickets.filter((item) => !!item.relatedAlarmId).length;
    const changes = tickets.filter((item) => item.type === 'change');
    const failedChanges = changes.filter(
      (item) => parseStatus(item.itopStatus) === 'rejected',
    ).length;
    const highRisk = changes.filter(
      (item) => item.changeRisk === 'high',
    ).length;
    const slaTotal = tickets.filter((item) => item.slaInfo).length;
    const auditActions = auditLogs.reduce<Record<string, number>>(
      (acc, log) => {
        acc[log.action] = (acc[log.action] || 0) + 1;
        return acc;
      },
      {},
    );
    return {
      total: tickets.length,
      typeCount,
      resolved,
      breached,
      slaTotal,
      slaRate: slaTotal ? ((slaTotal - breached) / slaTotal) * 100 : 100,
      changeTotal: changes.length,
      failedChanges,
      changeFailureRate: changes.length
        ? (failedChanges / changes.length) * 100
        : 0,
      alarm,
      highRisk,
      auditCount: auditLogs.length,
      auditActions,
    };
  }, [tickets, auditLogs]);

  const handleGenerate = async () => {
    const start = range[0].format('YYYY-MM-DD');
    const end = range[1].format('YYYY-MM-DD');
    const rows = TYPE_KEYS.map((type) => ({
      type: TICKET_TYPE_DISPLAY[type]?.label || type,
      count: summary.typeCount[type],
    }));
    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<title>合规报告 ${start} ~ ${end}</title>
<style>
body{font-family:"Microsoft YaHei",Arial,sans-serif;color:#1f1f1f;max-width:900px;margin:40px auto;padding:0 24px;line-height:1.7}
h1{font-size:24px;border-bottom:2px solid #1677ff;padding-bottom:12px}
h2{font-size:18px;margin-top:28px}
table{width:100%;border-collapse:collapse;margin-top:12px}
th,td{border:1px solid #e8e8e8;padding:8px 12px;text-align:left}
th{background:#fafafa}
.meta{color:#8c8c8c;font-size:12px}
</style></head><body>
<h1>AI数字孪生数据中心 · 合规报告</h1>
<p class="meta">统计周期：${escapeHtml(start)} ~ ${escapeHtml(end)}　生成时间：${escapeHtml(new Date().toLocaleString('zh-CN'))}</p>
<h2>一、工单概览</h2>
<table>
<tr><th>工单总数</th><th>已解决 / 已关闭</th><th>SLA 达成率</th><th>SLA 超时</th><th>变更失败率</th><th>告警转单</th><th>高风险变更</th><th>审计日志</th></tr>
<tr><td>${summary.total}</td><td>${summary.resolved}</td><td>${summary.slaRate.toFixed(1)}%</td><td>${summary.breached}</td><td>${summary.changeFailureRate.toFixed(1)}%</td><td>${summary.alarm}</td><td>${summary.highRisk}</td><td>${summary.auditCount}</td></tr>
</table>
<h2>二、工单类型分布</h2>
<table><tr><th>类型</th><th>数量</th><th>占比</th></tr>
${rows
  .map(
    (row) =>
      `<tr><td>${escapeHtml(row.type)}</td><td>${row.count}</td><td>${
        summary.total ? ((row.count / summary.total) * 100).toFixed(1) : '0.0'
      }%</td></tr>`,
  )
  .join('')}
</table>
<h2>三、审计日志摘要</h2>
<table><tr><th>操作类型</th><th>数量</th></tr>
${
  Object.entries(summary.auditActions)
    .map(
      ([action, count]) =>
        `<tr><td>${escapeHtml(action)}</td><td>${count}</td></tr>`,
    )
    .join('') || '<tr><td colspan="2">本周期无审计日志</td></tr>'
}
</table>
<h2>四、合规说明</h2>
<p>SLA 达成率按已配置 SLA 的工单计算；变更失败率按已驳回变更占全部变更工单的比例计算。</p>
<p>本报告由 3d-datacenter 合规模块自动生成。审计日志覆盖工单创建、更新、状态流转、删除与合规导出操作，日志只追加不可修改。</p>
<p class="meta">数据来源：3d-datacenter 后端审计日志 + iTop 工单引擎。</p>
</body></html>`;
    downloadTextFile(
      `合规报告_${start}_${end}.html`,
      html,
      'text/html;charset=utf-8',
    );
    await appendAuditLog({
      action: 'export',
      targetType: 'compliance_report',
      targetId: `${start}~${end}`,
      detail: `生成合规报告（工单 ${summary.total} 条 / 审计 ${summary.auditCount} 条）`,
    });
    message.success('合规报告已生成并下载');
    await load();
  };

  const previewColumns = [
    {
      title: '工单号',
      dataIndex: 'ref',
      width: 110,
      render: (v: string, r: WorkOrder) => v || r.itopKey,
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 90,
      render: (value: WorkOrder['type']) => (
        <Tag color={TICKET_TYPE_DISPLAY[value]?.color}>
          {TICKET_TYPE_DISPLAY[value]?.label || value}
        </Tag>
      ),
    },
    { title: '标题', dataIndex: 'title' },
    { title: '状态', dataIndex: 'statusLabel', width: 110 },
    {
      title: '创建时间',
      dataIndex: 'createTime',
      width: 170,
      render: (value: string) =>
        value ? value.replace('T', ' ').slice(0, 19) : '—',
    },
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="合规报告"
        description="按时间范围汇总工单与审计数据，一键生成可离线归档的 HTML 报告；生成动作会写入审计日志。"
      />
      <Card style={{ marginBottom: 16 }}>
        <Space wrap>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            onChange={(value) => {
              if (value?.[0] && value?.[1]) setRange([value[0], value[1]]);
            }}
            presets={[
              { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
              {
                label: '本季度',
                value: [
                  dayjs()
                    .month(Math.floor(dayjs().month() / 3) * 3)
                    .startOf('month'),
                  dayjs(),
                ],
              },
              { label: '本年', value: [dayjs().startOf('year'), dayjs()] },
            ]}
          />
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={load}
          >
            刷新数据
          </Button>
          <Button
            type="primary"
            icon={<FileText size={14} />}
            disabled={!canExport}
            onClick={handleGenerate}
          >
            生成 HTML 报告
          </Button>
        </Space>
      </Card>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic title="工单总数" value={summary.total} />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic title="已解决/关闭" value={summary.resolved} />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic
              title="SLA 超时"
              value={summary.breached}
              valueStyle={{ color: summary.breached ? '#cf1322' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic
              title="SLA 达成率"
              value={summary.slaRate}
              precision={1}
              suffix="%"
            />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic
              title="变更失败率"
              value={summary.changeFailureRate}
              precision={1}
              suffix="%"
            />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic title="告警转单" value={summary.alarm} />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic title="高风险变更" value={summary.highRisk} />
          </Card>
        </Col>
        <Col xs={12} lg={3}>
          <Card>
            <Statistic title="审计日志" value={summary.auditCount} />
          </Card>
        </Col>
      </Row>

      <Card title="工单明细（最近 8 条）">
        <Table<WorkOrder>
          rowKey="id"
          dataSource={tickets.slice(0, 8)}
          columns={previewColumns}
          pagination={false}
          loading={loading}
          scroll={{ x: 800 }}
        />
      </Card>
    </PageContainer>
  );
};

export default ComplianceReport;
