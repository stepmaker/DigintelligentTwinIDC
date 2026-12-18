/**
 * 技术准入（T2）
 *
 * 覆盖：准入列表筛选、创建向导（基本信息 → 预检 → 评分 → 提交）、审批抽屉（预检规则明细 + 评分卡 + 通过/驳回）。
 * 口径：阻断类规则 kind=blocked 红 / insufficient 橙 / pass 绿；六维加权总分 < 70 不得通过；驳回必须填理由。
 */
import { PageContainer, ProFormSelect, ProFormText, ProFormTextArea } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Steps,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircle2, FileWarning, Plus, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createAdmission,
  fetchAdmissions,
  reviewAdmission,
  submitAdmission,
} from '@/services/tech/admissions';
import type {
  TechAdmission,
  TechAdmissionCreate,
  TechAdmissionReview,
  TechAdmissionListQuery,
  TechGateItem,
  TechScoreDimension,
} from '@/services/tech/types';

const CONCLUSION_OPTIONS = [
  { value: 'pending', label: '待审批' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
];

const CATEGORY_OPTIONS = [
  { value: 'software', label: '软件' },
  { value: 'hardware', label: '硬件' },
  { value: 'service', label: '服务' },
  { value: 'data', label: '数据' },
  { value: 'model', label: '模型' },
];

const PROVIDER_OPTIONS = [
  { value: 'self_developed', label: '自研' },
  { value: 'open_source', label: '开源' },
  { value: 'commercial', label: '商业' },
  { value: 'outsourced', label: '外包' },
];

const CRITICALITY_OPTIONS = [
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
];

const DIMENSION_CODES = ['security', 'license', 'xinchuang', 'ops', 'compliance', 'performance'];
const DIMENSION_NAMES: Record<string, string> = {
  security: '安全性',
  license: '合规许可',
  xinchuang: '信创',
  ops: '运维就绪',
  compliance: '合规',
  performance: '性能容量',
};
const DEFAULT_WEIGHTS: Record<string, number> = {
  security: 25,
  license: 15,
  xinchuang: 15,
  ops: 15,
  compliance: 15,
  performance: 15,
};

const CONCLUSION_COLOR: Record<string, string> = {
  pending: 'gold',
  approved: 'green',
  rejected: 'red',
};

const AUTO_RESULT_COLOR: Record<string, string> = {
  pass: 'green',
  blocked: 'red',
  insufficient: 'orange',
};

const KIND_COLOR: Record<string, string> = {
  pass: 'green',
  blocked: 'red',
  insufficient: 'orange',
  manual: 'blue',
};

function conclusionTag(value: string) {
  return <Tag color={CONCLUSION_COLOR[value] || 'default'}>{CONCLUSION_OPTIONS.find((o) => o.value === value)?.label || value}</Tag>;
}

function autoResultTag(value: string | null | undefined) {
  if (!value) return <Tag>未预检</Tag>;
  const labelMap: Record<string, string> = { pass: '通过', blocked: '阻断', insufficient: '证据不足' };
  return <Tag color={AUTO_RESULT_COLOR[value] || 'default'}>{labelMap[value] || value}</Tag>;
}

function kindTag(kind: string) {
  const labelMap: Record<string, string> = { pass: '通过', blocked: '阻断', insufficient: '不足', manual: '人工' };
  return <Tag color={KIND_COLOR[kind] || 'default'}>{labelMap[kind] || kind}</Tag>;
}

function computeTotalScore(scores: TechScoreDimension[] | null | undefined): number {
  if (!scores || scores.length === 0) return 0;
  const total = scores.reduce((acc, d) => acc + ((d.score || 0) * (d.weight || 0)) / 100, 0);
  return Math.round(total);
}

function defaultScores(): TechScoreDimension[] {
  return DIMENSION_CODES.map((code) => ({
    code,
    name: DIMENSION_NAMES[code],
    weight: DEFAULT_WEIGHTS[code],
    score: 80,
  }));
}

export default function TechAdmissionPage() {
  useGovernanceIdentity();
  const access = useAccess();

  // --- 列表状态 ---
  const [list, setList] = useState<TechAdmission[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filters, setFilters] = useState<TechAdmissionListQuery>({});

  // --- 创建向导状态 ---
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [wizardForm] = Form.useForm();
  const [, setWizardPayload] = useState<TechAdmissionCreate | null>(null);
  const [wizardCreated, setWizardCreated] = useState<TechAdmission | null>(null);
  const [wizardScores, setWizardScores] = useState<TechScoreDimension[]>(defaultScores());
  const [wizardSubmitting, setWizardSubmitting] = useState(false);

  // --- 审批抽屉状态 ---
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeAdmission, setActiveAdmission] = useState<TechAdmission | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [reviewForm] = Form.useForm();

  // --- 列表加载 ---
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdmissions({ ...filters, page, pageSize });
      setList(data.list);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : '准入列表加载失败');
      setList([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [filters, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  // --- 创建向导 ---
  const openWizard = () => {
    wizardForm.resetFields();
    setWizardPayload(null);
    setWizardCreated(null);
    setWizardScores(defaultScores());
    setWizardStep(0);
    setWizardOpen(true);
  };

  const closeWizard = () => {
    setWizardOpen(false);
    setWizardStep(0);
    setWizardPayload(null);
    setWizardCreated(null);
    wizardForm.resetFields();
  };

  const onWizardNext = async () => {
    if (wizardStep === 0) {
      // 校验基本信息
      try {
        const values = await wizardForm.validateFields();
        const payload: TechAdmissionCreate = {
          assetCode: values.assetCode?.trim() || undefined,
          assetName: values.assetName.trim(),
          category: values.category,
          providerType: values.providerType,
          version: values.version?.trim() || undefined,
          purpose: values.purpose?.trim() || undefined,
          criticality: values.criticality,
          xinchuangFlag: Boolean(values.xinchuangFlag),
        };
        setWizardPayload(payload);
        setWizardSubmitting(true);
        try {
          const created = await createAdmission(payload);
          setWizardCreated(created);
          setWizardStep(1);
        } catch (err) {
          message.error(err instanceof Error ? err.message : '准入创建失败');
        } finally {
          setWizardSubmitting(false);
        }
      } catch {
        return;
      }
    } else if (wizardStep === 1) {
      setWizardStep(2);
    } else if (wizardStep === 2) {
      // 提交
      if (!wizardCreated) return;
      setWizardSubmitting(true);
      try {
        await submitAdmission(wizardCreated.applyNo);
        message.success(`准入 ${wizardCreated.applyNo} 已提交，等待审批`);
        closeWizard();
        await load();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '提交失败');
      } finally {
        setWizardSubmitting(false);
      }
    }
  };

  const onWizardPrev = () => {
    if (wizardStep > 0) setWizardStep(wizardStep - 1);
  };

  // --- 审批抽屉 ---
  const openReview = (row: TechAdmission) => {
    setActiveAdmission(row);
    reviewForm.resetFields();
    reviewForm.setFieldsValue({ action: 'approve' as const });
    setDrawerOpen(true);
  };

  const closeReview = () => {
    setDrawerOpen(false);
    setActiveAdmission(null);
  };

  const totalScore = useMemo(() => computeTotalScore(activeAdmission?.manualScores), [activeAdmission]);
  const wizardTotalScore = useMemo(() => computeTotalScore(wizardScores), [wizardScores]);

  const onReviewSubmit = async () => {
    if (!activeAdmission) return;
    try {
      const values = await reviewForm.validateFields();
      setDrawerLoading(true);
      const payload: TechAdmissionReview = { action: values.action };
      if (values.action === 'reject') {
        payload.rejectReason = values.rejectReason?.trim();
      }
      await reviewAdmission(activeAdmission.applyNo, payload);
      message.success(values.action === 'approve' ? '准入已通过' : '准入已驳回');
      closeReview();
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '审批失败');
    } finally {
      setDrawerLoading(false);
    }
  };

  // --- 列表列 ---
  const columns: ColumnsType<TechAdmission> = [
    {
      title: '申报单号',
      dataIndex: 'applyNo',
      width: 190,
      render: (value: string) => <Typography.Link onClick={() => openReview(list.find((r) => r.applyNo === value) || ({} as TechAdmission))}>{value}</Typography.Link>,
    },
    { title: '资产名称', dataIndex: 'assetName', ellipsis: true },
    { title: '分类', dataIndex: 'category', width: 90 },
    {
      title: '关键度',
      dataIndex: 'criticality',
      width: 90,
      render: (value: string | null) => (value ? CRITICALITY_OPTIONS.find((o) => o.value === value)?.label || value : '-'),
    },
    {
      title: '预检',
      dataIndex: 'autoCheckResult',
      width: 110,
      render: (value: string | null) => autoResultTag(value),
    },
    {
      title: '总分',
      dataIndex: 'totalScore',
      width: 80,
      render: (value: number | null) => {
        if (value == null) return <Tag>未评分</Tag>;
        const color = value >= 70 ? 'green' : value >= 50 ? 'orange' : 'red';
        return <Tag color={color}>{value}</Tag>;
      },
    },
    {
      title: '状态',
      dataIndex: 'conclusion',
      width: 100,
      render: (value: string) => conclusionTag(value),
    },
    { title: '申报人', dataIndex: 'appliedBy', width: 110, render: (v) => v || '-' },
    { title: '审批人', dataIndex: 'reviewedBy', width: 110, render: (v) => v || '-' },
    { title: '申请时间', dataIndex: 'createTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 120,
      fixed: 'right',
      render: (_, record) => (
        <Button size="small" type="link" onClick={() => openReview(record)}>
          {record.conclusion === 'pending' ? '审批' : '查看'}
        </Button>
      ),
    },
  ];

  // --- 预检结果明细 ---
  const gateItemColumns: ColumnsType<TechGateItem> = [
    { title: '规则', dataIndex: 'ruleName', width: 160, render: (v, r) => v || r.ruleCode },
    { title: '字段', dataIndex: 'field', width: 120 },
    { title: '预期', dataIndex: 'threshold', width: 100 },
    { title: '实际', dataIndex: 'actual', width: 100, render: (v) => (v == null || v === '' ? '-' : String(v)) },
    { title: '结论', dataIndex: 'kind', width: 90, render: (v: string) => kindTag(v) },
    { title: '原因', dataIndex: 'reason', ellipsis: true },
  ];

  return (
    <PageContainer
      subTitle="申报 → 预检 → 评分 → 审批 → 生成资产"
      extra={[
        access.canTechWrite ? (
          <Button key="create" type="primary" icon={<Plus size={16} />} onClick={openWizard}>
            新建准入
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
          message="准入列表加载失败"
          description={error}
          style={{ marginBottom: 12 }}
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : null}

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="单号 / 资产名称"
            style={{ width: 220 }}
            onSearch={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, keyword: value || undefined }));
            }}
          />
          <Select
            allowClear
            placeholder="审批状态"
            style={{ width: 130 }}
            options={CONCLUSION_OPTIONS}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, conclusion: value }));
            }}
          />
          <Input
            allowClear
            placeholder="申报人"
            style={{ width: 140 }}
            onChange={(e) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, appliedBy: e.target.value || undefined }));
            }}
          />
          <Button
            onClick={() => {
              setFilters({});
              setPage(1);
            }}
          >
            重置
          </Button>
        </Space>
      </Card>

      <Table<TechAdmission>
        rowKey="applyNo"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1400 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50, 100],
          showTotal: (value) => `共 ${value} 条`,
          onChange: (nextPage, nextPageSize) => {
            setPage(nextPage);
            setPageSize(nextPageSize);
          },
        }}
      />

      {/* ========== 创建向导 ========== */}
      <Modal
        title="新建技术准入"
        open={wizardOpen}
        onCancel={closeWizard}
        width={760}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={closeWizard}>
            取消
          </Button>,
          wizardStep > 0 ? (
            <Button key="prev" onClick={onWizardPrev} disabled={wizardStep === 0}>
              上一步
            </Button>
          ) : null,
          <Button key="next" type="primary" loading={wizardSubmitting} onClick={onWizardNext}>
            {wizardStep === 2 ? '提交准入' : wizardStep === 3 ? '确认创建' : '下一步'}
          </Button>,
        ]}
      >
        <Steps
          current={wizardStep}
          size="small"
          style={{ marginBottom: 20 }}
          items={[
            { title: '基本信息', description: '资产 / 分类 / 用途' },
            { title: '自动预检', description: '门禁规则逐条校验' },
            { title: '人工评分', description: '六维加权评分卡' },
            { title: '确认提交', description: '提交后进入审批' },
          ].slice(0, 3)}
        />

        {wizardStep === 0 ? (
          <Form form={wizardForm} layout="vertical">
            <Space size={12} style={{ width: '100%' }} wrap>
              <ProFormText
                name="assetName"
                label="资产名称"
                rules={[{ required: true, message: '请输入资产名称' }]}
                fieldProps={{ maxLength: 128, placeholder: '例如：3d-datacenter 生产环境' }}
              />
              <ProFormText
                name="assetCode"
                label="资产编码"
                fieldProps={{ maxLength: 64, placeholder: 'DEMO-TECH-001（选填）' }}
              />
              <ProFormSelect
                name="category"
                label="资产分类"
                rules={[{ required: true, message: '请选择分类' }]}
                options={CATEGORY_OPTIONS}
              />
              <ProFormSelect name="providerType" label="提供者" options={PROVIDER_OPTIONS} />
              <ProFormText name="version" label="版本" fieldProps={{ maxLength: 64, placeholder: '1.0.0' }} />
              <ProFormSelect name="criticality" label="关键度" options={CRITICALITY_OPTIONS} />
              <ProFormTextArea
                name="purpose"
                label="用途说明"
                fieldProps={{ rows: 2, maxLength: 512, placeholder: '该资产在本项目中的用途 / 替代方案' }}
              />
              <Form.Item name="xinchuangFlag" label="信创" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Space>
          </Form>
        ) : null}

        {wizardStep === 1 ? (
          <div>
            <Alert
              type={wizardCreated?.autoCheckResult === 'pass' ? 'success' : 'warning'}
              showIcon
              icon={
                wizardCreated?.autoCheckResult === 'pass' ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <ShieldAlert size={16} />
                )
              }
              message={
                wizardCreated?.autoCheckResult === 'pass'
                  ? '预检全部通过，可进入评分阶段'
                  : wizardCreated?.autoCheckResult === 'blocked'
                    ? '存在阻断类规则，需要整改后重新申报'
                    : '部分规则证据不足，可在评分阶段说明'
              }
              description={
                wizardCreated ? (
                  <Space>
                    <span>单号：{wizardCreated.applyNo}</span>
                    <Tag color={AUTO_RESULT_COLOR[wizardCreated.autoCheckResult || '']}>{wizardCreated.autoCheckResult}</Tag>
                  </Space>
                ) : null
              }
              style={{ marginBottom: 12 }}
            />
            {wizardCreated?.autoCheckJson?.summary ? (
              <Descriptions size="small" column={3} bordered style={{ marginBottom: 12 }}>
                <Descriptions.Item label="通过">
                  <Tag color="green">{wizardCreated.autoCheckJson.summary.passed}</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="不足">
                  <Tag color="orange">{wizardCreated.autoCheckJson.summary.insufficient}</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="阻断">
                  <Tag color="red">{wizardCreated.autoCheckJson.summary.blocked}</Tag>
                </Descriptions.Item>
              </Descriptions>
            ) : null}
            {wizardCreated?.autoCheckJson?.items && wizardCreated.autoCheckJson.items.length > 0 ? (
              <Table<TechGateItem>
                rowKey="ruleCode"
                size="small"
                columns={gateItemColumns}
                dataSource={wizardCreated.autoCheckJson.items}
                pagination={{ pageSize: 8 }}
              />
            ) : null}
          </div>
        ) : null}

        {wizardStep === 2 ? (
          <div>
            <Alert
              type="info"
              showIcon
              message="六维加权评分卡"
              description="总分 = Σ(score × weight / 100)；≥ 70 分方可通过审批"
              style={{ marginBottom: 12 }}
            />
            <Table
              rowKey="code"
              size="small"
              pagination={false}
              dataSource={wizardScores}
              columns={[
                { title: '维度', dataIndex: 'name', width: 140 },
                {
                  title: '权重',
                  dataIndex: 'weight',
                  width: 100,
                  render: (value: number, _, idx) => (
                    <InputNumber
                      min={0}
                      max={100}
                      value={value}
                      onChange={(v) => {
                        setWizardScores((prev) => prev.map((d, i) => (i === idx ? { ...d, weight: v || 0 } : d)));
                      }}
                    />
                  ),
                },
                {
                  title: '得分 (0-100)',
                  dataIndex: 'score',
                  width: 140,
                  render: (value: number, _, idx) => (
                    <InputNumber
                      min={0}
                      max={100}
                      value={value}
                      onChange={(v) => {
                        setWizardScores((prev) => prev.map((d, i) => (i === idx ? { ...d, score: v || 0 } : d)));
                      }}
                    />
                  ),
                },
                {
                  title: '加权分',
                  key: 'final',
                  width: 100,
                  render: (_, row) => Math.round(((row.score || 0) * (row.weight || 0)) / 100),
                },
              ]}
            />
            <div style={{ marginTop: 16, textAlign: 'right' }}>
              <Typography.Text strong style={{ fontSize: 16 }}>
                总分：
                <Tag color={wizardTotalScore >= 70 ? 'green' : 'red'} style={{ fontSize: 16 }}>
                  {wizardTotalScore}
                </Tag>
                / 100
              </Typography.Text>
              {wizardTotalScore < 70 ? (
                <Alert
                  type="error"
                  showIcon
                  icon={<XCircle size={16} />}
                  message="总分不足 70，建议修改各维度得分或整改预检阻断项后重新提交"
                  style={{ marginTop: 8 }}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* ========== 审批抽屉 ========== */}
      <Drawer
        title={activeAdmission ? `准入审批：${activeAdmission.applyNo}` : '准入详情'}
        width={720}
        open={drawerOpen}
        onClose={closeReview}
        destroyOnHidden
      >
        {activeAdmission ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {/* 基本信息 */}
            <Card size="small" title="基本信息">
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="资产名称">{activeAdmission.assetName}</Descriptions.Item>
                <Descriptions.Item label="分类">{activeAdmission.category}</Descriptions.Item>
                <Descriptions.Item label="版本">{activeAdmission.version || '-'}</Descriptions.Item>
                <Descriptions.Item label="提供者">{activeAdmission.providerType || '-'}</Descriptions.Item>
                <Descriptions.Item label="关键度">{activeAdmission.criticality || '-'}</Descriptions.Item>
                <Descriptions.Item label="信创">{activeAdmission.xinchuangFlag ? '是' : '否'}</Descriptions.Item>
                <Descriptions.Item label="用途" span={2}>
                  {activeAdmission.purpose || '-'}
                </Descriptions.Item>
                <Descriptions.Item label="申报人">{activeAdmission.appliedBy || '-'}</Descriptions.Item>
                <Descriptions.Item label="申请时间">{activeAdmission.createTime || '-'}</Descriptions.Item>
                <Descriptions.Item label="审批状态">{conclusionTag(activeAdmission.conclusion)}</Descriptions.Item>
                <Descriptions.Item label="审批人">{activeAdmission.reviewedBy || '-'}</Descriptions.Item>
              </Descriptions>
            </Card>

            {/* 预检结果 */}
            <Card
              size="small"
              title={
                <Space>
                  <span>自动预检结果</span>
                  {autoResultTag(activeAdmission.autoCheckResult)}
                </Space>
              }
            >
              {activeAdmission.autoCheckJson?.summary ? (
                <Descriptions size="small" column={3} bordered style={{ marginBottom: 12 }}>
                  <Descriptions.Item label="通过">
                    <Tag color="green">{activeAdmission.autoCheckJson.summary.passed}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="不足">
                    <Tag color="orange">{activeAdmission.autoCheckJson.summary.insufficient}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="阻断">
                    <Tag color="red">{activeAdmission.autoCheckJson.summary.blocked}</Tag>
                  </Descriptions.Item>
                </Descriptions>
              ) : null}
              {activeAdmission.autoCheckJson?.items && activeAdmission.autoCheckJson.items.length > 0 ? (
                <Table<TechGateItem>
                  rowKey="ruleCode"
                  size="small"
                  columns={gateItemColumns}
                  dataSource={activeAdmission.autoCheckJson.items}
                  pagination={{ pageSize: 10 }}
                  scroll={{ y: 240 }}
                />
              ) : (
                <Alert type="info" message="未进行预检" showIcon />
              )}
            </Card>

            {/* 评分卡 */}
            <Card
              size="small"
              title={
                <Space>
                  <span>评分卡</span>
                  <Tag color={totalScore >= 70 ? 'green' : 'red'} style={{ fontSize: 14 }}>
                    总分 {totalScore}
                  </Tag>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    （≥ 70 分方可通过）
                  </Typography.Text>
                </Space>
              }
            >
              {activeAdmission.manualScores && activeAdmission.manualScores.length > 0 ? (
                <Table
                  rowKey="code"
                  size="small"
                  pagination={false}
                  dataSource={activeAdmission.manualScores}
                  columns={[
                    { title: '维度', dataIndex: 'name', width: 120 },
                    { title: '权重', dataIndex: 'weight', width: 80, render: (v) => `${v}%` },
                    { title: '得分', dataIndex: 'score', width: 80 },
                    {
                      title: '加权分',
                      key: 'final',
                      render: (_, row) => Math.round(((row.score || 0) * (row.weight || 0)) / 100),
                    },
                  ]}
                />
              ) : (
                <Alert type="info" message="未评分" showIcon />
              )}
            </Card>

            {/* 审批操作 */}
            {activeAdmission.conclusion === 'pending' && access.canTechWrite ? (
              <Card size="small" title="审批操作">
                <Alert
                  type={totalScore >= 70 ? 'info' : 'error'}
                  showIcon
                  message={totalScore >= 70 ? '评分达标，可以审批' : '总分不足 70，不得通过'}
                  style={{ marginBottom: 12 }}
                />
                <Form form={reviewForm} layout="vertical">
                  <Form.Item
                    name="action"
                    label="审批动作"
                    rules={[{ required: true, message: '请选择审批动作' }]}
                  >
                    <Select
                      options={[
                        { value: 'approve', label: '通过' },
                        { value: 'reject', label: '驳回' },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item
                    noStyle
                    shouldUpdate={(prev, cur) => prev.action !== cur.action}
                  >
                    {({ getFieldValue }) =>
                      getFieldValue('action') === 'reject' ? (
                        <Form.Item
                          name="rejectReason"
                          label="驳回理由"
                          rules={[{ required: true, message: '驳回必须填写理由' }]}
                        >
                          <Input.TextArea rows={3} placeholder="请填写驳回理由" maxLength={512} />
                        </Form.Item>
                      ) : null
                    }
                  </Form.Item>
                  <Space>
                    <Button
                      type="primary"
                      icon={<CheckCircle2 size={16} />}
                      loading={drawerLoading}
                      disabled={totalScore < 70}
                      onClick={onReviewSubmit}
                    >
                      通过
                    </Button>
                    <Button
                      danger
                      icon={<XCircle size={16} />}
                      loading={drawerLoading}
                      onClick={() => {
                        reviewForm.setFieldsValue({ action: 'reject' });
                        void onReviewSubmit();
                      }}
                    >
                      驳回
                    </Button>
                  </Space>
                  {totalScore < 70 ? (
                    <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                      <FileWarning size={12} style={{ verticalAlign: 'middle' }} /> 通过按钮已禁用：总分 {totalScore}
                      {' < '} 70
                    </Typography.Text>
                  ) : null}
                </Form>
              </Card>
            ) : null}

            {activeAdmission.conclusion !== 'pending' && activeAdmission.rejectReason ? (
              <Card size="small" title="驳回理由">
                <Alert type="error" showIcon message={activeAdmission.rejectReason} />
              </Card>
            ) : null}
          </Space>
        ) : null}
      </Drawer>
    </PageContainer>
  );
}
