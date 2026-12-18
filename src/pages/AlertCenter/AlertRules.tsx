import { PageContainer } from '@ant-design/pro-components';
import { history, useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import { ArrowLeft, Edit2, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createOpsAlertRule,
  deleteOpsAlertRule,
  getOpsAlertRules,
  type OpsAlertRule,
  updateOpsAlertRule,
} from '@/services/ops/alert';
import styles from './index.less';

const { Option } = Select;

const domainOptions = [
  { value: 'device', label: '设备' },
  { value: 'donghuan', label: '动环' },
  { value: 'storage', label: '存储' },
  { value: 'network', label: '网络' },
  { value: 'security', label: '安全' },
  { value: 'compute', label: '算力' },
];

const levelOptions = [
  { value: 'critical', label: '紧急', color: 'error' },
  { value: 'major', label: '重大', color: 'volcano' },
  { value: 'warning', label: '警告', color: 'warning' },
  { value: 'info', label: '提示', color: 'processing' },
];

const operatorOptions = [
  { value: 'gt', label: '大于 (gt)' },
  { value: 'gte', label: '大于等于 (gte)' },
  { value: 'lt', label: '小于 (lt)' },
  { value: 'lte', label: '小于等于 (lte)' },
  { value: 'eq', label: '等于 (eq)' },
  { value: 'ne', label: '不等于 (ne)' },
  { value: 'absence', label: '无数据 (absence)' },
];

const channelOptions = [
  { value: 'wecom', label: '企业微信' },
  { value: 'dingtalk', label: '钉钉' },
  { value: 'email', label: '邮件' },
  { value: 'webhook', label: 'Webhook' },
];

const AlertRules: React.FC = () => {
  const access = useAccess();
  const [loading, setLoading] = useState(true);
  const [rules, setRules] = useState<OpsAlertRule[]>([]);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [keyword, setKeyword] = useState('');
  const [selectedLevel, setSelectedLevel] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [modalVisible, setModalVisible] = useState(false);
  const [editingRule, setEditingRule] = useState<OpsAlertRule | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const fetchRules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getOpsAlertRules({
        page: current,
        pageSize,
        level: selectedLevel || undefined,
        status: selectedStatus || undefined,
        keyword: keyword || undefined,
      });
      setRules(res.list);
      setTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '获取告警规则失败');
    } finally {
      setLoading(false);
    }
  }, [current, pageSize, selectedLevel, selectedStatus, keyword]);

  useEffect(() => {
    fetchRules();
  }, [fetchRules]);

  const handleAdd = () => {
    setEditingRule(null);
    form.resetFields();
    form.setFieldsValue({
      status: 1,
      level: 'warning',
      domainCode: 'device',
      operator: 'gt',
      durationSec: 0,
      silenceSec: 300,
      autoTicket: 0,
      autoClear: 1,
      notifyChannels: [],
    });
    setModalVisible(true);
  };

  const handleEdit = (rule: OpsAlertRule) => {
    setEditingRule(rule);
    form.setFieldsValue({
      ruleCode: rule.ruleCode,
      ruleName: rule.ruleName,
      domainCode: rule.domainCode,
      metricCode: rule.metricCode,
      operator: rule.operator,
      threshold: rule.threshold,
      durationSec: rule.durationSec,
      level: rule.level,
      silenceSec: rule.silenceSec,
      notifyChannels: Array.isArray(rule.notifyChannels)
        ? rule.notifyChannels
        : [],
      autoTicket: Boolean(rule.autoTicket),
      autoClear: Boolean(rule.autoClear),
      status: rule.status,
    });
    setModalVisible(true);
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteOpsAlertRule(id);
      message.success('规则已删除');
      fetchRules();
    } catch (error) {
      message.error((error as Error).message || '删除失败');
    }
  };

  const handleToggle = async (rule: OpsAlertRule, checked: boolean) => {
    try {
      await updateOpsAlertRule(rule.id, { status: checked ? 1 : 0 });
      message.success('状态已更新');
      fetchRules();
    } catch (error) {
      message.error((error as Error).message || '操作失败');
    }
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const payload = {
        ruleCode: values.ruleCode,
        ruleName: values.ruleName,
        domainCode: values.domainCode,
        metricCode: values.metricCode,
        operator: values.operator,
        threshold:
          values.operator === 'absence' || values.threshold === undefined
            ? null
            : values.threshold,
        durationSec: values.durationSec ?? 0,
        level: values.level,
        silenceSec: values.silenceSec ?? 300,
        notifyChannels: values.notifyChannels ?? [],
        autoTicket: values.autoTicket ? 1 : 0,
        autoClear: values.autoClear ? 1 : 0,
        status: values.status ? 1 : 0,
      };
      if (editingRule) {
        await updateOpsAlertRule(editingRule.id, payload);
      } else {
        await createOpsAlertRule(payload);
      }
      message.success(editingRule ? '规则已更新' : '规则已创建');
      setModalVisible(false);
      fetchRules();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: '规则名称',
      key: 'ruleName',
      render: (_: unknown, record: OpsAlertRule) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.ruleName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.ruleCode}
          </div>
        </div>
      ),
    },
    {
      title: '域',
      dataIndex: 'domainCode',
      key: 'domainCode',
      width: 90,
      render: (value: string) => (
        <Tag>{domainOptions.find((item) => item.value === value)?.label || value}</Tag>
      ),
    },
    {
      title: '条件',
      key: 'condition',
      render: (_: unknown, record: OpsAlertRule) => (
        <span>
          {record.metricCode} {record.operator}{' '}
          {record.threshold === null ? '-' : record.threshold}
          {record.durationSec > 0 && ` (持续 ${record.durationSec}s)`}
        </span>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (level: string) => {
        const option = levelOptions.find((item) => item.value === level);
        return <Tag color={option?.color}>{option?.label || level}</Tag>;
      },
    },
    {
      title: '静默',
      dataIndex: 'silenceSec',
      key: 'silenceSec',
      width: 90,
      render: (value: number) => `${value || 0}s`,
    },
    {
      title: '自动派单',
      dataIndex: 'autoTicket',
      key: 'autoTicket',
      width: 90,
      render: (value: number) => (value ? <Tag color="blue">是</Tag> : '否'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: number, record: OpsAlertRule) => (
        <Switch
          checked={status === 1}
          disabled={!access.canOpsWrite}
          onChange={(checked) => handleToggle(record, checked)}
          checkedChildren="启用"
          unCheckedChildren="禁用"
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      render: (_: unknown, record: OpsAlertRule) => (
        <Space>
          <Tooltip title="编辑">
            <Button
              type="text"
              disabled={!access.canOpsWrite}
              icon={<Edit2 size={14} />}
              onClick={() => handleEdit(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确定删除该规则？"
            onConfirm={() => handleDelete(record.id)}
            disabled={!access.canOpsWrite}
          >
            <Tooltip title="删除">
              <Button
                type="text"
                danger
                disabled={!access.canOpsWrite}
                icon={<Trash2 size={14} />}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer
      className={styles.alertCenterPage}
      header={{
        title: '告警规则配置',
        breadcrumb: {},
      }}
      extra={[
        <Button
          key="back"
          icon={<ArrowLeft size={14} />}
          onClick={() => history.push('/ops/alert')}
        >
          返回告警中心
        </Button>,
        <Button
          key="add"
          type="primary"
          icon={<Plus size={14} />}
          disabled={!access.canOpsWrite}
          onClick={handleAdd}
        >
          新建规则
        </Button>,
      ]}
    >
      <Card
        className={styles.ruleCard}
        title={
          <span>
            规则列表 <Tag color="blue">告警规则</Tag>
          </span>
        }
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="规则名 / 编码 / 指标"
              style={{ width: 200 }}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onSearch={() => {
                setCurrent(1);
                fetchRules();
              }}
            />
            <Select
              value={selectedLevel}
              onChange={(value) => {
                setCurrent(1);
                setSelectedLevel(value);
              }}
              style={{ width: 110 }}
              placeholder="级别"
              allowClear
            >
              {levelOptions.map((option) => (
                <Option key={option.value} value={option.value}>
                  {option.label}
                </Option>
              ))}
            </Select>
            <Select
              value={selectedStatus}
              onChange={(value) => {
                setCurrent(1);
                setSelectedStatus(value);
              }}
              style={{ width: 110 }}
              placeholder="状态"
              allowClear
            >
              <Option value="1">启用</Option>
              <Option value="0">禁用</Option>
            </Select>
          </Space>
        }
      >
        <Table
          loading={loading}
          columns={columns}
          dataSource={rules}
          rowKey="id"
          pagination={{
            current,
            pageSize,
            total,
            showSizeChanger: true,
            onChange: (page, size) => {
              setCurrent(page);
              setPageSize(size);
            },
          }}
        />
      </Card>

      <Modal
        title={editingRule ? '编辑规则' : '新建规则'}
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        width={620}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="ruleName"
            label="规则名称"
            rules={[{ required: true, message: '请输入规则名称' }]}
          >
            <Input placeholder="如：CPU 使用率过高" />
          </Form.Item>
          <Form.Item
            name="ruleCode"
            label="规则编码"
            rules={[{ required: true, message: '请输入规则编码' }]}
          >
            <Input placeholder="如：device_cpu_high" disabled={Boolean(editingRule)} />
          </Form.Item>
          <Form.Item
            name="domainCode"
            label="所属域"
            rules={[{ required: true, message: '请选择所属域' }]}
          >
            <Select placeholder="选择域">
              {domainOptions.map((option) => (
                <Option key={option.value} value={option.value}>
                  {option.label}
                </Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item label="触发条件" required>
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item
                name="metricCode"
                noStyle
                rules={[{ required: true, message: '请输入指标' }]}
              >
                <Input style={{ width: '40%' }} placeholder="指标，如 cpu_usage" />
              </Form.Item>
              <Form.Item
                name="operator"
                noStyle
                rules={[{ required: true, message: '请选择操作符' }]}
              >
                <Select style={{ width: '28%' }}>
                  {operatorOptions.map((option) => (
                    <Option key={option.value} value={option.value}>
                      {option.label}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
              <Form.Item name="threshold" noStyle>
                <InputNumber style={{ width: '32%' }} placeholder="阈值" />
              </Form.Item>
            </Space.Compact>
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item name="durationSec" label="持续时间 (秒)" style={{ flex: 1 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="level"
              label="告警级别"
              rules={[{ required: true, message: '请选择级别' }]}
              style={{ flex: 1 }}
            >
              <Select>
                {levelOptions.map((option) => (
                  <Option key={option.value} value={option.value}>
                    {option.label}
                  </Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="silenceSec" label="静默期 (秒)" style={{ flex: 1 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="notifyChannels" label="通知渠道">
            <Select
              mode="multiple"
              allowClear
              placeholder="选择通知渠道"
              options={channelOptions}
            />
          </Form.Item>
          <Space size={24}>
            <Form.Item
              name="autoTicket"
              label="自动派单"
              valuePropName="checked"
            >
              <Switch checkedChildren="开" unCheckedChildren="关" />
            </Form.Item>
            <Form.Item name="autoClear" label="自动清除" valuePropName="checked">
              <Switch checkedChildren="开" unCheckedChildren="关" />
            </Form.Item>
            <Form.Item name="status" label="启用状态" valuePropName="checked">
              <Switch checkedChildren="启用" unCheckedChildren="禁用" />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default AlertRules;
