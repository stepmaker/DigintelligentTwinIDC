import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Card,
  message,
  Segmented,
  Space,
  Spin,
  Switch,
  Tag,
  Tree,
  Typography,
} from 'antd';
import { Eye, EyeOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  getHiddenMenuPaths,
  getMenuTree,
  getRoles,
  loadMenuVisibility,
  PERMISSIONS,
  saveMenuVisibility,
} from '@/services/admin';
import type { MenuNode } from '@/services/admin';

const MenuList: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const roles = getRoles();
  const [roleCode, setRoleCode] = useState<string>(roles[0]?.code ?? 'admin');
  const [hidden, setHidden] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const tree = getMenuTree();
  const currentRole = roles.find((role) => role.code === roleCode);

  const reload = useCallback(async () => {
    setLoading(true);
    await loadMenuVisibility();
    setHidden(getHiddenMenuPaths(roleCode));
    setLoading(false);
  }, [roleCode]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const toggle = async (path: string, visible: boolean) => {
    if (!canWrite || saving) return;
    const next = visible
      ? hidden.filter((item) => item !== path)
      : Array.from(new Set([...hidden, path]));
    setSaving(true);
    try {
      setHidden(await saveMenuVisibility(roleCode, next));
      message.success(
        `${currentRole?.name ?? roleCode}：菜单已${visible ? '显示' : '隐藏'}，已保存到后端`,
      );
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '菜单配置保存失败',
      );
    } finally {
      setSaving(false);
    }
  };

  const toTreeData = (nodes: MenuNode[]): any[] =>
    nodes.map((node) => ({
      key: node.key,
      title: (
        <Space size={8}>
          {node.path ? (
            hidden.includes(node.path) ? (
              <EyeOff size={14} color="#bfbfbf" />
            ) : (
              <Eye size={14} color="#1677ff" />
            )
          ) : null}
          <span>{node.title}</span>
          {node.path && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {node.path}
            </Typography.Text>
          )}
          {node.path && node.path !== '/admin' && (
            <Switch
              size="small"
              checked={!hidden.includes(node.path)}
              disabled={!canWrite || saving}
              checkedChildren="显示"
              unCheckedChildren="隐藏"
              onChange={(checked) => toggle(node.path as string, checked)}
            />
          )}
        </Space>
      ),
      children: node.children ? toTreeData(node.children) : undefined,
    }));

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="菜单管理（树形 · 按角色配置）"
        description="菜单结构来自 config/routes.ts；此处按「用户管理」中的角色分别控制菜单显隐，配置保存到后端并持久化。对应角色账号重新登录或刷新页面后，左侧导航不再展示被隐藏的菜单；直接访问 URL 仍受路由 access 守卫约束。"
      />
      <Card
        title="菜单树"
        extra={
          <Space wrap>
            <Tag color="blue">{tree.length} 个一级菜单</Tag>
            <Tag color={hidden.length ? 'orange' : 'green'}>
              {currentRole?.name ?? roleCode}：已隐藏 {hidden.length} 项
            </Tag>
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap>
            <Typography.Text strong>适用角色</Typography.Text>
            <Segmented
              value={roleCode}
              disabled={!canWrite || saving}
              options={roles.map((role) => ({
                label: role.name,
                value: role.code,
              }))}
              onChange={(value) => setRoleCode(value as string)}
            />
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            每个角色的菜单显隐独立保存、互不影响；修改即时写入后端
            （data/menu-visibility.json），容器重建后依然保留。
          </Typography.Text>
          <Spin spinning={loading}>
            <Tree
              treeData={toTreeData(tree)}
              defaultExpandAll
              selectable={false}
              blockNode
            />
          </Spin>
        </Space>
      </Card>
    </PageContainer>
  );
};

export default MenuList;
