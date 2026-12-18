import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tabs,
  Tag,
} from 'antd';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createService,
  createServiceSla,
  deleteService,
  getServiceMetrics,
  getServiceSlas,
  getServices,
  updateService,
  updateServiceSla,
  upsertServiceMetric,
  type ServiceCatalog,
  type ServiceCatalogQuery,
  type ServiceMetric,
  type ServiceMetricQuery,
  type ServiceSla,
} from '@/services/governance/systematization';

const SERVICE_TYPE_OPTIONS = [
  { label: 'API 接口', value: 'api' },
  { label: '查询服务', value: 'query' },
  { label: '文件分发', value: 'file' },
  { label: '订阅推送', value: 'subscription' },
];

const SystemServiceCatalog: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const serviceActionRef = useRef<ActionType | undefined>(undefined);
  const metricActionRef = useRef<ActionType | undefined>(undefined);

  const [serviceForm] = Form.useForm<ServiceCatalog>();
  const [serviceOpen, setServiceOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceCatalog | null>(null);

  const [slaForm] = Form.useForm<ServiceSla>();
  const [slaOpen, setSlaOpen] = useState(false);
  const [slaService, setSlaService] = useState<ServiceCatalog | null>(null);
  const [slaId, setSlaId] = useState<number | null>(null);

  const [services, setServices] = useState<ServiceCatalog[]>([]);
  const [metricServiceId, setMetricServiceId] = useState<number>();

  const [metricForm] = Form.useForm();
  const [metricOpen, setMetricOpen] = useState(false);

  const loadServices = () => {
    getServices({ page: 1, pageSize: 200 })
      .then((result) => setServices(result.list))
      .catch((error) => message.error((error as Error).message));
  };

  useEffect(() => {
    loadServices();
  }, []);

  const openCreate = () => {
    setEditing(null);
    serviceForm.resetFields();
    serviceForm.setFieldsValue({ serviceType: 'api', status: 1 });
    setServiceOpen(true);
  };

  const openEdit = (record: ServiceCatalog) => {
    setEditing(record);
    serviceForm.setFieldsValue(record);
    setServiceOpen(true);
  };

  const submitService = async () => {
    const values = await serviceForm.validateFields();
    try {
      if (editing) {
        await updateService(editing.id, values);
        message.success('服务已更新');
      } else {
        await createService(values);
        message.success('服务已创建');
      }
      setServiceOpen(false);
      serviceActionRef.current?.reload();
      loadServices();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const openSla = async (record: ServiceCatalog) => {
    setSlaService(record);
    setSlaId(null);
    slaForm.resetFields();
    slaForm.setFieldsValue({
      serviceId: record.id,
      availabilityTarget: 99.9,
      responseMs: 500,
      errorRateTarget: 1,
      throttleQps: 0,
      throttleBurst: 0,
      status: 1,
    });
    try {
      const result = await getServiceSlas({ serviceId: record.id });
      const existing = result.list[0];
      if (existing) {
        setSlaId(existing.id);
        slaForm.setFieldsValue(existing);
      }
    } catch (error) {
      message.error((error as Error).message);
    }
    setSlaOpen(true);
  };

  const submitSla = async () => {
    const values = await slaForm.validateFields();
    try {
      if (slaId) {
        await updateServiceSla(slaId, values);
        message.success('SLA 已更新');
      } else {
        await createServiceSla(values);
        message.success('SLA 已创建');
      }
      setSlaOpen(false);
      serviceActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const submitMetric = async () => {
    const values = await metricForm.validateFields();
    try {
      await upsertServiceMetric({
        ...values,
        statDate: dayjs(values.statDate as dayjs.Dayjs).format('YYYY-MM-DD'),
      });
      message.success('调用度量已登记');
      setMetricOpen(false);
      metricActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const serviceColumns: ProColumns<ServiceCatalog>[] = [
    { title: '关键字', dataIndex: 'keyword', hideInTable: true, fieldProps: { placeholder: '编码 / 名称 / 提供方' } },
    { title: '服务编码', dataIndex: 'serviceCode', width: 170, copyable: true },
    { title: '服务名称', dataIndex: 'serviceName', width: 180 },
    {
      title: '类型',
      dataIndex: 'serviceType',
      width: 110,
      render: (_, record) => SERVICE_TYPE_OPTIONS.find((item) => item.value === record.serviceType)?.label || record.serviceType,
    },
    { title: '关联资产', dataIndex: 'assetCode', width: 150 },
    { title: '提供方', dataIndex: 'provider', width: 130 },
    { title: '消费范围', dataIndex: 'consumerScope', width: 130 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '在线' }, '0': { text: '下线' } },
      render: (_, record) => (record.status === 1 ? <Tag color="green">在线</Tag> : <Tag>下线</Tag>),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 220,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="sla" type="link" size="small" onClick={() => openSla(record)}>
                SLA 配置
              </Button>,
              <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该数据服务？"
                onConfirm={async () => {
                  await deleteService(record.id);
                  message.success('已删除');
                  serviceActionRef.current?.reload();
                  loadServices();
                }}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>,
            ]
          : [],
    },
  ];

  const metricColumns: ProColumns<ServiceMetric>[] = [
    { title: '统计日期', dataIndex: 'statDate', width: 120 },
    { title: '服务', dataIndex: 'serviceName', width: 160, render: (_, record) => record.serviceName || `服务 #${record.serviceId}` },
    { title: '调用次数', dataIndex: 'callCount', width: 110 },
    { title: '成功', dataIndex: 'successCount', width: 100 },
    { title: '失败', dataIndex: 'failCount', width: 100 },
    { title: '平均延迟(ms)', dataIndex: 'avgLatencyMs', width: 120 },
    { title: 'P95(ms)', dataIndex: 'p95LatencyMs', width: 100 },
    { title: '限流拒绝', dataIndex: 'throttledCount', width: 110 },
    { title: '降级次数', dataIndex: 'degradeCount', width: 110 },
  ];

  const serviceTable = (
    <ProTable<ServiceCatalog, ServiceCatalogQuery>
      rowKey="id"
      actionRef={serviceActionRef}
      columns={serviceColumns}
      headerTitle="数据服务目录"
      search={{ labelWidth: 'auto' }}
      scroll={{ x: 1300 }}
      pagination={{ pageSize: 10, showSizeChanger: true }}
      request={async (params) => {
        try {
          const result = await getServices({
            page: params.current,
            pageSize: params.pageSize,
            keyword: params.keyword,
            serviceType: params.serviceType,
            status: params.status === undefined ? undefined : Number(params.status),
          });
          return { data: result.list, total: result.total, success: true };
        } catch (error) {
          message.error((error as Error).message);
          return { data: [], total: 0, success: false };
        }
      }}
      toolBarRender={() =>
        canWrite
          ? [
              <Button key="add" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
                新建服务
              </Button>,
            ]
          : []
      }
    />
  );

  const metricTable = (
    <Card
      size="small"
      bordered={false}
      extra={
        <Space>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="按服务筛选"
            style={{ width: 240 }}
            value={metricServiceId}
            options={services.map((item) => ({ value: item.id, label: `${item.serviceName}（${item.serviceCode}）` }))}
            onChange={(value) => {
              setMetricServiceId(value);
              metricActionRef.current?.reload();
            }}
          />
          {canWrite && (
            <Button
              type="primary"
              icon={<Plus size={16} />}
              onClick={() => {
                metricForm.resetFields();
                metricForm.setFieldsValue({ serviceId: metricServiceId, statDate: dayjs() });
                setMetricOpen(true);
              }}
            >
              登记度量
            </Button>
          )}
        </Space>
      }
    >
      <ProTable<ServiceMetric, ServiceMetricQuery>
        rowKey="id"
        actionRef={metricActionRef}
        columns={metricColumns}
        search={false}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getServiceMetrics({
              page: params.current,
              pageSize: params.pageSize,
              serviceId: metricServiceId,
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
      />
    </Card>
  );

  return (
    <PageContainer subTitle="数据服务目录、SLA、限流/降级/容灾与调用度量">
      <Tabs
        items={[
          { key: 'catalog', label: '服务目录与 SLA', children: serviceTable },
          { key: 'metric', label: '调用度量', children: metricTable },
        ]}
      />

      <Modal title={editing ? '编辑数据服务' : '新建数据服务'} open={serviceOpen} onCancel={() => setServiceOpen(false)} onOk={submitService} width={620} destroyOnHidden>
        <Form form={serviceForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="serviceCode" label="服务编码" rules={[{ required: true, message: '请输入服务编码' }]}>
            <Input placeholder="SVC_ASSET_QUERY" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="serviceName" label="服务名称" rules={[{ required: true, message: '请输入服务名称' }]}>
            <Input placeholder="资产查询服务" />
          </Form.Item>
          <Form.Item name="serviceType" label="服务类型" rules={[{ required: true }]}>
            <Select options={SERVICE_TYPE_OPTIONS} />
          </Form.Item>
          <Form.Item name="assetCode" label="关联数据资产编码"><Input placeholder="DA_SERVER_MASTER" /></Form.Item>
          <Form.Item name="assetId" label="关联数据资产 ID"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="provider" label="服务提供方" rules={[{ required: true, message: '请输入提供方' }]}>
            <Input placeholder="数据平台组" />
          </Form.Item>
          <Form.Item name="consumerScope" label="可消费范围"><Input placeholder="运维门户 / 全部部门" /></Form.Item>
          <Form.Item name="description" label="服务说明"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '在线', value: 1 }, { label: '下线', value: 0 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

      <Modal
        title={slaService ? `SLA 配置 · ${slaService.serviceName}` : 'SLA 配置'}
        open={slaOpen}
        onCancel={() => setSlaOpen(false)}
        onOk={submitSla}
        width={620}
        destroyOnHidden
      >
        <Form form={slaForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="serviceId" hidden><InputNumber /></Form.Item>
          <Form.Item name="availabilityTarget" label="可用性目标（%）"><InputNumber style={{ width: '100%' }} min={0} max={100} step={0.001} /></Form.Item>
          <Form.Item name="responseMs" label="响应时间目标（ms）"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="errorRateTarget" label="错误率目标（%）"><InputNumber style={{ width: '100%' }} min={0} max={100} step={0.001} /></Form.Item>
          <Form.Item name="supportWindow" label="服务时间窗口"><Input placeholder="7x24" /></Form.Item>
          <Form.Item name="throttleQps" label="限流 QPS（0 表示不限流）"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="throttleBurst" label="限流突刺容量"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="degradeStrategy" label="降级策略"><Input placeholder="返回缓存快照" /></Form.Item>
          <Form.Item name="degradeThreshold" label="降级触发阈值"><Input placeholder="错误率 > 5% 持续 3 分钟" /></Form.Item>
          <Form.Item name="drLevel" label="容灾等级"><Input placeholder="同城双活" /></Form.Item>
          <Form.Item name="drStrategy" label="容灾策略"><Input placeholder="双机房主备切换" /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '启用', value: 1 }, { label: '停用', value: 0 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

      <Modal title="登记调用度量" open={metricOpen} onCancel={() => setMetricOpen(false)} onOk={submitMetric} width={560} destroyOnHidden>
        <Form form={metricForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="serviceId" label="数据服务" rules={[{ required: true, message: '请选择服务' }]}>
            <Select showSearch optionFilterProp="label" options={services.map((item) => ({ value: item.id, label: `${item.serviceName}（${item.serviceCode}）` }))} />
          </Form.Item>
          <Form.Item name="statDate" label="统计日期" rules={[{ required: true, message: '请选择日期' }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="callCount" label="调用次数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="successCount" label="成功次数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="failCount" label="失败次数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="avgLatencyMs" label="平均延迟（ms）"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="p95LatencyMs" label="P95 延迟（ms）"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="throttledCount" label="限流拒绝次数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="degradeCount" label="降级次数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SystemServiceCatalog;
