import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Card,
  Input,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { useCallback, useState } from 'react';
import {
  ackOpsAlert,
  clearOpsAlert,
  getOpsAlertRules,
  getOpsAlerts,
} from '@/services/ops/alert';
import type { OpsAlert, OpsAlertRule } from '@/services/ops/alert';
import { usePowerPolling } from '../components/PowerPolling';

const LEVEL_META: Record<string, { color: string; text: string }> = {
  info: { color: 'default', text: '提示' },
  warning: { color: 'warning', text: '一般' },
  major: { color: 'orange', text: '重要' },
  critical: { color: 'error', text: '严重' },
};

const STATUS_META: Record<number, { color: string; text: string }> = {
  0: { color: 'error', text: '未确认' },
  1: { color: 'warning', text: '已确认' },
  2: { color: 'success', text: '已清除' },
  3: { color: 'default', text: '已关闭' },
};

export default function PowerAlertPage() {
  const access = useAccess();
  const [tab, setTab] = useState('alerts');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string | undefined>();
  const [level, setLevel] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');

  const alertLoader = useCallback(
    () =>
      getOpsAlerts({
        page,
        pageSize: 20,
        domain: 'power',
        status,
        level,
        keyword: keyword || undefined,
      }),
    [page, status, level, keyword],
  );

  const { data, loading, error, refresh } = usePowerPolling(alertLoader, {
    deps: [page, status, level, keyword],
  });

  const [rules, setRules] = useState<OpsAlertRule[]>([]);
  const [ruleLoading, setRuleLoading] = useState(false);

  const loadRules = useCallback(async () => {
    setRuleLoading(true);
    try {
      const result = await getOpsAlertRules({ page: 1, pageSize: 100, domain: 'power' });
      setRules(result.list);
    } finally {
      setRuleLoading(false);
    }
  }, []);

  const handleAck = async (record: OpsAlert) => {
    await ackOpsAlert(record.id);
    message.success('已确认');
    refresh();
  };

  const handleClear = async (record: OpsAlert) => {
    await clearOpsAlert(record.id);
    message.success('已清除');
    refresh();
  };

  const alertColumns = [
    {
      title: '告警',
      key: 'alert',
      render: (_: unknown, row: OpsAlert) => (
        <div>
          <Typography.Text strong>{row.ruleName || row.metricCode}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.alertNo} · {row.assetName || row.assetId}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string) => {
        const meta = LEVEL_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '触发值 / 阈值',
      key: 'value',
      width: 170,
      render: (_: unknown, row: OpsAlert) =>
        `${row.alertValue ?? '--'} / ${row.threshold ?? '--'}`,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: number) => {
        const meta = STATUS_META[value] || { color: 'default', text: String(value) };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '最近发生',
      dataIndex: 'lastTime',
      key: 'lastTime',
      width: 170,
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_: unknown, row: OpsAlert) => {
        if (row.status === 0 && access.canOpsAlertAck) {
          return <Typography.Link onClick={() => handleAck(row)}>确认</Typography.Link>;
        }
        if (row.status === 1 && access.canOpsWrite) {
          return <Typography.Link onClick={() => handleClear(row)}>清除</Typography.Link>;
        }
        return '--';
      },
    },
  ];

  const ruleColumns = [
    { title: '规则编码', dataIndex: 'ruleCode', key: 'ruleCode', width: 140 },
    { title: '规则名', dataIndex: 'ruleName', key: 'ruleName' },
    { title: '指标', dataIndex: 'metricCode', key: 'metricCode', width: 200 },
    {
      title: '条件',
      key: 'condition',
      width: 150,
      render: (_: unknown, row: OpsAlertRule) =>
        `${row.operator} ${row.threshold ?? '--'}（持续 ${row.durationSec}s）`,
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string) => {
        const meta = LEVEL_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '启用',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (value: number) => (
        <Tag color={value === 1 ? 'success' : 'default'}>{value === 1 ? '启用' : '停用'}</Tag>
      ),
    },
  ];

  return (
    <PageContainer
      title="电源告警"
      subTitle="电源管理 · 告警列表与电源告警规则集"
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="告警加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Tabs
        activeKey={tab}
        onChange={(key) => {
          setTab(key);
          if (key === 'rules') loadRules();
        }}
        items={[
          {
            key: 'alerts',
            label: '电源告警',
            children: (
              <Card
                size="small"
                extra={<Typography.Link onClick={refresh}>刷新</Typography.Link>}
              >
                <Space wrap style={{ marginBottom: 12 }}>
                  <Input.Search
                    allowClear
                    placeholder="告警号 / 资产 / 指标"
                    style={{ width: 240 }}
                    onSearch={(value) => {
                      setPage(1);
                      setKeyword(value);
                    }}
                  />
                  <Space.Compact>
                    {['0', '1', '2'].map((value) => (
                      <Tag.CheckableTag
                        key={value}
                        checked={status === value}
                        onChange={(checked) => {
                          setPage(1);
                          setStatus(checked ? value : undefined);
                        }}
                      >
                        {STATUS_META[Number(value)].text}
                      </Tag.CheckableTag>
                    ))}
                  </Space.Compact>
                  <Space.Compact>
                    {Object.entries(LEVEL_META).map(([value, meta]) => (
                      <Tag.CheckableTag
                        key={value}
                        checked={level === value}
                        onChange={(checked) => {
                          setPage(1);
                          setLevel(checked ? value : undefined);
                        }}
                      >
                        {meta.text}
                      </Tag.CheckableTag>
                    ))}
                  </Space.Compact>
                </Space>
                <Table
                  size="small"
                  loading={loading}
                  rowKey="id"
                  columns={alertColumns}
                  dataSource={data?.list || []}
                  pagination={{
                    current: page,
                    pageSize: 20,
                    total: data?.total || 0,
                    showTotal: (count) => `共 ${count} 条告警`,
                    onChange: setPage,
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'rules',
            label: '规则集',
            children: (
              <Card
                size="small"
                extra={<Typography.Link onClick={loadRules}>加载规则</Typography.Link>}
              >
                <Table
                  size="small"
                  loading={ruleLoading}
                  rowKey="id"
                  columns={ruleColumns}
                  dataSource={rules}
                  pagination={{ pageSize: 20, showTotal: (count) => `共 ${count} 条规则` }}
                />
              </Card>
            ),
          },
        ]}
      />
    </PageContainer>
  );
}
