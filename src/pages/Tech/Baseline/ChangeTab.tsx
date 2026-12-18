/**
 * T4 变更单：创建（影响面 + 回滚预案）/ 审批（iTop 工单）/ 执行（更新基线与版本）
 */
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { useAccess } from '@umijs/max';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  CHANGE_APPROVAL_OPTIONS,
  CHANGE_EXECUTE_OPTIONS,
  CHANGE_TYPE_OPTIONS,
  RISK_LEVEL_OPTIONS,
  approvalStatusColor,
  approvalStatusLabel,
  approveChange,
  changeTypeLabel,
  createChange,
  executeChange,
  executeStatusColor,
  executeStatusLabel,
  fetchChanges,
  riskLevelLabel,
} from '@/services/tech/changes';
import { ENVIRONMENT_OPTIONS, environmentLabel } from '@/services/tech/scans';
import type { TechChange, TechChangePage } from '@/services/tech/types';
import TechExportButton from '../TechExportButton';

const RISK_COLORS: Record<number, string> = { 1: 'red', 2: 'orange', 3: 'blue' };

export default function ChangeTab() {
  const access = useAccess();
  const canWrite = Boolean(access?.canTechWrite);

  const [data, setData] = useState<TechChangePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [environment, setEnvironment] = useState<string | undefined>();
  const [approvalStatus, setApprovalStatus] = useState<string | undefined>();
  const [executeStatus, setExecuteStatus] = useState<string | undefined>();

  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();
  const [lastImpact, setLastImpact] = useState<{ totalEdges: number; upstreamEdges: number; downstreamEdges: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchChanges({
        environment: environment || undefined,
        approvalStatus: approvalStatus || undefined,
        executeStatus: executeStatus || undefined,
        pageSize: 50,
      });
      setData(result);
    } catch (error) {
      message.error((error as Error).message || '变更列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [environment, approvalStatus, executeStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  const doCreate = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const result = await createChange({
        assetId: Number(values.assetId),
        environment: values.environment,
        changeType: values.changeType,
        toVersion: String(values.toVersion),
        fromVersion: values.fromVersion || undefined,
        riskLevel: Number(values.riskLevel),
        rollbackPlan: values.rollbackPlan || undefined,
        reason: values.reason || undefined,
      });
      setLastImpact(result.impact);
      message.success(`变更 ${result.change.changeNo} 已创建，待审批`);
      setOpen(false);
      form.resetFields();
      void load();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '变更创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  const doApprove = async (record: TechChange) => {
    try {
      const result = await approveChange(record.changeNo);
      message.success(result.note || '审批完成');
      void load();
    } catch (error) {
      message.error((error as Error).message || '审批失败');
    }
  };

  const doExecute = async (record: TechChange) => {
    try {
      const result = await executeChange(record.changeNo);
      message.success(result.note || '执行成功');
      void load();
    } catch (error) {
      message.error((error as Error).message || '执行失败');
    }
  };

  const columns = [
    { title: '变更单号', dataIndex: 'changeNo', width: 170 },
    { title: '资产', dataIndex: 'assetCode', width: 150 },
    {
      title: '环境', dataIndex: 'environment', width: 90,
      render: (value: string) => <Tag color={value === 'prod' ? 'red' : value === 'staging' ? 'orange' : 'blue'}>{environmentLabel(value)}</Tag>,
    },
    { title: '类型', dataIndex: 'changeType', width: 100, render: (value: string) => changeTypeLabel(value) },
    {
      title: '版本', key: 'version', width: 170,
      render: (_: unknown, record: TechChange) => `${record.fromVersion || '-'} → ${record.toVersion}`,
    },
    {
      title: '风险', dataIndex: 'riskLevel', width: 90,
      render: (value: number) => <Tag color={RISK_COLORS[value]}>{riskLevelLabel(value)}</Tag>,
    },
    {
      title: '审批', dataIndex: 'approvalStatus', width: 100,
      render: (value: string) => <Tag color={approvalStatusColor(value)}>{approvalStatusLabel(value)}</Tag>,
    },
    {
      title: 'iTop 工单', dataIndex: 'itopTicketId', width: 130,
      render: (value: string | null, record: TechChange) =>
        value ? <Typography.Text>{value}</Typography.Text> : (
          <Tooltip title={record.approvalStatus === 'approved' ? 'iTop 未配置，审批已降级' : '审批后生成'}>
            <Tag>{record.approvalStatus === 'approved' ? '降级' : '-'}</Tag>
          </Tooltip>
        ),
    },
    {
      title: '执行', dataIndex: 'executeStatus', width: 100,
      render: (value: string) => <Tag color={executeStatusColor(value)}>{executeStatusLabel(value)}</Tag>,
    },
    {
      title: '操作', key: 'actions', width: 160,
      render: (_: unknown, record: TechChange) => (
        <Space>
          {canWrite && record.approvalStatus === 'pending' ? (
            <Button size="small" type="link" onClick={() => void doApprove(record)}>审批</Button>
          ) : null}
          {canWrite && record.approvalStatus === 'approved' && record.executeStatus === 'pending' ? (
            <Button size="small" type="link" onClick={() => void doExecute(record)}>执行</Button>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          {canWrite && (
            <Button type="primary" onClick={() => { setOpen(true); setLastImpact(null); }}>
              新建变更
            </Button>
          )}
          <Select allowClear style={{ width: 140 }} placeholder="环境" options={ENVIRONMENT_OPTIONS} value={environment} onChange={setEnvironment} />
          <Select allowClear style={{ width: 140 }} placeholder="审批状态" options={CHANGE_APPROVAL_OPTIONS} value={approvalStatus} onChange={setApprovalStatus} />
          <Select allowClear style={{ width: 140 }} placeholder="执行状态" options={CHANGE_EXECUTE_OPTIONS} value={executeStatus} onChange={setExecuteStatus} />
          <Button icon={<RefreshCw size={16} />} onClick={() => void load()}>刷新</Button>
          <TechExportButton type="changes" />
          {data ? (
            <Tag color={data.itopConfigured ? 'green' : 'default'}>
              iTop {data.itopConfigured ? '已配置' : '未配置（审批降级）'}
            </Tag>
          ) : null}
        </Space>
      </Card>

      {lastImpact ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`上次创建变更的影响面：依赖边 ${lastImpact.totalEdges} 条（上游 ${lastImpact.upstreamEdges} / 下游 ${lastImpact.downstreamEdges}）`}
        />
      ) : null}

      <Table<TechChange>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={data?.list || []}
        columns={columns}
        scroll={{ x: 1200 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
      />

      <Modal
        title="新建技术变更"
        open={open}
        width={680}
        onCancel={() => setOpen(false)}
        onOk={() => void doCreate()}
        okText="创建"
        confirmLoading={submitting}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="生产环境变更、核心资产高风险变更必须填写回滚预案，否则拒绝创建"
        />
        <Form form={form} layout="vertical" initialValues={{ environment: 'prod', changeType: 'upgrade', riskLevel: 2 }}>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true, message: '请填写技术资产 ID' }]}>
            <InputNumber style={{ width: '100%' }} min={1} placeholder="技术资产 ID" />
          </Form.Item>
          <Form.Item name="environment" label="环境" rules={[{ required: true }]}>
            <Select options={ENVIRONMENT_OPTIONS} />
          </Form.Item>
          <Form.Item name="changeType" label="变更类型" rules={[{ required: true }]}>
            <Select options={CHANGE_TYPE_OPTIONS} />
          </Form.Item>
          <Form.Item name="fromVersion" label="原版本（留空则取资产当前版本）">
            <Input placeholder="如 1.0.0" />
          </Form.Item>
          <Form.Item name="toVersion" label="目标版本" rules={[{ required: true, message: '请填写目标版本' }]}>
            <Input placeholder="如 2.0.0（须已登记版本）" />
          </Form.Item>
          <Form.Item name="riskLevel" label="风险等级" rules={[{ required: true }]}>
            <Select options={RISK_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="rollbackPlan" label="回滚预案（生产 / 核心高风险必填）">
            <Input.TextArea rows={3} placeholder="回退步骤、恢复快照、验证方式" />
          </Form.Item>
          <Form.Item name="reason" label="变更原因">
            <Input.TextArea rows={2} maxLength={512} />
          </Form.Item>
        </Form>
      </Modal>

      <Descriptions size="small" style={{ marginTop: 12 }} column={1}>
        <Descriptions.Item label="执行口径">
          审批通过后执行：事务内更新资产当前版本、覆盖对应环境基线并标记版本为 baseline；失败整体回滚。
        </Descriptions.Item>
      </Descriptions>
    </>
  );
}
