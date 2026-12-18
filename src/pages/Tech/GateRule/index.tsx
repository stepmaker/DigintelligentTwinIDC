/**
 * 准入规则管理（T2）
 *
 * 覆盖：规则列表、编辑阈值/比较符/必需/启用、新增规则。
 * 口径：规则编码唯一；enabled=false 不参与预检计算。
 */
import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { createGateRule, fetchGateRules, updateGateRule } from '@/services/tech/gates';
import type { TechGateRule } from '@/services/tech/types';

const DIMENSION_OPTIONS = [
  { value: 'security', label: '安全性' },
  { value: 'license', label: '合规许可' },
  { value: 'xinchuang', label: '信创' },
  { value: 'ops', label: '运维就绪' },
  { value: 'compliance', label: '合规' },
  { value: 'performance', label: '性能容量' },
];

const OPERATOR_OPTIONS = [
  { value: 'eq', label: '=' },
  { value: 'ne', label: '≠' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '≥' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '≤' },
  { value: 'in', label: '在列表中' },
  { value: 'not_in', label: '不在列表中' },
  { value: 'exists', label: '存在' },
  { value: 'missing', label: '缺失' },
];

export default function TechGateRulePage() {
  useGovernanceIdentity();
  const access = useAccess();

  const [list, setList] = useState<TechGateRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TechGateRule | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGateRules();
      // 后端返回 { list: [...], total, ... }，解包取 list
      setList(data?.list ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '准入规则加载失败');
      setList([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ weight: 15, required: true, enabled: true });
    setModalOpen(true);
  };

  const openEdit = (row: TechGateRule) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue({
      ruleCode: row.ruleCode,
      ruleName: row.ruleName,
      dimension: row.dimension,
      field: row.field,
      operator: row.operator,
      threshold: row.threshold,
      weight: row.weight,
      required: row.required,
      enabled: row.enabled,
      description: row.description,
    });
    setModalOpen(true);
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      if (editing) {
        await updateGateRule(editing.ruleCode, values);
        message.success('准入规则已更新');
      } else {
        await createGateRule(values as Omit<TechGateRule, 'id' | 'createTime' | 'updateTime'>);
        message.success('准入规则已创建');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      if (err instanceof Error && 'errorFields' in err) {
        // 表单校验失败，antd Form 自己处理
        return;
      }
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ColumnsType<TechGateRule> = [
    { title: '规则编码', dataIndex: 'ruleCode', width: 140, fixed: 'left' },
    { title: '规则名称', dataIndex: 'ruleName', width: 180 },
    {
      title: '维度',
      dataIndex: 'dimension',
      width: 110,
      render: (value: string) => DIMENSION_OPTIONS.find((o) => o.value === value)?.label || value,
    },
    { title: '校验字段', dataIndex: 'field', width: 140 },
    {
      title: '比较符',
      dataIndex: 'operator',
      width: 90,
      render: (value: string) => OPERATOR_OPTIONS.find((o) => o.value === value)?.label || value,
    },
    { title: '阈值', dataIndex: 'threshold', width: 120 },
    {
      title: '必需',
      dataIndex: 'required',
      width: 80,
      render: (value: boolean) => (value ? <Tag color="red">必需</Tag> : <Tag>可选</Tag>),
    },
    { title: '权重', dataIndex: 'weight', width: 80, render: (v) => `${v}%` },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (value: boolean) => (value ? <Tag color="green">启用</Tag> : <Tag color="default">停用</Tag>),
    },
    { title: '描述', dataIndex: 'description', ellipsis: true },
    { title: '更新时间', dataIndex: 'updateTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 100,
      fixed: 'right',
      render: (_, record) =>
        access.canTechWrite ? (
          <Button size="small" type="link" onClick={() => openEdit(record)}>
            编辑
          </Button>
        ) : null,
    },
  ];

  return (
    <PageContainer
      subTitle="准入判定规则配置，停用规则不参与预检"
      extra={[
        access.canTechWrite ? (
          <Button key="create" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
            新增规则
          </Button>
        ) : null,
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={load}>
          刷新
        </Button>,
      ]}
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="准入规则加载失败"
          description={error}
          style={{ marginBottom: 12 }}
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : null}

      <Table<TechGateRule>
        rowKey="ruleCode"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1400 }}
        pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (v) => `共 ${v} 条` }}
      />

      <Modal
        title={editing ? `编辑规则 ${editing.ruleCode}` : '新增准入规则'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        width={680}
      >
        <Form form={form} layout="vertical">
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="ruleCode"
              label="规则编码"
              rules={[
                { required: !editing, message: '请输入规则编码' },
                { pattern: /^[A-Za-z0-9_.-]{2,64}$/, message: '2-64 位字母/数字/._-' },
              ]}
              style={{ width: editing ? 240 : 280 }}
            >
              <Input placeholder="SEC-SBOM-PRESENT" disabled={Boolean(editing)} maxLength={64} />
            </Form.Item>
            <Form.Item
              name="ruleName"
              label="规则名称"
              rules={[{ required: true, message: '请输入规则名称' }]}
              style={{ width: 320 }}
            >
              <Input placeholder="软件物料清单必须存在" maxLength={128} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="dimension"
              label="维度"
              rules={[{ required: true, message: '请选择维度' }]}
              style={{ width: 160 }}
            >
              <Select options={DIMENSION_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="field"
              label="校验字段"
              rules={[{ required: true, message: '请输入校验字段' }]}
              style={{ width: 180 }}
            >
              <Input placeholder="如 sbom_present 或 vuln_score_lt" maxLength={64} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="operator"
              label="比较符"
              rules={[{ required: true, message: '请选择比较符' }]}
              style={{ width: 140 }}
            >
              <Select options={OPERATOR_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="threshold"
              label="阈值"
              rules={[{ required: true, message: '请输入阈值' }]}
              style={{ width: 200 }}
            >
              <Input maxLength={64} />
            </Form.Item>
            <Form.Item name="weight" label="权重 (%)" style={{ width: 120 }}>
              <InputNumber min={0} max={100} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Space size={12} style={{ width: '100%' }} wrap>
            <Form.Item
              name="required"
              label="必需（阻断类）"
              rules={[{ required: true, message: '请选择' }]}
              style={{ width: 180 }}
            >
              <Select
                options={[
                  { value: true, label: '必需（阻断）' },
                  { value: false, label: '可选（不足）' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="enabled"
              label="启用"
              rules={[{ required: true, message: '请选择' }]}
              style={{ width: 140 }}
            >
              <Select
                options={[
                  { value: true, label: '启用' },
                  { value: false, label: '停用' },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} maxLength={512} placeholder="规则说明（选填）" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
