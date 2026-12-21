import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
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
  Tabs,
  Tag,
} from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createQualityOwner,
  createQualityRemediation,
  deleteQualityOwner,
  deleteQualityRemediation,
  getQualityOwners,
  getQualityRemediations,
  QUALITY_DIMENSION_OPTIONS,
  updateQualityOwner,
  updateQualityRemediation,
  type QualityOwner,
  type QualityOwnerQuery,
  type QualityRemediation,
  type RemediationQuery,
} from '@/services/governance/systematization';

const DIMENSION_LABEL = Object.fromEntries(QUALITY_DIMENSION_OPTIONS.map((item) => [item.value, item.label]));
const REMEDIATION_STATUS = { 0: '待整改', 1: '整改中', 2: '已完成' } as const;
const REMEDIATION_COLOR: Record<number, string> = { 0: 'orange', 1: 'blue', 2: 'green' };
const CYCLE_LABEL: Record<string, string> = {
  daily: '日度',
  weekly: '周度',
  monthly: '月度',
  quarterly: '季度',
  yearly: '年度',
};

const ENTITY_OPTIONS = [
  { label: '机房', value: 'datacenter' },
  { label: '机柜', value: 'cabinet' },
  { label: '设备', value: 'device' },
  { label: '服务器', value: 'server' },
  { label: '网络设备', value: 'network_device' },
];

const SystemQualityOwner: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const ownerActionRef = useRef<ActionType | undefined>(undefined);
  const remediationActionRef = useRef<ActionType | undefined>(undefined);

  const [ownerForm] = Form.useForm<QualityOwner>();
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [editingOwner, setEditingOwner] = useState<QualityOwner | null>(null);

  const [remediationForm] = Form.useForm<QualityRemediation>();
  const [remediationOpen, setRemediationOpen] = useState(false);
  const [editingRemediation, setEditingRemediation] = useState<QualityRemediation | null>(null);

  const openCreateOwner = () => {
    setEditingOwner(null);
    ownerForm.resetFields();
    ownerForm.setFieldsValue({ cycle: 'monthly', targetScore: 95, status: 1 });
    setOwnerOpen(true);
  };

  const openEditOwner = (record: QualityOwner) => {
    setEditingOwner(record);
    ownerForm.setFieldsValue(record);
    setOwnerOpen(true);
  };

  const submitOwner = async () => {
    const values = await ownerForm.validateFields();
    try {
      if (editingOwner) {
        await updateQualityOwner(editingOwner.id, values);
        message.success('质量责任人已更新');
      } else {
        await createQualityOwner(values);
        message.success('质量责任人已创建');
      }
      setOwnerOpen(false);
      ownerActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const openCreateRemediation = () => {
    setEditingRemediation(null);
    remediationForm.resetFields();
    remediationForm.setFieldsValue({ status: 0, issueCount: 0, fixedCount: 0 });
    setRemediationOpen(true);
  };

  const openEditRemediation = (record: QualityRemediation) => {
    setEditingRemediation(record);
    remediationForm.setFieldsValue(record);
    setRemediationOpen(true);
  };

  const submitRemediation = async () => {
    const values = await remediationForm.validateFields();
    try {
      if (editingRemediation) {
        await updateQualityRemediation(editingRemediation.id, values);
        message.success('整改记录已更新');
      } else {
        await createQualityRemediation(values);
        message.success('整改记录已创建');
      }
      setRemediationOpen(false);
      remediationActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const ownerColumns: ProColumns<QualityOwner>[] = [
    { title: '关键字', dataIndex: 'keyword', hideInTable: true, fieldProps: { placeholder: '实体 / 责任人' } },
    { title: '实体', dataIndex: 'entityCode', width: 130 },
    {
      title: '质量维度',
      dataIndex: 'dimension',
      width: 120,
      render: (_, record) => <Tag color="geekblue">{DIMENSION_LABEL[record.dimension] || record.dimension}</Tag>,
    },
    { title: '责任人', dataIndex: 'owner', width: 120 },
    { title: '备岗', dataIndex: 'backupOwner', width: 110 },
    { title: '周期', dataIndex: 'cycle', width: 100, hideInSearch: true, render: (v) => CYCLE_LABEL[v] ?? v },
    { title: '目标分', dataIndex: 'targetScore', width: 100, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '启用' }, '0': { text: '停用' } },
      render: (_, record) => (record.status === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 130,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="edit" type="link" size="small" onClick={() => openEditOwner(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该责任人？"
                onConfirm={async () => {
                  await deleteQualityOwner(record.id);
                  message.success('已删除');
                  ownerActionRef.current?.reload();
                }}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>,
            ]
          : [],
    },
  ];

  const remediationColumns: ProColumns<QualityRemediation>[] = [
    { title: '周期', dataIndex: 'period', width: 100 },
    { title: '实体', dataIndex: 'entityCode', width: 120 },
    {
      title: '维度',
      dataIndex: 'dimension',
      width: 110,
      render: (_, record) => DIMENSION_LABEL[record.dimension] || record.dimension,
    },
    { title: '问题数', dataIndex: 'issueCount', width: 90, hideInSearch: true },
    { title: '已修复', dataIndex: 'fixedCount', width: 90, hideInSearch: true },
    { title: '剩余', dataIndex: 'remainingCount', width: 90, hideInSearch: true },
    {
      title: '整改前/后',
      key: 'score',
      width: 130,
      hideInSearch: true,
      render: (_, record) => `${record.scoreBefore ?? '-'} → ${record.scoreAfter ?? '-'}`,
    },
    { title: '负责人', dataIndex: 'assignee', width: 110, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      valueEnum: { '0': { text: '待整改' }, '1': { text: '整改中' }, '2': { text: '已完成' } },
      render: (_, record) => <Tag color={REMEDIATION_COLOR[record.status]}>{REMEDIATION_STATUS[record.status as 0 | 1 | 2]}</Tag>,
    },
    {
      title: '操作',
      valueType: 'option',
      width: 130,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="edit" type="link" size="small" onClick={() => openEditRemediation(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该整改记录？"
                onConfirm={async () => {
                  await deleteQualityRemediation(record.id);
                  message.success('已删除');
                  remediationActionRef.current?.reload();
                }}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>,
            ]
          : [],
    },
  ];

  const ownerTable = (
    <ProTable<QualityOwner, QualityOwnerQuery>
      rowKey="id"
      actionRef={ownerActionRef}
      columns={ownerColumns}
      headerTitle="质量责任人"
      search={{ labelWidth: 'auto' }}
      pagination={{ pageSize: 10, showSizeChanger: true }}
      request={async (params) => {
        try {
          const result = await getQualityOwners({
            page: params.current,
            pageSize: params.pageSize,
            keyword: params.keyword,
            entityCode: params.entityCode,
            dimension: params.dimension,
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
              <Button key="add" type="primary" icon={<Plus size={16} />} onClick={openCreateOwner}>
                新增责任人
              </Button>,
            ]
          : []
      }
    />
  );

  const remediationTable = (
    <Card size="small" bordered={false} extra={canWrite && (
      <Button type="primary" icon={<Plus size={16} />} onClick={openCreateRemediation}>
        新增整改记录
      </Button>
    )}>
      <ProTable<QualityRemediation, RemediationQuery>
        rowKey="id"
        actionRef={remediationActionRef}
        columns={remediationColumns}
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getQualityRemediations({
              page: params.current,
              pageSize: params.pageSize,
              period: params.period,
              entityCode: params.entityCode,
              dimension: params.dimension,
              status: params.status === undefined ? undefined : Number(params.status),
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
      />
    </Card>
  );

  return (
    <PageContainer subTitle="质量六性按「实体 + 维度」绑定责任人，月度整改闭环留痕">
      <Tabs
        items={[
          { key: 'owner', label: '质量责任人', children: ownerTable },
          { key: 'remediation', label: '月度整改记录', children: remediationTable },
        ]}
      />

      <Modal title={editingOwner ? '编辑质量责任人' : '新增质量责任人'} open={ownerOpen} onCancel={() => setOwnerOpen(false)} onOk={submitOwner} width={560} destroyOnHidden>
        <Form form={ownerForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="entityCode" label="实体" rules={[{ required: true, message: '请选择实体' }]}>
            <Select options={ENTITY_OPTIONS} />
          </Form.Item>
          <Form.Item name="dimension" label="质量维度" rules={[{ required: true, message: '请选择维度' }]}>
            <Select options={QUALITY_DIMENSION_OPTIONS} />
          </Form.Item>
          <Form.Item name="owner" label="责任人" rules={[{ required: true, message: '请输入责任人' }]}>
            <Input placeholder="张三" />
          </Form.Item>
          <Form.Item name="backupOwner" label="备岗责任人"><Input /></Form.Item>
          <Form.Item name="cycle" label="整改周期"><Input placeholder="如：月度 monthly" /></Form.Item>
          <Form.Item name="targetScore" label="目标质量分"><InputNumber style={{ width: '100%' }} min={0} max={100} /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '启用', value: 1 }, { label: '停用', value: 0 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={editingRemediation ? '编辑整改记录' : '新增整改记录'} open={remediationOpen} onCancel={() => setRemediationOpen(false)} onOk={submitRemediation} width={620} destroyOnHidden>
        <Form form={remediationForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="entityCode" label="实体" rules={[{ required: true, message: '请选择实体' }]}>
            <Select options={ENTITY_OPTIONS} />
          </Form.Item>
          <Form.Item name="dimension" label="质量维度" rules={[{ required: true, message: '请选择维度' }]}>
            <Select options={QUALITY_DIMENSION_OPTIONS} />
          </Form.Item>
          <Form.Item name="period" label="整改周期" rules={[{ required: true, message: '请输入周期' }]}>
            <Input placeholder="2026-11" />
          </Form.Item>
          <Form.Item name="issueCount" label="问题数"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="fixedCount" label="已修复"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="scoreBefore" label="整改前质量分"><InputNumber style={{ width: '100%' }} min={0} max={100} /></Form.Item>
          <Form.Item name="scoreAfter" label="整改后质量分"><InputNumber style={{ width: '100%' }} min={0} max={100} /></Form.Item>
          <Form.Item name="assignee" label="执行人"><Input /></Form.Item>
          <Form.Item name="dueDate" label="截止日期"><Input placeholder="YYYY-MM-DD" /></Form.Item>
          <Form.Item name="actionPlan" label="整改措施"><Input.TextArea rows={3} /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '待整改', value: 0 }, { label: '整改中', value: 1 }, { label: '已完成', value: 2 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SystemQualityOwner;
