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
  Tooltip,
  message,
} from 'antd';
import { AlertTriangle, Boxes, RefreshCw, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createSparePart,
  deleteSparePart,
  getDeviceFaults,
  getDeviceSnapshots,
  getSpareParts,
  updateSparePart,
  type DeviceFault,
  type DeviceSnapshot,
  type SparePart,
} from '@/services/ops/device';
import { OPS_LEVEL_LABELS, OPS_STATUS_LABELS, opsLabel } from '../labels';

const statusText: Record<string, { color: string; text: string }> = {
  open: { color: 'error', text: '待处理' },
  repairing: { color: 'processing', text: '维修中' },
  closed: { color: 'success', text: '已关闭' },
};

const levelColor: Record<string, string> = {
  critical: 'error',
  major: 'volcano',
  warning: 'warning',
  info: 'processing',
};

const usageColor = (value: number | null) => {
  if (value === null || value === undefined) return 'default';
  if (value >= 90) return 'red';
  if (value >= 75) return 'orange';
  return 'green';
};

const DevicePage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('snapshots');

  const [snapshotLoading, setSnapshotLoading] = useState(true);
  const [snapshots, setSnapshots] = useState<DeviceSnapshot[]>([]);
  const [snapshotTotal, setSnapshotTotal] = useState(0);
  const [snapshotPage, setSnapshotPage] = useState(1);
  const [snapshotPageSize, setSnapshotPageSize] = useState(10);
  const [snapshotKeyword, setSnapshotKeyword] = useState('');
  const [snapshotDomain, setSnapshotDomain] = useState('');

  const [faultLoading, setFaultLoading] = useState(true);
  const [faults, setFaults] = useState<DeviceFault[]>([]);
  const [faultTotal, setFaultTotal] = useState(0);
  const [faultPage, setFaultPage] = useState(1);
  const [faultPageSize, setFaultPageSize] = useState(10);
  const [faultKeyword, setFaultKeyword] = useState('');
  const [faultStatus, setFaultStatus] = useState('');
  const [faultLevel, setFaultLevel] = useState('');

  const [spareLoading, setSpareLoading] = useState(true);
  const [spares, setSpares] = useState<SparePart[]>([]);
  const [spareTotal, setSpareTotal] = useState(0);
  const [sparePage, setSparePage] = useState(1);
  const [spareKeyword, setSpareKeyword] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [spareModalOpen, setSpareModalOpen] = useState(false);
  const [spareSubmitting, setSpareSubmitting] = useState(false);
  const [editingSpare, setEditingSpare] = useState<SparePart | null>(null);
  const [spareForm] = Form.useForm();

  const fetchSnapshots = useCallback(async () => {
    setSnapshotLoading(true);
    try {
      const res = await getDeviceSnapshots({
        page: snapshotPage,
        pageSize: snapshotPageSize,
        keyword: snapshotKeyword || undefined,
        domain: snapshotDomain || undefined,
      });
      setSnapshots(res.list);
      setSnapshotTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setSnapshotLoading(false);
    }
  }, [snapshotPage, snapshotPageSize, snapshotKeyword, snapshotDomain]);

  const fetchFaults = useCallback(async () => {
    setFaultLoading(true);
    try {
      const res = await getDeviceFaults({
        page: faultPage,
        pageSize: faultPageSize,
        keyword: faultKeyword || undefined,
        status: faultStatus || undefined,
        level: faultLevel || undefined,
      });
      setFaults(res.list);
      setFaultTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setFaultLoading(false);
    }
  }, [faultPage, faultPageSize, faultKeyword, faultStatus, faultLevel]);

  useEffect(() => {
    fetchSnapshots();
  }, [fetchSnapshots]);

  useEffect(() => {
    fetchFaults();
  }, [fetchFaults]);

  const fetchSpares = useCallback(async () => {
    setSpareLoading(true);
    try {
      const res = await getSpareParts({
        page: sparePage,
        pageSize: 10,
        keyword: spareKeyword || undefined,
        lowStock: lowStockOnly ? '1' : undefined,
      });
      setSpares(res.list);
      setSpareTotal(res.total);
      setLowStockCount(res.lowStockCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setSpareLoading(false);
    }
  }, [sparePage, spareKeyword, lowStockOnly]);

  useEffect(() => {
    fetchSpares();
  }, [fetchSpares]);

  const openSpareModal = (record?: SparePart) => {
    setEditingSpare(record || null);
    spareForm.setFieldsValue(
      record
        ? {
            spareNo: record.spareNo,
            spareName: record.spareName,
            model: record.model,
            vendor: record.vendor,
            quantity: record.quantity,
            unit: record.unit,
            minQuantity: record.minQuantity,
            location: record.location,
            remark: record.remark,
          }
        : { unit: 'pcs', quantity: 0, minQuantity: 0 },
    );
    setSpareModalOpen(true);
  };

  const submitSpare = async () => {
    const values = await spareForm.validateFields();
    setSpareSubmitting(true);
    try {
      if (editingSpare) await updateSparePart(editingSpare.id, values);
      else await createSparePart(values);
      message.success(editingSpare ? '备件已更新' : '备件已登记');
      setSpareModalOpen(false);
      spareForm.resetFields();
      fetchSpares();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setSpareSubmitting(false);
    }
  };

  const removeSpare = async (record: SparePart) => {
    await deleteSparePart(record.id);
    message.success(`备件 ${record.spareNo} 已删除`);
    fetchSpares();
  };

  const snapshotColumns = [
    {
      title: '设备',
      key: 'asset',
      render: (_: unknown, record: DeviceSnapshot) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            <Server size={14} /> {record.assetName || record.assetId}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.vendor || '-'} {record.model || ''}
          </div>
        </div>
      ),
    },
    {
      title: '位置',
      key: 'location',
      width: 180,
      render: (_: unknown, record: DeviceSnapshot) => (
        <Space size={4} wrap>
          {record.domainCode && <Tag>{record.domainCode}</Tag>}
          {record.datacenterCode && <Tag>{record.datacenterCode}</Tag>}
          {record.cabinetCode && <Tag>{record.cabinetCode}</Tag>}
        </Space>
      ),
    },
    {
      title: 'CPU / 内存 / 磁盘',
      key: 'usage',
      width: 190,
      render: (_: unknown, record: DeviceSnapshot) => (
        <Space size={4}>
          <Tooltip title="CPU 使用率">
            <Tag color={usageColor(record.cpuUsage)}>
              CPU {record.cpuUsage ?? '-'}%
            </Tag>
          </Tooltip>
          <Tooltip title="内存使用率">
            <Tag color={usageColor(record.memoryUsage)}>
              内存 {record.memoryUsage ?? '-'}%
            </Tag>
          </Tooltip>
          <Tooltip title="磁盘使用率">
            <Tag color={usageColor(record.diskUsage)}>
              磁盘 {record.diskUsage ?? '-'}%
            </Tag>
          </Tooltip>
        </Space>
      ),
    },
    {
      title: '电源 / 风扇',
      key: 'hardware',
      width: 150,
      render: (_: unknown, record: DeviceSnapshot) => (
        <Space size={4}>
          <Tag color={record.powerSupply === 'normal' ? 'green' : 'red'}>
            电源 {opsLabel(record.powerSupply, OPS_STATUS_LABELS)}
          </Tag>
          <Tag color={record.fanStatus === 'normal' ? 'green' : 'red'}>
            风扇 {opsLabel(record.fanStatus, OPS_STATUS_LABELS)}
          </Tag>
        </Space>
      ),
    },
    {
      title: '温度',
      dataIndex: 'temperature',
      key: 'temperature',
      width: 80,
      render: (value: number | null) => (value === null ? '-' : `${value}℃`),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: (time: string) =>
        time ? new Date(time).toLocaleString('zh-CN') : '-',
    },
  ];

  const faultColumns = [
    {
      title: '故障单',
      key: 'fault',
      render: (_: unknown, record: DeviceFault) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.faultNo}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.faultType}
          </div>
        </div>
      ),
    },
    {
      title: '设备',
      key: 'asset',
      width: 180,
      render: (_: unknown, record: DeviceFault) => (
        <span>
          {record.assetName || record.assetId}
          {record.domainCode && (
            <Tag style={{ marginLeft: 8 }}>{record.domainCode}</Tag>
          )}
        </span>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 80,
      render: (level: string) => (
        <Tag color={levelColor[level]}>{opsLabel(level, OPS_LEVEL_LABELS)}</Tag>
      ),
    },
    {
      title: '故障描述',
      dataIndex: 'description',
      key: 'description',
      ellipsis: true,
    },
    {
      title: '发现时间',
      dataIndex: 'discoverTime',
      key: 'discoverTime',
      width: 180,
      render: (time: string) =>
        time ? new Date(time).toLocaleString('zh-CN') : '-',
    },
    {
      title: '维修',
      key: 'repair',
      width: 170,
      render: (_: unknown, record: DeviceFault) => (
        <div style={{ fontSize: 12 }}>
          <div>{record.repairOperator || '-'}</div>
          <div style={{ color: 'rgba(0,0,0,0.45)' }}>
            {record.repairTime
              ? new Date(record.repairTime).toLocaleString('zh-CN')
              : '未完成'}
          </div>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: string) => {
        const config = statusText[status] || { color: 'default', text: status };
        return <Tag color={config.color}>{config.text}</Tag>;
      },
    },
  ];

  const spareColumns = [
    {
      title: '备件',
      key: 'spare',
      render: (_: unknown, record: SparePart) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.spareName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.spareNo} {record.model ? `· ${record.model}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '库存',
      key: 'quantity',
      width: 150,
      render: (_: unknown, record: SparePart) => (
        <Tag color={record.lowStock ? 'red' : 'green'}>
          {record.quantity} {record.unit}（安全库存 {record.minQuantity}）
        </Tag>
      ),
    },
    {
      title: '库位',
      dataIndex: 'location',
      key: 'location',
      width: 130,
      render: (value: string | null) => value || '-',
    },
    {
      title: '供应商',
      dataIndex: 'vendor',
      key: 'vendor',
      width: 150,
      render: (value: string | null) => value || '-',
    },
    {
      title: '更新时间',
      dataIndex: 'updateTime',
      key: 'updateTime',
      width: 180,
      render: (time: string) =>
        time ? new Date(time).toLocaleString('zh-CN') : '-',
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_: unknown, record: SparePart) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => openSpareModal(record)}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            danger
            disabled={!access.canOpsWrite}
            onClick={() => removeSpare(record)}
          >
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '设备运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">设备快照</Tag>
            <Tag color="blue">设备故障</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            if (activeTab === 'snapshots') fetchSnapshots();
            else if (activeTab === 'spares') fetchSpares();
            else fetchFaults();
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'snapshots',
            label: (
              <span>
                <Server size={14} /> 设备快照
              </span>
            ),
            children: (
              <Card>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search
                    allowClear
                    placeholder="设备名称 / 资产 ID"
                    style={{ width: 240 }}
                    value={snapshotKeyword}
                    onChange={(event) => setSnapshotKeyword(event.target.value)}
                    onSearch={() => {
                      setSnapshotPage(1);
                      fetchSnapshots();
                    }}
                  />
                  <Select
                    allowClear
                    style={{ width: 140 }}
                    placeholder="所属域"
                    value={snapshotDomain || undefined}
                    onChange={(value) => {
                      setSnapshotPage(1);
                      setSnapshotDomain(value || '');
                    }}
                  >
                    <Select.Option value="device">设备</Select.Option>
                    <Select.Option value="compute">算力</Select.Option>
                    <Select.Option value="storage">存储</Select.Option>
                    <Select.Option value="network">网络</Select.Option>
                    <Select.Option value="security">安全</Select.Option>
                  </Select>
                </Space>
                <Table
                  loading={snapshotLoading}
                  columns={snapshotColumns}
                  dataSource={snapshots}
                  rowKey="assetId"
                  pagination={{
                    current: snapshotPage,
                    pageSize: snapshotPageSize,
                    total: snapshotTotal,
                    showSizeChanger: true,
                    showTotal: (count) => `共 ${count} 台`,
                    onChange: (page, size) => {
                      setSnapshotPage(page);
                      setSnapshotPageSize(size);
                    },
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'faults',
            label: (
              <span>
                <AlertTriangle size={14} /> 故障台账
              </span>
            ),
            children: (
              <Card>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search
                    allowClear
                    placeholder="故障单号 / 设备 / 描述"
                    style={{ width: 240 }}
                    value={faultKeyword}
                    onChange={(event) => setFaultKeyword(event.target.value)}
                    onSearch={() => {
                      setFaultPage(1);
                      fetchFaults();
                    }}
                  />
                  <Select
                    allowClear
                    style={{ width: 130 }}
                    placeholder="处理状态"
                    value={faultStatus || undefined}
                    onChange={(value) => {
                      setFaultPage(1);
                      setFaultStatus(value || '');
                    }}
                  >
                    <Select.Option value="open">待处理</Select.Option>
                    <Select.Option value="repairing">维修中</Select.Option>
                    <Select.Option value="closed">已关闭</Select.Option>
                  </Select>
                  <Select
                    allowClear
                    style={{ width: 120 }}
                    placeholder="故障级别"
                    value={faultLevel || undefined}
                    onChange={(value) => {
                      setFaultPage(1);
                      setFaultLevel(value || '');
                    }}
                  >
                    <Select.Option value="critical">紧急</Select.Option>
                    <Select.Option value="major">重大</Select.Option>
                    <Select.Option value="warning">警告</Select.Option>
                    <Select.Option value="info">提示</Select.Option>
                  </Select>
                </Space>
                <Table
                  loading={faultLoading}
                  columns={faultColumns}
                  dataSource={faults}
                  rowKey="id"
                  pagination={{
                    current: faultPage,
                    pageSize: faultPageSize,
                    total: faultTotal,
                    showSizeChanger: true,
                    showTotal: (count) => `共 ${count} 条`,
                    onChange: (page, size) => {
                      setFaultPage(page);
                      setFaultPageSize(size);
                    },
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'spares',
            label: (
              <span>
                <Boxes size={14} /> 备件台账
                {lowStockCount > 0 ? `（${lowStockCount} 低库存）` : ''}
              </span>
            ),
            children: (
              <Card>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search
                    allowClear
                    placeholder="备件编码 / 名称 / 型号"
                    style={{ width: 240 }}
                    value={spareKeyword}
                    onChange={(event) => setSpareKeyword(event.target.value)}
                    onSearch={() => {
                      setSparePage(1);
                      fetchSpares();
                    }}
                  />
                  <Select
                    allowClear
                    style={{ width: 140 }}
                    placeholder="库存筛选"
                    value={lowStockOnly ? 'low' : undefined}
                    onChange={(value) => {
                      setSparePage(1);
                      setLowStockOnly(value === 'low');
                    }}
                  >
                    <Select.Option value="low">仅低库存</Select.Option>
                  </Select>
                  <Button
                    type="primary"
                    disabled={!access.canOpsWrite}
                    onClick={() => openSpareModal()}
                  >
                    新增备件
                  </Button>
                </Space>
                <Table
                  loading={spareLoading}
                  columns={spareColumns}
                  dataSource={spares}
                  rowKey="id"
                  pagination={{
                    current: sparePage,
                    pageSize: 10,
                    total: spareTotal,
                    showTotal: (count) => `共 ${count} 种备件`,
                    onChange: setSparePage,
                  }}
                />
              </Card>
            ),
          },
        ]}
      />
      <Modal
        title={editingSpare ? '编辑备件' : '新增备件'}
        open={spareModalOpen}
        confirmLoading={spareSubmitting}
        onOk={submitSpare}
        onCancel={() => setSpareModalOpen(false)}
        destroyOnClose
      >
        <Form form={spareForm} layout="vertical">
          <Form.Item name="spareNo" label="备件编码" rules={[{ required: true, message: '请输入备件编码' }]}>
            <Input disabled={!!editingSpare} placeholder="例如 SP-PSU-750" />
          </Form.Item>
          <Form.Item name="spareName" label="备件名称" rules={[{ required: true, message: '请输入备件名称' }]}>
            <Input placeholder="例如 750W 电源模块" />
          </Form.Item>
          <Form.Item name="model" label="适用型号">
            <Input />
          </Form.Item>
          <Form.Item name="vendor" label="供应商">
            <Input />
          </Form.Item>
          <Form.Item name="quantity" label="库存数量">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="minQuantity" label="安全库存">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="unit" label="单位">
            <Input />
          </Form.Item>
          <Form.Item name="location" label="库位">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default DevicePage;
