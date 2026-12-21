import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
  AutoComplete,
  Button,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ASSET_FIELD_OPTIONS,
  ENTITY_FIELD_OPTIONS,
} from '@/services/governance/processing';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createRule,
  deleteRule,
  ENTITY_OPTIONS,
  getRules,
  RULE_TYPE_OPTIONS,
  testRule,
  updateRule,
} from '@/services/governance/standard';
import type {
  BusinessRule,
  RuleQuery,
  RuleTestResult,
  RuleType,
} from '@/services/governance/types';

interface RuleFormValues {
  ruleCode: string;
  ruleName: string;
  ruleType: RuleType;
  targetEntity: string;
  weight: number;
  status: number;
  field: string;
  pattern?: string;
  values?: string[];
  min?: number;
  max?: number;
  sourceEntity?: string;
  sourceField?: string;
  maxAgeMinutes?: number;
}

const ENTITY_ENUM = Object.fromEntries(
  ENTITY_OPTIONS.map((item) => [item.value, { text: item.label }]),
);

const RULE_TYPE_META: Record<string, { label: string; color: string }> = {
  required: { label: '必填', color: 'blue' },
  unique: { label: '唯一', color: 'purple' },
  range: { label: '数值区间', color: 'orange' },
  regex: { label: '正则', color: 'geekblue' },
  enum: { label: '值域', color: 'volcano' },
  cross_source: { label: '跨源一致', color: 'red' },
  timeliness: { label: '时效性', color: 'gold' },
  accessibility: { label: '可访问性', color: 'lime' },
};

const entityLabel = (value: string) =>
  ENTITY_OPTIONS.find((item) => item.value === value)?.label ?? value;

const DEFAULT_RECORDS = JSON.stringify(
  [{ asset_code: 'A-100', u_start: 10 }, { asset_code: '', u_start: 99 }],
  null,
  2,
);

const StandardRules: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const canExecute = hasPerm(PERMISSIONS.GOVERNANCE_EXECUTE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<RuleFormValues>();
  const ruleType = Form.useWatch('ruleType', form);
  const targetEntity = Form.useWatch('targetEntity', form);
  const fieldOptions = targetEntity
    ? ENTITY_FIELD_OPTIONS[targetEntity] || ASSET_FIELD_OPTIONS
    : ASSET_FIELD_OPTIONS;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BusinessRule | null>(null);

  const [testTarget, setTestTarget] = useState<BusinessRule | null>(null);
  const [recordsText, setRecordsText] = useState(DEFAULT_RECORDS);
  const [testResult, setTestResult] = useState<RuleTestResult | null>(null);
  const [testing, setTesting] = useState(false);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ ruleType: 'required', status: 1, weight: 1 });
    setOpen(true);
  };

  const openEdit = (record: BusinessRule) => {
    const config = (record.ruleConfig || {}) as {
      field?: string;
      localField?: string;
      pattern?: string;
      values?: string[];
      min?: number;
      max?: number;
      sourceEntity?: string;
      referenceEntity?: string;
      sourceField?: string;
      referenceField?: string;
      maxAgeMinutes?: number;
      max_age_minutes?: number;
    };
    setEditing(record);
    form.setFieldsValue({
      ruleCode: record.ruleCode,
      ruleName: record.ruleName,
      ruleType: record.ruleType,
      targetEntity: record.targetEntity,
      weight: record.weight,
      status: record.status,
      field: config.field || config.localField,
      pattern: config.pattern,
      values: config.values,
      min: config.min,
      max: config.max,
      sourceEntity: config.sourceEntity || config.referenceEntity,
      sourceField: config.sourceField || config.referenceField || 'asset_code',
      maxAgeMinutes: config.maxAgeMinutes ?? config.max_age_minutes,
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const ruleConfig: Record<string, unknown> = { field: values.field };
    if (values.ruleType === 'regex') ruleConfig.pattern = values.pattern;
    if (values.ruleType === 'enum') ruleConfig.values = values.values;
    if (values.ruleType === 'range') {
      if (values.min !== undefined) ruleConfig.min = values.min;
      if (values.max !== undefined) ruleConfig.max = values.max;
    }
    if (values.ruleType === 'cross_source') {
      ruleConfig.localField = values.field;
      ruleConfig.sourceEntity = values.sourceEntity;
      ruleConfig.sourceField = values.sourceField;
    }
    if (values.ruleType === 'timeliness') {
      ruleConfig.maxAgeMinutes = values.maxAgeMinutes;
    }
    if (values.ruleType === 'accessibility') {
      ruleConfig.fields = [values.field];
    }
    const payload = {
      ruleCode: values.ruleCode,
      ruleName: values.ruleName,
      ruleType: values.ruleType,
      targetEntity: values.targetEntity,
      ruleConfig,
      weight: values.weight ?? 1,
      status: values.status ?? 1,
    };
    if (editing) {
      await updateRule(editing.id, payload);
      message.success('业务规则已更新');
    } else {
      await createRule(payload);
      message.success('业务规则已创建');
    }
    setOpen(false);
    actionRef.current?.reload();
  };

  const runTest = async () => {
    if (!testTarget) return;
    let records: Record<string, unknown>[];
    try {
      const parsed = JSON.parse(recordsText);
      if (!Array.isArray(parsed)) throw new Error('必须是数组');
      records = parsed;
    } catch {
      message.error('试算数据必须是合法的 JSON 数组');
      return;
    }
    setTesting(true);
    try {
      setTestResult(await testRule(testTarget.id, records));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const columns: ProColumns<BusinessRule>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '规则编码 / 名称' },
    },
    {
      title: '目标实体',
      dataIndex: 'targetEntity',
      valueEnum: ENTITY_ENUM,
      width: 100,
      render: (_, record) => (
        <Tag color="geekblue">{entityLabel(record.targetEntity)}</Tag>
      ),
    },
    { title: '规则编码', dataIndex: 'ruleCode', copyable: true, width: 180 },
    { title: '规则名称', dataIndex: 'ruleName', width: 180 },
    {
      title: '类型',
      dataIndex: 'ruleType',
      width: 110,
      valueType: 'select',
      valueEnum: {
        required: { text: '必填' },
        unique: { text: '唯一' },
        range: { text: '数值区间' },
        regex: { text: '正则' },
        enum: { text: '值域' },
        cross_source: { text: '跨源一致' },
        timeliness: { text: '时效性' },
        accessibility: { text: '可访问性' },
      },
      fieldProps: {
        options: RULE_TYPE_OPTIONS,
      },
      render: (_, record) => (
        <Tag color={RULE_TYPE_META[record.ruleType]?.color}>
          {RULE_TYPE_META[record.ruleType]?.label ?? record.ruleType}
        </Tag>
      ),
    },
    {
      title: '规则配置',
      dataIndex: 'ruleConfig',
      hideInSearch: true,
      render: (_, record) => (
        <Typography.Text code ellipsis style={{ maxWidth: 260 }}>
          {JSON.stringify(record.ruleConfig)}
        </Typography.Text>
      ),
    },
    { title: '权重', dataIndex: 'weight', width: 80, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '启用' }, '0': { text: '停用' } },
      render: (_, record) =>
        record.status === 1 ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="default">停用</Tag>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 200,
      render: (_, record) => [
        canExecute ? (
          <Button
            key="test"
            type="link"
            size="small"
            onClick={() => {
              setTestTarget(record);
              setTestResult(null);
              setRecordsText(DEFAULT_RECORDS);
            }}
          >
            试算
          </Button>
        ) : null,
        canWrite ? (
          <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="确认删除该业务规则？"
            onConfirm={async () => {
              await deleteRule(record.id);
              message.success('业务规则已删除');
              actionRef.current?.reload();
            }}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        ) : null,
      ],
    },
  ];

  return (
    <PageContainer subTitle="以配置方式维护必填、唯一、区间、正则与跨源一致性规则">
      <ProTable<BusinessRule, RuleQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="业务规则库"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getRules({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              ruleType: params.ruleType,
              targetEntity: params.targetEntity,
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button key="add" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
                  新建规则
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={editing ? '编辑业务规则' : '新建业务规则'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        width={620}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="ruleCode"
            label="规则编码"
            rules={[
              { required: true, message: '请输入规则编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editing)} placeholder="device_sn_unique" />
          </Form.Item>
          <Form.Item
            name="ruleName"
            label="规则名称"
            rules={[{ required: true, message: '请输入规则名称' }]}
          >
            <Input placeholder="设备 SN 唯一" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="ruleType"
              label="规则类型"
              rules={[{ required: true, message: '请选择规则类型' }]}
              style={{ flex: 1 }}
            >
              <Select options={RULE_TYPE_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="targetEntity"
              label="目标实体"
              rules={[{ required: true, message: '请选择目标实体' }]}
              style={{ flex: 1 }}
            >
              <Select options={ENTITY_OPTIONS} />
            </Form.Item>
          </Space>
          <Form.Item
            name="field"
            label="校验字段"
            rules={[{ required: true, message: '请输入校验字段' }]}
            extra="下拉为当前实体常用字段，支持直接输入扩展字段"
          >
            <AutoComplete
              options={fieldOptions}
              filterOption={(input, option) =>
                String(option?.label ?? '').includes(input) ||
                String(option?.value ?? '').includes(input)
              }
              placeholder="serial_number"
            />
          </Form.Item>
          {ruleType === 'enum' ? (
            <Form.Item
              name="values"
              label="允许取值"
              rules={[{ required: true, message: '请至少填写一个允许取值' }]}
            >
              <Select
                mode="tags"
                placeholder="输入后回车添加，如：active / retired"
                tokenSeparators={[',', '，']}
              />
            </Form.Item>
          ) : null}
          {ruleType === 'regex' ? (
            <Form.Item
              name="pattern"
              label="正则表达式"
              rules={[{ required: true, message: '请输入正则表达式' }]}
            >
              <Input.TextArea rows={3} placeholder="^(\\d{1,3}\\.){3}\\d{1,3}$" />
            </Form.Item>
          ) : null}
          {ruleType === 'range' ? (
            <Space size={12} style={{ display: 'flex' }}>
              <Form.Item name="min" label="最小值" style={{ flex: 1 }}>
                <InputNumber style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="max" label="最大值" style={{ flex: 1 }}>
                <InputNumber style={{ width: '100%' }} />
              </Form.Item>
            </Space>
          ) : null}
          {ruleType === 'cross_source' ? (
            <>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="引用一致性示例：校验设备的 cabinet_code 时，引用实体选择“机柜”，引用字段填写 asset_code。"
              />
              <Space size={12} style={{ display: 'flex' }}>
                <Form.Item
                  name="sourceEntity"
                  label="被引用实体"
                  rules={[{ required: true, message: '请选择被引用实体' }]}
                  style={{ flex: 1 }}
                >
                  <Select options={ENTITY_OPTIONS.filter((item) => ['datacenter', 'cabinet', 'device', 'server', 'network_device'].includes(item.value))} />
                </Form.Item>
                <Form.Item
                  name="sourceField"
                  label="被引用字段"
                  initialValue="asset_code"
                  rules={[{ required: true, message: '请输入被引用字段' }]}
                  style={{ flex: 1 }}
                >
                  <Input placeholder="asset_code" />
                </Form.Item>
              </Space>
            </>
          ) : null}
          {ruleType === 'timeliness' ? (
            <>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="时效性示例：校验字段 last_sync_time，距当前时间超过阈值即判定过期。"
              />
              <Form.Item
                name="maxAgeMinutes"
                label="最大时效（分钟）"
                rules={[{ required: true, message: '请输入最大时效（分钟）' }]}
              >
                <InputNumber min={1} style={{ width: '100%' }} placeholder="1440" />
              </Form.Item>
            </>
          ) : null}
          {ruleType === 'accessibility' ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="可访问性：校验字段非空且不是占位值（如 N/A、***、未知）。"
            />
          ) : null}
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="weight" label="权重" initialValue={1} style={{ flex: 1 }}>
              <InputNumber min={0.1} max={100} step={0.1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="status" label="状态" initialValue={1} style={{ flex: 1 }}>
              <Select
                options={[
                  { label: '启用', value: 1 },
                  { label: '停用', value: 0 },
                ]}
              />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal
        title={`规则试算 · ${testTarget?.ruleName ?? ''}`}
        open={Boolean(testTarget)}
        onCancel={() => setTestTarget(null)}
        onOk={runTest}
        okText="执行试算"
        confirmLoading={testing}
        width={760}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%', marginTop: 12 }}>
          <Typography.Text type="secondary">
            输入待校验记录（JSON 数组），字段名支持 camelCase / snake_case。
          </Typography.Text>
          <Input.TextArea
            rows={7}
            value={recordsText}
            onChange={(event) => setRecordsText(event.target.value)}
            style={{ fontFamily: 'monospace' }}
          />
          {testResult ? (
            <>
              <Alert
                type={
                  testResult.fail === 0 ? 'success' : testResult.skipped ? 'info' : 'warning'
                }
                showIcon
                message={`总数 ${testResult.total}，通过 ${testResult.pass}，失败 ${testResult.fail}，得分 ${testResult.score}`}
                description={
                  testResult.skipped
                    ? '跨源规则缺少外部源数据，本次试算已跳过。完整校验将在 S5 质量任务中执行。'
                    : undefined
                }
              />
              <Table
                size="small"
                rowKey={(record) => `${record.index}-${record.field}-${record.message}`}
                dataSource={testResult.issues}
                pagination={false}
                columns={[
                  { title: '行号', dataIndex: 'index', width: 70 },
                  { title: '字段', dataIndex: 'field', width: 160 },
                  { title: '值', dataIndex: 'value', width: 160 },
                  { title: '问题', dataIndex: 'message' },
                ]}
              />
            </>
          ) : null}
        </Space>
      </Modal>
    </PageContainer>
  );
};

export default StandardRules;
