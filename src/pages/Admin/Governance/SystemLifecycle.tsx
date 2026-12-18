import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Form, Input, InputNumber, message, Modal, Popconfirm, Select, Tag } from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createLifecycleArchive,
  deleteLifecycleArchive,
  getLifecycleArchives,
  LIFECYCLE_STAGE_OPTIONS,
  updateLifecycleArchive,
  type LifecycleArchive,
  type LifecycleQuery,
} from '@/services/governance/systematization';

const STAGE_LABEL = Object.fromEntries(LIFECYCLE_STAGE_OPTIONS.map((item) => [item.value, item.label]));
const STAGE_COLOR: Record<string, string> = {
  transfer: 'blue',
  maintain: 'cyan',
  retire: 'orange',
  archive: 'purple',
  restore: 'green',
  sample_check: 'geekblue',
};

interface LifecycleFormValues extends Omit<Partial<LifecycleArchive>, 'snapshot'> {
  snapshotText?: string;
}

const SystemLifecycle: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<LifecycleFormValues>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LifecycleArchive | null>(null);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ entityType: 'device', stage: 'retire', action: 'retire', status: 1 });
    setOpen(true);
  };

  const openEdit = (record: LifecycleArchive) => {
    setEditing(record);
    form.setFieldsValue({
      ...record,
      snapshotText: record.snapshot ? JSON.stringify(record.snapshot, null, 2) : '',
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    let snapshot: unknown = null;
    if (values.snapshotText) {
      try {
        snapshot = JSON.parse(values.snapshotText);
      } catch {
        message.error('资产快照不是合法 JSON');
        return;
      }
    }
    const { snapshotText, ...rest } = values;
    const payload: Partial<LifecycleArchive> = { ...rest, snapshot };
    try {
      if (editing) {
        await updateLifecycleArchive(editing.id, payload);
        message.success('生命周期记录已更新');
      } else {
        await createLifecycleArchive(payload);
        message.success('生命周期记录已创建');
      }
      setOpen(false);
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const columns: ProColumns<LifecycleArchive>[] = [
    { title: '关键字', dataIndex: 'keyword', hideInTable: true, fieldProps: { placeholder: '归档单号 / 资产 / 审计索引' } },
    { title: '归档单号', dataIndex: 'archiveNo', width: 170, copyable: true },
    { title: '资产编码', dataIndex: 'assetCode', width: 150 },
    { title: '资产名称', dataIndex: 'assetName', width: 160 },
    {
      title: '阶段',
      dataIndex: 'stage',
      width: 110,
      valueEnum: Object.fromEntries(LIFECYCLE_STAGE_OPTIONS.map((item) => [item.value, { text: item.label }])),
      render: (_, record) => <Tag color={STAGE_COLOR[record.stage]}>{STAGE_LABEL[record.stage] || record.stage}</Tag>,
    },
    { title: '动作', dataIndex: 'action', width: 120 },
    { title: '审计索引', dataIndex: 'auditIndex', width: 170 },
    { title: '操作人', dataIndex: 'operator', width: 110 },
    { title: '操作时间', dataIndex: 'operateTime', width: 165 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '有效' }, '0': { text: '作废' } },
      render: (_, record) => (record.status === 1 ? <Tag color="green">有效</Tag> : <Tag>作废</Tag>),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 130,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该生命周期记录？"
                onConfirm={async () => {
                  await deleteLifecycleArchive(record.id);
                  message.success('已删除');
                  actionRef.current?.reload();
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

  return (
    <PageContainer subTitle="传输/维护/退役/归档恢复/抽检验证；退役资产保留审计索引与快照">
      <ProTable<LifecycleArchive, LifecycleQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="生命周期归档"
        search={{ labelWidth: 'auto' }}
        scroll={{ x: 1400 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getLifecycleArchives({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              stage: params.stage,
              entityType: params.entityType,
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
                  登记归档
                </Button>,
              ]
            : []
        }
      />

      <Modal title={editing ? '编辑生命周期记录' : '登记生命周期'} open={open} onCancel={() => setOpen(false)} onOk={submit} width={680} destroyOnHidden>
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="archiveNo" label="归档单号" rules={[{ required: true, message: '请输入归档单号' }]}>
            <Input placeholder="ARC_202611_001" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="entityType" label="资产类型" rules={[{ required: true }]}>
            <Select options={[{ label: '机房', value: 'datacenter' }, { label: '机柜', value: 'cabinet' }, { label: '设备', value: 'device' }]} />
          </Form.Item>
          <Form.Item name="assetId" label="资产 ID"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="assetCode" label="资产编码"><Input placeholder="SRV-001" /></Form.Item>
          <Form.Item name="assetName" label="资产名称"><Input /></Form.Item>
          <Form.Item name="stage" label="阶段" rules={[{ required: true }]}>
            <Select options={LIFECYCLE_STAGE_OPTIONS} />
          </Form.Item>
          <Form.Item name="action" label="动作" rules={[{ required: true }]}>
            <Select
              options={[
                { label: '创建', value: 'create' },
                { label: '更新', value: 'update' },
                { label: '退役', value: 'retire' },
                { label: '归档', value: 'archive' },
                { label: '归档恢复', value: 'restore' },
                { label: '抽检验证', value: 'sample_verify' },
              ]}
            />
          </Form.Item>
          <Form.Item name="auditIndex" label="审计索引"><Input placeholder="可检索的退役审计索引" /></Form.Item>
          <Form.Item name="snapshotText" label="资产快照（JSON）">
            <Input.TextArea rows={5} placeholder='{"assetCode":"SRV-001","status":"retired"}' />
          </Form.Item>
          <Form.Item name="archiveReason" label="归档/退役原因"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="operator" label="操作人"><Input placeholder="默认当前用户" /></Form.Item>
          <Form.Item name="operateTime" label="操作时间"><Input placeholder="留空则取当前时间" /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '有效', value: 1 }, { label: '作废', value: 0 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SystemLifecycle;
