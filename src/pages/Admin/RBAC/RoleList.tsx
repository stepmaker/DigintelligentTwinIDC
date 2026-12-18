import { PageContainer } from '@ant-design/pro-components';
import { Alert, Card, message, Switch, Table, Tag } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  getPermissionDefinitions,
  getRoles,
  PERMISSIONS,
  updateRolePermissions,
} from '@/services/admin';
import type { PermissionDefinition, Role } from '@/services/admin';

const RoleList: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions] = useState<PermissionDefinition[]>(
    getPermissionDefinitions(),
  );

  const reload = useCallback(() => setRoles(getRoles()), []);

  useEffect(() => {
    reload();
  }, [reload]);

  const has = (role: Role, code: string) =>
    role.permissions.includes('*') || role.permissions.includes(code);

  const toggle = (role: Role, code: string, checked: boolean) => {
    if (!canWrite) return;
    const current = role.permissions.filter((item) => item !== '*');
    const next = checked
      ? Array.from(new Set([...current, code]))
      : current.filter((item) => item !== code);
    setRoles(updateRolePermissions(role.code, next));
    message.success(`已更新「${role.name}」的权限`);
  };

  const columns = [
    {
      title: '分组',
      dataIndex: 'group',
      width: 110,
      render: (group: string) => <Tag>{group}</Tag>,
    },
    {
      title: '权限项',
      dataIndex: 'name',
      width: 140,
      render: (name: string, record: PermissionDefinition) => (
        <>
          <div>{name}</div>
          <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
            {record.description}
          </div>
        </>
      ),
    },
    {
      title: '权限编码',
      dataIndex: 'code',
      width: 200,
      render: (code: string) => <Tag color="default">{code}</Tag>,
    },
    ...roles.map((role) => ({
      title: (
        <>
          <div>{role.name}</div>
          <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
            {role.code}
          </div>
        </>
      ),
      key: role.code,
      align: 'center' as const,
      render: (_: unknown, record: PermissionDefinition) => (
        <Switch
          checked={has(role, record.code)}
          disabled={!canWrite || role.code === 'admin'}
          onChange={(checked) => toggle(role, record.code, checked)}
        />
      ),
    })),
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="角色权限矩阵"
        description="管理员固定拥有全部权限；其余角色勾选后立即生效。权限用于控制工单按钮、后台写操作与合规导出。"
      />
      <Card>
        <Table<PermissionDefinition>
          rowKey="code"
          dataSource={permissions}
          columns={columns}
          pagination={false}
          scroll={{ x: 900 }}
        />
      </Card>
    </PageContainer>
  );
};

export default RoleList;
