import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { Download, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  downloadReportCsv,
  getAlertsSummary,
  getCapacityReport,
  getDailyReport,
  getFaultReport,
  type AlertsSummary,
  type CapacityReport,
  type DailyReport,
  type FaultReport,
} from '@/services/ops/report';
import { OPS_LEVEL_LABELS, opsLabel } from '../labels';

const levelColor: Record<string, string> = {
  critical: 'red',
  major: 'volcano',
  warning: 'orange',
  info: 'blue',
};

const ReportPage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('daily');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [daily, setDaily] = useState<DailyReport | null>(null);
  const [capacity, setCapacity] = useState<CapacityReport | null>(null);
  const [fault, setFault] = useState<FaultReport | null>(null);
  const [summary, setSummary] = useState<AlertsSummary | null>(null);
  const [faultPage, setFaultPage] = useState(1);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dailyRes, capacityRes, faultRes, summaryRes] = await Promise.all([
        getDailyReport(),
        getCapacityReport(),
        getFaultReport({ page: faultPage, pageSize: 10 }),
        getAlertsSummary(),
      ]);
      setDaily(dailyRes);
      setCapacity(capacityRes);
      setFault(faultRes);
      setSummary(summaryRes);
    } finally {
      setLoading(false);
    }
  }, [faultPage]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleExport = async (type: 'alerts' | 'faults') => {
    setExporting(true);
    try {
      await downloadReportCsv({ type });
      message.success('导出已开始下载');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const alertLevelColumns = [
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      render: (value: string) => (
        <Tag color={levelColor[value] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    { title: '总数', dataIndex: 'total', key: 'total' },
    { title: '未确认', dataIndex: 'unacked', key: 'unacked' },
    { title: '已确认', dataIndex: 'acked', key: 'acked' },
    { title: '已恢复', dataIndex: 'cleared', key: 'cleared' },
    { title: '已关闭', dataIndex: 'closed', key: 'closed' },
  ];

  const domainColumns = [
    {
      title: '所属域',
      dataIndex: 'domain_code',
      key: 'domain_code',
      render: (value: string | null) => value || '-',
    },
    { title: '总数', dataIndex: 'total', key: 'total' },
    { title: '活跃', dataIndex: 'active', key: 'active' },
    { title: '已转工单', dataIndex: 'ticketed', key: 'ticketed' },
  ];

  const capacityPoolColumns = [
    {
      title: '存储池',
      key: 'pool',
      render: (_: unknown, record: CapacityReport['storage']['pools'][number]) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.pool_name || record.pool_id}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.asset_id}
          </div>
        </div>
      ),
    },
    {
      title: '已用 / 总量 (GB)',
      key: 'gb',
      render: (_: unknown, record: CapacityReport['storage']['pools'][number]) => (
        <span>
          {record.used_gb ?? '-'} / {record.total_gb ?? '-'}
        </span>
      ),
    },
    {
      title: '使用率',
      dataIndex: 'used_rate',
      key: 'used_rate',
      render: (value: number | null) => (
        <Tag color={(value ?? 0) >= 90 ? 'red' : (value ?? 0) >= 75 ? 'orange' : 'green'}>
          {value === null ? '-' : `${value}%`}
        </Tag>
      ),
    },
  ];

  const faultColumns = [
    {
      title: '故障单',
      key: 'fault',
      render: (_: unknown, record: FaultReport['list'][number]) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.fault_no}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.asset_name || record.asset_id}
          </div>
        </div>
      ),
    },
    {
      title: '域 / 类型',
      key: 'type',
      render: (_: unknown, record: FaultReport['list'][number]) => (
        <span>
          {record.domain_code || '-'} · {record.fault_type}
        </span>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      render: (value: string) => (
        <Tag color={levelColor[value] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    { title: '状态', dataIndex: 'status', key: 'status' },
    { title: '发现时间', dataIndex: 'discover_time', key: 'discover_time' },
    {
      title: '工单',
      dataIndex: 'ticket_id',
      key: 'ticket_id',
      render: (value: string | null) => value || '-',
    },
  ];

  const dailyFaultColumns = [
    {
      title: '域',
      dataIndex: 'domain_code',
      key: 'domain_code',
      render: (value: string | null) => value || '-',
    },
    { title: '故障类型', dataIndex: 'fault_type', key: 'fault_type' },
    { title: '状态', dataIndex: 'status', key: 'status' },
    { title: '数量', dataIndex: 'cnt', key: 'cnt' },
  ];

  return (
    <PageContainer
      header={{
        title: '运维报表',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">告警记录</Tag>
            <Tag color="blue">设备故障</Tag>
            <Tag color="blue">存储池</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="export-alerts"
          icon={<Download size={14} />}
          loading={exporting}
          disabled={!access.canOpsExport}
          onClick={() => handleExport('alerts')}
        >
          导出告警
        </Button>,
        <Button
          key="export-faults"
          icon={<Download size={14} />}
          loading={exporting}
          disabled={!access.canOpsExport}
          onClick={() => handleExport('faults')}
        >
          导出故障
        </Button>,
        <Button key="refresh" icon={<RefreshCw size={14} />} onClick={fetchAll}>
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'daily',
              label: '运维日报',
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Space size={48}>
                    <Statistic title="日期" value={daily?.day || '-'} />
                    <Statistic title="活跃告警" value={daily?.activeAlertCount ?? 0} />
                    <Statistic
                      title="当日故障"
                      value={
                        daily?.faultStats.reduce((acc, item) => acc + Number(item.cnt), 0) ?? 0
                      }
                    />
                  </Space>
                  <Table
                    loading={loading}
                    columns={dailyFaultColumns}
                    dataSource={daily?.faultStats || []}
                    rowKey={(record) =>
                      `${record.domain_code}-${record.fault_type}-${record.status}`
                    }
                    pagination={false}
                    size="small"
                  />
                </Space>
              ),
            },
            {
              key: 'capacity',
              label: '容量报表',
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Space size={32} wrap>
                    {(capacity?.compute.usage || []).map((item) => (
                      <Statistic
                        key={item.node_type || 'unknown'}
                        title={`${item.node_type || '未知'} 平均 CPU / 内存`}
                        value={`${Number(item.avg_cpu || 0).toFixed(1)}% / ${Number(
                          item.avg_mem || 0,
                        ).toFixed(1)}%`}
                      />
                    ))}
                  </Space>
                  <Table
                    loading={loading}
                    columns={capacityPoolColumns}
                    dataSource={capacity?.storage.pools || []}
                    rowKey={(record) => `${record.asset_id}-${record.pool_id}`}
                    pagination={false}
                    size="small"
                  />
                </Space>
              ),
            },
            {
              key: 'faults',
              label: '故障统计',
              children: (
                <Table
                  loading={loading}
                  columns={faultColumns}
                  dataSource={fault?.list || []}
                  rowKey="fault_no"
                  pagination={{
                    current: faultPage,
                    pageSize: 10,
                    total: fault?.total || 0,
                    showTotal: (count) => `共 ${count} 条`,
                    onChange: setFaultPage,
                  }}
                />
              ),
            },
            {
              key: 'alerts',
              label: '告警汇总',
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Table
                    loading={loading}
                    columns={alertLevelColumns}
                    dataSource={summary?.levelAgg || []}
                    rowKey="level"
                    pagination={false}
                    size="small"
                  />
                  <Table
                    loading={loading}
                    columns={domainColumns}
                    dataSource={summary?.domainAgg || []}
                    rowKey={(record) => record.domain_code || 'unknown'}
                    pagination={false}
                    size="small"
                    title={() => '按域分布'}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
};

export default ReportPage;
