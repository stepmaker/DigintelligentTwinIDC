import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import {
  applyPowerControl,
  approvePowerControl,
  executePowerControl,
  getPowerControls,
  getPowerModuleHealth,
  rollbackPowerControl,
  runPowerImpact,
} from '@/services/power';
import type { PowerControlRecord, PowerImpactResult } from '@/services/power';
import { usePowerPolling } from '../components/PowerPolling';

const APPROVAL_META: Record<string, { color: string; text: string }> = {
  pending: { color: 'processing', text: '待审批' },
  approved: { color: 'success', text: '已通过' },
  rejected: { color: 'error', text: '已驳回' },
};

const EXEC_META: Record<string, { color: string; text: string }> = {
  pending: { color: 'default', text: '待执行' },
  running: { color: 'processing', text: '执行中' },
  success: { color: 'success', text: '成功' },
  failed: { color: 'error', text: '失败' },
  rolled_back: { color: 'warning', text: '已回退' },
};

const ACTION_TEXT: Record<string, string> = {
  on: '上电',
  off: '断电',
  reset: '重启',
};

function newRequestId(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `pw-${Date.now()}-${random}`;
}

export default function PowerControlPage() {
  const access = useAccess();
  const [controlEnabled, setControlEnabled] = useState(false);
  const [page, setPage] = useState(1);
  const [approvalStatus, setApprovalStatus] = useState<string | undefined>();
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmRecord, setConfirmRecord] = useState<PowerControlRecord>();
  const [impact, setImpact] = useState<PowerImpactResult>();
  const [impactLoading, setImpactLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [rollbackRecord, setRollbackRecord] = useState<PowerControlRecord>();
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollingBack, setRollingBack] = useState(false);
  const [form] = Form.useForm();

  useEffect(() => {
    getPowerModuleHealth()
      .then((health) => setControlEnabled(Boolean(health.controlEnabled)))
      .catch(() => setControlEnabled(false));
  }, []);

  const loader = useCallback(
    () => getPowerControls({ page, pageSize: 20, approvalStatus }),
    [page, approvalStatus],
  );

  const { data, loading, error, refresh } = usePowerPolling(loader, {
    deps: [page, approvalStatus],
  });

  const openApply = () => {
    form.resetFields();
    form.setFieldsValue({ targetType: 'outlet', action: 'off' });
    setModalOpen(true);
  };

  const submitApply = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      await applyPowerControl({ ...values, requestId: newRequestId() });
      message.success('控制申请已提交，等待审批');
      setModalOpen(false);
      refresh();
    } finally {
      setSubmitting(false);
    }
  };

  const approve = async (record: PowerControlRecord, approved: boolean) => {
    try {
      await approvePowerControl(record.id, { approved });
      message.success(approved ? '已通过' : '已驳回');
      refresh();
    } catch (err) {
      message.error((err as Error).message || '审批失败');
    }
  };

  const execute = async (record: PowerControlRecord) => {
    setConfirmRecord(record);
    setImpact(undefined);
    setImpactLoading(true);
    try {
      const result = await runPowerImpact({ nodeId: record.assetId });
      setImpact(result);
    } catch {
      setImpact(undefined);
    } finally {
      setImpactLoading(false);
    }
  };

  const confirmExecute = async () => {
    if (!confirmRecord) return;
    setExecuting(true);
    try {
      await executePowerControl(confirmRecord.id, { dryRun: true });
      message.success('预执行完成（未下发真实指令）');
      setConfirmRecord(undefined);
      refresh();
    } catch (err) {
      message.error((err as Error).message || '执行失败');
    } finally {
      setExecuting(false);
    }
  };

  const canExecute = access.canPowerExecute;

  const submitRollback = async () => {
    if (!rollbackRecord) return;
    if (rollbackReason.trim().length < 2) {
      message.warning('请填写回退原因（至少 2 个字符）');
      return;
    }
    setRollingBack(true);
    try {
      await rollbackPowerControl(rollbackRecord.id, {
        reason: rollbackReason.trim(),
      });
      message.success('已回退并记录原因');
      setRollbackRecord(undefined);
      setRollbackReason('');
      refresh();
    } catch (err) {
      message.error((err as Error).message || '回退失败');
    } finally {
      setRollingBack(false);
    }
  };

  const columns = [
    {
      title: '申请',
      key: 'request',
      render: (_: unknown, row: PowerControlRecord) => (
        <div>
          <Typography.Text strong>
            {row.assetName || row.assetId} · {ACTION_TEXT[row.action] || row.action}
          </Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.requestId} · {row.targetType}/{row.targetKey}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    { title: '申请人', dataIndex: 'applicant', key: 'applicant', width: 100 },
    {
      title: '审批',
      dataIndex: 'approvalStatus',
      key: 'approvalStatus',
      width: 100,
      render: (value: string) => {
        const meta = APPROVAL_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '执行',
      key: 'execute',
      width: 200,
      render: (_: unknown, row: PowerControlRecord) => {
        const meta = EXEC_META[row.executeStatus] || {
          color: 'default',
          text: row.executeStatus,
        };
        return (
          <Space size={4} wrap>
            <Tag color={meta.color}>{meta.text}</Tag>
            {row.dryRun ? <Tag>预执行</Tag> : null}
          </Space>
        );
      },
    },
    {
      title: '原因',
      dataIndex: 'reason',
      key: 'reason',
      width: 200,
      ellipsis: true,
    },
    { title: '创建时间', dataIndex: 'createTime', key: 'createTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 210,
      render: (_: unknown, row: PowerControlRecord) => {
        if (!canExecute) return '--';
        const actions = [];
        if (row.approvalStatus === 'pending') {
          actions.push(
            <Typography.Link key="approve" onClick={() => approve(row, true)}>
              通过
            </Typography.Link>,
            <Typography.Link key="reject" onClick={() => approve(row, false)}>
              驳回
            </Typography.Link>,
          );
        }
        if (
          row.approvalStatus === 'approved' &&
          ['pending', 'failed', 'rolled_back'].includes(row.executeStatus)
        ) {
          actions.push(
            <Typography.Link key="execute" onClick={() => execute(row)}>
              执行（预执行）
            </Typography.Link>,
          );
        }
        if (row.executeStatus === 'success') {
          actions.push(
            <Typography.Link
              key="rollback"
              onClick={() => {
                setRollbackRecord(row);
                setRollbackReason('');
              }}
            >
              回退
            </Typography.Link>,
          );
        }
        return actions.length > 0 ? <Space size={8}>{actions}</Space> : '--';
      },
    },
  ];

  return (
    <PageContainer
      title="控制审批"
      subTitle="电源管理 · 申请、审批、执行与回读（默认预执行）"
    >
      {!canExecute ? (
        <Alert
          type="info"
          showIcon
          message="当前账号无「电源控制执行」权限（power:execute），控制入口仅只读"
          style={{ marginBottom: 16 }}
        />
      ) : null}
      {canExecute && !controlEnabled ? (
        <Alert
          type="warning"
          showIcon
          message="控制下发开关已关闭（POWER_CONTROL_ENABLED=false）：仅允许预执行，真实下发已禁用"
          style={{ marginBottom: 16 }}
        />
      ) : null}
      {error ? (
        <Alert
          type="error"
          showIcon
          message="控制申请加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Card
        size="small"
        title="控制申请"
        extra={
          <Space>
            <Typography.Link onClick={refresh}>刷新</Typography.Link>
            {canExecute ? (
              <Button type="primary" onClick={openApply}>
                发起申请
              </Button>
            ) : null}
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            allowClear
            placeholder="审批状态"
            style={{ width: 140 }}
            value={approvalStatus}
            onChange={(value) => {
              setPage(1);
              setApprovalStatus(value);
            }}
            options={[
              { value: 'pending', label: '待审批' },
              { value: 'approved', label: '已通过' },
              { value: 'rejected', label: '已驳回' },
            ]}
          />
        </Space>
        <Table
          size="small"
          loading={loading}
          rowKey="id"
          columns={columns}
          dataSource={data?.list || []}
          pagination={{
            current: page,
            pageSize: 20,
            total: data?.total || 0,
            showTotal: (count) => `共 ${count} 条申请`,
            onChange: setPage,
          }}
        />
      </Card>

      <Modal
        title="发起电源控制申请"
        open={modalOpen}
        confirmLoading={submitting}
        onOk={submitApply}
        onCancel={() => setModalOpen(false)}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="assetId"
            label="目标资产 ID"
            rules={[{ required: true, message: '请输入资产 ID' }]}
          >
            <Input placeholder="如 UPS-01" />
          </Form.Item>
          <Form.Item name="targetType" label="目标类型" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'outlet', label: '插座' },
                { value: 'breaker', label: '断路器' },
                { value: 'ups', label: 'UPS' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="targetKey"
            label="目标标识"
            rules={[{ required: true, message: '请输入目标标识' }]}
          >
            <Input placeholder="如 OUT-12" />
          </Form.Item>
          <Form.Item name="action" label="动作" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'on', label: '上电' },
                { value: 'off', label: '断电' },
                { value: 'reset', label: '重启' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="reason"
            label="申请原因"
            rules={[
              { required: true, message: '请输入原因' },
              { min: 5, message: '原因至少 5 个字符' },
            ]}
          >
            <Input.TextArea rows={3} placeholder="说明业务影响与回退方案" />
          </Form.Item>
          <Typography.Text type="secondary">
            提交后需他人审批，执行默认预执行；申请人与审批人不得相同。
          </Typography.Text>
        </Form>
      </Modal>

      <Modal
        title="回退控制"
        open={Boolean(rollbackRecord)}
        confirmLoading={rollingBack}
        okText="确认回退"
        onOk={submitRollback}
        onCancel={() => setRollbackRecord(undefined)}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="回退会按操作前状态反向执行一次，并写入审计"
          />
          <Typography.Text>
            {rollbackRecord?.assetName || rollbackRecord?.assetId} ·{' '}
            {ACTION_TEXT[rollbackRecord?.action || ''] || rollbackRecord?.action}
          </Typography.Text>
          <Input.TextArea
            rows={3}
            value={rollbackReason}
            placeholder="请填写回退原因（至少 2 个字符）"
            onChange={(event) => setRollbackReason(event.target.value)}
          />
        </Space>
      </Modal>

      <Modal
        title="执行确认（预执行）"
        open={Boolean(confirmRecord)}
        confirmLoading={executing}
        okText="确认执行"
        onOk={confirmExecute}
        onCancel={() => setConfirmRecord(undefined)}
        width={560}
      >
        {confirmRecord ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="预执行：仅校验链路并生成回执，不下发真实控制指令"
            />
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="目标">
                {confirmRecord.assetName || confirmRecord.assetId} ·{' '}
                {ACTION_TEXT[confirmRecord.action] || confirmRecord.action}
              </Descriptions.Item>
              <Descriptions.Item label="目标标识">
                {confirmRecord.targetType}/{confirmRecord.targetKey}
              </Descriptions.Item>
              <Descriptions.Item label="状态变化">
                {confirmRecord.action === 'off'
                  ? '运行 → 断电'
                  : confirmRecord.action === 'on'
                    ? '断电 → 运行'
                    : '重启（短暂中断）'}
              </Descriptions.Item>
              <Descriptions.Item label="回退方式">
                {confirmRecord.action === 'off'
                  ? '重新上电并确认负载恢复'
                  : confirmRecord.action === 'on'
                    ? '断开并恢复原状态'
                    : '按原运行模式重启'}
              </Descriptions.Item>
            </Descriptions>
            <div>
              <Typography.Text strong>影响预演</Typography.Text>
              {impactLoading ? (
                <div style={{ marginTop: 8 }}>
                  <Typography.Text type="secondary">正在计算影响面...</Typography.Text>
                </div>
              ) : impact ? (
                <Space size={24} style={{ marginTop: 8 }}>
                  <Statistic title="受影响资产" value={impact.affectedAssets} />
                  <Statistic title="受影响机柜" value={impact.affectedCabinets} />
                  <Statistic
                    title="受影响负载"
                    value={impact.affectedLoadKw ?? 0}
                    suffix="kW"
                  />
                </Space>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <Typography.Text type="secondary">
                    无法预演（节点未纳入供电拓扑），请人工确认影响面。
                  </Typography.Text>
                </div>
              )}
            </div>
          </Space>
        ) : null}
      </Modal>
    </PageContainer>
  );
}
