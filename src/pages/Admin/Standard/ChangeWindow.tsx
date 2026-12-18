import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  message,
  Modal,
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
import { getAllDatacenters } from '@/services/idc/datacenter';
import {
  createChangeWindow,
  deleteChangeWindow,
  getChangeWindows,
  PERMISSIONS,
  updateChangeWindow,
} from '@/services/admin';
import type { ChangeWindow } from '@/services/admin';

const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 0, label: '周日' },
];

const ChangeWindowPage: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [items, setItems] = useState<ChangeWindow[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string; code: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ChangeWindow | null>(null);
  const [form] = Form.useForm();

  const reload = useCallback(() => setItems(getChangeWindows()), []);

  useEffect(() => {
    reload();
    getAllDatacenters()
      .then((res) => setRooms(res.data || []))
      .catch(() => setRooms([]));
  }, [reload]);

  const openEditor = (record?: ChangeWindow) => {
    setEditing(record ?? null);
    form.setFieldsValue(
      record ?? {
        name: '',
        weekdays: [1, 2, 3, 4, 5],
        startTime: '00:00',
        endTime: '06:00',
        roomIds: [],
        freeze: false,
        enabled: true,
      },
    );
    setOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    if (editing) {
      updateChangeWindow(editing.id, values);
      message.success('变更窗口已更新');
    } else {
      createChangeWindow(values);
      message.success('变更窗口已创建');
    }
    setOpen(false);
    setEditing(null);
    reload();
  };

  const columns = [
    { title: '窗口名称', dataIndex: 'name', width: 170 },
    {
      title: '适用星期',
      dataIndex: 'weekdays',
      width: 200,
      render: (value: number[]) =>
        value.map((day) => WEEKDAYS.find((item) => item.value === day)?.label).join('、'),
    },
    {
      title: '时间段',
      key: 'time',
      width: 130,
      render: (_: unknown, record: ChangeWindow) =>
        `${record.startTime} - ${record.endTime}`,
    },
    {
      title: '适用机房',
      dataIndex: 'roomIds',
      render: (value: string[]) =>
        value.length
          ? value
              .map((id) => rooms.find((room) => room.id === id)?.name || id)
              .join('、')
          : '全部机房',
    },
    {
      title: '类型',
      dataIndex: 'freeze',
      width: 100,
      render: (value: boolean) =>
        value ? <Tag color="red">冻结期</Tag> : <Tag color="blue">可变更</Tag>,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (value: boolean, record: ChangeWindow) => (
        <Switch
          size="small"
          checked={value}
          disabled={!canWrite}
          onChange={(checked) => {
            updateChangeWindow(record.id, { enabled: checked });
            reload();
          }}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: ChangeWindow) => (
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
            title="确认删除该变更窗口？"
            disabled={!canWrite}
            onConfirm={() => {
              deleteChangeWindow(record.id);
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
            新建变更窗口
          </Button>
        )
      }
    >
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message="变更窗口与冻结期"
        description="冻结期启用后，变更工单在前端创建时会给出风险提示；时间窗口用于约束变更实施时段。"
      />
      <Card>
        <Table<ChangeWindow>
          rowKey="id"
          dataSource={items}
          columns={columns}
          pagination={false}
        />
      </Card>
      <Modal
        title={editing ? '编辑变更窗口' : '新建变更窗口'}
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
            label="窗口名称"
            rules={[{ required: true, message: '请输入窗口名称' }]}
          >
            <Input placeholder="如：工作日夜间窗口" />
          </Form.Item>
          <Form.Item
            name="weekdays"
            label="适用星期"
            rules={[{ required: true, message: '请选择适用星期' }]}
          >
            <Select mode="multiple" options={WEEKDAYS} />
          </Form.Item>
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item name="startTime" label="开始时间">
              <Input style={{ width: 120 }} placeholder="00:00" />
            </Form.Item>
            <Form.Item name="endTime" label="结束时间">
              <Input style={{ width: 120 }} placeholder="06:00" />
            </Form.Item>
          </Space>
          <Form.Item name="roomIds" label="适用机房（留空表示全部）">
            <Select
              mode="multiple"
              allowClear
              options={rooms.map((room) => ({
                value: room.id,
                label: `${room.name}（${room.code}）`,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="freeze"
            label="冻结期（禁止提交高风险变更）"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default ChangeWindowPage;
