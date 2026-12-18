/**
 * 资产详情抽屉（T1）：版本与制品 / 依赖拓扑 / 风险与审计 三个 Tab
 */
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ARTIFACT_TYPE_OPTIONS,
  type TechArtifact,
  type TechAssetAudit,
  type TechAssetDetail,
  type TechAssetVersion,
  SIGNATURE_STATUS_OPTIONS,
  categoryLabel,
  createTechVersion,
  criticalityLabel,
  fetchTechAsset,
  providerLabel,
  statusLabel,
  verifyTechVersion,
  versionStatusLabel,
} from '@/services/tech/assets';
import DependencyTab from './DependencyTab';

interface Props {
  open: boolean;
  assetCode?: string;
  canWrite: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

interface VersionFormValues {
  version: string;
  releaseDate?: Dayjs | null;
  eolDate?: Dayjs | null;
  imageDigest?: string;
  artifactChecksum?: string;
  notes?: string;
  artifacts?: Array<{
    artifactType: string;
    uri: string;
    sha256: string;
    signatureStatus?: string;
  }>;
}

const artifactColumns: ColumnsType<TechArtifact> = [
  {
    title: '类型',
    dataIndex: 'artifactType',
    width: 100,
    render: (value: string) =>
      ARTIFACT_TYPE_OPTIONS.find((item) => item.value === value)?.label || value,
  },
  { title: '地址', dataIndex: 'uri', ellipsis: true },
  {
    title: 'sha256',
    dataIndex: 'sha256',
    width: 200,
    ellipsis: true,
    render: (value: string) => (
      <Typography.Text code style={{ fontSize: 12 }}>
        {value}
      </Typography.Text>
    ),
  },
  {
    title: '签名',
    dataIndex: 'signatureStatus',
    width: 100,
    render: (value: string) =>
      SIGNATURE_STATUS_OPTIONS.find((item) => item.value === value)?.label || value,
  },
];

const auditColumns: ColumnsType<TechAssetAudit> = [
  { title: '时间', dataIndex: 'createTime', width: 170 },
  { title: '操作人', dataIndex: 'operator', width: 110 },
  { title: '方法', dataIndex: 'method', width: 80 },
  { title: '路径', dataIndex: 'path', ellipsis: true },
  {
    title: '结果',
    dataIndex: 'result',
    width: 90,
    render: (value: string) => (
      <Tag color={value === 'success' ? 'green' : 'red'}>
        {value === 'success' ? '成功' : '失败'}
      </Tag>
    ),
  },
  { title: '错误码', dataIndex: 'errorCode', width: 120 },
  { title: '耗时(ms)', dataIndex: 'costMs', width: 100 },
];

export default function VersionDrawer({
  open,
  assetCode,
  canWrite,
  onClose,
  onChanged,
}: Props) {
  const [detail, setDetail] = useState<TechAssetDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('versions');
  const [versionOpen, setVersionOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<VersionFormValues>();

  const load = useCallback(async () => {
    if (!assetCode) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTechAsset(assetCode);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '资产详情加载失败');
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [assetCode]);

  useEffect(() => {
    if (!open) return;
    setActiveTab('versions');
    load();
  }, [open, load]);

  const handleCreateVersion = async () => {
    if (!assetCode) return;
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      await createTechVersion(assetCode, {
        version: values.version,
        releaseDate: values.releaseDate ? values.releaseDate.format('YYYY-MM-DD') : null,
        eolDate: values.eolDate ? values.eolDate.format('YYYY-MM-DD') : null,
        imageDigest: values.imageDigest || null,
        artifactChecksum: values.artifactChecksum || null,
        notes: values.notes || null,
        artifacts: (values.artifacts || []).filter((item) => item?.uri && item?.sha256),
      });
      message.success('版本登记成功（状态 draft，可执行校验）');
      setVersionOpen(false);
      form.resetFields();
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (version: TechAssetVersion) => {
    try {
      await verifyTechVersion(version.id, { status: 'verified' });
      message.success(`版本 ${version.version} 已校验留痕`);
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    }
  };

  const versionColumns: ColumnsType<TechAssetVersion> = [
    {
      title: '版本',
      dataIndex: 'version',
      width: 110,
      render: (value: string) => <Typography.Text strong>{value}</Typography.Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: string) => (
        <Tag color={value === 'verified' ? 'green' : value === 'baseline' ? 'blue' : 'default'}>
          {versionStatusLabel(value)}
        </Tag>
      ),
    },
    { title: '发布日期', dataIndex: 'releaseDate', width: 120 },
    { title: '停止维护', dataIndex: 'eolDate', width: 120 },
    {
      title: '镜像 digest',
      dataIndex: 'imageDigest',
      width: 220,
      ellipsis: true,
      render: (value: string) =>
        value ? (
          <Typography.Text code style={{ fontSize: 12 }}>
            {value}
          </Typography.Text>
        ) : (
          '-'
        ),
    },
    {
      title: '主制品摘要',
      dataIndex: 'artifactChecksum',
      width: 180,
      ellipsis: true,
      render: (value: string) => value || '-',
    },
    {
      title: '制品数',
      key: 'artifactCount',
      width: 90,
      render: (_, record) => record.artifacts?.length || 0,
    },
    {
      title: '校验',
      key: 'verified',
      width: 160,
      render: (_, record) =>
        record.verifiedAt ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.verifiedBy} {record.verifiedAt}
          </Typography.Text>
        ) : (
          '-'
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_, record) =>
        canWrite && record.status === 'draft' ? (
          <Button
            size="small"
            icon={<CheckCircle2 size={14} />}
            onClick={() => handleVerify(record)}
          >
            校验
          </Button>
        ) : (
          '-'
        ),
    },
  ];

  const asset = detail?.asset;
  const versions = detail?.versions || [];

  return (
    <Drawer
      title={asset ? `${asset.assetCode} · ${asset.assetName}` : assetCode || '资产详情'}
      width={980}
      open={open}
      onClose={onClose}
      destroyOnHidden
      extra={
        <Button icon={<RefreshCw size={14} />} onClick={load}>
          刷新
        </Button>
      }
    >
      {loading ? (
        <Space style={{ width: '100%', justifyContent: 'center', padding: 32 }}>
          <Spin />
        </Space>
      ) : error ? (
        <Alert
          type="error"
          showIcon
          message="资产详情加载失败"
          description={error}
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : !asset ? (
        <Empty description="暂无资产数据" />
      ) : (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'versions',
              label: `版本与制品（${versions.length}）`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Space>
                    {canWrite ? (
                      <Button
                        type="primary"
                        icon={<Plus size={14} />}
                        onClick={() => {
                          form.setFieldsValue({ artifacts: [] });
                          setVersionOpen(true);
                        }}
                      >
                        新增版本
                      </Button>
                    ) : null}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      版本行不可修改，重复版本号会被拒绝（409）；制品摘要统一小写 sha256。
                    </Typography.Text>
                  </Space>
                  <Table<TechAssetVersion>
                    rowKey="id"
                    size="small"
                    columns={versionColumns}
                    dataSource={versions}
                    pagination={false}
                    expandable={{
                      rowExpandable: (record) => (record.artifacts?.length || 0) > 0,
                      expandedRowRender: (record) => (
                        <Table<TechArtifact>
                          rowKey="id"
                          size="small"
                          columns={artifactColumns}
                          dataSource={record.artifacts || []}
                          pagination={false}
                        />
                      ),
                    }}
                    locale={{ emptyText: '暂无版本，请先登记 1.0.0' }}
                  />
                </Space>
              ),
            },
            {
              key: 'dependency',
              label: '依赖拓扑',
              children: (
                <DependencyTab
                  assetCode={asset.assetCode}
                  versions={versions}
                  canWrite={canWrite}
                />
              ),
            },
            {
              key: 'risk',
              label: '风险与审计',
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Card size="small" title="风险与映射">
                    <Descriptions size="small" column={2} bordered>
                      <Descriptions.Item label="资产分类">
                        {categoryLabel(asset.category)}
                      </Descriptions.Item>
                      <Descriptions.Item label="提供者">
                        {providerLabel(asset.providerType)}
                      </Descriptions.Item>
                      <Descriptions.Item label="关键度">
                        {criticalityLabel(asset.criticality)}
                      </Descriptions.Item>
                      <Descriptions.Item label="风险等级">
                        {asset.riskLevel === 1
                          ? '高'
                          : asset.riskLevel === 2
                            ? '中'
                            : '低'}
                      </Descriptions.Item>
                      <Descriptions.Item label="生命周期">
                        {statusLabel(asset.lifecycleStatus)}
                      </Descriptions.Item>
                      <Descriptions.Item label="信创">
                        {asset.xinchuangFlag ? '是' : '否'}
                      </Descriptions.Item>
                      <Descriptions.Item label="数据资产映射">
                        {asset.dgAssetId ?? '未映射'}
                      </Descriptions.Item>
                      <Descriptions.Item label="设备映射">
                        {asset.opsDeviceId ?? '未映射'}
                      </Descriptions.Item>
                      <Descriptions.Item label="许可证">
                        {asset.licenseCode || '未登记'}
                      </Descriptions.Item>
                      <Descriptions.Item label="责任人">
                        {asset.owner || '-'}
                      </Descriptions.Item>
                      <Descriptions.Item label="依赖摘要" span={2}>
                        上游 {detail?.dependency?.upstreamCount ?? 0} / 下游{' '}
                        {detail?.dependency?.downstreamCount ?? 0} / 边{' '}
                        {detail?.dependency?.edgeCount ?? 0}
                      </Descriptions.Item>
                      <Descriptions.Item label="描述" span={2}>
                        {asset.description || '-'}
                      </Descriptions.Item>
                    </Descriptions>
                  </Card>
                  <Card size="small" title="最近审计记录（tech-assets）">
                    <Table<TechAssetAudit>
                      rowKey="id"
                      size="small"
                      columns={auditColumns}
                      dataSource={detail?.audits || []}
                      pagination={false}
                      locale={{ emptyText: '暂无审计记录' }}
                    />
                  </Card>
                </Space>
              ),
            },
          ]}
        />
      )}

      <Modal
        title="登记资产版本"
        open={versionOpen}
        onCancel={() => setVersionOpen(false)}
        onOk={handleCreateVersion}
        okText="提交"
        cancelText="取消"
        confirmLoading={submitting}
        width={760}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          message="版本不可变：提交后只能通过校验留痕，不能修改版本号或摘要"
          style={{ marginBottom: 12 }}
        />
        <Form form={form} layout="vertical">
          <Space size={12} style={{ width: '100%' }}>
            <Form.Item
              name="version"
              label="版本号"
              rules={[
                { required: true, message: '请输入版本号' },
                { pattern: /^\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/, message: '示例 1.0.0' },
              ]}
              style={{ width: 180 }}
            >
              <Input placeholder="1.1.0" />
            </Form.Item>
            <Form.Item name="releaseDate" label="发布日期">
              <DatePicker format="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="eolDate" label="停止维护日期">
              <DatePicker format="YYYY-MM-DD" />
            </Form.Item>
          </Space>
          <Form.Item
            name="imageDigest"
            label="镜像 digest"
            rules={[
              {
                pattern: /^sha256:[a-f0-9]{64}$/,
                message: '格式 sha256:<64位小写十六进制>',
              },
            ]}
          >
            <Input placeholder="sha256:..." />
          </Form.Item>
          <Form.Item
            name="artifactChecksum"
            label="主制品摘要"
            rules={[{ pattern: /^[a-f0-9]{64}$/, message: '64 位小写十六进制' }]}
          >
            <Input placeholder="64 位 sha256" />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} maxLength={512} />
          </Form.Item>

          <Typography.Text strong>制品（可留空，最多 20 个）</Typography.Text>
          <Form.List name="artifacts">
            {(fields, { add, remove }) => (
              <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 8 }}>
                {fields.map((field) => (
                  <Space key={field.key} align="baseline" wrap>
                    <Form.Item
                      name={[field.name, 'artifactType']}
                      rules={[{ required: true, message: '类型' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <Select
                        options={ARTIFACT_TYPE_OPTIONS}
                        placeholder="类型"
                        style={{ width: 110 }}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'uri']}
                      rules={[{ required: true, message: '地址必填' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <Input placeholder="registry.local/app:1.1.0" style={{ width: 260 }} />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'sha256']}
                      rules={[
                        { required: true, message: '摘要必填' },
                        { pattern: /^[a-f0-9]{64}$/, message: '64 位小写' },
                      ]}
                      style={{ marginBottom: 0 }}
                    >
                      <Input placeholder="sha256" style={{ width: 260 }} />
                    </Form.Item>
                    <Form.Item name={[field.name, 'signatureStatus']} style={{ marginBottom: 0 }}>
                      <Select
                        options={SIGNATURE_STATUS_OPTIONS}
                        placeholder="签名"
                        style={{ width: 110 }}
                      />
                    </Form.Item>
                    <Button size="small" danger onClick={() => remove(field.name)}>
                      删除
                    </Button>
                  </Space>
                ))}
                <Button size="small" icon={<Plus size={14} />} onClick={() => add({})}>
                  添加制品
                </Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Modal>
    </Drawer>
  );
}
