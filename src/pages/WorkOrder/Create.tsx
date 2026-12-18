import { PageContainer } from '@ant-design/pro-components';
import { history, useSearchParams } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  message,
  Radio,
  Select,
  Space,
  Steps,
  Tag,
} from 'antd';
import {
  AlertOctagon,
  CheckCircle2,
  GitPullRequest,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  findSlaPolicyById,
  findSlaPolicyByPriority,
  getEnabledCatalogs,
  getEnabledTicketTemplates,
  isFrozenNow,
} from '@/services/admin';
import type {
  CIBinding,
  TicketPriority,
  TicketType,
} from '@/services/workorder';
import {
  computePriority,
  createTicket,
  DEFAULT_OPERATOR,
  toTicketPathKey,
} from '@/services/workorder';
import CIReferencer from './components/CIReferencer';
import PriorityMatrix from './components/PriorityMatrix';

const { TextArea } = Input;

const TYPE_CARDS: {
  value: TicketType;
  label: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    value: 'incident',
    label: '故障工单',
    desc: '处理设备/环境异常，关联告警快速定位',
    icon: <AlertOctagon size={22} color="#cf1322" />,
  },
  {
    value: 'change',
    label: '变更工单',
    desc: '设备上下架、网络调整等有风险的变更',
    icon: <GitPullRequest size={22} color="#1677ff" />,
  },
  {
    value: 'service_request',
    label: '服务请求',
    desc: '资源申请、权限开通等标准服务',
    icon: <Wrench size={22} color="#389e0d" />,
  },
];

const WorkOrderCreate: React.FC = () => {
  const [searchParams] = useSearchParams();
  const presetDeviceId = searchParams.get('deviceId') || '';
  const presetDeviceName = searchParams.get('deviceName') || '';

  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [type, setType] = useState<TicketType>('incident');
  const [catalogId, setCatalogId] = useState<string | undefined>();
  const [templateId, setTemplateId] = useState<string | undefined>();
  const [slaPolicyId, setSlaPolicyId] = useState<string | undefined>();
  const catalogs = useMemo(() => getEnabledCatalogs(), []);
  const templates = useMemo(() => getEnabledTicketTemplates(type), [type]);
  const [priority, setPriority] = useState<TicketPriority>({
    impact: 3,
    urgency: 3,
    priority: computePriority(3, 3),
  });
  const selectedCatalog = catalogs.find((item) => item.id === catalogId);
  const slaPolicy =
    findSlaPolicyById(slaPolicyId || selectedCatalog?.slaPolicyId) ||
    findSlaPolicyByPriority(priority.priority);
  const frozen = type === 'change' && isFrozenNow();
  const [ciBindings, setCiBindings] = useState<CIBinding[]>(
    presetDeviceId
      ? [
          {
            type: 'device',
            id: presetDeviceId,
            name: presetDeviceName || presetDeviceId,
          },
        ]
      : [],
  );

  const presetTitle = useMemo(
    () => (presetDeviceName ? `【告警】${presetDeviceName} 异常处理` : ''),
    [presetDeviceName],
  );

  const validateCurrentStep = async (): Promise<boolean> => {
    try {
      if (step === 1) {
        await form.validateFields(['title']);
      }
      return true;
    } catch {
      return false;
    }
  };

  const handleNext = async () => {
    const ok = await validateCurrentStep();
    if (!ok) return;
    setStep((prev) => Math.min(prev + 1, 3));
  };

  const handleSubmit = async () => {
    try {
      await form.validateFields(['title']);
    } catch {
      // 标题未填时跳回第 2 步，避免带空值提交
      setStep(1);
      return;
    }
    const values = form.getFieldsValue();
    if (type === 'change' && values.changeRisk === 'high' && isFrozenNow()) {
      message.error('当前处于变更冻结期，禁止提交高风险变更工单');
      return;
    }
    setSubmitting(true);
    try {
      const workOrder = await createTicket({
        type,
        title: values.title,
        description: values.description,
        ciBindings,
        priority,
        requester: values.requester?.trim() || DEFAULT_OPERATOR,
        assignee: values.assignee?.trim() || undefined,
        relatedAlarmId: values.relatedAlarmId?.trim() || undefined,
        changeRisk: values.changeRisk,
        rollbackPlan: values.rollbackPlan?.trim() || undefined,
        slaPolicyId: slaPolicy?.id,
      });

      if (!workOrder) {
        message.error('创建工单失败，请检查 iTop 服务与 API 配置');
        return;
      }

      message.success(`工单 ${workOrder.ref || workOrder.itopKey} 创建成功`);
      history.push(`/workorder/detail/${toTicketPathKey(workOrder.itopKey)}`);
    } catch (error) {
      console.error('[WorkOrderCreate] submit failed:', error);
      message.error('创建工单异常');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer>
      <Card>
        <Steps
          current={step}
          items={[
            { title: '选择类型' },
            { title: '基础信息' },
            { title: '绑定 CI' },
            { title: '关联信息' },
          ]}
          style={{ marginBottom: 24 }}
        />

        <Form
          form={form}
          layout="vertical"
          initialValues={{
            title: presetTitle,
            requester: DEFAULT_OPERATOR,
            changeRisk: 'medium',
          }}
        >
          {/*
            步骤内容保持挂载、用 hidden 控制显示，
            避免切换步骤时 Form.Item 卸载导致字段值丢失
          */}
          <div hidden={step !== 0}>
            <Card
              size="small"
              type="inner"
              title="服务目录（可选）"
              style={{ marginBottom: 16 }}
            >
              <Select
                allowClear
                style={{ width: '100%' }}
                placeholder="选择服务目录，自动带出工单类型 / 默认班组 / 优先级 / SLA"
                value={catalogId}
                options={catalogs.map((item) => ({
                  value: item.id,
                  label: `${item.category} · ${
                    TYPE_CARDS.find((t) => t.value === item.ticketType)
                      ?.label || item.ticketType
                  }`,
                }))}
                onChange={(id) => {
                  setCatalogId(id);
                  setTemplateId(undefined);
                  const catalog = catalogs.find((item) => item.id === id);
                  setSlaPolicyId(catalog?.slaPolicyId);
                  if (!catalog) return;
                  setType(catalog.ticketType);
                  const impact = catalog.impact || 3;
                  const urgency = catalog.urgency || 3;
                  setPriority({
                    impact,
                    urgency,
                    priority: computePriority(impact, urgency),
                  });
                  form.setFieldsValue({
                    assignee: catalog.defaultTeam,
                    description:
                      form.getFieldValue('description') ||
                      catalog.description ||
                      '',
                  });
                }}
              />
              {selectedCatalog && (
                <div style={{ marginTop: 8, color: 'rgba(0,0,0,0.65)' }}>
                  默认班组：{selectedCatalog.defaultTeam}
                  {slaPolicy ? (
                    <>
                      {' '}
                      · SLA：{slaPolicy.name}（响应 {slaPolicy.responseMinutes}{' '}
                      分钟 / 解决 {slaPolicy.resolveMinutes} 分钟）
                    </>
                  ) : null}
                </div>
              )}
            </Card>
            <Radio.Group
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setCatalogId(undefined);
                setTemplateId(undefined);
                setSlaPolicyId(undefined);
              }}
              style={{ width: '100%' }}
            >
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                {TYPE_CARDS.map((item) => (
                  <Card
                    key={item.value}
                    hoverable
                    onClick={() => {
                      setType(item.value);
                      setCatalogId(undefined);
                      setTemplateId(undefined);
                      setSlaPolicyId(undefined);
                    }}
                    style={{
                      borderColor: type === item.value ? '#1677ff' : undefined,
                    }}
                  >
                    <Radio value={item.value}>
                      <Space>
                        {item.icon}
                        <span style={{ fontWeight: 600 }}>{item.label}</span>
                        <span style={{ color: 'rgba(0,0,0,0.45)' }}>
                          {item.desc}
                        </span>
                      </Space>
                    </Radio>
                  </Card>
                ))}
              </Space>
            </Radio.Group>
          </div>

          <div hidden={step !== 1}>
            {frozen && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 16 }}
                message="当前处于变更冻结期"
                description="冻结期内禁止提交高风险变更工单，请调整风险等级或等待窗口开放。"
              />
            )}
            <Form.Item label="工单模板（可选）">
              <Select
                allowClear
                value={templateId}
                placeholder="选择模板，自动填充标题、描述、CI 和 SLA"
                options={templates.map((template) => ({
                  value: template.id,
                  label: template.name,
                }))}
                onChange={(id) => {
                  setTemplateId(id);
                  const template = templates.find((item) => item.id === id);
                  setSlaPolicyId(
                    template?.slaPolicyId || selectedCatalog?.slaPolicyId,
                  );
                  if (!template) return;
                  setCiBindings((current) => {
                    const merged = new Map<string, CIBinding>(
                      current.map((ci) => [`${ci.type}:${ci.id}`, ci]),
                    );
                    template.ciBindings.forEach((ci) => {
                      const key = `${ci.type}:${ci.id}`;
                      if (!merged.has(key)) merged.set(key, ci);
                    });
                    return [...merged.values()];
                  });
                  form.setFieldsValue({
                    title: template.titleTemplate.replace(
                      /{设备名称}/g,
                      presetDeviceName,
                    ),
                    description: template.descriptionTemplate || '',
                  });
                }}
              />
            </Form.Item>
            <Form.Item
              name="title"
              label="工单标题"
              rules={[{ required: true, message: '请输入工单标题' }]}
            >
              <Input
                placeholder="简要描述问题，例如：A区交换机端口异常"
                maxLength={120}
              />
            </Form.Item>
            <Form.Item name="description" label="详细描述">
              <TextArea rows={4} placeholder="补充现象、影响范围、期望结果等" />
            </Form.Item>
            <Form.Item label="优先级矩阵（影响度 × 紧急度）">
              <PriorityMatrix value={priority} onChange={setPriority} />
              <div style={{ marginTop: 8 }}>
                当前优先级：<Tag color="red">P{priority.priority}</Tag>
              </div>
            </Form.Item>
          </div>

          <div hidden={step !== 2}>
            <Form.Item label="关联 CI（机房 / 机柜 / 设备）">
              <CIReferencer value={ciBindings} onChange={setCiBindings} />
            </Form.Item>
          </div>

          <div hidden={step !== 3}>
            <Form.Item name="requester" label="申请人">
              <Input placeholder="iTop 登录名或姓名" />
            </Form.Item>
            <Form.Item name="assignee" label="负责人（可选）">
              <Input placeholder="iTop 登录名或姓名，留空表示未分派" />
            </Form.Item>

            {type === 'incident' && (
              <Form.Item name="relatedAlarmId" label="关联告警 ID">
                <Input placeholder="如 AL-20261114-001" />
              </Form.Item>
            )}

            {type === 'change' && (
              <>
                <Form.Item name="changeRisk" label="变更风险">
                  <Select
                    options={[
                      { value: 'high', label: '高' },
                      { value: 'medium', label: '中' },
                      { value: 'low', label: '低' },
                    ]}
                  />
                </Form.Item>
                <Form.Item name="rollbackPlan" label="回滚方案">
                  <TextArea rows={3} placeholder="变更失败时的回滚步骤" />
                </Form.Item>
              </>
            )}

            <Card size="small" type="inner" title="提交预览">
              <div>类型：{TYPE_CARDS.find((t) => t.value === type)?.label}</div>
              <div>优先级：P{priority.priority}</div>
              <div>
                SLA：
                {slaPolicy
                  ? `${slaPolicy.name}（响应 ${slaPolicy.responseMinutes} 分钟 / 解决 ${slaPolicy.resolveMinutes} 分钟）`
                  : '按 iTop 默认策略'}
              </div>
              <div>
                关联 CI：
                {ciBindings.length
                  ? ciBindings.map((ci) => ci.name).join('、')
                  : '无'}
              </div>
            </Card>
          </div>
        </Form>

        <Space style={{ marginTop: 24 }}>
          {step > 0 && (
            <Button onClick={() => setStep(step - 1)}>上一步</Button>
          )}
          {step < 3 && (
            <Button type="primary" onClick={handleNext}>
              下一步
            </Button>
          )}
          {step === 3 && (
            <Button
              type="primary"
              loading={submitting}
              icon={<CheckCircle2 size={14} />}
              onClick={handleSubmit}
            >
              提交工单
            </Button>
          )}
          <Button onClick={() => history.push('/workorder/list')}>
            返回列表
          </Button>
        </Space>
      </Card>
    </PageContainer>
  );
};

export default WorkOrderCreate;
