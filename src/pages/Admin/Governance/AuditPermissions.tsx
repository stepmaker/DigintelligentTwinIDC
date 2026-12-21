import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SafetyOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createUserScope,
  deleteUserScope,
  getMyPermissions,
  getPermissionOverview,
  getPermissions,
  getRoles,
  updateRolePermissions,
  type PermissionOverview,
  type ScopeCoverageRow,
  type SysPermission,
  type SysRole,
} from '@/services/governance/map';

const SCOPE_TYPE_LABEL: Record<string, string> = {
  datacenter: '机房',
  cabinet: '机柜',
  device: '设备',
};
const SCOPE_TYPE_OPTIONS = Object.entries(SCOPE_TYPE_LABEL).map(([value, label]) => ({ label, value }));

const ROLE_CODE_LABEL: Record<string, string> = {
  admin: '系统管理员',
  engineer: '数据工程师',
  operator: '运维操作员',
  viewer: '只读用户',
  audit: '审计员',
};

const AuditPermissions: React.FC = () => {
  useGovernanceIdentity();

  const [roles, setRoles] = useState<SysRole[]>([]);
  const [permissions, setPermissions] = useState<SysPermission[]>([]);
  const [overview, setOverview] = useState<PermissionOverview | null>(null);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [myPerms, setMyPerms] = useState<{
    operator: string;
    role: string;
    permissions: string[];
  } | null>(null);

  const [editingRole, setEditingRole] = useState<SysRole | null>(null);
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [checkedPerms, setCheckedPerms] = useState<string[]>([]);
  const [savingPerms, setSavingPerms] = useState(false);

  const [scopeKeyword, setScopeKeyword] = useState('');
  const [scopeModalOpen, setScopeModalOpen] = useState(false);
  const [scopeForm] = Form.useForm();

  const permNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of permissions) map.set(item.permCode, item.permName);
    return map;
  }, [permissions]);

  const refreshAll = async () => {
    setRolesLoading(true);
    try {
      const [roleList, permList, mine, ov] = await Promise.all([
        getRoles(),
        getPermissions(),
        getMyPermissions(),
        getPermissionOverview(),
      ]);
      setRoles(roleList);
      setPermissions(permList);
      setMyPerms(mine);
      setOverview(ov);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRolesLoading(false);
    }
  };

  useEffect(() => {
    refreshAll();
  }, []);

  const scopeRows = useMemo(() => {
    const list = overview?.scopeCoverage || [];
    const keyword = scopeKeyword.trim().toLowerCase();
    if (!keyword) return list;
    return list.filter(
      (row) =>
        row.username.toLowerCase().includes(keyword) ||
        row.scopeValue.toLowerCase().includes(keyword),
    );
  }, [overview, scopeKeyword]);

  const openPermEdit = (role: SysRole) => {
    setEditingRole(role);
    setCheckedPerms(role.permissions.filter((code) => code !== '*'));
    setPermModalOpen(true);
  };

  const submitPerms = async () => {
    if (!editingRole) return;
    if (checkedPerms.length === 0) {
      message.warning('至少保留一个权限点');
      return;
    }
    setSavingPerms(true);
    try {
      await updateRolePermissions(editingRole.id, checkedPerms);
      message.success('角色授权已更新');
      setPermModalOpen(false);
      refreshAll();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSavingPerms(false);
    }
  };

  const submitScope = async () => {
    const values = await scopeForm.validateFields();
    try {
      await createUserScope({
        username: values.username,
        scopeType: values.scopeType,
        scopeValue: values.scopeValue,
      });
      message.success('数据范围已新增');
      setScopeModalOpen(false);
      scopeForm.resetFields();
      refreshAll();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const removeScope = async (row: ScopeCoverageRow) => {
    try {
      await deleteUserScope(row.id);
      message.success('已删除');
      refreshAll();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const roleColumns = [
    { title: '角色编码', dataIndex: 'roleCode', width: 140 },
    { title: '角色名称', dataIndex: 'roleName', width: 160 },
    {
      title: '权限点',
      dataIndex: 'permissions',
      render: (value: string[]) =>
        value.length > 0 ? (
          <Space size={4} wrap>
            {value.map((code) => (
              <Tag key={code} color={code === '*' ? 'gold' : 'blue'}>
                {code === '*' ? '全部权限 (*)' : permNameMap.get(code) || code}
              </Tag>
            ))}
          </Space>
        ) : (
          <Typography.Text type="secondary">无</Typography.Text>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 130,
      render: (_: unknown, row: SysRole) => [
        <Typography.Link key="edit" onClick={() => openPermEdit(row)}>
          <SafetyOutlined /> 编辑授权
        </Typography.Link>,
      ],
    },
  ];

  const matrixColumns = [
    { title: '权限点编码', dataIndex: 'permCode', width: 200 },
    { title: '权限点名称', dataIndex: 'permName', width: 200 },
    {
      title: '已授权角色',
      dataIndex: 'roles',
      render: (value: string[]) =>
        value.length > 0 ? (
          <Space size={4} wrap>
            {value.map((code) => (
              <Tag key={code} color="geekblue">
                {ROLE_CODE_LABEL[code] ?? code}
              </Tag>
            ))}
          </Space>
        ) : (
          <Tag color="red">未授权</Tag>
        ),
    },
  ];

  const scopeColumns = [
    { title: '用户', dataIndex: 'username', width: 180 },
    {
      title: '范围类型',
      dataIndex: 'scopeType',
      width: 130,
      render: (value: string) => <Tag color="purple">{SCOPE_TYPE_LABEL[value] ?? value}</Tag>,
    },
    { title: '范围值', dataIndex: 'scopeValue', width: 160 },
    {
      title: '机柜',
      dataIndex: 'cabinets',
      width: 90,
      render: (value: number) => <Tag color="purple">{value}</Tag>,
    },
    {
      title: '服务器',
      dataIndex: 'servers',
      width: 90,
      render: (value: number) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '网络设备',
      dataIndex: 'networks',
      width: 100,
      render: (value: number) => <Tag color="cyan">{value}</Tag>,
    },
    {
      title: '资产合计',
      dataIndex: 'total',
      width: 100,
      render: (value: number) => <Typography.Text strong>{value}</Typography.Text>,
    },
    { title: '创建时间', dataIndex: 'createTime', width: 170 },
    {
      title: '操作',
      valueType: 'option',
      width: 100,
      render: (_: unknown, row: ScopeCoverageRow) => (
        <Popconfirm title="确认删除该数据范围？" onConfirm={() => removeScope(row)}>
          <Button size="small" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        message="数据权限"
        description="治理权限点以系统角色表和权限表为准进行管理，并按用户配置机房数据范围。非系统管理员角色仅能看到授权机房的数据，越权查询返回空集。"
        style={{ marginBottom: 16 }}
      />

      {overview && overview.unboundDevices > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={`数据完整性提示：${overview.unboundDevices} 台设备既无 datacenter_code 也无有效 cabinet_code，无法归入任何机房数据范围`}
          description="这部分设备不会计入任何用户的数据范围覆盖统计，建议补全 iTop 机柜归属后重新采集。"
        />
      )}

      <Card size="small" style={{ marginBottom: 16 }} loading={rolesLoading}>
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="角色数"
              value={overview?.roleCount ?? 0}
              valueStyle={{ color: '#1677ff' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="权限点数"
              value={overview?.permissionCount ?? 0}
              valueStyle={{ color: '#722ed1' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="授权映射"
              value={overview?.assignmentCount ?? 0}
              valueStyle={{ color: '#13c2c2' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="数据范围"
              value={overview?.scopeCount ?? 0}
              valueStyle={{ color: '#52c41a' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="覆盖用户"
              value={overview?.userCount ?? 0}
              valueStyle={{ color: '#faad14' }}
            />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic
              title="未授权权限点"
              value={
                overview?.permissionMatrix.filter((item) => item.roles.length === 0).length ?? 0
              }
              valueStyle={{
                color:
                  (overview?.permissionMatrix.filter((item) => item.roles.length === 0).length ??
                    0) > 0
                    ? '#ff4d4f'
                    : '#52c41a',
              }}
            />
          </Col>
        </Row>
      </Card>

      {myPerms && (
        <Card size="small" style={{ marginBottom: 16 }}>
          <Space wrap>
            <Typography.Text strong>当前身份：</Typography.Text>
            <Tag color="blue">{myPerms.operator}</Tag>
            <Tag color="purple">{myPerms.role}</Tag>
            <Typography.Text type="secondary">权限点：</Typography.Text>
            {myPerms.permissions.map((code) => (
              <Tag key={code} color={code === '*' ? 'gold' : 'geekblue'}>
                {code === '*' ? '全部权限 (*)' : permNameMap.get(code) || code}
              </Tag>
            ))}
          </Space>
        </Card>
      )}

      <Card
        title="角色权限矩阵"
        extra={
          <Button icon={<ReloadOutlined />} onClick={refreshAll} loading={rolesLoading}>
            刷新
          </Button>
        }
      >
        <Table<SysRole>
          rowKey="id"
          loading={rolesLoading}
          columns={roleColumns}
          dataSource={roles}
          pagination={false}
        />
      </Card>

      <Card
        title="权限点覆盖矩阵"
        style={{ marginTop: 16 }}
        extra={
          overview && overview.unknownRoles.length > 0 ? (
            <Tag color="warning">
              存在未登记角色：{overview.unknownRoles.join('、')}
            </Tag>
          ) : (
            <Tag color="green">角色口径一致</Tag>
          )
        }
      >
        <Table
          rowKey="permCode"
          loading={rolesLoading}
          columns={matrixColumns}
          dataSource={overview?.permissionMatrix || []}
          pagination={{ pageSize: 10, showSizeChanger: true }}
          locale={{ emptyText: <Empty description="暂无权限点" /> }}
        />
      </Card>

      <Card
        title="用户数据范围与资产覆盖"
        style={{ marginTop: 16 }}
        extra={
          <Space>
            <Input.Search
              allowClear
              placeholder="按用户名 / 机房编码筛选"
              style={{ width: 240 }}
              onSearch={(value) => setScopeKeyword(value)}
            />
            <Button icon={<ReloadOutlined />} onClick={refreshAll} loading={rolesLoading} />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setScopeModalOpen(true)}>
              新增范围
            </Button>
          </Space>
        }
      >
        <Table<ScopeCoverageRow>
          rowKey="id"
          loading={rolesLoading}
          columns={scopeColumns}
          dataSource={scopeRows}
          pagination={{ pageSize: 10, showSizeChanger: true }}
          locale={{ emptyText: <Empty description="暂无数据范围配置" /> }}
        />
      </Card>

      <Modal
        open={permModalOpen}
        title={editingRole ? `编辑授权 · ${editingRole.roleName}` : '编辑授权'}
        onCancel={() => setPermModalOpen(false)}
        onOk={submitPerms}
        confirmLoading={savingPerms}
        destroyOnClose
      >
        <Checkbox.Group
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          value={checkedPerms}
          onChange={(values) => setCheckedPerms(values as string[])}
          options={permissions.map((item) => ({
            label: `${item.permName}（${item.permCode}）`,
            value: item.permCode,
          }))}
        />
      </Modal>

      <Modal
        open={scopeModalOpen}
        title="新增数据范围"
        onCancel={() => setScopeModalOpen(false)}
        onOk={submitScope}
        destroyOnClose
      >
        <Form form={scopeForm} layout="vertical" initialValues={{ scopeType: 'datacenter' }}>
          <Form.Item
            name="username"
            label="用户名"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input placeholder="与 X-DG-User 一致" />
          </Form.Item>
          <Form.Item name="scopeType" label="范围类型" rules={[{ required: true }]}>
            <Select options={SCOPE_TYPE_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="scopeValue"
            label="范围值"
            rules={[{ required: true, message: '请输入机房编码' }]}
          >
            <Input placeholder="如 DC-BJ01" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default AuditPermissions;
