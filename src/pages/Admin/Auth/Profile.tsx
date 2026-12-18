import { UploadOutlined } from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-components';
import {
  Avatar,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Space,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import { useModel } from '@umijs/max';
import { useState } from 'react';
import {
  changePassword,
  DEFAULT_USER_PASSWORD,
} from '@/services/admin';
import { getRoles } from '@/services/admin/rbac';
import {
  AVATAR_MAX_SIZE,
  clearUserAvatar,
  getUserAvatar,
  readAvatarFile,
  saveUserAvatar,
} from '@/services/admin/profile';
import type { DataScope } from '@/services/admin/types';

const DEFAULT_AVATAR = '/logo.png';

function describeDataScope(scope?: DataScope): string {
  if (!scope) return '未配置';
  if (scope.type === 'all') return '全部数据';
  if (scope.type === 'rooms') {
    return `指定机房（${scope.roomIds?.join('、') || '未选择'}）`;
  }
  return `指定班组（${scope.teamIds?.join('、') || '未选择'}）`;
}

const Profile: React.FC = () => {
  const { initialState, setInitialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  // 用户资料（姓名 / 邮箱 / 部门 / 状态 / 数据范围）由后端 currentUser 返回
  const role = getRoles().find((item) => item.code === currentUser?.role);

  const [avatar, setAvatar] = useState(
    () => getUserAvatar(currentUser?.username) || currentUser?.avatar || DEFAULT_AVATAR,
  );
  const [uploading, setUploading] = useState(false);
  const isCustomAvatar = Boolean(getUserAvatar(currentUser?.username));
  const [passwordForm] = Form.useForm();
  const [savingPassword, setSavingPassword] = useState(false);

  /** 修改密码：服务端校验当前密码并加盐哈希后落盘 */
  const handleChangePassword = async () => {
    try {
      const values = await passwordForm.validateFields();
      setSavingPassword(true);
      const text = await changePassword(values.oldPassword, values.newPassword);
      passwordForm.resetFields();
      message.success(text);
    } catch (error) {
      // 表单校验失败时由 Form.Item 展示错误；接口错误在此提示
      if (error instanceof Error) {
        message.error(error.message);
      }
    } finally {
      setSavingPassword(false);
    }
  };

  /** 上传前：压缩图片 → 本地持久化 → 同步全局状态（头部头像立即刷新） */
  const handleBeforeUpload = async (file: File) => {
    try {
      setUploading(true);
      const dataUrl = await readAvatarFile(file);
      const username = currentUser?.username || 'admin';
      saveUserAvatar(username, dataUrl);
      setAvatar(dataUrl);
      await setInitialState((state) => ({
        ...state,
        currentUser: state?.currentUser
          ? { ...state.currentUser, avatar: dataUrl }
          : state?.currentUser,
      }));
      message.success('头像已更新');
    } catch (error) {
      message.error((error as Error).message || '头像上传失败，请重试');
    } finally {
      setUploading(false);
    }
    // 阻止 antd 默认上传行为，文件已在浏览器端处理
    return false;
  };

  const handleResetAvatar = async () => {
    const username = currentUser?.username || 'admin';
    clearUserAvatar(username);
    setAvatar(DEFAULT_AVATAR);
    await setInitialState((state) => ({
      ...state,
      currentUser: state?.currentUser
        ? { ...state.currentUser, avatar: DEFAULT_AVATAR }
        : state?.currentUser,
    }));
    message.success('已恢复默认头像');
  };

  return (
    <PageContainer>
      <Card>
        <Space size={24} align="start" wrap>
          <Upload
            accept="image/png,image/jpeg,image/webp"
            showUploadList={false}
            disabled={uploading}
            beforeUpload={handleBeforeUpload}
          >
            <Space direction="vertical" size={6} align="center">
              <Tooltip title="点击更换头像">
                <Avatar
                  src={avatar}
                  size={72}
                  style={{ cursor: 'pointer', opacity: uploading ? 0.6 : 1 }}
                />
              </Tooltip>
              <Button size="small" icon={<UploadOutlined />} loading={uploading}>
                更换头像
              </Button>
            </Space>
          </Upload>
          <div>
            <Typography.Title level={4} style={{ marginBottom: 4 }}>
              {currentUser?.name || '未命名用户'}
            </Typography.Title>
            <Space wrap>
              <Tag color="blue">{role?.name || currentUser?.role || '未分配角色'}</Tag>
              <Typography.Text type="secondary">
                账号：{currentUser?.username || '—'}
              </Typography.Text>
            </Space>
            <div style={{ marginTop: 6 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                支持 PNG / JPG / WEBP，大小不超过 {Math.round(AVATAR_MAX_SIZE / 1024 / 1024)}MB
              </Typography.Text>
              {isCustomAvatar && (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingLeft: 8 }}
                  onClick={handleResetAvatar}
                >
                  恢复默认头像
                </Button>
              )}
            </div>
          </div>
        </Space>
      </Card>

      <Card title="基本信息" style={{ marginTop: 16 }}>
        <Descriptions column={{ xs: 1, md: 2 }} bordered size="small">
          <Descriptions.Item label="账号">
            {currentUser?.username || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="姓名">
            {currentUser?.name || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="邮箱">
            {currentUser?.email || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="所属部门">
            {currentUser?.department || currentUser?.group || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="角色">
            {role?.name || currentUser?.role || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="数据权限">
            {describeDataScope(currentUser?.dataScope)}
          </Descriptions.Item>
          <Descriptions.Item label="账号状态">
            {currentUser?.status === 'disabled' ? (
              <Tag color="red">已停用</Tag>
            ) : (
              <Tag color="green">正常</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="角色说明">
            {role?.description || '—'}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card title="修改密码" style={{ marginTop: 16 }}>
        <Form form={passwordForm} layout="vertical" style={{ maxWidth: 420 }}>
          <Form.Item
            name="oldPassword"
            label="当前密码"
            rules={[{ required: true, message: '请输入当前密码' }]}
          >
            <Input.Password
              placeholder={`未修改过时为初始密码：${DEFAULT_USER_PASSWORD}`}
              autoComplete="current-password"
            />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 6, max: 32, message: '密码长度为 6-32 位' },
            ]}
          >
            <Input.Password
              placeholder="6-32 位，建议包含字母与数字"
              autoComplete="new-password"
            />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再次输入新密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('newPassword') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('两次输入的新密码不一致'));
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item style={{ marginBottom: 8 }}>
            <Button
              type="primary"
              loading={savingPassword}
              onClick={handleChangePassword}
            >
              保存新密码
            </Button>
          </Form.Item>
        </Form>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          密码由服务端加盐哈希存储，修改后立即生效。
        </Typography.Paragraph>
      </Card>

      <Card title="权限项" style={{ marginTop: 16 }}>
        <Space wrap>
          {(role?.permissions?.length ? role.permissions : currentUser?.permissions || ['*']).map(
            (permission) => (
              <Tag key={permission} color="geekblue">
                {permission}
              </Tag>
            ),
          )}
        </Space>
        <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
          权限由角色管理中的权限矩阵决定；如需调整请联系管理员在「权限管理 → 角色管理」中配置。
        </Typography.Paragraph>
      </Card>
    </PageContainer>
  );
};

export default Profile;
