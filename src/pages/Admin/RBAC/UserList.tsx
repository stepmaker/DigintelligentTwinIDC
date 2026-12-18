import {
  ModalForm,
  PageContainer,
  ProFormSelect,
  ProFormText,
} from '@ant-design/pro-components';
import { Button, message, Popconfirm, Space, Switch, Table, Tag } from 'antd';
import type { TableProps } from 'antd';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import { useModel } from '@umijs/max';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  createUser,
  deleteUser,
  fetchUsers,
  getRoles,
  PERMISSIONS,
  updateUser,
} from '@/services/admin';
import type { AdminUser, Role, RoleCode } from '@/services/admin';

const ROLE_COLOR: Record<string, string> = {
  admin: 'red',
  engineer: 'blue',
  operator: 'green',
  viewer: 'default',
};

const scopeText = (scope: AdminUser['dataScope']) => {
  if (scope.type === 'all') return '全部机房';
  if (scope.type === 'rooms')
    return `指定机房（${scope.roomIds?.length || 0}）`;
  return `指定班组（${scope.teamIds?.length || 0}）`;
};

const UserList: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const { initialState, setInitialState } = useModel('@@initialState');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setRoles(getRoles());
    setLoading(true);
    try {
      setUsers(await fetchUsers());
    } catch (error) {
      message.error(error instanceof Error ? error.message : '用户列表加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const columns: NonNullable<TableProps<AdminUser>['columns']> = [
    { title: '账号', dataIndex: 'username', width: 120 },
    {
      title: '姓名',
      dataIndex: 'name',
      width: 120,
      render: (value) => value || '—',
    },
    {
      title: '角色',
      dataIndex: 'role',
      width: 110,
      render: (role: RoleCode) => (
        <Tag color={ROLE_COLOR[role]}>
          {roles.find((r) => r.code === role)?.name || role}
        </Tag>
      ),
    },
    {
      title: '所属部门',
      dataIndex: 'department',
      width: 140,
      render: (value) => value || '—',
    },
    {
      title: '数据权限',
      dataIndex: 'dataScope',
      width: 150,
      render: (_, record) => scopeText(record.dataScope),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (_, record) => (
        <Switch
          size="small"
          checked={record.status === 'active'}
          disabled={!canWrite}
          checkedChildren="启用"
          unCheckedChildren="停用"
          onChange={async (checked) => {
            try {
              await updateUser(record.id, {
                status: checked ? 'active' : 'disabled',
              });
              message.success(checked ? '已启用' : '已停用');
              await reload();
            } catch (error) {
              message.error(
                error instanceof Error ? error.message : '状态更新失败',
              );
            }
          }}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 150,
      render: (_, record) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            disabled={!canWrite}
            icon={<Edit3 size={14} />}
            onClick={() => {
              setEditing(record);
              setOpen(true);
            }}
          >
            编辑
          </Button>
          <Popconfirm
            title="确认删除该用户？"
            disabled={!canWrite || record.username === 'admin'}
            onConfirm={async () => {
              try {
                await deleteUser(record.id);
                message.success('已删除');
                await reload();
              } catch (error) {
                message.error(
                  error instanceof Error ? error.message : '删除失败',
                );
              }
            }}
          >
            <Button
              type="link"
              size="small"
              danger
              disabled={!canWrite || record.username === 'admin'}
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
    <>
      <PageContainer
        extra={
          canWrite && (
            <Button
              type="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              新建用户
            </Button>
          )
        }
      >
        <Table<AdminUser>
          rowKey="id"
          loading={loading}
          dataSource={users}
          columns={columns}
          pagination={false}
        />
      </PageContainer>
      <ModalForm
        title={editing ? '编辑用户' : '新建用户'}
        open={open}
        modalProps={{
          destroyOnClose: true,
          onCancel: () => {
            setOpen(false);
            setEditing(null);
          },
        }}
        initialValues={
          editing
            ? {
                username: editing.username,
                name: editing.name,
                email: editing.email,
                department: editing.department,
                role: editing.role,
              }
            : { role: 'viewer' }
        }
        onFinish={async (values) => {
          try {
            if (editing) {
              await updateUser(editing.id, values);
              // 修改的是当前登录账号时，同步顶部头像区与个人中心的姓名 / 邮箱
              if (
                initialState?.currentUser?.username &&
                initialState.currentUser.username === editing.username
              ) {
                await setInitialState((state) => ({
                  ...state,
                  currentUser: state?.currentUser
                    ? {
                        ...state.currentUser,
                        name: values.name,
                        email: values.email,
                      }
                    : state?.currentUser,
                }));
              }
              message.success('用户已更新');
            } else {
              await createUser({
                username: values.username,
                name: values.name,
                email: values.email,
                department: values.department,
                role: values.role,
                status: 'active',
                dataScope: { type: 'all' },
                password: values.password,
              });
              message.success('用户已创建');
            }
          } catch (error) {
            message.error(
              error instanceof Error ? error.message : '保存失败',
            );
            return false;
          }
          setEditing(null);
          await reload();
          return true;
        }}
      >
        <ProFormText
          name="username"
          label="登录账号"
          disabled={!!editing}
          rules={[{ required: true, message: '请输入登录账号' }]}
        />
        <ProFormText
          name="name"
          label="姓名"
          rules={[{ required: true, message: '请输入姓名' }]}
        />
        {!editing && (
          <ProFormText.Password
            name="password"
            label="初始密码"
            placeholder="6-32 位，建议包含字母与数字"
            fieldProps={{ autoComplete: 'new-password' }}
            rules={[
              { required: true, message: '请设置初始密码' },
              { min: 6, max: 32, message: '密码长度为 6-32 位' },
            ]}
          />
        )}
        <ProFormText name="email" label="邮箱" />
        <ProFormText name="department" label="所属部门" />
        <ProFormSelect
          name="role"
          label="角色"
          rules={[{ required: true, message: '请选择角色' }]}
          valueEnum={Object.fromEntries(
            roles.map((role) => [role.code, { text: role.name }]),
          )}
        />
      </ModalForm>
    </>
  );
};

export default UserList;
