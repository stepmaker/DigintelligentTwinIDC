import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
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
  Typography,
} from 'antd';
import { FlaskConical, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createCodeSpec,
  deleteCodeSpec,
  ENTITY_OPTIONS,
  getCodeSpecs,
  updateCodeSpec,
  validateCodeValues,
} from '@/services/governance/standard';
import type { CodeSpec, CodeSpecQuery } from '@/services/governance/types';

const ENTITY_ENUM = Object.fromEntries(
  ENTITY_OPTIONS.map((item) => [item.value, { text: item.label }]),
);

const entityLabel = (value: string) =>
  ENTITY_OPTIONS.find((item) => item.value === value)?.label ?? value;

const StandardCoding: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const canExecute = hasPerm(PERMISSIONS.GOVERNANCE_EXECUTE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<CodeSpec>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CodeSpec | null>(null);

  const [testOpen, setTestOpen] = useState(false);
  const [specOptions, setSpecOptions] = useState<{ label: string; value: string }[]>([]);
  const [testValues, setTestValues] = useState('DC-BJ01\nDC-bj01\nXX-1');
  const [testSpec, setTestSpec] = useState<string | undefined>();
  const [testResults, setTestResults] = useState<
    { value: string; valid: boolean }[] | null
  >(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!testOpen) return;
    getCodeSpecs({ page: 1, pageSize: 200 })
      .then((result) => {
        setSpecOptions(
          result.list.map((item) => ({
            label: `${item.specName}（${item.specCode}）`,
            value: item.specCode,
          })),
        );
      })
      .catch((error: Error) => message.error(error.message));
  }, [testOpen]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ status: 1 });
    setOpen(true);
  };

  const openEdit = (record: CodeSpec) => {
    setEditing(record);
    form.setFieldsValue(record);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    if (editing) {
      await updateCodeSpec(editing.id, values);
      message.success('编码规范已更新');
    } else {
      await createCodeSpec(values);
      message.success('编码规范已创建');
    }
    setOpen(false);
    actionRef.current?.reload();
  };

  const runTest = async () => {
    const values = testValues
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
    if (values.length === 0) {
      message.warning('请输入至少一个待校验值');
      return;
    }
    setTesting(true);
    try {
      const result = await validateCodeValues({
        specCode: testSpec,
        values,
      });
      setTestResults(result.results);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const columns: ProColumns<CodeSpec>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '规范编码 / 名称 / 字段' },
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
    { title: '规范编码', dataIndex: 'specCode', copyable: true, width: 150 },
    { title: '规范名称', dataIndex: 'specName', width: 150 },
    { title: '目标字段', dataIndex: 'targetField', width: 140 },
    {
      title: '正则',
      dataIndex: 'regex',
      hideInSearch: true,
      render: (_, record) => (
        <Typography.Text code ellipsis style={{ maxWidth: 260 }}>
          {record.regex}
        </Typography.Text>
      ),
    },
    {
      title: '示例',
      dataIndex: 'example',
      width: 140,
      hideInSearch: true,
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
                title="确认删除该编码规范？"
                onConfirm={async () => {
                  await deleteCodeSpec(record.id);
                  message.success('编码规范已删除');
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
    <PageContainer subTitle="维护机房、机柜、设备、IP 等对象的编码与格式规则">
      <ProTable<CodeSpec, CodeSpecQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="编码规范"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getCodeSpecs({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              targetEntity: params.targetEntity,
              status: params.status,
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
        toolBarRender={() => [
          canExecute ? (
            <Button
              key="test"
              icon={<FlaskConical size={16} />}
              onClick={() => {
                setTestResults(null);
                setTestOpen(true);
              }}
            >
              编码试算
            </Button>
          ) : null,
          canWrite ? (
            <Button key="add" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
              新建规范
            </Button>
          ) : null,
        ]}
      />

      <Modal
        title={editing ? '编辑编码规范' : '新建编码规范'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        width={640}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="specCode"
            label="规范编码"
            rules={[
              { required: true, message: '请输入规范编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editing)} placeholder="dc_code" />
          </Form.Item>
          <Form.Item
            name="specName"
            label="规范名称"
            rules={[{ required: true, message: '请输入规范名称' }]}
          >
            <Input placeholder="机房编码" />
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
              rules={[
                { required: true, message: '请输入目标字段' },
                {
                  pattern: /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/,
                  message: '字母开头，仅含字母、数字、下划线',
                },
              ]}
              style={{ flex: 1 }}
            >
              <Input placeholder="code" />
            </Form.Item>
          </Space>
          <Form.Item
            name="regex"
            label="正则表达式"
            rules={[{ required: true, message: '请输入正则表达式' }]}
          >
            <Input.TextArea rows={3} placeholder="^DC-[A-Z0-9]{3,8}$" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="prefix" label="前缀" style={{ flex: 1 }}>
              <Input placeholder="DC-" />
            </Form.Item>
            <Form.Item name="minLen" label="最小长度" style={{ flex: 1 }}>
              <InputNumber min={0} max={255} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="maxLen" label="最大长度" style={{ flex: 1 }}>
              <InputNumber min={0} max={255} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="example" label="示例值">
            <Input placeholder="DC-BJ01" />
          </Form.Item>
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

      <Modal
        title="编码试算"
        open={testOpen}
        onCancel={() => setTestOpen(false)}
        onOk={runTest}
        okText="执行校验"
        confirmLoading={testing}
        width={640}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%', marginTop: 12 }}>
          <Select
            allowClear
            placeholder="选择编码规范（留空则手动输入正则）"
            options={specOptions}
            value={testSpec}
            onChange={setTestSpec}
            style={{ width: '100%' }}
          />
          <Input.TextArea
            rows={5}
            value={testValues}
            onChange={(event) => setTestValues(event.target.value)}
            placeholder="每行一个待校验值"
          />
          {testResults ? (
            <Alert
              type={testResults.every((item) => item.valid) ? 'success' : 'warning'}
              showIcon
              message={`共 ${testResults.length} 项，通过 ${
                testResults.filter((item) => item.valid).length
              } 项`}
              description={
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {testResults.map((item) => (
                    <Space key={item.value}>
                      <Tag color={item.valid ? 'green' : 'red'}>
                        {item.valid ? '通过' : '不通过'}
                      </Tag>
                      <Typography.Text code>{item.value}</Typography.Text>
                    </Space>
                  ))}
                </div>
              }
            />
          ) : null}
        </Space>
      </Modal>
    </PageContainer>
  );
};

export default StandardCoding;
