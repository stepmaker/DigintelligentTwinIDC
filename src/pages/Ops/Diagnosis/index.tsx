import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Boxes,
  CheckCircle2,
  GitBranch,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { triggerAgentDiagnose, type AgentDiagnoseResponse } from '@/services/agent';
import {
  checkTopologyQuality,
  deleteServiceMap,
  evaluateDiagnosis,
  forecastCapacity,
  getCapacityForecasts,
  getDiagnosisRuns,
  getDiagnosisSummary,
  getPartForecasts,
  getPowerRisks,
  getServiceMap,
  getTopologyQuality,
  predictPartFailure,
  runImpact,
  runRca,
  saveServiceMap,
  syncPowerRisks,
  type CapacityForecast,
  type DiagnosisRun,
  type DiagnosisSummary,
  type EvaluationResult,
  type ImpactResult,
  type PartForecast,
  type PowerBatteryRisk,
  type PowerCapacityRisk,
  type PowerRiskResult,
  type RcaResult,
  type ServiceMapEntry,
  type TopologyQuality,
} from '@/services/ops/diagnosis';

const levelColor: Record<string, string> = {
  critical: 'red',
  major: 'orange',
  warning: 'gold',
  info: 'default',
};
const statusColor: Record<string, string> = {
  ok: 'green',
  success: 'green',
  normal: 'green',
  warning: 'gold',
  watch: 'blue',
  critical: 'red',
  degraded: 'orange',
  insufficient: 'default',
  failed: 'red',
};
const causeLabels: Record<string, string> = {
  self: '触发资产自身',
  upstream: '上游依赖',
  peer: '对等连接',
  downstream: '下游',
};
const partLabels: Record<string, string> = { disk: '磁盘', psu: '电源', optical: '光模块' };

const percent = (value: number | null | undefined) =>
  value === null || value === undefined ? '-' : `${(value * 100).toFixed(1)}%`;

const DiagnosisPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<DiagnosisSummary | null>(null);
  const [topology, setTopology] = useState<TopologyQuality | null>(null);
  const [rca, setRca] = useState<RcaResult | null>(null);
  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [capacityList, setCapacityList] = useState<CapacityForecast[]>([]);
  const [partList, setPartList] = useState<PartForecast[]>([]);
  const [powerRisk, setPowerRisk] = useState<PowerRiskResult | null>(null);
  const [serviceMap, setServiceMap] = useState<ServiceMapEntry[]>([]);
  const [evaluation, setEvaluation] = useState<EvaluationResult | null>(null);
  const [runs, setRuns] = useState<DiagnosisRun[]>([]);
  const [capacityOpen, setCapacityOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [rcaForm] = Form.useForm();
  const [impactForm] = Form.useForm();
  const [capacityForm] = Form.useForm();
  const [serviceForm] = Form.useForm();
  // AI 诊断解释（P2 A5+A6+A7）
  const [aiDiagnosing, setAiDiagnosing] = useState(false);
  const [aiResult, setAiResult] = useState<AgentDiagnoseResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryResult, topologyResult, capacityResult, partResult, serviceResult, runResult, powerResult] =
        await Promise.all([
          getDiagnosisSummary(),
          getTopologyQuality(),
          getCapacityForecasts({ limit: 100 }),
          getPartForecasts({ limit: 100 }),
          getServiceMap(),
          getDiagnosisRuns(),
          getPowerRisks().catch(() => null),
        ]);
      setSummary(summaryResult);
      setTopology(topologyResult);
      setCapacityList(capacityResult.list);
      setPartList(partResult.list);
      setServiceMap(serviceResult.list);
      setRuns(runResult.list);
      setPowerRisk(powerResult);
    } catch (error) {
      message.error((error as Error).message || '诊断数据加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCheckTopology = async () => {
    setSubmitting(true);
    try {
      const result = await checkTopologyQuality();
      setTopology(result);
      message.success(`拓扑检查完成，质量分 ${(result.score * 100).toFixed(1)}`);
      setSummary(await getDiagnosisSummary());
    } catch (error) {
      message.error((error as Error).message || '拓扑检查失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRca = async (persist: boolean) => {
    const values = await rcaForm.validateFields();
    if (!values.alertId && !values.assetId) {
      message.warning('告警 ID 与资产 ID 至少填写一个');
      return;
    }
    setSubmitting(true);
    try {
      const result = await runRca({
        alertId: values.alertId ? Number(values.alertId) : undefined,
        assetId: values.assetId || undefined,
        topN: values.topN || 5,
      });
      setRca(result);
      if (persist) {
        message.success(`根因分析已落库 ${result.runNo || ''}`);
        setRuns((await getDiagnosisRuns()).list);
      }
    } catch (error) {
      message.error((error as Error).message || '根因分析失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleImpact = async (persist: boolean) => {
    const values = await impactForm.validateFields();
    setSubmitting(true);
    try {
      const result = await runImpact({ assetId: values.assetId, depth: values.depth });
      setImpact(result);
      if (persist) {
        message.success(`影响分析已落库 ${result.runNo || ''}`);
        setRuns((await getDiagnosisRuns()).list);
      }
    } catch (error) {
      message.error((error as Error).message || '影响分析失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCapacity = async () => {
    const values = await capacityForm.validateFields();
    setSubmitting(true);
    try {
      const result = await forecastCapacity(values);
      setCapacityOpen(false);
      setCapacityList((await getCapacityForecasts({ limit: 100 })).list);
      setSummary(await getDiagnosisSummary());
      message.success(`容量预测完成：${result.produced}/${result.series} 条有效`);
    } catch (error) {
      message.error((error as Error).message || '容量预测失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePart = async (assetId?: string) => {
    setSubmitting(true);
    try {
      const result = await predictPartFailure(assetId ? { assetId } : undefined);
      setPartList((await getPartForecasts({ limit: 100 })).list);
      setSummary(await getDiagnosisSummary());
      message.success(`部件预测完成：${result.produced} 条有效`);
    } catch (error) {
      message.error((error as Error).message || '部件预测失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncPower = async () => {
    setSubmitting(true);
    try {
      const result = await syncPowerRisks();
      setPowerRisk(await getPowerRisks());
      setCapacityList((await getCapacityForecasts({ limit: 100 })).list);
      setPartList((await getPartForecasts({ limit: 100 })).list);
      setSummary(await getDiagnosisSummary());
      const capacityProduced = result.capacity.reduce((sum, item) => sum + item.produced, 0);
      message.success(
        `电源预测同步完成：容量 ${capacityProduced} 条，电池 ${result.battery.synced} 组`,
      );
    } catch (error) {
      message.error((error as Error).message || '电源预测同步失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEvaluate = async () => {
    setSubmitting(true);
    try {
      const result = await evaluateDiagnosis();
      setEvaluation(result);
      setRuns((await getDiagnosisRuns()).list);
      if (result.passed) message.success('I2 验收指标全部达标');
      else message.warning('评估未全部通过，请查看指标明细与样本量');
    } catch (error) {
      message.error((error as Error).message || '评估失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveService = async () => {
    const values = await serviceForm.validateFields();
    setSubmitting(true);
    try {
      await saveServiceMap({ ...values, status: 1 });
      setServiceOpen(false);
      serviceForm.resetFields();
      setServiceMap((await getServiceMap()).list);
      setSummary(await getDiagnosisSummary());
      message.success('服务映射已保存');
    } catch (error) {
      message.error((error as Error).message || '保存服务映射失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteService = async (id?: number) => {
    if (!id) return;
    try {
      await deleteServiceMap(id);
      setServiceMap((await getServiceMap()).list);
      setSummary(await getDiagnosisSummary());
      message.success('服务映射已删除');
    } catch (error) {
      message.error((error as Error).message || '删除失败');
    }
  };

  const rcaColumns = [
    { title: '排名', dataIndex: 'rank', width: 64 },
    {
      title: '候选根因',
      dataIndex: 'assetName',
      render: (_: unknown, record: RcaResult['candidates'][number]) => (
        <Space direction="vertical" size={0}>
          <Typography.Text strong>{record.assetName}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.assetId} · {record.topology.domainCode || '未知域'}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '得分',
      dataIndex: 'score',
      width: 90,
      render: (value: number) => `${(value * 100).toFixed(1)}`,
    },
    {
      title: '跳数',
      dataIndex: 'hops',
      width: 70,
      render: (value: number) => (value === 0 ? '自身' : `${value} 跳`),
    },
    {
      title: '类型',
      dataIndex: 'causeType',
      width: 110,
      render: (value: string) => <Tag>{causeLabels[value] || value}</Tag>,
    },
    {
      title: '依据',
      dataIndex: 'reason',
      ellipsis: true,
    },
    {
      title: '证据',
      dataIndex: 'evidenceComplete',
      width: 80,
      render: (value: boolean) =>
        value ? <CheckCircle2 size={16} color="#52c41a" /> : <XCircle size={16} color="#ff4d4f" />,
    },
  ];

  const capacityColumns = [
    { title: '资产', dataIndex: 'assetId' },
    { title: '指标', dataIndex: 'metricCode' },
    {
      title: '当前值',
      dataIndex: 'currentValue',
      render: (value: number | null) => (value === null ? '-' : value),
    },
    {
      title: '阈值',
      dataIndex: 'thresholdValue',
      render: (value: number | null) => (value === null ? '-' : value),
    },
    {
      title: '预计穿越',
      dataIndex: 'crossDate',
      render: (value: string | null, record: CapacityForecast) =>
        value ? (
          <Space size={4}>
            <span>{value}</span>
            <Tag color={record.daysToCross !== null && record.daysToCross <= 30 ? 'red' : 'blue'}>
              {record.daysToCross ?? '-'} 天
            </Tag>
          </Space>
        ) : (
          '-'
        ),
    },
    { title: '模型', dataIndex: 'algorithm', render: (value: string) => <Tag>{value}</Tag> },
    { title: 'R²', dataIndex: 'r2', render: (value: number | null) => (value === null ? '-' : value.toFixed(3)) },
    {
      title: '置信区间',
      render: (_: unknown, record: CapacityForecast) =>
        record.ciLow === null || record.ciHigh === null ? '-' : `${record.ciLow} ~ ${record.ciHigh}`,
    },
    {
      title: '状态',
      dataIndex: 'status',
      render: (value: string) => <Tag color={statusColor[value] || 'default'}>{value}</Tag>,
    },
  ];

  const partColumns = [
    { title: '资产', dataIndex: 'assetId' },
    {
      title: '部件',
      dataIndex: 'partType',
      render: (value: string) => partLabels[value] || value,
    },
    { title: '指标', dataIndex: 'metricCode' },
    {
      title: '当前/阈值',
      render: (_: unknown, record: PartForecast) =>
        `${record.currentValue ?? '-'} / ${record.thresholdValue ?? '-'}`,
    },
    {
      title: '风险分',
      dataIndex: 'riskScore',
      render: (value: number) => (
        <Tag color={value >= 0.8 ? 'red' : value >= 0.6 ? 'orange' : value >= 0.4 ? 'blue' : 'green'}>
          {(value * 100).toFixed(1)}
        </Tag>
      ),
    },
    {
      title: '预计剩余',
      dataIndex: 'etaDays',
      render: (value: number | null) => (value === null ? '-' : `${value} 天`),
    },
    {
      title: '状态',
      dataIndex: 'status',
      render: (value: string) => <Tag color={statusColor[value] || 'default'}>{value}</Tag>,
    },
    { title: '样本', dataIndex: 'sampleCount', width: 80 },
  ];

  const serviceColumns = [
    { title: '服务编码', dataIndex: 'serviceCode' },
    { title: '服务名称', dataIndex: 'serviceName' },
    { title: '资产', dataIndex: 'assetId' },
    { title: '租户', dataIndex: 'tenantCode', render: (value: string | null) => value || '-' },
    {
      title: '关键度',
      dataIndex: 'criticality',
      render: (value: string) => <Tag color={levelColor[value === 'high' ? 'major' : value] || 'default'}>{value}</Tag>,
    },
    { title: '负责人', dataIndex: 'ownerName', render: (value: string | null) => value || '-' },
    {
      title: '操作',
      width: 90,
      render: (_: unknown, record: ServiceMapEntry) => (
        <Popconfirm title="删除该服务映射？" onConfirm={() => handleDeleteService(record.id)}>
          <Button type="link" size="small" danger>
            删除
          </Button>
        </Popconfirm>
      ),
    },
  ];

  const evaluationColumns = [
    { title: '指标', dataIndex: 'label' },
    { title: '结果', dataIndex: 'metric', render: (value: number | null) => percent(value) },
    { title: '阈值', dataIndex: 'threshold', render: (value: number) => percent(value) },
    { title: '样本', dataIndex: 'sampleCount' },
    {
      title: '结论',
      dataIndex: 'pass',
      render: (value: boolean, record: { insufficient?: boolean }) =>
        record.insufficient ? <Tag>数据不足</Tag> : value ? <Tag color="green">通过</Tag> : <Tag color="red">未通过</Tag>,
    },
  ];

  const runColumns = [
    { title: '运行号', dataIndex: 'runNo', ellipsis: true },
    { title: '类型', dataIndex: 'runType', render: (value: string) => <Tag>{value}</Tag> },
    { title: '资产', dataIndex: 'assetId', render: (value: string | null) => value || '-' },
    { title: '扫描/产出', render: (_: unknown, record: { scanned: number; produced: number }) => `${record.scanned}/${record.produced}` },
    { title: '耗时', dataIndex: 'costMs', render: (value: number) => `${value} ms` },
    {
      title: '状态',
      dataIndex: 'status',
      render: (value: string) => <Tag color={statusColor[value] || 'default'}>{value}</Tag>,
    },
    { title: '时间', dataIndex: 'createTime' },
  ];

  const topologyContent = (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        loading={loading}
        title={
          <Space>
            <GitBranch size={18} />
            拓扑质量
          </Space>
        }
        extra={
          <Button type="primary" icon={<RefreshCw size={14} />} loading={submitting} onClick={handleCheckTopology}>
            重新检查
          </Button>
        }
      >
        {topology ? (
          <>
            <Row gutter={[16, 16]}>
              <Col xs={12} md={6}>
                <Statistic
                  title="质量分"
                  value={topology.score * 100}
                  precision={1}
                  suffix="/ 100"
                  valueStyle={{ color: topology.score >= 0.9 ? '#52c41a' : topology.score >= 0.75 ? '#faad14' : '#ff4d4f' }}
                />
              </Col>
              <Col xs={12} md={6}>
                <Statistic title="资产覆盖率" value={percent(topology.coverage)} />
              </Col>
              <Col xs={12} md={6}>
                <Statistic title="孤儿资产" value={topology.orphanCount} />
              </Col>
              <Col xs={12} md={6}>
                <Statistic title="依赖环路" value={topology.loopCount} />
              </Col>
            </Row>
            <Descriptions size="small" style={{ marginTop: 16 }} column={3}>
              <Descriptions.Item label="资产/节点/边">
                {topology.assetCount} / {topology.nodeCount} / {topology.edgeCount}
              </Descriptions.Item>
              <Descriptions.Item label="已连边资产">{topology.linkedAssets}</Descriptions.Item>
              <Descriptions.Item label="机柜归属">{topology.containedAssets}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={statusColor[topology.status] || 'default'}>{topology.status}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="快照时间">{topology.snapshotTime || topology.generatedAt || '-'}</Descriptions.Item>
            </Descriptions>
            {topology.orphanCount > 0 && (
              <Alert
                style={{ marginTop: 12 }}
                type="warning"
                showIcon
                message={`存在 ${topology.orphanCount} 个未接入拓扑的资产`}
                description={
                  <Space wrap>
                    {topology.orphans.slice(0, 20).map((assetId) => (
                      <Tag key={assetId}>{assetId}</Tag>
                    ))}
                    {topology.orphans.length > 20 && <Tag>+{topology.orphans.length - 20}</Tag>}
                  </Space>
                }
              />
            )}
            {topology.loopCount > 0 && (
              <Alert
                style={{ marginTop: 12 }}
                type="error"
                showIcon
                message={`检测到 ${topology.loopCount} 条有向依赖环路`}
                description={topology.loops.slice(0, 5).map((loop) => (
                  <div key={loop.join('>')}>{loop.join(' → ')}</div>
                ))}
              />
            )}
          </>
        ) : (
          <Alert type="info" showIcon message="尚未执行拓扑检查" />
        )}
      </Card>
    </Space>
  );

  const rcaContent = (
    <Card
      title={
        <Space>
          <Activity size={18} />
          根因定位
        </Space>
      }
    >
      <Form form={rcaForm} layout="inline" initialValues={{ topN: 5 }}>
        <Form.Item name="alertId" label="告警 ID">
          <InputNumber min={1} placeholder="例如 123" style={{ width: 140 }} />
        </Form.Item>
        <Form.Item name="assetId" label="或资产 ID">
          <Input placeholder="I2-SRV-1" style={{ width: 180 }} />
        </Form.Item>
        <Form.Item name="topN" label="候选数">
          <InputNumber min={1} max={10} style={{ width: 80 }} />
        </Form.Item>
        <Space>
          <Button type="primary" icon={<Play size={14} />} loading={submitting} onClick={() => handleRca(true)}>
            分析并落库
          </Button>
          <Button loading={submitting} onClick={() => handleRca(false)}>
            只计算
          </Button>
        </Space>
      </Form>

      {rca && (
        <div style={{ marginTop: 16 }}>
          <Alert
            type={rca.status === 'insufficient' ? 'warning' : 'success'}
            showIcon
            message={
              <Space wrap>
                <span>
                  触发：{rca.trigger.assetName}（{rca.trigger.assetId}）
                </span>
                <Tag>{rca.trigger.type === 'alert' ? `告警 ${rca.trigger.alertNo || rca.trigger.alertId}` : '资产'}</Tag>
                <Tag color={rca.evidenceCompleteRate === 1 ? 'green' : 'gold'}>
                  证据完整率 {percent(rca.evidenceCompleteRate)}
                </Tag>
                <Tag>评估候选 {rca.evaluated}</Tag>
              </Space>
            }
            description={
              rca.status === 'insufficient'
                ? '拓扑中未找到可解释的上游候选，请先补齐依赖关系。'
                : `Top3：${rca.top3.join('、') || '-'}`
            }
          />
          <Table
            style={{ marginTop: 12 }}
            rowKey="assetId"
            size="small"
            columns={rcaColumns}
            dataSource={rca.candidates}
            pagination={false}
            expandable={{
              expandedRowRender: (record) => (
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  <Typography.Text strong>证据路径</Typography.Text>
                  <Space wrap>
                    {record.path.map((step, index) => (
                      <Tag key={`${step.from}-${step.to}-${index}`}>
                        {step.from} → {step.to}（{step.relType}/{step.direction}）
                      </Tag>
                    ))}
                  </Space>
                  <Typography.Text strong>信号</Typography.Text>
                  {record.signals.length === 0 ? (
                    <Typography.Text type="secondary">无同窗告警/异常，仅拓扑先验</Typography.Text>
                  ) : (
                    <Space wrap>
                      {record.signals.map((signal, index) => (
                        <Tag key={`${signal.type}-${index}`} color={levelColor[signal.level || 'info']}>
                          {signal.type}:{signal.level || '-'}
                          {signal.count ? ` ×${signal.count}` : ''}
                          {signal.confidence !== undefined ? ` 置信 ${signal.confidence}` : ''}
                        </Tag>
                      ))}
                    </Space>
                  )}
                </Space>
              ),
            }}
          />
        </div>
      )}
    </Card>
  );

  // --- AI 诊断解释（P2 A5+A6+A7） ---
  const handleAiDiagnose = async () => {
    setAiDiagnosing(true);
    try {
      const values = await rcaForm.validateFields().catch(() => ({}));
      const res = await triggerAgentDiagnose({
        assetId: values.assetId || rca?.trigger?.assetId,
        alertId: values.alertId ? Number(values.alertId) : rca?.trigger?.alertId ?? undefined,
        alertLevel: rca?.trigger?.type === 'alert' ? 'critical' : undefined,
        symptom: rca?.trigger?.type === 'alert' ? `RCA 触发告警` : undefined,
        assetName: rca?.trigger?.assetName,
      });
      setAiResult(res);
      if (res?.degraded) {
        message.warning('AI 诊断部分降级（RCA/Impact 引擎未就绪）');
      } else {
        message.success(`AI 诊断完成，耗时 ${res?.latencyMs}ms`);
      }
    } catch (error) {
      message.error((error as Error).message || 'AI 诊断失败');
    } finally {
      setAiDiagnosing(false);
    }
  };

  const aiDiagnoseContent = (
    <Card
      title={
        <Space>
          <Sparkles size={18} />
          AI 诊断解释（A5 RCA + A6 裁决 + A7 工单草稿）
        </Space>
      }
      extra={
        <Button
          type="primary"
          icon={<Sparkles size={14} />}
          loading={aiDiagnosing}
          disabled={!rca}
          onClick={handleAiDiagnose}
        >
          {aiResult ? '重新生成' : '触发 AI 诊断'}
        </Button>
      }
    >
      {!rca && (
        <Typography.Text type="secondary">
          先在上方执行 RCA，选中一个触发告警/资产，再触发 AI 综合解释
        </Typography.Text>
      )}
      {rca && !aiResult && !aiDiagnosing && (
        <Typography.Text type="secondary">
          点击"触发 AI 诊断"调用 A5 RCA 解释 + A6 准入裁决 + A7 工单草稿（约需 30-60s CPU 推理）
        </Typography.Text>
      )}
      {aiDiagnosing && (
        <Space>
          <Typography.Text>AI 正在诊断…（A5→A6→A7 串行编排，CPU 推理较慢）</Typography.Text>
        </Space>
      )}
      {aiResult && !aiDiagnosing && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {/* A5 解释 */}
          {aiResult.explain && (
            <Alert
              type={aiResult.explain.degraded ? 'warning' : 'success'}
              showIcon
              icon={<Activity size={16} />}
              message={
                <Space>
                  <Typography.Text strong>A5 RCA 解释</Typography.Text>
                  {aiResult.explain.degraded && (
                    <Tag color="orange">降级</Tag>
                  )}
                  <Tag>耗时 {aiResult.explain.latencyMs}ms</Tag>
                </Space>
              }
              description={
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  <Typography.Text>{aiResult.explain.summary}</Typography.Text>
                  {aiResult.explain.claims?.length > 0 && (
                    <div>
                      <Typography.Text strong>根因判断：</Typography.Text>
                      <ul style={{ margin: '4px 0 0 20px' }}>
                        {aiResult.explain.claims.map((c, i) => (
                          <li key={i}>
                            {c.claim}{' '}
                            <Tag color={c.confidence >= 0.7 ? 'green' : c.confidence >= 0.4 ? 'gold' : 'default'}>
                              置信 {(c.confidence * 100).toFixed(0)}%
                            </Tag>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiResult.explain.excluded?.length > 0 && (
                    <div>
                      <Typography.Text strong>排除项：</Typography.Text>
                      <Space wrap>
                        {aiResult.explain.excluded.map((e, i) => (
                          <Tag key={i} color="default">
                            ✗ {e.item}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                  )}
                  {aiResult.explain.unknown?.length > 0 && (
                    <div>
                      <Typography.Text strong>未知项：</Typography.Text>
                      <Space wrap>
                        {aiResult.explain.unknown.map((u, i) => (
                          <Tag key={i} color="blue">
                            ? {u}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                  )}
                </Space>
              }
            />
          )}

          {/* A6 裁决 */}
          {aiResult.decision && (
            <Alert
              type={aiResult.decision.decision === 'block' ? 'error' : 'info'}
              showIcon
              icon={<ShieldCheck size={16} />}
              message={
                <Space>
                  <Typography.Text strong>A6 准入裁决</Typography.Text>
                  <Tag color={aiResult.decision.decision === 'block' ? 'red' : 'blue'}>
                    {aiResult.decision.mode === 'suggest' ? '建议' : '确认'}: {aiResult.decision.decision === 'block' ? '拦截' : '允许'}
                  </Tag>
                  <Tag>置信 {(aiResult.decision.confidence * 100).toFixed(0)}%</Tag>
                  {aiResult.decision.degraded && <Tag color="orange">规则兜底</Tag>}
                </Space>
              }
              description={
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  {aiResult.decision.reasons?.length > 0 && (
                    <Space wrap>
                      {aiResult.decision.reasons.map((r, i) => (
                        <Typography.Text key={i} type="secondary">• {r}</Typography.Text>
                      ))}
                    </Space>
                  )}
                  {aiResult.decision.block_reasons?.filter((r) => r !== 'no_execution_channel').length > 0 && (
                    <Space wrap>
                      <Typography.Text strong>阻断原因：</Typography.Text>
                      {aiResult.decision.block_reasons.filter((r) => r !== 'no_execution_channel').map((r, i) => (
                        <Tag key={i} color="red">{r}</Tag>
                      ))}
                    </Space>
                  )}
                </Space>
              }
            />
          )}

          {/* A7 工单草稿 */}
          {aiResult.draft && (
            <Alert
              type="info"
              showIcon
              icon={<Wrench size={16} />}
              message={
                <Space>
                  <Typography.Text strong>A7 工单草稿</Typography.Text>
                  <Tag color="blue">{aiResult.draft.title}</Tag>
                  {!aiResult.draft.qualityGate?.passed && (
                    <Tag color="orange">质量门未过</Tag>
                  )}
                  {aiResult.draft.qualityGate?.passed && (
                    <Tag color="green">质量门通过</Tag>
                  )}
                </Space>
              }
              description={
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  <Descriptions size="small" column={2} bordered>
                    <Descriptions.Item label="状态">{aiResult.draft.status}</Descriptions.Item>
                    <Descriptions.Item label="严重级">{aiResult.draft.severity}</Descriptions.Item>
                    <Descriptions.Item label="受影响服务">
                      {aiResult.draft.affectedServices?.length || 0} 个
                    </Descriptions.Item>
                    <Descriptions.Item label="生成时间">
                      {new Date(aiResult.draft.generatedAt).toLocaleString()}
                    </Descriptions.Item>
                  </Descriptions>
                  {aiResult.draft.recommendations?.length > 0 && (
                    <div>
                      <Typography.Text strong>建议：</Typography.Text>
                      <ul style={{ margin: '4px 0 0 20px' }}>
                        {aiResult.draft.recommendations.map((r, i) => (
                          <li key={i}>
                            <Tag color={{ high: 'red', medium: 'gold', low: 'blue' }[r.priority] || 'default'}>
                              {r.priority}
                            </Tag>{' '}
                            {r.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiResult.draft.rollbackPoints?.length > 0 && (
                    <div>
                      <Typography.Text strong>回滚点：</Typography.Text>
                      <ul style={{ margin: '4px 0 0 20px' }}>
                        {aiResult.draft.rollbackPoints.map((p, i) => (
                          <li key={i}>
                            {p.action}{' '}
                            <Tag color={{ high: 'red', medium: 'gold', low: 'blue' }[p.risk] || 'default'}>
                              风险 {p.risk}
                            </Tag>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Space>
              }
            />
          )}
        </Space>
      )}
    </Card>
  );

  const impactContent = (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        title={
          <Space>
            <Boxes size={18} />
            影响分析
          </Space>
        }
      >
        <Form form={impactForm} layout="inline" initialValues={{ depth: 3 }}>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true, message: '请输入资产 ID' }]}>
            <Input placeholder="I2-SW-1" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="depth" label="深度">
            <InputNumber min={1} max={6} style={{ width: 80 }} />
          </Form.Item>
          <Space>
            <Button type="primary" icon={<Play size={14} />} loading={submitting} onClick={() => handleImpact(true)}>
              分析并落库
            </Button>
            <Button loading={submitting} onClick={() => handleImpact(false)}>
              只计算
            </Button>
          </Space>
        </Form>

        {impact && (
          <div style={{ marginTop: 16 }}>
            <Descriptions bordered size="small" column={4}>
              <Descriptions.Item label="影响等级">
                <Tag color={levelColor[impact.level]}>{impact.level}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="影响资产">{impact.affectedCount}</Descriptions.Item>
              <Descriptions.Item label="业务服务">{impact.serviceCount}</Descriptions.Item>
              <Descriptions.Item label="租户">{impact.tenantCount}</Descriptions.Item>
            </Descriptions>
            <Row gutter={16} style={{ marginTop: 12 }}>
              <Col xs={24} lg={12}>
                <Typography.Title level={5}>受影响服务</Typography.Title>
                <Table
                  rowKey="serviceCode"
                  size="small"
                  pagination={false}
                  columns={[
                    { title: '服务', dataIndex: 'serviceName' },
                    { title: '编码', dataIndex: 'serviceCode' },
                    { title: '资产', dataIndex: 'assetId' },
                    {
                      title: '关键度',
                      dataIndex: 'criticality',
                      render: (value: string) => (
                        <Tag color={levelColor[value === 'high' ? 'major' : value] || 'default'}>{value}</Tag>
                      ),
                    },
                    { title: '跳数', dataIndex: 'hops' },
                  ]}
                  dataSource={impact.services}
                />
              </Col>
              <Col xs={24} lg={12}>
                <Typography.Title level={5}>受影响资产</Typography.Title>
                <Table
                  rowKey="assetId"
                  size="small"
                  pagination={{ pageSize: 8 }}
                  columns={[
                    { title: '资产', dataIndex: 'assetName' },
                    { title: '机柜', dataIndex: 'cabinetCode', render: (value: string | null) => value || '-' },
                    { title: '跳数', dataIndex: 'hops' },
                  ]}
                  dataSource={impact.affected}
                />
              </Col>
            </Row>
          </div>
        )}
      </Card>

      <Card
        title="业务服务映射"
        extra={
          <Button icon={<ShieldCheck size={14} />} onClick={() => setServiceOpen(true)}>
            新增映射
          </Button>
        }
      >
        <Table
          rowKey="id"
          size="small"
          pagination={{ pageSize: 5 }}
          columns={serviceColumns}
          dataSource={serviceMap}
        />
      </Card>
    </Space>
  );

  const capacityContent = (
    <Card
      title={
        <Space>
          <TrendingUp size={18} />
          容量预测
        </Space>
      }
      extra={
        <Button type="primary" icon={<Play size={14} />} onClick={() => setCapacityOpen(true)}>
          新建预测
        </Button>
      }
    >
      <Table
        rowKey={(record) => `${record.assetId}-${record.metricCode}`}
        size="small"
        loading={loading}
        columns={capacityColumns}
        dataSource={capacityList}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: '暂无容量预测，点击「新建预测」' }}
      />
    </Card>
  );

  const partContent = (
    <Card
      title={
        <Space>
          <Wrench size={18} />
          部件故障预测
        </Space>
      }
      extra={
        <Space>
          <Button icon={<Play size={14} />} loading={submitting} onClick={() => handlePart()}>
            全量预测
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="覆盖磁盘健康度、电源健康度与光模块收光功率；风险分 ≥60 进入预警，≥80 进入紧急。"
      />
      <Table
        rowKey={(record) => `${record.assetId}-${record.partType}-${record.metricCode}`}
        size="small"
        columns={partColumns}
        dataSource={partList}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: '暂无部件预测，点击「全量预测」' }}
      />
    </Card>
  );

  const powerContent = (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="容量裕度取 power-capacity 实时口径；电池寿命取 pw-soh-v1 预测。同步后 load_rate 写入容量预测、SOH 写入部件预测，并可由 /decision 检测为 S-05 / S-06 事件。"
      />
      <Card
        title={
          <Space>
            <Zap size={18} />
            电源容量裕度
          </Space>
        }
        extra={
          <Button
            type="primary"
            icon={<RefreshCw size={14} />}
            loading={submitting}
            onClick={handleSyncPower}
          >
            同步电源预测
          </Button>
        }
      >
        <Table
          rowKey={(record) => `${record.nodeId}-${record.circuitCode || ''}`}
          size="small"
          dataSource={powerRisk?.capacity.list || []}
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: '暂无容量风险（warning/critical）' }}
          columns={[
            {
              title: '节点 / 回路',
              key: 'node',
              render: (_: unknown, record: PowerCapacityRisk) => (
                <div>
                  <div style={{ fontWeight: 500 }}>
                    {record.circuitName || record.nodeName}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    {record.circuitCode || record.nodeId} · {record.nodeType}
                  </div>
                </div>
              ),
            },
            {
              title: '负载率',
              dataIndex: 'loadRate',
              key: 'loadRate',
              width: 100,
              render: (value: number | null) =>
                value === null ? '--' : `${Number(value).toFixed(1)}%`,
            },
            {
              title: '裕度',
              dataIndex: 'marginPct',
              key: 'marginPct',
              width: 90,
              render: (value: number | null) =>
                value === null ? '--' : `${Number(value).toFixed(1)}%`,
            },
            {
              title: '等级',
              dataIndex: 'level',
              key: 'level',
              width: 90,
              render: (value: string) => (
                <Tag color={levelColor[value] || 'default'}>{value}</Tag>
              ),
            },
            {
              title: '证据',
              key: 'evidence',
              render: (_: unknown, record: PowerCapacityRisk) => (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {record.evidence?.[0]?.summary || '--'}
                </Typography.Text>
              ),
            },
          ]}
        />
      </Card>

      <Card
        title={
          <Space>
            <BatteryCharging size={18} />
            电池寿命预测
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="small"
          dataSource={powerRisk?.battery.list || []}
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: '暂无电池风险（warning/critical/样本不足）' }}
          columns={[
            {
              title: '电池组 / 资产',
              key: 'battery',
              render: (_: unknown, record: PowerBatteryRisk) => (
                <div>
                  <div style={{ fontWeight: 500 }}>
                    {record.batteryName || record.batteryCode}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                    {record.assetName || record.assetId}
                  </div>
                </div>
              ),
            },
            {
              title: 'SOH',
              dataIndex: 'healthScore',
              key: 'healthScore',
              width: 90,
              render: (value: number | null) =>
                value === null ? '--' : (
                  <Tag color={value >= 80 ? 'green' : value >= 60 ? 'gold' : 'red'}>
                    {Number(value).toFixed(0)}%
                  </Tag>
                ),
            },
            {
              title: '剩余天数',
              dataIndex: 'remainingDays',
              key: 'remainingDays',
              width: 110,
              render: (value: number | null) =>
                value === null ? '--' : (
                  <span style={{ color: value < 90 ? '#cf1322' : undefined }}>{value} 天</span>
                ),
            },
            {
              title: '建议',
              dataIndex: 'advice',
              key: 'advice',
              ellipsis: true,
            },
            {
              title: '算法版本',
              dataIndex: 'sohVersion',
              key: 'sohVersion',
              width: 120,
              render: (value: string | null) => (value ? <Tag>{value}</Tag> : '--'),
            },
          ]}
        />
      </Card>
    </Space>
  );

  const evaluationContent = (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        title={
          <Space>
            <CheckCircle2 size={18} />
            I2 验收评估
          </Space>
        }
        extra={
          <Button type="primary" icon={<Play size={14} />} loading={submitting} onClick={handleEvaluate}>
            运行评估
          </Button>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="评估仅使用已冻结的历史评估集（S-03/S-04/S-05/S-06）；无样本时明确标记为数据不足，不会用演示数据替代。"
        />
        {evaluation ? (
          <>
            <Alert
              type={evaluation.passed ? 'success' : 'warning'}
              showIcon
              message={evaluation.passed ? '全部指标达标' : '存在未达标或数据不足的指标'}
              description={`评估集 ${evaluation.datasets.length} 个 · 耗时 ${evaluation.costMs} ms · ${evaluation.generatedAt}`}
            />
            <Table
              style={{ marginTop: 12 }}
              rowKey="name"
              size="small"
              pagination={false}
              columns={evaluationColumns}
              dataSource={evaluation.metrics}
            />
            <Space wrap style={{ marginTop: 12 }}>
              {evaluation.datasets.map((dataset) => (
                <Tag key={dataset.datasetCode} color="blue">
                  {dataset.sceneCode} · {dataset.datasetCode} v{dataset.version} · {dataset.status}
                </Tag>
              ))}
            </Space>
          </>
        ) : (
          <Alert type="info" showIcon message="尚未运行评估" />
        )}
      </Card>

      <Card title="最近诊断运行">
        <Table
          rowKey="id"
          size="small"
          pagination={{ pageSize: 8 }}
          columns={runColumns}
          dataSource={runs}
        />
      </Card>
    </Space>
  );

  return (
    <PageContainer
      header={{
        title: '诊断与预测',
        subTitle: '拓扑 RCA · 影响面 · 容量与部件预测 · 证据链',
      }}
    >
      {summary && (
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="拓扑质量分"
                value={summary.topology ? summary.topology.score * 100 : 0}
                precision={1}
                prefix={<GitBranch size={16} />}
                valueStyle={{ color: summary.topology?.status === 'ok' ? '#52c41a' : '#faad14' }}
              />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic title="活跃告警" value={summary.activeAlerts} prefix={<AlertTriangle size={16} />} />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic title="活跃异常" value={summary.activeAnomalies} prefix={<Activity size={16} />} />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="30 天内容量风险"
                value={summary.capacity.urgent}
                suffix={`/ ${summary.capacity.total}`}
                prefix={<TrendingUp size={16} />}
              />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="部件高风险"
                value={summary.part.risky}
                suffix={`/ ${summary.part.total}`}
                prefix={<Wrench size={16} />}
              />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="电源容量风险"
                value={summary.power?.capacity.riskCount ?? 0}
                prefix={<Zap size={16} />}
              />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="电池更换风险"
                value={summary.power?.battery.riskCount ?? 0}
                prefix={<BatteryCharging size={16} />}
              />
            </Card>
          </Col>
          <Col xs={12} md={4}>
            <Card>
              <Statistic
                title="服务映射"
                value={summary.serviceMap}
                prefix={<ShieldCheck size={16} />}
              />
            </Card>
          </Col>
        </Row>
      )}

      <Tabs
        items={[
          { key: 'topology', label: '拓扑质量', children: topologyContent },
          { key: 'rca', label: '根因定位', children: (
            <Space direction="vertical" size="large" style={{ width: '100%' }}>
              {rcaContent}
              {aiDiagnoseContent}
            </Space>
          ) },
          { key: 'impact', label: '影响分析', children: impactContent },
          { key: 'capacity', label: '容量预测', children: capacityContent },
          { key: 'part', label: '部件预测', children: partContent },
          { key: 'power', label: '电源风险', children: powerContent },
          { key: 'evaluation', label: '效果评估', children: evaluationContent },
        ]}
      />

      <Modal
        title="新建容量预测"
        open={capacityOpen}
        onCancel={() => setCapacityOpen(false)}
        onOk={handleCapacity}
        confirmLoading={submitting}
      >
        <Form form={capacityForm} layout="vertical" initialValues={{ horizonDays: 90, threshold: 85, days: 90 }}>
          <Form.Item name="assetId" label="资产 ID（与指标至少填一个）">
            <Input placeholder="I2-SRV-1" />
          </Form.Item>
          <Form.Item name="metricCode" label="指标编码">
            <Input placeholder="disk_usage" />
          </Form.Item>
          <Form.Item name="threshold" label="阈值">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="horizonDays" label="预测窗口（天）">
            <InputNumber min={7} max={365} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="days" label="历史窗口（天）">
            <InputNumber min={7} max={365} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="新增服务映射"
        open={serviceOpen}
        onCancel={() => setServiceOpen(false)}
        onOk={handleSaveService}
        confirmLoading={submitting}
      >
        <Form form={serviceForm} layout="vertical" initialValues={{ criticality: 'medium' }}>
          <Form.Item name="serviceCode" label="服务编码" rules={[{ required: true, message: '请输入服务编码' }]}>
            <Input placeholder="SVC-ORDER" />
          </Form.Item>
          <Form.Item name="serviceName" label="服务名称" rules={[{ required: true, message: '请输入服务名称' }]}>
            <Input placeholder="订单服务" />
          </Form.Item>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true, message: '请输入资产 ID' }]}>
            <Input placeholder="I2-SRV-1" />
          </Form.Item>
          <Form.Item name="tenantCode" label="租户编码">
            <Input placeholder="t-001" />
          </Form.Item>
          <Form.Item name="criticality" label="关键度">
            <Select
              options={[
                { label: 'critical', value: 'critical' },
                { label: 'high', value: 'high' },
                { label: 'medium', value: 'medium' },
                { label: 'low', value: 'low' },
              ]}
            />
          </Form.Item>
          <Form.Item name="ownerName" label="负责人">
            <Input placeholder="张三" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default DiagnosisPage;
