import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { HardDrive, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createDiskEvent,
  getDiskEvents,
  getStorageDisks,
  getStorageIo,
  getStoragePools,
  updateDiskEvent,
  type StorageDisk,
  type StorageDiskEvent,
  type StorageIo,
  type StoragePool,
} from '@/services/ops/storage';
import { OPS_STATUS_LABELS, opsLabel } from '../labels';

const rateColor = (value: number | null) => {
  if (value === null || value === undefined) return 'default';
  if (value >= 90) return 'red';
  if (value >= 75) return 'orange';
  return 'green';
};

const healthColor: Record<string, string> = {
  ok: 'green',
  warning: 'orange',
  failed: 'red',
};

const formatTime = (time: string | null) =>
  time ? new Date(time).toLocaleString('zh-CN') : '-';

const EVENT_TYPE_LABEL: Record<string, string> = {
  bad_disk: '坏盘',
  rebuild_start: '重构开始',
  rebuild_done: '重构完成',
  predict_fail: '故障预测',
};

const StoragePage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('pools');
  const [keyword, setKeyword] = useState('');

  const [poolLoading, setPoolLoading] = useState(true);
  const [pools, setPools] = useState<StoragePool[]>([]);
  const [poolTotal, setPoolTotal] = useState(0);
  const [poolPage, setPoolPage] = useState(1);

  const [diskLoading, setDiskLoading] = useState(true);
  const [disks, setDisks] = useState<StorageDisk[]>([]);
  const [diskTotal, setDiskTotal] = useState(0);
  const [diskPage, setDiskPage] = useState(1);
  const [diskHealth, setDiskHealth] = useState('');
  const [failedCount, setFailedCount] = useState(0);

  const [ioLoading, setIoLoading] = useState(true);
  const [ioList, setIoList] = useState<StorageIo[]>([]);
  const [ioTotal, setIoTotal] = useState(0);
  const [ioPage, setIoPage] = useState(1);

  const [eventLoading, setEventLoading] = useState(true);
  const [events, setEvents] = useState<StorageDiskEvent[]>([]);
  const [eventTotal, setEventTotal] = useState(0);
  const [eventPage, setEventPage] = useState(1);
  const [eventSummary, setEventSummary] = useState({
    openCount: 0,
    badDiskCount: 0,
    rebuildCount: 0,
  });
  const [eventStatus, setEventStatus] = useState('');
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [eventSubmitting, setEventSubmitting] = useState(false);
  const [eventForm] = Form.useForm();

  const pageSize = 10;

  const fetchPools = useCallback(async () => {
    setPoolLoading(true);
    try {
      const res = await getStoragePools({
        page: poolPage,
        pageSize,
        keyword: keyword || undefined,
      });
      setPools(res.list);
      setPoolTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setPoolLoading(false);
    }
  }, [poolPage, keyword]);

  const fetchDisks = useCallback(async () => {
    setDiskLoading(true);
    try {
      const res = await getStorageDisks({
        page: diskPage,
        pageSize,
        healthStatus: diskHealth || undefined,
        keyword: keyword || undefined,
      });
      setDisks(res.list);
      setDiskTotal(res.total);
      setFailedCount(res.failedCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setDiskLoading(false);
    }
  }, [diskPage, diskHealth, keyword]);

  const fetchIo = useCallback(async () => {
    setIoLoading(true);
    try {
      const res = await getStorageIo({
        page: ioPage,
        pageSize,
        keyword: keyword || undefined,
      });
      setIoList(res.list);
      setIoTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setIoLoading(false);
    }
  }, [ioPage, keyword]);

  useEffect(() => {
    fetchPools();
  }, [fetchPools]);

  useEffect(() => {
    fetchDisks();
  }, [fetchDisks]);

  useEffect(() => {
    fetchIo();
  }, [fetchIo]);

  const fetchEvents = useCallback(async () => {
    setEventLoading(true);
    try {
      const res = await getDiskEvents({
        page: eventPage,
        pageSize,
        status: eventStatus || undefined,
        keyword: keyword || undefined,
      });
      setEvents(res.list);
      setEventTotal(res.total);
      setEventSummary(res.summary);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setEventLoading(false);
    }
  }, [eventPage, eventStatus, keyword]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const submitEvent = async () => {
    const values = await eventForm.validateFields();
    setEventSubmitting(true);
    try {
      await createDiskEvent(values);
      message.success('坏盘/重构事件已登记');
      setEventModalOpen(false);
      eventForm.resetFields();
      setEventPage(1);
      fetchEvents();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setEventSubmitting(false);
    }
  };

  const closeEvent = async (record: StorageDiskEvent) => {
    await updateDiskEvent(record.id, { status: 'closed', progress: 100 });
    message.success(`事件 ${record.eventNo} 已关闭`);
    fetchEvents();
  };

  const poolColumns = [
    {
      title: '存储池',
      key: 'pool',
      render: (_: unknown, record: StoragePool) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.poolName || record.poolId}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '容量 (GB)',
      key: 'capacity',
      width: 200,
      render: (_: unknown, record: StoragePool) => (
        <span>
          {record.usedGb ?? '-'} / {record.totalGb ?? '-'}
        </span>
      ),
    },
    {
      title: '使用率',
      dataIndex: 'usedRate',
      key: 'usedRate',
      width: 110,
      render: (value: number | null) => (
        <Tag color={rateColor(value)}>{value === null ? '-' : `${value}%`}</Tag>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: string | null) => (
        <Tag>{opsLabel(status, OPS_STATUS_LABELS)}</Tag>
      ),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
  ];

  const diskColumns = [
    {
      title: '磁盘',
      key: 'disk',
      render: (_: unknown, record: StorageDisk) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.slot || record.serialNumber}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'diskType',
      key: 'diskType',
      width: 110,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_STATUS_LABELS)}</Tag>
      ),
    },
    {
      title: '容量 (GB)',
      dataIndex: 'capacityGb',
      key: 'capacityGb',
      width: 110,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '健康',
      dataIndex: 'healthStatus',
      key: 'healthStatus',
      width: 100,
      render: (value: string | null) => (
        <Tag color={healthColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '序列号',
      dataIndex: 'serialNumber',
      key: 'serialNumber',
      width: 180,
      render: (value: string | null) => value || '-',
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
  ];

  const ioColumns = [
    {
      title: '设备 / 磁盘',
      key: 'asset',
      render: (_: unknown, record: StorageIo) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.assetName || record.assetId}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.diskKey || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '读 IOPS',
      dataIndex: 'readIops',
      key: 'readIops',
      width: 100,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '写 IOPS',
      dataIndex: 'writeIops',
      key: 'writeIops',
      width: 100,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '读/写 (MB/s)',
      key: 'mbps',
      width: 150,
      render: (_: unknown, record: StorageIo) => (
        <span>
          {record.readMbps ?? '-'} / {record.writeMbps ?? '-'}
        </span>
      ),
    },
    {
      title: '时延 (ms)',
      dataIndex: 'latencyMs',
      key: 'latencyMs',
      width: 100,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
  ];

  const eventColumns = [
    {
      title: '事件 / 设备',
      key: 'event',
      render: (_: unknown, record: StorageDiskEvent) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.eventNo}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
            {record.slot ? ` / ${record.slot}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'eventType',
      key: 'eventType',
      width: 110,
      render: (value: string) => (
        <Tag color={value === 'bad_disk' ? 'red' : value === 'rebuild_done' ? 'green' : 'orange'}>
          {EVENT_TYPE_LABEL[value] || value}
        </Tag>
      ),
    },
    {
      title: '进度',
      dataIndex: 'progress',
      key: 'progress',
      width: 90,
      render: (value: number | null) => (value === null ? '-' : `${value}%`),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string) => (
        <Tag color={value === 'open' ? 'orange' : 'green'}>
          {value === 'open' ? '处理中' : '已关闭'}
        </Tag>
      ),
    },
    {
      title: '发生时间',
      dataIndex: 'eventTime',
      key: 'eventTime',
      width: 180,
      render: formatTime,
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      render: (_: unknown, record: StorageDiskEvent) =>
        record.status === 'open' ? (
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => closeEvent(record)}
          >
            关闭
          </Button>
        ) : (
          '-'
        ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '存储运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">存储池</Tag>
            <Tag color="blue">存储磁盘</Tag>
            <Tag color="blue">读写性能</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            if (activeTab === 'pools') fetchPools();
            else if (activeTab === 'disks') fetchDisks();
            else if (activeTab === 'events') fetchEvents();
            else fetchIo();
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Input.Search
          allowClear
          placeholder="存储池 / 磁盘槽位 / 资产 ID"
          style={{ width: 280, marginBottom: 16 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => {
            setPoolPage(1);
            setDiskPage(1);
            setIoPage(1);
          }}
        />
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'pools',
              label: (
                <span>
                  <HardDrive size={14} /> 存储池
                </span>
              ),
              children: (
                <Table
                  loading={poolLoading}
                  columns={poolColumns}
                  dataSource={pools}
                  rowKey="id"
                  pagination={{
                    current: poolPage,
                    pageSize,
                    total: poolTotal,
                    showTotal: (count) => `共 ${count} 个池`,
                    onChange: setPoolPage,
                  }}
                />
              ),
            },
            {
              key: 'disks',
              label: `磁盘${failedCount > 0 ? `（${failedCount} 故障）` : ''}`,
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="健康状态"
                      value={diskHealth || undefined}
                      onChange={(value) => {
                        setDiskPage(1);
                        setDiskHealth(value || '');
                      }}
                    >
                      <Select.Option value="ok">正常</Select.Option>
                      <Select.Option value="warning">告警</Select.Option>
                      <Select.Option value="failed">故障</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={diskLoading}
                    columns={diskColumns}
                    dataSource={disks}
                    rowKey="id"
                    pagination={{
                      current: diskPage,
                      pageSize,
                      total: diskTotal,
                      showTotal: (count) => `共 ${count} 块盘`,
                      onChange: setDiskPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'io',
              label: '磁盘 IO',
              children: (
                <Table
                  loading={ioLoading}
                  columns={ioColumns}
                  dataSource={ioList}
                  rowKey="id"
                  pagination={{
                    current: ioPage,
                    pageSize,
                    total: ioTotal,
                    showTotal: (count) => `共 ${count} 条`,
                    onChange: setIoPage,
                  }}
                />
              ),
            },
            {
              key: 'events',
              label: `坏盘/重构${eventSummary.openCount > 0 ? `（${eventSummary.openCount}）` : ''}`,
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="处理状态"
                      value={eventStatus || undefined}
                      onChange={(value) => {
                        setEventPage(1);
                        setEventStatus(value || '');
                      }}
                    >
                      <Select.Option value="open">处理中</Select.Option>
                      <Select.Option value="closed">已关闭</Select.Option>
                    </Select>
                    <Tag color="red">坏盘 {eventSummary.badDiskCount}</Tag>
                    <Tag color="orange">重构中 {eventSummary.rebuildCount}</Tag>
                    <Button
                      type="primary"
                      disabled={!access.canOpsWrite}
                      onClick={() => setEventModalOpen(true)}
                    >
                      登记事件
                    </Button>
                  </Space>
                  <Table
                    loading={eventLoading}
                    columns={eventColumns}
                    dataSource={events}
                    rowKey="id"
                    pagination={{
                      current: eventPage,
                      pageSize,
                      total: eventTotal,
                      showTotal: (count) => `共 ${count} 条`,
                      onChange: setEventPage,
                    }}
                  />
                </>
              ),
            },
          ]}
        />
        <Modal
          title="登记坏盘/重构事件"
          open={eventModalOpen}
          confirmLoading={eventSubmitting}
          onOk={submitEvent}
          onCancel={() => setEventModalOpen(false)}
          destroyOnClose
        >
          <Form form={eventForm} layout="vertical" initialValues={{ eventType: 'bad_disk', severity: 'warning' }}>
            <Form.Item name="assetId" label="存储资产 ID" rules={[{ required: true, message: '请输入资产 ID' }]}>
              <Input placeholder="例如 stor-asset-01" />
            </Form.Item>
            <Form.Item name="eventType" label="事件类型" rules={[{ required: true }]}>
              <Select>
                {Object.entries(EVENT_TYPE_LABEL).map(([value, label]) => (
                  <Select.Option key={value} value={value}>
                    {label}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="slot" label="槽位">
              <Input placeholder="例如 0:1" />
            </Form.Item>
            <Form.Item name="severity" label="级别">
              <Select>
                <Select.Option value="info">info</Select.Option>
                <Select.Option value="warning">warning</Select.Option>
                <Select.Option value="major">major</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item name="progress" label="重构进度（%）">
              <InputNumber min={0} max={100} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="description" label="描述">
              <Input.TextArea rows={2} placeholder="SMART 预测故障 / 阵列重构中" />
            </Form.Item>
          </Form>
        </Modal>
      </Card>
    </PageContainer>
  );
};

export default StoragePage;
