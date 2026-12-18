import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Button,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
} from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createValueRange,
  deleteValueRange,
  ENTITY_OPTIONS,
  getValueRanges,
  updateValueRange,
} from '@/services/governance/standard';
import type { ValueRange, ValueRangeQuery } from '@/services/governance/types';

const ENTITY_ENUM = Object.fromEntries(
  ENTITY_OPTIONS.map((item) => [item.value, { text: item.label }]),
);

const RANGE_TYPE_LABEL: Record<string, string> = {
  enum: '枚举',
  number: '数值',
  date: '日期',
};

const entityLabel = (value: string) =>
  ENTITY_OPTIONS.find((item) => item.value === value)?.label ?? value;

const StandardDomain: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<ValueRange>();
  const rangeType = Form.useWatch('rangeType', form);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ValueRange | null>(null);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ status: 1, rangeType: 'enum' });
    setOpen(true);
  };

  const openEdit = (record: ValueRange) => {
    const { enumValues, ...rest } = record;
    setEditing(record);
    form.setFieldsValue({
      ...rest,
      enumValues: enumValues || [],
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const payload: Partial<ValueRange> = { ...values };
    if (values.rangeType === 'enum') {
      payload.minValue = null;
      payload.maxValue = null;
    } else {
      payload.enumValues = null;
    }
    if (editing) {
      await updateValueRange(editing.id, payload);
      message.success('值域标准已更新');
    } else {
      await createValueRange(payload);
      message.success('值域标准已创建');
    }
    setOpen(false);
    actionRef.current?.reload();
  };

  const columns: ProColumns<ValueRange>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '编码 / 名称' },
    },
    {
      title: '目标实体',
      dataIndex: 'targetEntity',
      valueEnum: ENTITY_ENUM,
      width: 100,
      render: (_, record) => (
        <Tag color="geekblue">{entityLabel(record.targetEntity)}</Tag>
      ),
    },
    { title: '值域编码', dataIndex: 'rangeCode', copyable: true, width: 170 },
    { title: '值域名称', dataIndex: 'rangeName', width: 160 },
    { title: '目标字段', dataIndex: 'targetField', width: 140 },
    {
      title: '类型',
      dataIndex: 'rangeType',
      width: 90,
      valueEnum: {
        enum: { text: '枚举' },
        number: { text: '数值' },
        date: { text: '日期' },
      },
      render: (_, record) => (
        <Tag color="purple">{RANGE_TYPE_LABEL[record.rangeType] ?? record.rangeType}</Tag>
      ),
    },
    {
      title: '取值',
      dataIndex: 'enumValues',
      hideInSearch: true,
      render: (_, record) => {
        if (record.rangeType === 'enum') {
          return (
            <Space size={4} wrap>
              {(record.enumValues || []).map((value) => (
                <Tag key={value}>{value}</Tag>
              ))}
            </Space>
          );
        }
        if (record.rangeType === 'number') {
          return (
            <span>
              {record.minValue ?? '-∞'} ~ {record.maxValue ?? '+∞'}
            </span>
          );
        }
        return <span>—</span>;
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '启用' }, '0': { text: '停用' } },
      render: (_, record) =>
        record.status === 1 ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="default">停用</Tag>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 150,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该值域标准？"
                onConfirm={async () => {
                  await deleteValueRange(record.id);
                  message.success('值域标准已删除');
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
    <PageContainer subTitle="定义字段允许的取值范围与枚举集合">
      <ProTable<ValueRange, ValueRangeQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="值域标准"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getValueRanges({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              targetEntity: params.targetEntity,
              rangeType: params.rangeType,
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
                  新建值域
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={editing ? '编辑值域标准' : '新建值域标准'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        width={620}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="rangeCode"
            label="值域编码"
            rules={[
              { required: true, message: '请输入值域编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editing)} placeholder="device_status_enum" />
          </Form.Item>
          <Form.Item
            name="rangeName"
            label="值域名称"
            rules={[{ required: true, message: '请输入值域名称' }]}
          >
            <Input placeholder="设备状态枚举" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="targetEntity"
              label="目标实体"
              rules={[{ required: true, message: '请选择目标实体' }]}
              style={{ flex: 1 }}
            >
              <Select options={ENTITY_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="targetField"
              label="目标字段"
              rules={[{ required: true, message: '请输入目标字段' }]}
              style={{ flex: 1 }}
            >
              <Input placeholder="status" />
            </Form.Item>
          </Space>
          <Form.Item
            name="rangeType"
            label="值域类型"
            rules={[{ required: true, message: '请选择值域类型' }]}
          >
            <Select
              options={[
                { label: '枚举', value: 'enum' },
                { label: '数值', value: 'number' },
                { label: '日期', value: 'date' },
              ]}
            />
          </Form.Item>
          {rangeType === 'enum' ? (
            <Form.Item
              name="enumValues"
              label="枚举值"
              rules={[{ required: true, message: '请至少输入一个枚举值' }]}
            >
              <Select mode="tags" placeholder="输入后回车，如 in_use" />
            </Form.Item>
          ) : null}
          {rangeType === 'number' ? (
            <Space size={12} style={{ display: 'flex' }}>
              <Form.Item name="minValue" label="最小值" style={{ flex: 1 }}>
                <InputNumber style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="maxValue" label="最大值" style={{ flex: 1 }}>
                <InputNumber style={{ width: '100%' }} />
              </Form.Item>
            </Space>
          ) : null}
          <Form.Item name="status" label="状态" initialValue={1}>
            <Select
              options={[
                { label: '启用', value: 1 },
                { label: '停用', value: 0 },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default StandardDomain;
