import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  message,
  Row,
  Space,
  Switch,
  Typography,
} from 'antd';
import { RefreshCw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { readStore, STORAGE_KEYS, writeStore } from '@/services/admin/storage';

/** 通知渠道配置（本阶段仅站内消息生效，邮件 / Webhook 预留） */
interface NotificationConfig {
  inApp: boolean;
  emailEnabled: boolean;
  smtpHost: string;
  emailFrom: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecret: string;
  triggers: string[];
}

const TRIGGER_OPTIONS = [
  { label: '工单创建', value: 'ticket_created' },
  { label: '工单指派', value: 'ticket_assigned' },
  { label: 'SLA 即将超时', value: 'sla_warning' },
  { label: 'SLA 已超时', value: 'sla_breached' },
  { label: '工单解决', value: 'ticket_resolved' },
  { label: '工单关闭', value: 'ticket_closed' },
  { label: '变更计划审批', value: 'change_approved' },
];

const DEFAULT_CONFIG: NotificationConfig = {
  inApp: true,
  emailEnabled: false,
  smtpHost: '',
  emailFrom: '',
  webhookEnabled: false,
  webhookUrl: '',
  webhookSecret: '',
  triggers: ['ticket_created', 'ticket_assigned', 'sla_warning', 'sla_breached'],
};

const Notification: React.FC = () => {
  const [form] = Form.useForm<NotificationConfig>();
  const [config, setConfig] = useState<NotificationConfig>(DEFAULT_CONFIG);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [webhookEnabled, setWebhookEnabled] = useState(false);

  useEffect(() => {
    const stored = readStore<NotificationConfig>(
      STORAGE_KEYS.notifications,
      DEFAULT_CONFIG,
    );
    setConfig(stored);
    setEmailEnabled(stored.emailEnabled);
    setWebhookEnabled(stored.webhookEnabled);
    form.setFieldsValue(stored);
  }, [form]);

  const handleSave = async () => {
    const values = await form.validateFields();
    const next: NotificationConfig = {
      ...DEFAULT_CONFIG,
      ...values,
      emailEnabled,
      webhookEnabled,
    };
    writeStore(STORAGE_KEYS.notifications, next);
    setConfig(next);
    message.success('通知配置已保存（本地生效）');
  };

  const handleReset = () => {
    form.setFieldsValue(DEFAULT_CONFIG);
    setEmailEnabled(DEFAULT_CONFIG.emailEnabled);
    setWebhookEnabled(DEFAULT_CONFIG.webhookEnabled);
    setConfig(DEFAULT_CONFIG);
    writeStore(STORAGE_KEYS.notifications, DEFAULT_CONFIG);
    message.success('已恢复默认通知配置');
  };

  return (
    <PageContainer
      extra={
        <Space>
          <Button icon={<RefreshCw size={14} />} onClick={handleReset}>
            恢复默认
          </Button>
          <Button type="primary" icon={<Save size={14} />} onClick={handleSave}>
            保存
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="通知渠道说明"
        description="当前阶段仅站内消息实际生效；邮件与 Webhook 为预留通道，配置项保存在浏览器本地，后续接入真实通知服务时由服务端读取。"
      />

      <Form form={form} layout="vertical" initialValues={config}>
        <Row gutter={16}>
          <Col xs={24} lg={12}>
            <Card title="通知渠道">
              <Form.Item
                name="inApp"
                label="站内消息"
                valuePropName="checked"
              >
                <Switch disabled />
              </Form.Item>

              <Form.Item
                label="邮件通知"
                extra="依赖 SMTP 服务，接入后生效"
              >
                <Space>
                  <Switch
                    checked={emailEnabled}
                    onChange={setEmailEnabled}
                    aria-label="邮件通知开关"
                  />
                  <Typography.Text type="secondary">
                    {emailEnabled ? '已启用' : '未启用'}
                  </Typography.Text>
                </Space>
              </Form.Item>
              {emailEnabled && (
                <>
                  <Form.Item name="smtpHost" label="SMTP 服务器">
                    <Input placeholder="smtp.example.com:465" />
                  </Form.Item>
                  <Form.Item
                    name="emailFrom"
                    label="发件人"
                    rules={[{ type: 'email', message: '请输入合法邮箱地址' }]}
                  >
                    <Input placeholder="ops@example.com" />
                  </Form.Item>
                </>
              )}
            </Card>
          </Col>

          <Col xs={24} lg={12}>
            <Card title="触发规则">
              <Form.Item name="triggers" label="触发节点">
                <Checkbox.Group options={TRIGGER_OPTIONS} />
              </Form.Item>
            </Card>
          </Col>
        </Row>

        <Card title="Webhook" style={{ marginTop: 16 }}>
          <Form.Item label="Webhook 通知">
            <Space>
              <Switch
                checked={webhookEnabled}
                onChange={setWebhookEnabled}
                aria-label="Webhook 通知开关"
              />
              <Typography.Text type="secondary">
                {webhookEnabled ? '已启用' : '未启用'}
              </Typography.Text>
            </Space>
          </Form.Item>
          {webhookEnabled && (
            <Row gutter={16}>
              <Col xs={24} lg={12}>
                <Form.Item
                  name="webhookUrl"
                  label="回调地址"
                  rules={[
                    { required: true, message: '请输入 Webhook 地址' },
                    {
                      pattern: /^https?:\/\//,
                      message: '地址需以 http:// 或 https:// 开头',
                    },
                  ]}
                >
                  <Input placeholder="https://example.com/hooks/workorder" />
                </Form.Item>
              </Col>
              <Col xs={24} lg={12}>
                <Form.Item
                  name="webhookSecret"
                  label="签名密钥"
                  extra="仅保存在本地，用于回调验签"
                >
                  <Input.Password placeholder="可选" />
                </Form.Item>
              </Col>
            </Row>
          )}
        </Card>
      </Form>
    </PageContainer>
  );
};

export default Notification;
