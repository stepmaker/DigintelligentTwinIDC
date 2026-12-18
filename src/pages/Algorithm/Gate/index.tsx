import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { Download, PlayCircle, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createAlgoGateRun,
  downloadAlgoGateRunsCsv,
  getAlgoGateRules,
  getAlgoGateRunDetail,
  getAlgoGateRuns,
  updateAlgoGateRule,
} from '@/services/algo/gate';
import { createAlgoApproval } from '@/services/algo/approval';
import type {
  AlgoGateCheck,
  AlgoGateRule,
  AlgoGateRunDetail,
  AlgoGateRunSummary,
  AlgoAssetSummary,
} from '@/services/algo/types';
import { getAlgoAssets } from '@/services/algo/asset';
import { getSceneDatasets, type SceneDataset } from '@/services/ops/scene';

const GATE_TYPE_LABELS: Record<string, string> = {
  unit: '单元测试',
  offline: '离线效果',
  robust: '鲁棒性',
  simulate: '仿真越界',
  perf: '性能',
  compliance: '合规',
  explain: '可解释',
};
const RESULT_LABELS: Record<string, string> = {
  pass: '通过',
  blocked: '已阻断',
  insufficient: '样本不足，暂不判定',
};
const RESULT_COLORS: Record<string, string> = {
  pass: 'green',
  blocked: 'red',
  insufficient: 'orange',
};
const CHECK_LABELS: Record<string, string> = {
  pass: '通过',
  fail: '未通过',
  missing: '缺失',
  not_applicable: '未接入',
};
const CHECK_COLORS: Record<string, string> = {
  pass: 'green',
  fail: 'red',
  missing: 'orange',
  not_applicable: 'default',
};
const SCOPE_LABELS: Record<string, string> = {
  global: '全局',
  scene: '场景',
  algo: '算法',
  risk: '风险等级',
};
const METRIC_LABELS: Record<string, string> = {
  accuracy: '准确率',
  recall: '召回率',
  false_positive_rate: '误报率',
  p95_latency_ms: 'P95 时延(ms)',
  unit_coverage: '单元测试覆盖率',
  unit_pass_rate: '单元测试通过率',
  sbom_complete: '软件物料清单完整性',
  explain_topk: 'Top-N 归因',
  robust_severe: '鲁棒性严重异常数',
  simulate_out_of_bound: '仿真越界次数',
};

function resultTag(result?: string | null) {
  if (!result) return <Tag>未执行</Tag>;
  return <Tag color={RESULT_COLORS[result] || 'default'}>{RESULT_LABELS[result] || result}</Tag>;
}

function formatCheckValue(check: AlgoGateCheck): string {
  if (check.status === 'not_applicable') return '未接入';
  if (check.actual === null || check.actual === undefined) return '缺失';
  if (typeof check.actual === 'boolean') return check.actual ? '是' : '否';
  return String(check.actual);
}

function thresholdText(check: AlgoGateCheck): string {
  if (check.compareOp === 'exists') return '要求存在';
  return `${check.compareOp} ${check.thresholdValue ?? '—'}`;
}

const AlgorithmGatePage: React.FC = () => {
  const access = useAccess();
  useGovernanceIdentity();

  const [assets, setAssets] = useState<AlgoAssetSummary[]>([]);
  const [datasets, setDatasets] = useState<SceneDataset[]>([]);
  const [algoCode, setAlgoCode] = useState<string>();
  const [datasetId, setDatasetId] = useState<number>();
  const [commitSha, setCommitSha] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [detail, setDetail] = useState<AlgoGateRunDetail>();
  const [runError, setRunError] = useState<string>();
  const [history, setHistory] = useState<AlgoGateRunSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalSubmitting, setApprovalSubmitting] = useState(false);
  const [approvalForm] = Form.useForm();

  const [rulesOpen, setRulesOpen] = useState(false);
  const [rules, setRules] = useState<AlgoGateRule[]>([]);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [editRule, setEditRule] = useState<AlgoGateRule>();
  const [ruleForm] = Form.useForm();

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const result = await getAlgoGateRuns({ pageSize: 20 });
      setHistory(result.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '门禁记录加载失败');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([getAlgoAssets({ pageSize: 200 }), getSceneDatasets({ pageSize: 200 })])
      .then(([assetResult, datasetResult]) => {
        setAssets(assetResult.list);
        setDatasets(datasetResult.list);
      })
      .catch(() => {
        // 下拉选项失败不阻断页面骨架
      });
    loadHistory();
  }, [loadHistory]);

  const loadRules = useCallback(async () => {
    setRulesLoading(true);
    try {
      const result = await getAlgoGateRules({ includeHistory: includeHistory ? 1 : 0 });
      setRules(result.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '门禁规则加载失败');
    } finally {
      setRulesLoading(false);
    }
  }, [includeHistory]);

  useEffect(() => {
    if (rulesOpen) loadRules();
  }, [rulesOpen, loadRules]);

  const onSelectAlgo = (value: string) => {
    setAlgoCode(value);
    const asset = assets.find((item) => item.algoCode === value);
    setCommitSha(asset?.commitSha || '');
  };

  const runGate = async () => {
    if (!algoCode) {
      message.warning('请选择算法版本');
      return;
    }
    if (!datasetId) {
      message.warning('请选择冻结数据集');
      return;
    }
    setRunning(true);
    setRunError(undefined);
    try {
      const result = await createAlgoGateRun(
        {
          algoCode,
          datasetId,
          commitSha: commitSha.trim() || undefined,
        },
        `gate-${algoCode}-${datasetId}-${Date.now()}`,
      );
      setDetail(result);
      if (result.replayed) message.info('命中 Idempotency-Key，返回首次执行结果');
      await loadHistory();
    } catch (error) {
      setDetail(undefined);
      setRunError(error instanceof Error ? error.message : '门禁执行失败');
    } finally {
      setRunning(false);
    }
  };

  const submitApproval = async () => {
    if (!detail) return;
    const values = await approvalForm.validateFields();
    setApprovalSubmitting(true);
    try {
      await createAlgoApproval(
        {
          gateRunId: detail.id,
          reason: values.reason || undefined,
          itopChangeId: values.itopChangeId || undefined,
        },
        `approval-${detail.id}-${Date.now()}`,
      );
      message.success('审批待办已生成，请到「准入审批」页签完成双人复核');
      setApprovalOpen(false);
      approvalForm.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '提交审批失败');
    } finally {
      setApprovalSubmitting(false);
    }
  };

  const openRuleEdit = (rule: AlgoGateRule) => {
    setEditRule(rule);
    ruleForm.setFieldsValue({
      ruleName: rule.ruleName,
      compareOp: rule.compareOp,
      thresholdValue: rule.thresholdValue,
      requiredFlag: rule.requiredFlag === 1,
      scopeType: rule.scopeType,
      scopeValue: rule.scopeValue || undefined,
      status: rule.status === 1,
      note: rule.note || undefined,
    });
  };

  const saveRule = async () => {
    if (!editRule) return;
    const values = await ruleForm.validateFields();
    Modal.confirm({
      title: '确认保存门禁规则？',
      content:
        '阈值、必需项、适用范围属于规则语义，变更后将自动生成新版本并停用旧版本，历史记录保留可追溯。',
      okText: '确认保存',
      cancelText: '取消',
      onOk: async () => {
        try {
          const result = await updateAlgoGateRule(editRule.id, {
            ruleName: values.ruleName,
            compareOp: values.compareOp,
            thresholdValue: values.thresholdValue,
            requiredFlag: values.requiredFlag ? 1 : 0,
            scopeType: values.scopeType,
            scopeValue: values.scopeType === 'global' ? null : values.scopeValue,
            status: values.status ? 1 : 0,
            note: values.note || null,
          });
          message.success(result.message || '规则已保存');
          setEditRule(undefined);
          await loadRules();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '规则保存失败');
          throw error;
        }
      },
    });
  };

  const openRunDetail = async (id: number) => {
    try {
      setDetail(await getAlgoGateRunDetail(id));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '门禁明细加载失败');
    }
  };

  const exportCsv = async () => {
    try {
      await downloadAlgoGateRunsCsv({ algoCode, result: undefined, includeDemo: 0 });
      message.success('门禁明细已导出');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    }
  };

  const checkColumns = [
    {
      title: '门禁类型',
      dataIndex: 'gateType',
      width: 110,
      render: (value: string) => GATE_TYPE_LABELS[value] || value,
    },
    { title: '规则', dataIndex: 'ruleName', width: 180 },
    {
      title: '指标',
      dataIndex: 'metricCode',
      width: 150,
      render: (value: string) => METRIC_LABELS[value] || value,
    },
    {
      title: '实测值',
      dataIndex: 'actual',
      width: 110,
      render: (_: unknown, record: AlgoGateCheck) => formatCheckValue(record),
    },
    {
      title: '阈值',
      dataIndex: 'thresholdValue',
      width: 130,
      render: (_: unknown, record: AlgoGateCheck) => thresholdText(record),
    },
    {
      title: '必需',
      dataIndex: 'required',
      width: 80,
      render: (value: boolean) => (value ? <Tag color="blue">必需</Tag> : <Tag>建议</Tag>),
    },
    {
      title: '结论',
      dataIndex: 'status',
      width: 100,
      render: (value: string) => (
        <Tag color={CHECK_COLORS[value] || 'default'}>{CHECK_LABELS[value] || value}</Tag>
      ),
    },
    { title: '说明', dataIndex: 'message', ellipsis: true },
  ];

  const historyColumns = [
    { title: '门禁编号', dataIndex: 'gateRunNo', width: 170 },
    { title: '算法', dataIndex: 'algoCode', width: 140 },
    { title: '版本', dataIndex: 'modelVersion', width: 90 },
    {
      title: '判定',
      dataIndex: 'result',
      width: 140,
      render: (value: string) => resultTag(value),
    },
    {
      title: '通过/阻断',
      dataIndex: 'summary',
      width: 120,
      render: (_: unknown, record: AlgoGateRunSummary) =>
        `${record.summary?.pass ?? 0} / ${(record.summary?.fail ?? 0) + (record.summary?.missing ?? 0)}`,
    },
    { title: '执行人', dataIndex: 'executedBy', width: 100 },
    { title: '执行时间', dataIndex: 'executedAt', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 100,
      render: (_: unknown, record: AlgoGateRunSummary) => (
        <Button type="link" size="small" onClick={() => openRunDetail(record.id)}>
          查看
        </Button>
      ),
    },
  ];

  const ruleColumns = [
    { title: '规则编码', dataIndex: 'ruleCode', width: 150 },
    { title: '规则名称', dataIndex: 'ruleName', width: 180 },
    {
      title: '类型',
      dataIndex: 'gateType',
      width: 100,
      render: (value: string) => GATE_TYPE_LABELS[value] || value,
    },
    { title: '指标', dataIndex: 'metricCode', width: 140 },
    {
      title: '阈值',
      key: 'threshold',
      width: 120,
      render: (_: unknown, record: AlgoGateRule) =>
        record.compareOp === 'exists' ? '要求存在' : `${record.compareOp} ${record.thresholdValue}`,
    },
    {
      title: '作用域',
      key: 'scope',
      width: 120,
      render: (_: unknown, record: AlgoGateRule) =>
        record.scopeType === 'global'
          ? '全局'
          : `${SCOPE_LABELS[record.scopeType] || record.scopeType}:${record.scopeValue}`,
    },
    {
      title: '必需',
      dataIndex: 'requiredFlag',
      width: 80,
      render: (value: number) => (value === 1 ? <Tag color="blue">必需</Tag> : <Tag>建议</Tag>),
    },
    { title: '版本', dataIndex: 'version', width: 70 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (value: number) => (value === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_: unknown, record: AlgoGateRule) => (
        <Button
          type="link"
          size="small"
          disabled={!access.canAlgoWrite || !record.latest}
          onClick={() => openRuleEdit(record)}
        >
          编辑
        </Button>
      ),
    },
  ];

  return (
    <PageContainer title="准入门禁" subTitle="执行门禁判定、查看阻断原因并提交准入审批">
      <Card
        title="门禁执行"
        extra={
          <Space>
            <Button icon={<Settings2 size={16} />} onClick={() => setRulesOpen(true)}>
              规则维护
            </Button>
            <Button icon={<Download size={16} />} onClick={exportCsv} disabled={!access.canAlgoExport}>
              导出明细
            </Button>
          </Space>
        }
      >
        <Space wrap size="middle" style={{ marginBottom: 16 }}>
          <Select
            style={{ width: 280 }}
            placeholder="选择算法版本"
            value={algoCode}
            onChange={onSelectAlgo}
            showSearch
            optionFilterProp="label"
            options={assets.map((asset) => ({
              value: asset.algoCode,
              label: `${asset.algoCode} · ${asset.modelName} (v${asset.modelVersion})`,
            }))}
          />
          <Select
            style={{ width: 320 }}
            placeholder="选择数据集（需已冻结）"
            value={datasetId}
            onChange={setDatasetId}
            showSearch
            optionFilterProp="label"
            options={datasets.map((dataset) => ({
              value: dataset.id,
              label: `${dataset.datasetCode} v${dataset.version} · ${dataset.datasetName}（${dataset.status}）`,
            }))}
          />
          <Input
            style={{ width: 300 }}
            placeholder="代码提交号（40 位，缺省取资产登记）"
            value={commitSha}
            onChange={(event) => setCommitSha(event.target.value)}
          />
          <Button
            type="primary"
            icon={<PlayCircle size={16} />}
            loading={running}
            disabled={!access.canAlgoExecute}
            onClick={runGate}
          >
            执行门禁
          </Button>
          <Button icon={<RefreshCw size={16} />} onClick={loadHistory} loading={historyLoading}>
            刷新记录
          </Button>
        </Space>

        {!access.canAlgoExecute && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="当前账号无门禁执行权限（algo:execute），可查看结果但不能执行或重跑"
          />
        )}

        {runError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={runError} />
        )}

        {detail ? (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Card size="small" style={{ background: '#fafafa' }}>
              <Space align="center" size="large" wrap>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {resultTag(detail.result)}
                </Typography.Title>
                <Typography.Text type="secondary">
                  {detail.algoCode} · v{detail.modelVersion} · 门禁号 {detail.gateRunNo}
                </Typography.Text>
                <Typography.Text type="secondary">
                  通过 {detail.summary?.pass ?? 0} 项 / 不通过 {detail.summary?.fail ?? 0} 项 / 缺失{' '}
                  {detail.summary?.missing ?? 0} 项 / 未接入 {detail.summary?.notApplicable ?? 0} 项
                </Typography.Text>
                {detail.expired && <Tag color="volcano">门禁结果已过期，需重跑</Tag>}
              </Space>
              {detail.result === 'insufficient' && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 12 }}
                  message="样本不足，暂不判定"
                  description="该结果不代表通过，请按下列原因补齐评估数据、冻结数据集或算法包后重跑门禁。"
                />
              )}
              {detail.result === 'pass' && (
                <Space style={{ marginTop: 12 }}>
                  <Button
                    type="primary"
                    icon={<ShieldCheck size={16} />}
                    disabled={!access.canAlgoWrite || detail.expired}
                    onClick={() => {
                      approvalForm.resetFields();
                      setApprovalOpen(true);
                    }}
                  >
                    提交审批
                  </Button>
                  <Typography.Text type="secondary">
                    审批有效期至 {detail.expireAt || '—'}
                  </Typography.Text>
                </Space>
              )}
            </Card>

            {detail.blockedReasons?.length > 0 && (
              <Card size="small" title="阻断原因与建议动作">
                <Space direction="vertical" size="small" style={{ width: '100%' }}>
                  {detail.blockedReasons.map((reason, index) => (
                    <Alert
                      key={`${reason.ruleName}-${index}`}
                      type={detail.result === 'blocked' ? 'error' : 'warning'}
                      showIcon
                      message={reason.message}
                      description={`建议动作：${reason.suggestion}`}
                    />
                  ))}
                </Space>
              </Card>
            )}

            <Card size="small" title="逐项明细">
              <Table
                size="small"
                rowKey={(record) => `${record.ruleCode}-${record.version}`}
                dataSource={detail.checks}
                columns={checkColumns}
                pagination={false}
                scroll={{ x: 980 }}
              />
            </Card>

            <Card size="small" title="溯源校验（四元组 + 评估记录）">
              <Descriptions size="small" column={2} bordered>
                {detail.traceability.map((item) => (
                  <Descriptions.Item
                    key={item.key}
                    label={
                      <Space>
                        {item.name}
                        <Tag color={item.status === 'ok' ? 'green' : 'orange'}>
                          {item.status === 'ok' ? '已具备' : '缺失'}
                        </Tag>
                      </Space>
                    }
                  >
                    {item.message}
                  </Descriptions.Item>
                ))}
              </Descriptions>
            </Card>

            {detail.notification && (
              <Alert
                type="warning"
                showIcon
                message={`已通知 ${detail.notification.target}`}
                description={detail.notification.message}
              />
            )}
          </Space>
        ) : (
          <Empty description="选择算法版本与数据集后执行门禁，结果将显示三态判定与逐项明细" />
        )}
      </Card>

      <Card title="门禁执行记录" style={{ marginTop: 16 }}>
        <Table
          size="small"
          rowKey="id"
          loading={historyLoading}
          dataSource={history}
          columns={historyColumns}
          pagination={false}
          scroll={{ x: 1100 }}
        />
      </Card>

      <Modal
        title="提交准入审批"
        open={approvalOpen}
        confirmLoading={approvalSubmitting}
        onOk={submitApproval}
        onCancel={() => setApprovalOpen(false)}
        okText="提交"
        cancelText="取消"
      >
        <Form form={approvalForm} layout="vertical">
          <Form.Item
            name="reason"
            label="提交说明"
            rules={[{ max: 512, message: '不超过 512 字' }]}
          >
            <Input.TextArea rows={3} placeholder="说明本次评估口径、数据集版本与变更范围" />
          </Form.Item>
          <Form.Item
            name="itopChangeId"
            label="iTop 变更单号（一级风险必填）"
            rules={[
              {
                required: detail?.riskLevel === 1,
                message: '一级风险算法必须关联 iTop 变更单号',
              },
            ]}
          >
            <Input placeholder="如 C123456" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title="门禁规则维护"
        width={1080}
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        extra={
          <Space>
            <Typography.Text type="secondary">显示历史版本</Typography.Text>
            <Switch checked={includeHistory} onChange={setIncludeHistory} />
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="阈值、必需项、适用范围变更会自动生成新版本；停用规则保留历史，不删除数据"
        />
        <Table
          size="small"
          rowKey="id"
          loading={rulesLoading}
          dataSource={rules}
          columns={ruleColumns}
          pagination={false}
          scroll={{ x: 1100 }}
        />
      </Drawer>

      <Modal
        title={`编辑门禁规则 ${editRule?.ruleCode ?? ''}`}
        open={Boolean(editRule)}
        onOk={saveRule}
        onCancel={() => setEditRule(undefined)}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={ruleForm} layout="vertical">
          <Form.Item name="ruleName" label="规则名称" rules={[{ required: true, message: '请填写规则名称' }]}>
            <Input maxLength={128} />
          </Form.Item>
          <Space size="middle" style={{ display: 'flex' }}>
            <Form.Item name="compareOp" label="比较符" rules={[{ required: true }]}>
              <Select
                style={{ width: 140 }}
                options={['>=', '<=', '==', 'exists'].map((value) => ({ value, label: value }))}
              />
            </Form.Item>
            <Form.Item name="thresholdValue" label="阈值">
              <InputNumber style={{ width: 180 }} step={0.01} />
            </Form.Item>
            <Form.Item name="requiredFlag" label="必需项" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="status" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Space size="middle" style={{ display: 'flex' }}>
            <Form.Item name="scopeType" label="适用范围" rules={[{ required: true }]}>
              <Select
                style={{ width: 160 }}
                options={Object.entries(SCOPE_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </Form.Item>
            <Form.Item name="scopeValue" label="范围取值" extra="全局规则留空；场景填场景编码，算法填算法编码，风险填 1/2/3">
              <Input style={{ width: 260 }} />
            </Form.Item>
          </Space>
          <Form.Item name="note" label="说明">
            <Input.TextArea rows={3} maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default AlgorithmGatePage;
