import { PageContainer } from '@ant-design/pro-components';
import { history } from '@umijs/max';
import { Button, Card, Input, Select, Space, Table, Tag, Tooltip } from 'antd';
import { ArrowLeft, CheckCheck, Clock, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getOpsAlerts, type OpsAlert } from '@/services/ops/alert';
import styles from './index.less';

const levelConfig: Record<string, { color: string; text: string }> = {
  critical: { color: 'error', text: '紧急' },
  major: { color: 'volcano', text: '重大' },
  warning: { color: 'warning', text: '警告' },
  info: { color: 'processing', text: '提示' },
};

const statusConfig: Record<number, { color: string; text: string }> = {
  2: { color: 'default', text: '已清除' },
  3: { color: 'success', text: '已关闭' },
};

const AlertHistory: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [alerts, setAlerts] = useState<OpsAlert[]>([]);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selectedLevel, setSelectedLevel] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('2,3');
  const [keyword, setKeyword] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getOpsAlerts({
        page: current,
        pageSize,
        level: selectedLevel || undefined,
        status: selectedStatus || '2,3',
        keyword: keyword || undefined,
      });
      setAlerts(res.list);
      setTotal(res.total);
    } catch (error) {
      console.error('Failed to fetch alert history:', error);
    } finally {
      setLoading(false);
    }
  }, [current, pageSize, selectedLevel, selectedStatus, keyword]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const columns = [
    {
      title: '最后发生',
      dataIndex: 'lastTime',
      key: 'lastTime',
      width: 180,
      render: (time: string) => (
        <span>
          <Clock size={12} style={{ marginRight: 4 }} />
          {new Date(time).toLocaleString('zh-CN')}
        </span>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (level: string) => {
        const cfg = levelConfig[level] || { color: 'default', text: level };
        return <Tag color={cfg.color}>{cfg.text}</Tag>;
      },
    },
    {
      title: '告警',
      key: 'alert',
      render: (_: unknown, record: OpsAlert) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.ruleName || record.metricCode}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.alertNo} · 当前值 {record.alertValue ?? '-'} / 阈值{' '}
            {record.threshold ?? '-'}
          </div>
        </div>
      ),
    },
    {
      title: '来源',
      key: 'source',
      width: 180,
      render: (_: unknown, record: OpsAlert) => (
        <Tooltip title={record.domainCode}>
          <span style={{ fontSize: 12 }}>
            <Server size={12} /> {record.assetName || record.assetId}
          </span>
        </Tooltip>
      ),
    },
    {
      title: '处理状态',
      key: 'status',
      width: 170,
      render: (_: unknown, record: OpsAlert) => {
        const cfg = statusConfig[record.status] || {
          color: 'default',
          text: String(record.status),
        };
        return (
          <div>
            <Tag
              color={cfg.color}
              icon={record.status === 3 ? <CheckCheck size={12} /> : undefined}
            >
              {cfg.text}
            </Tag>
            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginTop: 4 }}>
              {record.status === 3
                ? `${record.ackBy || '-'} | ${record.closeTime ? new Date(record.closeTime).toLocaleString('zh-CN') : '-'}`
                : `${record.ackBy || '-'} | ${record.clearTime ? new Date(record.clearTime).toLocaleString('zh-CN') : '-'}`}
            </div>
          </div>
        );
      },
    },
  ];

  return (
    <PageContainer
      className={styles.alertCenterPage}
      header={{
        title: '告警历史记录',
        breadcrumb: {},
      }}
      extra={[
        <Button
          key="back"
          icon={<ArrowLeft size={14} />}
          onClick={() => history.push('/ops/alert')}
        >
          返回告警中心
        </Button>,
      ]}
    >
      <Card
        className={styles.historyTable}
        title={
          <span>
            已清除 / 已关闭告警 <Tag color="blue">告警记录</Tag>
          </span>
        }
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="告警号 / 设备"
              style={{ width: 220 }}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onSearch={() => {
                setCurrent(1);
                fetchData();
              }}
            />
            <Select
              value={selectedLevel}
              onChange={(value) => {
                setCurrent(1);
                setSelectedLevel(value);
              }}
              style={{ width: 110 }}
              placeholder="告警级别"
              allowClear
            >
              <Select.Option value="critical">紧急</Select.Option>
              <Select.Option value="major">重大</Select.Option>
              <Select.Option value="warning">警告</Select.Option>
              <Select.Option value="info">提示</Select.Option>
            </Select>
            <Select
              value={selectedStatus}
              onChange={(value) => {
                setCurrent(1);
                setSelectedStatus(value);
              }}
              style={{ width: 120 }}
              placeholder="处理状态"
            >
              <Select.Option value="2,3">全部</Select.Option>
              <Select.Option value="2">已清除</Select.Option>
              <Select.Option value="3">已关闭</Select.Option>
            </Select>
          </Space>
        }
      >
        <Table
          loading={loading}
          columns={columns}
          dataSource={alerts}
          rowKey="id"
          pagination={{
            current,
            pageSize,
            total,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (count) => `共 ${count} 条记录`,
            onChange: (page, size) => {
              setCurrent(page);
              setPageSize(size);
            },
          }}
        />
      </Card>
    </PageContainer>
  );
};

export default AlertHistory;
