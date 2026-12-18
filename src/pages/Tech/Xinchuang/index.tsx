/**
 * T4 信创适配矩阵与技术债务
 *
 * 证据口径：状态 adapted / partial 必须登记 64 位 sha256，否则证据无效（机检 T9）。
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { useAccess } from '@umijs/max';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  CPU_ARCH_OPTIONS,
  CRYPTO_OPTIONS,
  DEBT_LEVEL_OPTIONS,
  DEBT_STATUS_OPTIONS,
  XC_STATUS_OPTIONS,
  createDebt,
  debtLevelColor,
  debtLevelLabel,
  debtStatusLabel,
  fetchDebts,
  fetchXinchuang,
  saveXinchuang,
  updateDebtStatus,
  xcStatusColor,
  xcStatusLabel,
} from '@/services/tech/xinchuang';
import type { TechDebt, TechDebtPage, TechXinchuang, TechXinchuangPage as TechXinchuangPageData } from '@/services/tech/types';

function XinchuangMatrixTab() {
  const access = useAccess();
  const canWrite = Boolean(access?.canTechWrite);
  const [data, setData] = useState<TechXinchuangPageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [cpuArch, setCpuArch] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchXinchuang({
        cpuArch: cpuArch || undefined,
        status: status || undefined,
        pageSize: 100,
      });
      setData(result);
    } catch (error) {
      message.error((error as Error).message || '信创矩阵加载失败');
    } finally {
      setLoading(false);
    }
  }, [cpuArch, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const doSave = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      await saveXinchuang({
        assetId: Number(values.assetId),
        cpuArch: values.cpuArch,
        os: String(values.os),
        crypto: values.crypto,
        status: values.status,
        evidenceChecksum: values.evidenceChecksum || undefined,
        reportRef: values.reportRef || undefined,
      });
      message.success('适配记录已保存');
      setOpen(false);
      form.resetFields();
      void load();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const summary = data?.summary || {};
  const adapted = Object.values(summary).reduce((total, arch) => {
    let count = 0;
    for (const os of Object.values(arch.byOs)) count += os.byStatus.adapted || 0;
    return total + count;
  }, 0);

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space size={32} wrap>
          <Statistic title="适配记录" value={data?.total ?? 0} />
          <Statistic title="已适配结论" value={adapted} />
          <Typography.Text type="secondary">
            x86 / ARM / LoongArch / 申威 × 操作系统 × 国密
          </Typography.Text>
        </Space>
      </Card>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          {canWrite && (
            <Button type="primary" onClick={() => setOpen(true)}>登记适配</Button>
          )}
          <Select allowClear style={{ width: 160 }} placeholder="CPU 架构" options={CPU_ARCH_OPTIONS} value={cpuArch} onChange={setCpuArch} />
          <Select allowClear style={{ width: 140 }} placeholder="适配状态" options={XC_STATUS_OPTIONS} value={status} onChange={setStatus} />
          <Button onClick={() => void load()}>刷新</Button>
        </Space>
      </Card>

      <Table<TechXinchuang>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={data?.list || []}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        columns={[
          { title: '资产编码', dataIndex: 'assetCode', width: 150 },
          { title: '资产名称', dataIndex: 'assetName', ellipsis: true },
          { title: 'CPU 架构', dataIndex: 'cpuArch', width: 110 },
          { title: '操作系统', dataIndex: 'os', width: 140 },
          { title: '加密', dataIndex: 'crypto', width: 90, render: (v: string) => (v === 'gm' ? '国密' : '标准') },
          {
            title: '适配状态', dataIndex: 'status', width: 110,
            render: (v: string) => <Tag color={xcStatusColor(v)}>{xcStatusLabel(v)}</Tag>,
          },
          {
            title: '证据', dataIndex: 'evidenceValid', width: 100,
            render: (valid: boolean) => (valid ? <Tag color="green">有效</Tag> : <Tag color="red">缺失</Tag>),
          },
          { title: '报告编号', dataIndex: 'reportRef', ellipsis: true },
          { title: '登记人', dataIndex: 'verifiedBy', width: 100 },
          { title: '登记时间', dataIndex: 'verifiedAt', width: 170 },
        ]}
      />

      <Modal
        title="登记信创适配"
        open={open}
        width={620}
        onCancel={() => setOpen(false)}
        onOk={() => void doSave()}
        okText="保存"
        confirmLoading={submitting}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="状态为「已适配 / 部分适配」时必须填写 64 位 sha256 证据校验和"
        />
        <Form form={form} layout="vertical" initialValues={{ cpuArch: 'arm', crypto: 'gm', status: 'adapted' }}>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true }]}>
            <InputNumber style={{ width: '100%' }} min={1} />
          </Form.Item>
          <Form.Item name="cpuArch" label="CPU 架构" rules={[{ required: true }]}>
            <Select options={CPU_ARCH_OPTIONS} />
          </Form.Item>
          <Form.Item name="os" label="操作系统" rules={[{ required: true }]}>
            <Input placeholder="如 kylin-v10 / uos-v20" />
          </Form.Item>
          <Form.Item name="crypto" label="加密能力" rules={[{ required: true }]}>
            <Select options={CRYPTO_OPTIONS} />
          </Form.Item>
          <Form.Item name="status" label="适配状态" rules={[{ required: true }]}>
            <Select options={XC_STATUS_OPTIONS} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate>
            {({ getFieldValue }) => {
              const current = getFieldValue('status');
              const needsEvidence = current === 'adapted' || current === 'partial';
              return (
                <Form.Item
                  name="evidenceChecksum"
                  label="证据校验和 sha256（64 位十六进制）"
                  rules={needsEvidence ? [{ required: true, pattern: /^[0-9a-fA-F]{64}$/, message: '请输入 64 位十六进制' }] : []}
                >
                  <Input placeholder={needsEvidence ? '必填 64 位 hex' : '可选'} />
                </Form.Item>
              );
            }}
          </Form.Item>
          <Form.Item name="reportRef" label="报告编号 / 内网路径">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function DebtTab() {
  const access = useAccess();
  const canWrite = Boolean(access?.canTechWrite);
  const [data, setData] = useState<TechDebtPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | undefined>();
  const [level, setLevel] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchDebts({
        status: status || undefined,
        level: level || undefined,
        pageSize: 50,
      });
      setData(result);
    } catch (error) {
      message.error((error as Error).message || '技术债务加载失败');
    } finally {
      setLoading(false);
    }
  }, [status, level]);

  useEffect(() => {
    void load();
  }, [load]);

  const doCreate = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      await createDebt({
        assetId: Number(values.assetId),
        level: values.level,
        description: String(values.description),
        remediation: values.remediation || undefined,
        owner: values.owner || undefined,
        dueDate: values.dueDate ? values.dueDate.format('YYYY-MM-DD') : undefined,
      });
      message.success('技术债务已登记');
      setOpen(false);
      form.resetFields();
      void load();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const doStatus = async (record: TechDebt, next: string) => {
    try {
      await updateDebtStatus(record.debtNo, next);
      message.success('状态已更新');
      void load();
    } catch (error) {
      message.error((error as Error).message || '状态更新失败');
    }
  };

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space size={32} wrap>
          <Statistic title="债务总数" value={data?.summary.total ?? 0} />
          <Statistic title="逾期" value={data?.summary.overdue ?? 0} valueStyle={{ color: '#cf1322' }} />
          <Statistic title="整改中" value={data?.summary.byStatus.in_progress ?? 0} />
        </Space>
      </Card>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          {canWrite && <Button type="primary" onClick={() => setOpen(true)}>登记债务</Button>}
          <Select allowClear style={{ width: 140 }} placeholder="状态" options={DEBT_STATUS_OPTIONS} value={status} onChange={setStatus} />
          <Select allowClear style={{ width: 120 }} placeholder="级别" options={DEBT_LEVEL_OPTIONS} value={level} onChange={setLevel} />
          <Button onClick={() => void load()}>刷新</Button>
        </Space>
      </Card>

      <Table<TechDebt>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={data?.list || []}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        columns={[
          { title: '债务编号', dataIndex: 'debtNo', width: 160 },
          { title: '资产', dataIndex: 'assetCode', width: 140 },
          { title: '级别', dataIndex: 'level', width: 90, render: (v: string) => <Tag color={debtLevelColor(v)}>{debtLevelLabel(v)}</Tag> },
          { title: '描述', dataIndex: 'description', ellipsis: true },
          { title: '整改计划', dataIndex: 'remediation', ellipsis: true },
          { title: '责任人', dataIndex: 'owner', width: 100 },
          { title: '到期日', dataIndex: 'dueDate', width: 120 },
          {
            title: '状态', dataIndex: 'status', width: 100,
            render: (v: string) => <Tag>{debtStatusLabel(v)}</Tag>,
          },
          {
            title: '逾期', dataIndex: 'overdue', width: 80,
            render: (v: boolean) => (v ? <Tag color="red">逾期</Tag> : <Tag color="green">正常</Tag>),
          },
          {
            title: '操作', key: 'actions', width: 200,
            render: (_: unknown, record: TechDebt) => (
              <Space>
                {canWrite && record.status === 'open' ? (
                  <Button size="small" type="link" onClick={() => void doStatus(record, 'in_progress')}>开始整改</Button>
                ) : null}
                {canWrite && record.status === 'in_progress' ? (
                  <Button size="small" type="link" onClick={() => void doStatus(record, 'done')}>完成</Button>
                ) : null}
                {canWrite && record.status !== 'accepted' ? (
                  <Button size="small" type="link" onClick={() => void doStatus(record, 'accepted')}>接受</Button>
                ) : null}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="登记技术债务"
        open={open}
        width={620}
        onCancel={() => setOpen(false)}
        onOk={() => void doCreate()}
        okText="保存"
        confirmLoading={submitting}
      >
        <Form form={form} layout="vertical" initialValues={{ level: 'medium' }}>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true }]}>
            <InputNumber style={{ width: '100%' }} min={1} />
          </Form.Item>
          <Form.Item name="level" label="级别" rules={[{ required: true }]}>
            <Select options={DEBT_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="description" label="债务描述" rules={[{ required: true }]}>
            <Input.TextArea rows={2} maxLength={512} />
          </Form.Item>
          <Form.Item name="remediation" label="整改计划">
            <Input.TextArea rows={2} maxLength={512} />
          </Form.Item>
          <Form.Item name="owner" label="责任人">
            <Input />
          </Form.Item>
          <Form.Item name="dueDate" label="到期日">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

export default function TechXinchuangPage() {
  useGovernanceIdentity();

  return (
    <PageContainer subTitle="信创适配矩阵（架构 × 系统 × 国密）与债务台账">
      <Alert
        type="info"
        showIcon
        message="证据口径"
        description="适配结论必须登记报告编号与 sha256 校验和；缺失时证据无效，机检 T9 判 fail。"
        style={{ marginBottom: 16 }}
      />
      <Tabs
        items={[
          { key: 'matrix', label: '信创适配矩阵', children: <XinchuangMatrixTab /> },
          { key: 'debts', label: '技术债务', children: <DebtTab /> },
        ]}
      />
    </PageContainer>
  );
}
