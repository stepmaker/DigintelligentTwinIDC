import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
} from 'antd';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  createSlaPolicy,
  deleteSlaPolicy,
  getSlaPolicies,
  PERMISSIONS,
  updateSlaPolicy,
} from '@/services/admin';
import type { SlaPolicy as SlaPolicyType } from '@/services/admin';

const SlaPolicyPage: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [items, setItems] = useState<SlaPolicyType[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SlaPolicyType | null>(null);
  const [form] = Form.useForm();

  const reload = useCallback(() => setItems(getSlaPolicies()), []);

  useEffect(() => {
    reload();
  }, [reload]);

  const openEditor = (record?: SlaPolicyType) => {
    setEditing(record ?? null);
    form.setFieldsValue(
      record ?? {
        name: '',
        priority: 3,
        responseMinutes: 60,
        resolveMinutes: 480,
        warnPercent: 25,
        enabled: true,
      },
    );
    setOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    if (editing) {
      updateSlaPolicy(editing.id, values);
      message.success('SLA 策略已更新');
    } else {
      createSlaPolicy(values);
      message.success('SLA 策略已创建');
    }
    setOpen(false);
    setEditing(null);
    reload();
  };

  const columns = [
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 100,
      render: (value: number) => (
        <Tag color={value <= 2 ? 'red' : value === 3 ? 'orange' : 'green'}>
          P{value}
        </Tag>
      ),
    },
    { title: '策略名称', dataIndex: 'name', width: 160 },
    {
      title: '响应时限',
      dataIndex: 'responseMinutes',
      width: 130,
      render: (value: number) => `${value} 分钟`,
    },
    {
      title: '解决时限',
      dataIndex: 'resolveMinutes',
      width: 140,
      render: (value: number) => `${value} 分钟`,
    },
    {
      title: '预警阈值',
      dataIndex: 'warnPercent',
      width: 120,
      render: (value: number) => `剩余 ${value}%`,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 90,
      render: (value: boolean, record: SlaPolicyType) => (
        <Switch
          size="small"
          checked={value}
          disabled={!canWrite}
          onChange={(checked) => {
            updateSlaPolicy(record.id, { enabled: checked });
            reload();
          }}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: SlaPolicyType) => (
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
            title="确认删除该 SLA 策略？"
            disabled={!canWrite}
            onConfirm={() => {
              deleteSlaPolicy(record.id);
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
          <Button type="primary" icon={<Plus size={14} />} onClick={() => openEditor()}>
            新建 SLA 策略
          </Button>
        )
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="SLA 策略按优先级（P1~P5）定义响应 / 解决时限"
        description="工单创建时按优先级矩阵自动匹配策略；服务目录也可绑定默认策略。"
      />
      <Card>
        <Table<SlaPolicyType>
          rowKey="id"
          dataSource={items}
          columns={columns}
          pagination={false}
        />
      </Card>
      <Modal
        title={editing ? '编辑 SLA 策略' : '新建 SLA 策略'}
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
            label="策略名称"
            rules={[{ required: true, message: '请输入策略名称' }]}
          >
            <Input placeholder="如：P2 高" />
          </Form.Item>
          <Form.Item name="priority" label="适用优先级">
            <InputNumber min={1} max={5} style={{ width: '100%' }} />
          </Form.Item>
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item name="responseMinutes" label="响应时限（分钟）">
              <InputNumber min={1} max={10080} />
            </Form.Item>
            <Form.Item name="resolveMinutes" label="解决时限（分钟）">
              <InputNumber min={1} max={43200} />
            </Form.Item>
            <Form.Item name="warnPercent" label="预警阈值（%）">
              <InputNumber min={1} max={100} />
            </Form.Item>
          </Space>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SlaPolicyPage;
