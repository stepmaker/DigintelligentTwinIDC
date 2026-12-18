import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  message,
  Space,
  Table,
  Tag,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import type { AuditLog } from '@/services/admin';
import {
  appendAuditLog,
  buildAuditCsv,
  buildAuditExcel,
  downloadTextFile,
  fetchAuditLogs,
  PERMISSIONS,
} from '@/services/admin';

const AuditExport: React.FC = () => {
  const { hasPerm } = usePermission();
  const canExport = hasPerm(PERMISSIONS.AUDIT_EXPORT);
  const [range, setRange] = useState<[Dayjs, Dayjs]>([
    dayjs().startOf('month'),
    dayjs().endOf('day'),
  ]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLogs(
        await fetchAuditLogs({
          start: range[0].format('YYYY-MM-DD'),
          end: range[1].format('YYYY-MM-DD'),
        }),
      );
    } catch {
      message.error('审计日志加载失败，请检查后端服务');
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = logs;

  const handleExport = async (format: 'csv' | 'excel') => {
    if (!filtered.length) {
      message.warning('当前时间范围内没有审计日志');
      return;
    }
    const start = range[0].format('YYYY-MM-DD');
    const end = range[1].format('YYYY-MM-DD');
    const extension = format === 'csv' ? 'csv' : 'xls';
    const filename = `审计日志_${start}_${end}.${extension}`;
    const content =
      format === 'csv' ? buildAuditCsv(filtered) : buildAuditExcel(filtered);
    const mime =
      format === 'csv'
        ? 'text/csv;charset=utf-8'
        : 'application/vnd.ms-excel;charset=utf-8';
    downloadTextFile(filename, content, mime);

    await appendAuditLog({
      action: 'export',
      targetType: 'audit',
      targetId: `${start}~${end}`,
      detail: `导出 ${filtered.length} 条审计日志（${format === 'csv' ? 'CSV' : 'Excel'}）`,
    });
    message.success(`已导出 ${filtered.length} 条审计日志`);
    await load();
  };

  const columns = [
    {
      title: '时间',
      dataIndex: 'time',
      width: 180,
      render: (value: string) => value.replace('T', ' ').slice(0, 19),
    },
    { title: '操作人', dataIndex: 'operator', width: 110 },
    {
      title: '操作类型',
      dataIndex: 'action',
      width: 110,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    { title: '对象标识', dataIndex: 'targetId', width: 180 },
    { title: '详情', dataIndex: 'detail' },
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="合规导出"
        description="按时间范围导出审计日志为 CSV 或 Excel 工作簿，导出动作本身也会写入审计日志。"
      />
      <Card style={{ marginBottom: 16 }}>
        <Space wrap>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            onChange={(value) => {
              if (value?.[0] && value?.[1]) {
                setRange([value[0], value[1]]);
              }
            }}
            presets={[
              {
                label: '最近 7 天',
                value: [dayjs().subtract(6, 'day'), dayjs()],
              },
              {
                label: '本月',
                value: [dayjs().startOf('month'), dayjs()],
              },
              {
                label: '本季度',
                value: [
                  dayjs()
                    .month(Math.floor(dayjs().month() / 3) * 3)
                    .startOf('month'),
                  dayjs(),
                ],
              },
            ]}
          />
          <Tag color="blue">命中 {filtered.length} 条</Tag>
          <Button
            type="primary"
            icon={<Download size={14} />}
            disabled={!canExport}
            onClick={() => handleExport('csv')}
          >
            导出 CSV
          </Button>
          <Button
            icon={<FileSpreadsheet size={14} />}
            disabled={!canExport}
            onClick={() => handleExport('excel')}
          >
            导出 Excel
          </Button>
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={async () => {
              await load();
              message.success('已刷新预览');
            }}
          >
            刷新预览
          </Button>
        </Space>
        {!canExport && (
          <div
            style={{ marginTop: 8, color: 'rgba(0,0,0,0.45)', fontSize: 12 }}
          >
            当前角色没有「合规导出」权限，请联系管理员在角色管理中授权。
          </div>
        )}
      </Card>
      <Card title="导出内容预览（前 8 条）">
        <Table<AuditLog>
          rowKey="id"
          dataSource={filtered.slice(0, 8)}
          columns={columns}
          loading={loading}
          pagination={false}
          scroll={{ x: 900 }}
        />
      </Card>
    </PageContainer>
  );
};

export default AuditExport;
