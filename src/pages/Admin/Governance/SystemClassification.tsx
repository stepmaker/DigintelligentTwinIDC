import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Form, Input, message, Modal, Popconfirm, Select, Switch, Tag } from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createDataClass,
  DATA_LEVEL_OPTIONS,
  deleteDataClass,
  getDataClasses,
  MASK_POLICY_OPTIONS,
  updateDataClass,
  type DataClass,
  type DataClassQuery,
} from '@/services/governance/systematization';

const LEVEL_COLOR: Record<string, string> = { L1: 'green', L2: 'blue', L3: 'orange', L4: 'red' };
const MASK_LABEL = Object.fromEntries(MASK_POLICY_OPTIONS.map((item) => [item.value, item.label]));

const SystemClassification: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<DataClass>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DataClass | null>(null);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ targetType: 'field', dataLevel: 'L2', maskPolicy: 'none', sensitiveFlag: 0, monitorEnabled: 1 });
    setOpen(true);
  };

  const openEdit = (record: DataClass) => {
    setEditing(record);
    form.setFieldsValue(record);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing) {
        await updateDataClass(editing.id, values);
        message.success('分级条目已更新');
      } else {
        await createDataClass(values);
        message.success('分级条目已创建');
      }
      setOpen(false);
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const columns: ProColumns<DataClass>[] = [
    { title: '关键字', dataIndex: 'keyword', hideInTable: true, fieldProps: { placeholder: '编码 / 实体 / 字段' } },
    {
      title: '分级',
      dataIndex: 'dataLevel',
      width: 100,
      valueEnum: Object.fromEntries(DATA_LEVEL_OPTIONS.map((item) => [item.value, { text: item.label }])),
      render: (_, record) => {
        const item = DATA_LEVEL_OPTIONS.find((o) => o.value === record.dataLevel);
        return <Tag color={LEVEL_COLOR[record.dataLevel]}>{item?.label ?? record.dataLevel}</Tag>;
      },
    },
    { title: '条目编码', dataIndex: 'classCode', width: 170, copyable: true },
    {
      title: '分类对象',
      dataIndex: 'targetType',
      width: 100,
      valueEnum: { entity: { text: '实体' }, field: { text: '字段' }, service: { text: '服务' } },
    },
    { title: '实体', dataIndex: 'entityCode', width: 130 },
    { title: '字段', dataIndex: 'fieldCode', width: 140 },
    {
      title: '敏感',
      dataIndex: 'sensitiveFlag',
      width: 90,
      valueEnum: { '1': { text: '敏感' }, '0': { text: '一般' } },
      render: (_, record) => (record.sensitiveFlag === 1 ? <Tag color="red">敏感</Tag> : <Tag>一般</Tag>),
    },
    {
      title: '脱敏策略',
      dataIndex: 'maskPolicy',
      width: 120,
      valueEnum: Object.fromEntries(MASK_POLICY_OPTIONS.map((item) => [item.value, { text: item.label }])),
      render: (_, record) => <Tag color="purple">{MASK_LABEL[record.maskPolicy] || record.maskPolicy}</Tag>,
    },
    {
      title: '风险监测',
      dataIndex: 'monitorEnabled',
      width: 100,
      hideInSearch: true,
      render: (_, record) => (record.monitorEnabled === 1 ? <Tag color="green">已纳入</Tag> : <Tag>未纳入</Tag>),
    },
    {
      title: '风险等级',
      dataIndex: 'riskLevel',
      width: 100,
      hideInSearch: true,
      render: (_, record) => record.riskLevel || '-',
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
                title="确认删除该分级条目？"
                onConfirm={async () => {
                  await deleteDataClass(record.id);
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
    <PageContainer subTitle="L1–L4 分类分级、敏感识别、脱敏策略与风险监测">
      <ProTable<DataClass, DataClassQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="数据分类分级"
        search={{ labelWidth: 'auto' }}
        scroll={{ x: 1250 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getDataClasses({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              dataLevel: params.dataLevel,
              targetType: params.targetType,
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
                  新建分级条目
                </Button>,
              ]
            : []
        }
      />

      <Modal title={editing ? '编辑分级条目' : '新建分级条目'} open={open} onCancel={() => setOpen(false)} onOk={submit} width={620} destroyOnHidden>
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="classCode" label="条目编码" rules={[{ required: true, message: '请输入条目编码' }]}>
            <Input placeholder="CLS_IP_ADDR" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="targetType" label="分类对象" rules={[{ required: true }]}>
            <Select options={[{ label: '实体', value: 'entity' }, { label: '字段', value: 'field' }, { label: '服务', value: 'service' }]} />
          </Form.Item>
          <Form.Item name="entityCode" label="实体编码"><Input placeholder="如：device / server / cabinet" /></Form.Item>
          <Form.Item name="fieldCode" label="字段编码"><Input placeholder="如：management_ip / asset_name" /></Form.Item>
          <Form.Item name="dataLevel" label="数据分级" rules={[{ required: true }]}>
            <Select options={DATA_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="category" label="数据类别">
            <Select
              allowClear
              options={[
                { label: '一般数据', value: 'general' },
                { label: '个人信息', value: 'personal' },
                { label: '重要数据', value: 'important' },
                { label: '核心数据', value: 'core' },
              ]}
            />
          </Form.Item>
          <Form.Item name="sensitiveFlag" label="敏感字段" valuePropName="checked" getValueFromEvent={(checked) => (checked ? 1 : 0)} getValueProps={(value) => ({ checked: value === 1 })}>
            <Switch />
          </Form.Item>
          <Form.Item name="maskPolicy" label="脱敏策略" rules={[{ required: true }]}>
            <Select options={MASK_POLICY_OPTIONS} />
          </Form.Item>
          <Form.Item name="monitorEnabled" label="纳入风险监测" valuePropName="checked" getValueFromEvent={(checked) => (checked ? 1 : 0)} getValueProps={(value) => ({ checked: value === 1 })}>
            <Switch />
          </Form.Item>
          <Form.Item name="riskLevel" label="风险等级">
            <Select allowClear options={[{ label: '低', value: 'low' }, { label: '中', value: 'medium' }, { label: '高', value: 'high' }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SystemClassification;
