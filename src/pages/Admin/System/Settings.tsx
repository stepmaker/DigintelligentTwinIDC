import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  InputNumber,
  message,
  Row,
  Space,
  Tag,
  Typography,
} from 'antd';
import { RefreshCw, Save, Undo2, Wifi } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  SettingsOverride,
  SystemSettingsSnapshot,
} from '@/services/admin';
import {
  clearSettingsOverride,
  DEFAULT_SETTINGS_SNAPSHOT,
  fetchSystemSettings,
  getSettingsOverride,
  mergeSettings,
  saveSettingsOverride,
} from '@/services/admin';
import { createTraceId } from '@/utils/trace';

const Settings: React.FC = () => {
  const [snapshot, setSnapshot] = useState<SystemSettingsSnapshot>(
    DEFAULT_SETTINGS_SNAPSHOT,
  );
  const [override, setOverride] = useState<SettingsOverride>({});
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [latency, setLatency] = useState<number | null>(null);
  const [form] = Form.useForm<SettingsOverride>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await fetchSystemSettings());
    } catch {
      message.error('系统配置加载失败，已展示默认值');
      setSnapshot(DEFAULT_SETTINGS_SNAPSHOT);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setOverride(getSettingsOverride());
    load();
  }, [load]);

  useEffect(() => {
    form.setFieldsValue({
      ciSyncIntervalMin:
        override.ciSyncIntervalMin ?? snapshot.ciSyncIntervalMin,
      slaWarnPercent: override.slaWarnPercent,
      slaWarnAheadHours: override.slaWarnAheadHours,
    });
  }, [form, override, snapshot.ciSyncIntervalMin]);

  const effective = mergeSettings(snapshot, override);

  const handleSave = async () => {
    const values = await form.validateFields();
    setOverride(saveSettingsOverride(values));
    message.success('本地生效值已保存（不写回 .env）');
  };

  const handleReset = () => {
    clearSettingsOverride();
    setOverride({});
    form.resetFields();
    message.success('已恢复服务端配置');
  };

  const handleTest = async () => {
    setTesting(true);
    const started = performance.now();
    try {
      const response = await fetch('/api/itop?version=1.3', {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Trace-Id': createTraceId() },
      });
      setLatency(Math.round(performance.now() - started));
      if (response.ok || response.status < 500) {
        message.success('iTop 接口可达');
      } else {
        message.warning(`iTop 返回状态码 ${response.status}`);
      }
    } catch {
      setLatency(null);
      message.error('iTop 接口不可达，请检查代理与 iTop 服务');
    } finally {
      setTesting(false);
    }
  };

  return (
    <PageContainer
      extra={
        <Space wrap>
          <Button
            icon={<Wifi size={14} />}
            loading={testing}
            onClick={handleTest}
          >
            测试 iTop 连接
          </Button>
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={load}
          >
            刷新
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="配置来源与环境变量"
        description="iTop 连接参数由 .env.local 或容器环境注入，前端仅展示脱敏结果；API Key 明文不会下发到浏览器。下方阈值修改保存在本地 localStorage，用于演示与联调，正式环境请修改环境变量后重启服务。"
      />

      <Row gutter={16}>
        <Col xs={24} lg={12}>
          <Card title="服务端配置（只读）" loading={loading}>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="iTop 地址">
                {snapshot.itopBaseUrl}
              </Descriptions.Item>
              <Descriptions.Item label="API 账号">
                {snapshot.itopApiUser}
              </Descriptions.Item>
              <Descriptions.Item label="API Key">
                {snapshot.itopApiKeyConfigured ? (
                  <Space>
                    <Typography.Text code>
                      {snapshot.itopApiKeyMasked}
                    </Typography.Text>
                    <Tag color="green">已配置 · 已脱敏</Tag>
                  </Space>
                ) : (
                  <Tag color="red">未配置</Tag>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="CI 同步间隔">
                {effective.ciSyncIntervalMin} 分钟
                {override.ciSyncIntervalMin !== undefined && (
                  <Tag color="blue" style={{ marginLeft: 8 }}>
                    本地覆盖
                  </Tag>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="运行模式">
                {snapshot.nodeEnv === 'production' ? '生产模式' : snapshot.nodeEnv === 'development' ? '开发模式' : snapshot.nodeEnv || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="配置获取时间">
                {snapshot.updatedAt?.replace('T', ' ').slice(0, 19) || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="连接测试">
                {latency !== null ? (
                  <Tag color="blue">响应 {latency} ms</Tag>
                ) : (
                  <Typography.Text type="secondary">未测试</Typography.Text>
                )}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card title="本地生效值">
            <Form form={form} layout="vertical">
              <Form.Item
                name="ciSyncIntervalMin"
                label="CI 同步间隔（分钟）"
                rules={[{ type: 'number', min: 1, max: 1440 }]}
              >
                <InputNumber min={1} max={1440} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="slaWarnPercent"
                label="SLA 预警阈值（剩余百分比）"
                tooltip="剩余时间低于该百分比时标记为预警"
                rules={[{ type: 'number', min: 1, max: 100 }]}
              >
                <InputNumber
                  min={1}
                  max={100}
                  addonAfter="%"
                  style={{ width: '100%' }}
                />
              </Form.Item>
              <Form.Item
                name="slaWarnAheadHours"
                label="SLA 提前预警（小时）"
                rules={[{ type: 'number', min: 1, max: 72 }]}
              >
                <InputNumber
                  min={1}
                  max={72}
                  addonAfter="小时"
                  style={{ width: '100%' }}
                />
              </Form.Item>
              <Space>
                <Button
                  type="primary"
                  icon={<Save size={14} />}
                  onClick={handleSave}
                >
                  保存本地生效值
                </Button>
                <Button icon={<Undo2 size={14} />} onClick={handleReset}>
                  恢复服务端配置
                </Button>
              </Space>
            </Form>
          </Card>
        </Col>
      </Row>

      <Card title=".env.local 配置示例" style={{ marginTop: 16 }}>
        <Typography.Paragraph>
          <pre style={{ margin: 0, fontSize: 12 }}>
            {`ITOP_BASE_URL=${snapshot.itopBaseUrl}
ITOP_API_USER=${snapshot.itopApiUser}
ITOP_API_KEY=****（请在本地填写，禁止提交）
SYNC_INTERVAL_MIN=${effective.ciSyncIntervalMin}`}
          </pre>
        </Typography.Paragraph>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          环境变量修改后需重启开发服务或容器；.env.local 已加入 .gitignore。
        </Typography.Text>
      </Card>
    </PageContainer>
  );
};

export default Settings;
