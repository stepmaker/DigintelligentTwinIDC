/**
 * 技术资产台账（T1）
 *
 * 覆盖：分页检索、登记/编辑、生命周期流转、详情抽屉（版本/依赖/风险审计）、CSV 导入向导。
 * 口径：一物一码；编码唯一冲突 409；未达标状态不伪造，示例数据仅为 draft。
 */
import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Download, FileUp, Plus, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  ASSET_CATEGORY_OPTIONS,
  ASSET_CRITICALITY_OPTIONS,
  ASSET_PROVIDER_OPTIONS,
  ASSET_STATUS_OPTIONS,
  type TechAsset,
  type TechImportResult,
  categoryLabel,
  changeTechAssetStatus,
  createTechAsset,
  criticalityLabel,
  downloadTechAssetTemplate,
  fetchTechAssets,
  importTechAssets,
  providerLabel,
  statusLabel,
  updateTechAsset,
} from '@/services/tech/assets';
import VersionDrawer from './VersionDrawer';
import TechExportButton from '../TechExportButton';

const { Dragger } = Upload;

const NEXT_STATUS: Record<string, string[]> = {
  draft: ['approved', 'retired'],
  approved: ['in_use', 'retired'],
  in_use: ['deprecated', 'retired'],
  deprecated: ['retired'],
  retired: [],
};

const CRITICALITY_COLOR: Record<number, string> = { 1: 'red', 2: 'orange', 3: 'default' };
const STATUS_COLOR: Record<string, string> = {
  draft: 'default',
  approved: 'blue',
  in_use: 'green',
  deprecated: 'orange',
  retired: 'red',
};

function criticalityTag(value: number) {
  return <Tag color={CRITICALITY_COLOR[value] || 'default'}>{criticalityLabel(value)}</Tag>;
}

function statusTag(value: string) {
  return <Tag color={STATUS_COLOR[value] || 'default'}>{statusLabel(value)}</Tag>;
}

export default function TechAssetPage() {
  useGovernanceIdentity();
  const access = useAccess();

  const [list, setList] = useState<TechAsset[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filters, setFilters] = useState<{
    keyword?: string;
    category?: string;
    lifecycleStatus?: string;
    criticality?: number;
  }>({});

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TechAsset | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeCode, setActiveCode] = useState<string | undefined>();

  const [importOpen, setImportOpen] = useState(false);
  const [importContent, setImportContent] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importResult, setImportResult] = useState<TechImportResult | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTechAssets({ ...filters, page, pageSize });
      setList(data.list);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : '资产列表加载失败');
      setList([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [filters, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ category: 'software', providerType: 'open_source', criticality: 3, riskLevel: 3, xinchuangFlag: false });
    setFormOpen(true);
  };

  const openEdit = (row: TechAsset) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue({
      ...row,
      xinchuangFlag: Boolean(row.xinchuangFlag),
    });
    setFormOpen(true);
  };

  const submitForm = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const payload = {
        ...values,
        xinchuangFlag: values.xinchuangFlag ? 1 : 0,
      };
      if (editing) {
        await updateTechAsset(editing.assetCode, payload);
        message.success('资产已更新');
      } else {
        await createTechAsset(payload);
        message.success('资产登记成功（状态 draft）');
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatus = async (row: TechAsset, next: string) => {
    try {
      await changeTechAssetStatus(row.assetCode, next);
      message.success(`${row.assetCode} 状态已流转为 ${statusLabel(next)}`);
      await load();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    }
  };

  const openDetail = (code: string) => {
    setActiveCode(code);
    setDrawerOpen(true);
  };

  const handleDownloadTemplate = async () => {
    try {
      const blob = await downloadTechAssetTemplate();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'tech-assets-template.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '模板下载失败');
    }
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      setImportContent(String(reader.result || ''));
      setImportFileName(file.name || 'assets.csv');
      setImportResult(null);
    };
    reader.onerror = () => message.error('文件读取失败');
    reader.readAsText(file, 'utf-8');
  };

  const submitImport = async () => {
    if (!importContent) {
      message.warning('请先选择 CSV 文件');
      return;
    }
    setImporting(true);
    try {
      const result = await importTechAssets(importContent, importFileName);
      setImportResult(result);
      if (result.inserted > 0) {
        message.success(`导入成功 ${result.inserted} 条，失败 ${result.failed} 条`);
        await load();
      } else {
        message.warning(`导入未写入数据，失败 ${result.failed} 条`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const columns: ColumnsType<TechAsset> = [
    {
      title: '资产编码',
      dataIndex: 'assetCode',
      width: 190,
      render: (value: string) => (
        <Typography.Link onClick={() => openDetail(value)}>{value}</Typography.Link>
      ),
    },
    { title: '名称', dataIndex: 'assetName', ellipsis: true },
    {
      title: '分类',
      dataIndex: 'category',
      width: 110,
      render: (value: string) => categoryLabel(value),
    },
    {
      title: '提供者',
      dataIndex: 'providerType',
      width: 90,
      render: (value: string) => providerLabel(value),
    },
    { title: '当前版本', dataIndex: 'currentVersion', width: 110, render: (v) => v || '-' },
    {
      title: '关键度',
      dataIndex: 'criticality',
      width: 90,
      render: (value: number) => criticalityTag(value),
    },
    {
      title: '状态',
      dataIndex: 'lifecycleStatus',
      width: 90,
      render: (value: string) => statusTag(value),
    },
    { title: '责任人', dataIndex: 'owner', width: 100, render: (v) => v || '-' },
    {
      title: '映射',
      key: 'mapping',
      width: 150,
      render: (_, record) => (
        <Space size={4}>
          <Tag>{record.dgAssetId ? `dg:${record.dgAssetId}` : 'dg:-'}</Tag>
          <Tag>{record.opsDeviceId ? `dev:${record.opsDeviceId}` : 'dev:-'}</Tag>
        </Space>
      ),
    },
    { title: '更新时间', dataIndex: 'updateTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 200,
      fixed: 'right',
      render: (_, record) => {
        const nextStatuses = NEXT_STATUS[record.lifecycleStatus] || [];
        return (
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openDetail(record.assetCode)}>
              详情
            </Button>
            {access.canTechWrite ? (
              <Button size="small" type="link" onClick={() => openEdit(record)}>
                编辑
              </Button>
            ) : null}
            {access.canTechWrite && nextStatuses.length > 0 ? (
              <Dropdown
                menu={{
                  items: nextStatuses.map((value) => ({
                    key: value,
                    label: `流转为 ${statusLabel(value)}`,
                  })),
                  onClick: ({ key }) => handleStatus(record, key),
                }}
              >
                <Button size="small" type="link">
                  流转
                </Button>
              </Dropdown>
            ) : null}
          </Space>
        );
      },
    },
  ];

  const importErrorColumns: ColumnsType<{ rowNo: number; field: string; errorCode: string; message: string }> = [
    { title: '行号', dataIndex: 'rowNo', width: 80 },
    { title: '字段', dataIndex: 'field', width: 140 },
    { title: '错误码', dataIndex: 'errorCode', width: 180 },
    { title: '原因', dataIndex: 'message' },
  ];

  return (
    <PageContainer
      subTitle="资产 → 版本 → 制品 → 依赖的唯一权威台账"
      extra={[
        access.canTechWrite ? (
          <Button key="register" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
            登记资产
          </Button>
        ) : null,
        access.canTechWrite ? (
          <Button
            key="import"
            icon={<FileUp size={16} />}
            onClick={() => {
              setImportResult(null);
              setImportOpen(true);
            }}
          >
            CSV 导入
          </Button>
        ) : null,
        <TechExportButton key="export" type="assets" />,
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={load}>
          刷新
        </Button>,
      ]}
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="资产列表加载失败"
          description={error}
          style={{ marginBottom: 12 }}
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : null}

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="编码 / 名称 / 责任人"
            prefix={<Search size={14} />}
            style={{ width: 240 }}
            onSearch={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, keyword: value || undefined }));
            }}
          />
          <Select
            allowClear
            placeholder="资产分类"
            style={{ width: 140 }}
            options={ASSET_CATEGORY_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, category: value }));
            }}
          />
          <Select
            allowClear
            placeholder="生命周期"
            style={{ width: 130 }}
            options={ASSET_STATUS_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, lifecycleStatus: value }));
            }}
          />
          <Select
            allowClear
            placeholder="关键度"
            style={{ width: 120 }}
            options={ASSET_CRITICALITY_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, criticality: value }));
            }}
          />
          <Button
            onClick={() => {
              setFilters({});
              setPage(1);
            }}
          >
            重置
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            映射规则：dg_asset 1:1 引用、ops_device 引用设备台账，技术依赖写 dg_lineage。
          </Typography.Text>
        </Space>
      </Card>

      <Table<TechAsset>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1500 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50, 100],
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextPageSize) => {
            setPage(nextPage);
            setPageSize(nextPageSize);
          },
        }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无技术资产，请登记或导入清单"
            />
          ),
        }}
      />

      <Modal
        title={editing ? `编辑资产 ${editing.assetCode}` : '登记技术资产'}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={submitForm}
        okText="提交"
        cancelText="取消"
        confirmLoading={submitting}
        width={760}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="assetCode"
              label="资产编码"
              rules={[
                { required: true, message: '请输入资产编码' },
                { pattern: /^[A-Za-z0-9_.-]{2,64}$/, message: '2-64 位字母/数字/._-' },
              ]}
              style={{ width: 240 }}
            >
              <Input placeholder="DEMO-TECH-IMG-001" disabled={Boolean(editing)} />
            </Form.Item>
            <Form.Item
              name="assetName"
              label="资产名称"
              rules={[{ required: true, message: '请输入资产名称' }]}
              style={{ width: 320 }}
            >
              <Input placeholder="3d-datacenter 镜像" maxLength={128} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="category"
              label="资产分类"
              rules={[{ required: true, message: '请选择分类' }]}
              style={{ width: 160 }}
            >
              <Select options={ASSET_CATEGORY_OPTIONS} />
            </Form.Item>
            <Form.Item name="subType" label="子类型" style={{ width: 150 }}>
              <Input placeholder="mq / runtime" maxLength={32} />
            </Form.Item>
            <Form.Item
              name="providerType"
              label="提供者类型"
              rules={[{ required: true, message: '请选择提供者' }]}
              style={{ width: 140 }}
            >
              <Select options={ASSET_PROVIDER_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="criticality"
              label="关键度"
              rules={[{ required: true, message: '请选择关键度' }]}
              style={{ width: 120 }}
            >
              <Select options={ASSET_CRITICALITY_OPTIONS} />
            </Form.Item>
            <Form.Item name="riskLevel" label="风险等级" style={{ width: 120 }}>
              <Select
                options={[
                  { value: 1, label: '高' },
                  { value: 2, label: '中' },
                  { value: 3, label: '低' },
                ]}
              />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="owner"
              label="责任人"
              rules={[{ required: true, message: '请输入责任人' }]}
              style={{ width: 160 }}
            >
              <Input placeholder="engineer" maxLength={64} />
            </Form.Item>
            <Form.Item name="department" label="归属部门" style={{ width: 200 }}>
              <Input placeholder="运维研发部" maxLength={64} />
            </Form.Item>
            <Form.Item name="licenseCode" label="许可证" style={{ width: 180 }}>
              <Input placeholder="Apache-2.0" maxLength={64} />
            </Form.Item>
            <Form.Item
              name="currentVersion"
              label="当前版本"
              rules={[
                { pattern: /^\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/, message: '示例 1.0.0' },
              ]}
              style={{ width: 150 }}
            >
              <Input placeholder="1.0.0" maxLength={64} />
            </Form.Item>
            <Form.Item name="xinchuangFlag" label="信创" valuePropName="checked" style={{ width: 90 }}>
              <Switch />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item name="dgAssetId" label="数据资产映射 ID" style={{ width: 190 }}>
              <InputNumber min={1} style={{ width: '100%' }} placeholder="dg_asset.id" />
            </Form.Item>
            <Form.Item name="opsDeviceId" label="设备映射 ID" style={{ width: 190 }}>
              <InputNumber min={1} style={{ width: '100%' }} placeholder="ops_asset_ref.id" />
            </Form.Item>
          </Space>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} maxLength={512} />
          </Form.Item>
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="校验口径">
              编码唯一（冲突 409）；映射必须存在且未删除；许可证策略在 T2 阶段接入。
            </Descriptions.Item>
          </Descriptions>
        </Form>
      </Modal>

      <Modal
        title="CSV 批量导入"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={submitImport}
        okText="开始导入"
        cancelText="取消"
        confirmLoading={importing}
        width={760}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          message="先下载模板，按列填写后上传（UTF-8，表头不可缺列）"
          style={{ marginBottom: 12 }}
          action={
            <Button size="small" icon={<Download size={14} />} onClick={handleDownloadTemplate}>
              下载模板
            </Button>
          }
        />
        <Dragger
          accept=".csv,text/csv"
          maxCount={1}
          beforeUpload={(file) => {
            handleImportFile(file);
            return false;
          }}
          onRemove={() => {
            setImportContent('');
            setImportResult(null);
          }}
        >
          <p className="ant-upload-drag-icon">
            <FileUp size={28} />
          </p>
          <p className="ant-upload-text">点击或拖拽 CSV 到此处</p>
          <p className="ant-upload-hint">
            {importFileName ? `已选择：${importFileName}` : '仅支持单个 CSV 文件，逐行校验并返回失败原因'}
          </p>
        </Dragger>
        {importResult ? (
          <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 12 }}>
            <Alert
              type={importResult.failed > 0 ? 'warning' : 'success'}
              showIcon
              message={`共 ${importResult.total} 行：成功 ${importResult.inserted} 行，失败 ${importResult.failed} 行`}
            />
            {importResult.errors.length > 0 ? (
              <Table
                rowKey={(record) => `${record.rowNo}-${record.errorCode}-${record.field}`}
                size="small"
                columns={importErrorColumns}
                dataSource={importResult.errors}
                pagination={{ pageSize: 8 }}
              />
            ) : null}
          </Space>
        ) : null}
      </Modal>

      <VersionDrawer
        open={drawerOpen}
        assetCode={activeCode}
        canWrite={Boolean(access.canTechWrite)}
        onClose={() => setDrawerOpen(false)}
        onChanged={load}
      />
    </PageContainer>
  );
}
