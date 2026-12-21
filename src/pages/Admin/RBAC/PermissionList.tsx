import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Form,
  message,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { Edit3 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { getAllDatacenters } from '@/services/idc/datacenter';
import { fetchUsers, PERMISSIONS, updateUser } from '@/services/admin';
import type { AdminUser, DataScope } from '@/services/admin';

interface RoomOption {
  id: string;
  name: string;
  code: string;
}

const SCOPE_LABEL: Record<DataScope['type'], string> = {
  all: '全部机房',
  rooms: '指定机房',
  teams: '指定班组',
};

const ROLE_LABEL: Record<string, string> = {
  admin: '系统管理员',
  engineer: '数据工程师',
  operator: '运维操作员',
  viewer: '只读用户',
};

const PermissionList: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const scopeType = Form.useWatch('type', form) as DataScope['type'] | undefined;

  const reload = useCallback(async () => {
    try {
      setUsers(await fetchUsers());
    } catch (error) {
      message.error(error instanceof Error ? error.message : '用户列表加载失败');
    }
  }, []);

  useEffect(() => {
    void reload();
    getAllDatacenters()
      .then((res) => setRooms(res.data || []))
      .catch(() => setRooms([]));
  }, [reload]);

  const openEditor = (user: AdminUser) => {
    setEditing(user);
    form.setFieldsValue({
      type: user.dataScope.type,
      roomIds: user.dataScope.roomIds || [],
    });
    setOpen(true);
  };

  const handleSave = async () => {
    if (!editing) return;
    const values = await form.validateFields();
    const dataScope: DataScope = {
      type: values.type,
      roomIds: values.type === 'rooms' ? values.roomIds : undefined,
    };
    try {
      await updateUser(editing.id, { dataScope });
      message.success('数据权限已更新，重新登录后生效');
      setOpen(false);
      setEditing(null);
      await reload();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    }
  };

  const columns = [
    { title: '账号', dataIndex: 'username', width: 120 },
    { title: '姓名', dataIndex: 'name', width: 120 },
    {
      title: '角色',
      dataIndex: 'role',
      width: 110,
      render: (role: string) => <Tag color="blue">{ROLE_LABEL[role] || role}</Tag>,
    },
    {
      title: '权限范围',
      dataIndex: 'dataScope',
      width: 120,
      render: (scope: DataScope) => (
        <Tag color={scope.type === 'all' ? 'green' : 'orange'}>
          {SCOPE_LABEL[scope.type]}
        </Tag>
      ),
    },
    {
      title: '可访问机房',
      key: 'roomIds',
      render: (_: unknown, record: AdminUser) => {
        if (record.dataScope.type === 'all') return '全部';
        const ids = record.dataScope.roomIds || [];
        if (!ids.length) return '—';
        return ids
          .map((id) => rooms.find((room) => room.id === id)?.name || id)
          .join('、');
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_: unknown, record: AdminUser) => (
        <Button
          type="link"
          size="small"
          icon={<Edit3 size={14} />}
          disabled={!canWrite}
          onClick={() => openEditor(record)}
        >
          配置权限
        </Button>
      ),
    },
  ];

  return (
    <PageContainer>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message="数据权限（按机房隔离）"
        description="配置为「指定机房」后，工单列表只展示绑定该机房 CI 的工单；管理员与「全部机房」不受限制。"
      />
      <Card>
        <Table<AdminUser>
          rowKey="id"
          dataSource={users}
          columns={columns}
          pagination={false}
        />
      </Card>

      <Modal
        title={`配置数据权限 · ${editing?.name || ''}`}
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
            name="type"
            label="权限范围"
            rules={[{ required: true, message: '请选择权限范围' }]}
          >
            <Select
              options={[
                { value: 'all', label: '全部机房' },
                { value: 'rooms', label: '指定机房' },
                { value: 'teams', label: '指定班组（预留）' },
              ]}
            />
          </Form.Item>
          {scopeType === 'rooms' && (
            <Form.Item
              name="roomIds"
              label="允许访问的机房"
              rules={[{ required: true, message: '请至少选择一个机房' }]}
            >
              <Select
                mode="multiple"
                allowClear
                placeholder="选择机房"
                options={rooms.map((room) => ({
                  value: room.id,
                  label: `${room.name}（${room.code}）`,
                }))}
              />
            </Form.Item>
          )}
          <Space style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
            保存后需重新登录（或刷新页面）使当前用户信息重新加载。
          </Space>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default PermissionList;
