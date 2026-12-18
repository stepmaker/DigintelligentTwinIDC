import { PageContainer } from '@ant-design/pro-components';
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  message,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
} from 'antd';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import CIReferencer from '@/pages/WorkOrder/components/CIReferencer';
import type {
  SlaPolicy,
  TicketTemplate,
  TicketTypeCode,
} from '@/services/admin';
import {
  createTicketTemplate,
  deleteTicketTemplate,
  getSlaPolicies,
  getTicketTemplates,
  PERMISSIONS,
  updateTicketTemplate,
} from '@/services/admin';
import type { CIBinding } from '@/services/workorder';

const TYPE_LABEL: Record<TicketTypeCode, string> = {
  incident: '故障',
  change: '变更',
  service_request: '服务请求',
};

const TicketTemplatePage: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [items, setItems] = useState<TicketTemplate[]>([]);
  const [policies, setPolicies] = useState<SlaPolicy[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TicketTemplate | null>(null);
  const [form] = Form.useForm();

  const reload = useCallback(() => {
    setItems(getTicketTemplates());
    setPolicies(getSlaPolicies());
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const openEditor = (record?: TicketTemplate) => {
    setEditing(record ?? null);
    form.setFieldsValue(
      record
        ? { ...record, ciBindings: record.ciBindings ?? [] }
        : {
            name: '',
            ticketType: 'incident',
            titleTemplate: '',
            descriptionTemplate: '',
            ciBindings: [],
            slaPolicyId: undefined,
            enabled: true,
          },
    );
    setOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    if (editing) {
      updateTicketTemplate(editing.id, values);
      message.success('工单模板已更新');
    } else {
      createTicketTemplate(values);
      message.success('工单模板已创建');
    }
    setOpen(false);
    setEditing(null);
    reload();
  };

  const columns = [
    { title: '模板名称', dataIndex: 'name', width: 160 },
    {
      title: '工单类型',
      dataIndex: 'ticketType',
      width: 110,
      render: (value: TicketTypeCode) => (
        <Tag
          color={
            value === 'incident' ? 'red' : value === 'change' ? 'blue' : 'green'
          }
        >
          {TYPE_LABEL[value]}
        </Tag>
      ),
    },
    {
      title: '标题模板',
      dataIndex: 'titleTemplate',
      render: (value: string) => <code>{value}</code>,
    },
    {
      title: 'SLA 策略',
      dataIndex: 'slaPolicyId',
      width: 120,
      render: (value?: string) =>
        policies.find((item) => item.id === value)?.name || '—',
    },
    {
      title: 'CI 模板',
      dataIndex: 'ciBindings',
      width: 200,
      ellipsis: true,
      render: (value: CIBinding[] = []) =>
        value.length ? value.map((ci) => ci.name).join('、') : '—',
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (value: boolean, record: TicketTemplate) => (
        <Switch
          size="small"
          checked={value}
          disabled={!canWrite}
          onChange={(checked) => {
            updateTicketTemplate(record.id, { enabled: checked });
            reload();
          }}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: TicketTemplate) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            icon={<Edit3 size={14} />}
            disabled={!canWrite}
            onClick={() => openEditor(record)}
          >
            编辑
          </Button>
          <Popconfirm
            title="确认删除该模板？"
            disabled={!canWrite}
            onConfirm={() => {
              deleteTicketTemplate(record.id);
              message.success('已删除');
              reload();
            }}
          >
            <Button
              type="link"
              size="small"
              danger
              disabled={!canWrite}
              icon={<Trash2 size={14} />}
            >
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer
      extra={
        canWrite && (
          <Button
            type="primary"
            icon={<Plus size={14} />}
            onClick={() => openEditor()}
          >
            新建工单模板
          </Button>
        )
      }
    >
      <Card>
        <Table<TicketTemplate>
          rowKey="id"
          dataSource={items}
          columns={columns}
          pagination={false}
        />
      </Card>
      <Modal
        title={editing ? '编辑工单模板' : '新建工单模板'}
        open={open}
        onCancel={() => {
          setOpen(false);
          setEditing(null);
        }}
        onOk={handleSave}
        okText="保存"
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="模板名称"
            rules={[{ required: true, message: '请输入模板名称' }]}
          >
            <Input placeholder="如：设备故障处理" />
          </Form.Item>
          <Form.Item name="ticketType" label="工单类型">
            <Select
              options={[
                { value: 'incident', label: '故障工单' },
                { value: 'change', label: '变更工单' },
                { value: 'service_request', label: '服务请求' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="titleTemplate"
            label="标题模板（支持 {设备名称} 等占位符）"
            rules={[{ required: true, message: '请输入标题模板' }]}
          >
            <Input placeholder="【故障】{设备名称} {故障现象}" />
          </Form.Item>
          <Form.Item name="descriptionTemplate" label="描述模板">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item name="slaPolicyId" label="默认 SLA 策略">
            <Select
              allowClear
              options={policies.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
          </Form.Item>
          <Form.Item name="ciBindings" label="CI 模板（机房 / 机柜 / 设备）">
            <CIReferencer disabled={!canWrite} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default TicketTemplatePage;
