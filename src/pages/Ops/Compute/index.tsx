import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { ClipboardList, Cpu, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createComputeQuotaRequest,
  deleteComputeQuota,
  getComputeNodes,
  getComputeOverview,
  getComputeQuotaRequests,
  getComputeQuotas,
  getComputeVms,
  reviewComputeQuotaRequest,
  saveComputeQuota,
  updateComputeQuota,
  type ComputeNode,
  type ComputeOverview,
  type ComputeQuota,
  type ComputeQuotaRequest,
  type ComputeVm,
} from '@/services/ops/compute';
import { OPS_STATUS_LABELS, OPS_TYPE_LABELS, opsLabel } from '../labels';

const usageColor = (value: number | null) => {
  if (value === null || value === undefined) return 'default';
  if (value >= 90) return 'red';
  if (value >= 75) return 'orange';
  return 'green';
};

const statusColor: Record<string, string> = {
  running: 'green',
  on: 'green',
  stopped: 'default',
  off: 'default',
  error: 'red',
};

const formatTime = (time: string | null) =>
  time ? new Date(time).toLocaleString('zh-CN') : '-';

const ComputePage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('nodes');
  const [keyword, setKeyword] = useState('');
  const pageSize = 10;

  const [nodeLoading, setNodeLoading] = useState(true);
  const [nodes, setNodes] = useState<ComputeNode[]>([]);
  const [nodeTotal, setNodeTotal] = useState(0);
  const [nodePage, setNodePage] = useState(1);
  const [nodeType, setNodeType] = useState('');
  const [overProvisionCount, setOverProvisionCount] = useState(0);

  const [vmLoading, setVmLoading] = useState(true);
  const [vms, setVms] = useState<ComputeVm[]>([]);
  const [vmTotal, setVmTotal] = useState(0);
  const [vmPage, setVmPage] = useState(1);
  const [vmType, setVmType] = useState('');

  const [quotaLoading, setQuotaLoading] = useState(true);
  const [quotas, setQuotas] = useState<ComputeQuota[]>([]);
  const [quotaTotal, setQuotaTotal] = useState(0);
  const [quotaPage, setQuotaPage] = useState(1);
  const [overview, setOverview] = useState<ComputeOverview | null>(null);
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [quotaSubmitting, setQuotaSubmitting] = useState(false);
  const [editingQuota, setEditingQuota] = useState<ComputeQuota | null>(null);
  const [quotaForm] = Form.useForm();

  const [reqLoading, setReqLoading] = useState(true);
  const [requests, setRequests] = useState<ComputeQuotaRequest[]>([]);
  const [reqTotal, setReqTotal] = useState(0);
  const [reqPage, setReqPage] = useState(1);
  const [reqStatus, setReqStatus] = useState('');
  const [reqSummary, setReqSummary] = useState({
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
  });
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqForm] = Form.useForm();
  const [reviewTarget, setReviewTarget] = useState<ComputeQuotaRequest | null>(null);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewForm] = Form.useForm();

  const fetchNodes = useCallback(async () => {
    setNodeLoading(true);
    try {
      const res = await getComputeNodes({
        page: nodePage,
        pageSize,
        nodeType: nodeType || undefined,
        keyword: keyword || undefined,
      });
      setNodes(res.list);
      setNodeTotal(res.total);
      setOverProvisionCount(res.overProvisionCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setNodeLoading(false);
    }
  }, [nodePage, nodeType, keyword]);

  const fetchVms = useCallback(async () => {
    setVmLoading(true);
    try {
      const res = await getComputeVms({
        page: vmPage,
        pageSize,
        vmType: vmType || undefined,
        keyword: keyword || undefined,
      });
      setVms(res.list);
      setVmTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setVmLoading(false);
    }
  }, [vmPage, vmType, keyword]);

  const fetchQuotas = useCallback(async () => {
    setQuotaLoading(true);
    try {
      const res = await getComputeQuotas({ page: quotaPage, pageSize });
      setQuotas(res.list);
      setQuotaTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setQuotaLoading(false);
    }
  }, [quotaPage]);

  useEffect(() => {
    fetchNodes();
  }, [fetchNodes]);

  useEffect(() => {
    fetchVms();
  }, [fetchVms]);

  useEffect(() => {
    fetchQuotas();
  }, [fetchQuotas]);

  const fetchOverview = useCallback(async () => {
    const res = await getComputeOverview();
    setOverview(res);
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const fetchRequests = useCallback(async () => {
    setReqLoading(true);
    try {
      const res = await getComputeQuotaRequests({
        page: reqPage,
        pageSize,
        status: reqStatus || undefined,
        keyword: keyword || undefined,
      });
      setRequests(res.list);
      setReqTotal(res.total);
      setReqSummary(res.summary);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setReqLoading(false);
    }
  }, [reqPage, reqStatus, keyword]);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  const openReqModal = () => {
    reqForm.setFieldsValue({ unit: 'core' });
    setReqModalOpen(true);
  };

  const submitRequest = async () => {
    const values = await reqForm.validateFields();
    setReqSubmitting(true);
    try {
      await createComputeQuotaRequest(values);
      message.success('配额申请已提交');
      setReqModalOpen(false);
      reqForm.resetFields();
      fetchRequests();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setReqSubmitting(false);
    }
  };

  const openReviewModal = (record: ComputeQuotaRequest) => {
    setReviewTarget(record);
    reviewForm.resetFields();
    setReviewModalOpen(true);
  };

  const submitReview = async (action: 'approve' | 'reject') => {
    if (!reviewTarget) return;
    const values = await reviewForm.validateFields();
    setReviewSubmitting(true);
    try {
      await reviewComputeQuotaRequest(reviewTarget.id, {
        action,
        comment: values.comment,
      });
      message.success(action === 'approve' ? '申请已通过，配额已生效' : '申请已驳回');
      setReviewModalOpen(false);
      reviewForm.resetFields();
      fetchRequests();
      fetchQuotas();
      fetchOverview();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const openQuotaModal = (record?: ComputeQuota) => {
    setEditingQuota(record || null);
    quotaForm.setFieldsValue(
      record
        ? {
            assetId: record.assetId,
            quotaCode: record.quotaCode,
            quotaValue: record.quotaValue,
            usedValue: record.usedValue,
            unit: record.unit,
          }
        : { unit: 'core' },
    );
    setQuotaModalOpen(true);
  };

  const submitQuota = async () => {
    const values = await quotaForm.validateFields();
    setQuotaSubmitting(true);
    try {
      if (editingQuota) {
        await updateComputeQuota(editingQuota.id, {
          quotaValue: values.quotaValue,
          usedValue: values.usedValue,
          unit: values.unit,
        });
      } else {
        await saveComputeQuota(values);
      }
      message.success(editingQuota ? '配额已更新' : '配额已登记');
      setQuotaModalOpen(false);
      quotaForm.resetFields();
      fetchQuotas();
      fetchOverview();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setQuotaSubmitting(false);
    }
  };

  const removeQuota = async (record: ComputeQuota) => {
    await deleteComputeQuota(record.id);
    message.success(`配额 ${record.quotaCode} 已删除`);
    fetchQuotas();
    fetchOverview();
  };

  const nodeColumns = [
    {
      title: '算力节点',
      key: 'node',
      render: (_: unknown, record: ComputeNode) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.assetName || record.assetId}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {opsLabel(record.nodeType, OPS_TYPE_LABELS)} · {record.cpuCores ?? '-'} vCPU
          </div>
        </div>
      ),
    },
    {
      title: 'CPU / 内存 / 磁盘',
      key: 'usage',
      width: 230,
      render: (_: unknown, record: ComputeNode) => (
        <Space size={4} wrap>
          <Tag color={usageColor(record.cpuUsage)}>
            CPU {record.cpuUsage ?? '-'}%
          </Tag>
          <Tag color={usageColor(record.memoryUsage)}>
            内存 {record.memoryUsage ?? '-'}%
          </Tag>
          <Tag color={usageColor(record.diskUsage)}>
            磁盘 {record.diskUsage ?? '-'}%
          </Tag>
        </Space>
      ),
    },
    {
      title: 'GPU',
      dataIndex: 'gpuCount',
      key: 'gpuCount',
      width: 80,
      render: (value: number | null) => value ?? 0,
    },
    {
      title: '超配',
      key: 'overProvision',
      width: 130,
      render: (_: unknown, record: ComputeNode) =>
        record.overProvision ? (
          <Tag color="red">
            超配 {record.overProvision.ratio}x（{record.overProvision.vmCpuTotal}/
            {record.overProvision.physicalCores}）
          </Tag>
        ) : (
          <Tag color="green">正常</Tag>
        ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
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

  const vmColumns = [
    {
      title: '虚机 / 容器',
      key: 'vm',
      render: (_: unknown, record: ComputeVm) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.vmName || record.vmUuid}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.hostAssetName || record.hostAssetId || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'vmType',
      key: 'vmType',
      width: 100,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '规格',
      key: 'spec',
      width: 160,
      render: (_: unknown, record: ComputeVm) => (
        <span>
          {record.cpuCores ?? '-'} vCPU / {record.memoryGb ?? '-'} GB
        </span>
      ),
    },
    {
      title: 'CPU 使用率',
      dataIndex: 'cpuUsage',
      key: 'cpuUsage',
      width: 140,
      render: (value: number | null) => (
        <Progress
          percent={value ?? 0}
          size="small"
          strokeColor={
            (value ?? 0) >= 90 ? '#ff4d4f' : (value ?? 0) >= 75 ? '#fa8c16' : '#52c41a'
          }
        />
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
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

  const quotaColumns = [
    {
      title: '配额',
      key: 'quota',
      render: (_: unknown, record: ComputeQuota) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.quotaCode}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '配额 / 已用',
      key: 'value',
      width: 180,
      render: (_: unknown, record: ComputeQuota) => (
        <span>
          {record.usedValue ?? '-'} / {record.quotaValue ?? '-'} {record.unit || ''}
        </span>
      ),
    },
    {
      title: '使用率',
      dataIndex: 'usageRate',
      key: 'usageRate',
      width: 160,
      render: (value: number | null) => (
        <Progress
          percent={value ?? 0}
          size="small"
          strokeColor={
            (value ?? 0) >= 90 ? '#ff4d4f' : (value ?? 0) >= 75 ? '#fa8c16' : '#52c41a'
          }
        />
      ),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_: unknown, record: ComputeQuota) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => openQuotaModal(record)}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            danger
            disabled={!access.canOpsWrite}
            onClick={() => removeQuota(record)}
          >
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const reqColumns = [
    {
      title: '申请单',
      key: 'request',
      render: (_: unknown, record: ComputeQuotaRequest) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.requestNo}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId} · {record.quotaCode}
          </div>
        </div>
      ),
    },
    {
      title: '当前 → 申请值',
      key: 'value',
      width: 180,
      render: (_: unknown, record: ComputeQuotaRequest) => (
        <span>
          {record.currentValue ?? '-'} → {record.requestedValue ?? '-'}{' '}
          {record.unit || ''}
        </span>
      ),
    },
    {
      title: '申请人',
      dataIndex: 'applicant',
      key: 'applicant',
      width: 110,
      render: (value: string | null) => value || '-',
    },
    {
      title: '申请原因',
      dataIndex: 'reason',
      key: 'reason',
      ellipsis: true,
      render: (value: string | null) => value || '-',
    },
    {
      title: '申请时间',
      dataIndex: 'applyTime',
      key: 'applyTime',
      width: 170,
      render: formatTime,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => (
        <Tag
          color={
            value === 'pending'
              ? 'orange'
              : value === 'approved'
                ? 'green'
                : value === 'rejected'
                  ? 'red'
                  : 'default'
          }
        >
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '审批',
      key: 'review',
      width: 160,
      render: (_: unknown, record: ComputeQuotaRequest) =>
        record.status === 'pending' ? (
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => openReviewModal(record)}
          >
            审批
          </Button>
        ) : (
          <div style={{ fontSize: 12 }}>
            <div>{record.approver || '-'}</div>
            <div style={{ color: 'rgba(0,0,0,0.45)' }}>
              {record.approveTime ? formatTime(record.approveTime) : '-'}
            </div>
          </div>
        ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '算力运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">算力节点</Tag>
            <Tag color="blue">虚拟资源</Tag>
            <Tag color="blue">算力配额</Tag>
            <Tag color="blue">配额申请</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            if (activeTab === 'nodes') fetchNodes();
            else if (activeTab === 'vms') fetchVms();
            else if (activeTab === 'requests') fetchRequests();
            else {
              fetchQuotas();
              fetchOverview();
            }
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Input.Search
          allowClear
          placeholder="节点 / 虚机名称 / 资产 ID"
          style={{ width: 300, marginBottom: 16 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => {
            setNodePage(1);
            setVmPage(1);
          }}
        />
        {overview && (
          <Card size="small" style={{ marginBottom: 16 }}>
            <Space size={32} wrap>
              <Statistic title="节点数" value={overview.nodes.total} />
              <Statistic title="物理核" value={overview.nodes.cores} />
              <Statistic title="GPU" value={overview.nodes.gpus} />
              <Statistic title="实例数" value={overview.vms.total} />
              <Statistic title="运行中" value={overview.vms.running} />
              <Statistic
                title="高负载节点"
                value={overview.nodes.highLoadCount}
                valueStyle={{ color: overview.nodes.highLoadCount > 0 ? '#fa8c16' : undefined }}
              />
              <Statistic
                title="配额超限"
                value={overview.quotas.overQuotaCount}
                valueStyle={{ color: overview.quotas.overQuotaCount > 0 ? '#ff4d4f' : undefined }}
              />
            </Space>
          </Card>
        )}
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'nodes',
              label: (
                <span>
                  <Cpu size={14} /> 算力节点
                  {overProvisionCount > 0 ? `（${overProvisionCount} 超配）` : ''}
                </span>
              ),
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 160 }}
                      placeholder="节点类型"
                      value={nodeType || undefined}
                      onChange={(value) => {
                        setNodePage(1);
                        setNodeType(value || '');
                      }}
                    >
                      <Select.Option value="baremetal">裸金属</Select.Option>
                      <Select.Option value="vm_host">虚机宿主机</Select.Option>
                      <Select.Option value="container_host">容器宿主机</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={nodeLoading}
                    columns={nodeColumns}
                    dataSource={nodes}
                    rowKey="id"
                    pagination={{
                      current: nodePage,
                      pageSize,
                      total: nodeTotal,
                      showTotal: (count) => `共 ${count} 个节点`,
                      onChange: setNodePage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'vms',
              label: '虚机与容器',
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="类型"
                      value={vmType || undefined}
                      onChange={(value) => {
                        setVmPage(1);
                        setVmType(value || '');
                      }}
                    >
                      <Select.Option value="vm">虚机</Select.Option>
                      <Select.Option value="container">容器</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={vmLoading}
                    columns={vmColumns}
                    dataSource={vms}
                    rowKey="id"
                    pagination={{
                      current: vmPage,
                      pageSize,
                      total: vmTotal,
                      showTotal: (count) => `共 ${count} 个实例`,
                      onChange: setVmPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'quotas',
              label: '算力配额',
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Button
                      type="primary"
                      disabled={!access.canOpsWrite}
                      onClick={() => openQuotaModal()}
                    >
                      新增配额
                    </Button>
                  </Space>
                  <Table
                    loading={quotaLoading}
                    columns={quotaColumns}
                    dataSource={quotas}
                    rowKey="id"
                    pagination={{
                      current: quotaPage,
                      pageSize,
                      total: quotaTotal,
                      showTotal: (count) => `共 ${count} 项配额`,
                      onChange: setQuotaPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'requests',
              label: (
                <span>
                  <ClipboardList size={14} /> 配额审批
                  {reqSummary.pendingCount > 0
                    ? `（${reqSummary.pendingCount} 待审批）`
                    : ''}
                </span>
              ),
              children: (
                <>
                  <Space wrap style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="申请状态"
                      value={reqStatus || undefined}
                      onChange={(value) => {
                        setReqPage(1);
                        setReqStatus(value || '');
                      }}
                    >
                      <Select.Option value="pending">待审批</Select.Option>
                      <Select.Option value="approved">已通过</Select.Option>
                      <Select.Option value="rejected">已驳回</Select.Option>
                    </Select>
                    <Tag color="orange">待审批 {reqSummary.pendingCount}</Tag>
                    <Tag color="green">已通过 {reqSummary.approvedCount}</Tag>
                    <Tag color="red">已驳回 {reqSummary.rejectedCount}</Tag>
                    <Button
                      type="primary"
                      disabled={!access.canOpsWrite}
                      onClick={openReqModal}
                    >
                      发起申请
                    </Button>
                  </Space>
                  <Table
                    loading={reqLoading}
                    columns={reqColumns}
                    dataSource={requests}
                    rowKey="id"
                    pagination={{
                      current: reqPage,
                      pageSize,
                      total: reqTotal,
                      showTotal: (count) => `共 ${count} 条申请`,
                      onChange: setReqPage,
                    }}
                  />
                </>
              ),
            },
          ]}
        />
        <Modal
          title="发起配额申请"
          open={reqModalOpen}
          confirmLoading={reqSubmitting}
          onOk={submitRequest}
          onCancel={() => setReqModalOpen(false)}
          destroyOnClose
        >
          <Form form={reqForm} layout="vertical">
            <Form.Item
              name="assetId"
              label="资产 ID"
              rules={[{ required: true, message: '请输入资产 ID' }]}
            >
              <Input placeholder="例如 cmp-asset-01" />
            </Form.Item>
            <Form.Item
              name="quotaCode"
              label="配额编码"
              rules={[{ required: true, message: '请输入配额编码' }]}
            >
              <Input placeholder="vcpu / memory_gb / gpu" />
            </Form.Item>
            <Form.Item
              name="requestedValue"
              label="申请配额值"
              rules={[{ required: true, message: '请输入申请配额值' }]}
            >
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="unit" label="单位">
              <Input placeholder="core / GB / 张" />
            </Form.Item>
            <Form.Item name="reason" label="申请原因">
              <Input.TextArea rows={3} placeholder="选填" />
            </Form.Item>
          </Form>
        </Modal>
        <Modal
          title={`审批配额申请：${reviewTarget?.requestNo || ''}`}
          open={reviewModalOpen}
          footer={[
            <Button key="cancel" onClick={() => setReviewModalOpen(false)}>
              取消
            </Button>,
            <Button
              key="reject"
              danger
              loading={reviewSubmitting}
              onClick={() => submitReview('reject')}
            >
              驳回
            </Button>,
            <Button
              key="approve"
              type="primary"
              loading={reviewSubmitting}
              onClick={() => submitReview('approve')}
            >
              通过
            </Button>,
          ]}
          onCancel={() => setReviewModalOpen(false)}
          destroyOnClose
        >
          <Form form={reviewForm} layout="vertical">
            <div style={{ marginBottom: 12 }}>
              {reviewTarget?.assetName || reviewTarget?.assetId} ·{' '}
              {reviewTarget?.quotaCode}：{reviewTarget?.currentValue ?? '-'} →{' '}
              {reviewTarget?.requestedValue ?? '-'} {reviewTarget?.unit || ''}
            </div>
            <Form.Item name="comment" label="审批意见">
              <Input.TextArea rows={3} placeholder="选填" />
            </Form.Item>
          </Form>
        </Modal>
        <Modal
          title={editingQuota ? '编辑配额' : '新增配额'}
          open={quotaModalOpen}
          confirmLoading={quotaSubmitting}
          onOk={submitQuota}
          onCancel={() => setQuotaModalOpen(false)}
          destroyOnClose
        >
          <Form form={quotaForm} layout="vertical">
            <Form.Item name="assetId" label="资产 ID" rules={[{ required: true, message: '请输入资产 ID' }]}>
              <Input disabled={!!editingQuota} placeholder="例如 cmp-asset-01" />
            </Form.Item>
            <Form.Item name="quotaCode" label="配额编码" rules={[{ required: true, message: '请输入配额编码' }]}>
              <Input disabled={!!editingQuota} placeholder="vcpu / memory_gb / gpu" />
            </Form.Item>
            <Form.Item name="quotaValue" label="配额值">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="usedValue" label="已用值">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="unit" label="单位">
              <Input placeholder="core / GB / 张" />
            </Form.Item>
          </Form>
        </Modal>
      </Card>
    </PageContainer>
  );
};

export default ComputePage;
