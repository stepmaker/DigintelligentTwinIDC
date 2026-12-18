import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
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
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Search,
  Siren,
  Sparkles,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { triggerAgentDiagnose, type AgentDiagnoseResponse } from '@/services/agent';
import {
  createEvent,
  diagnoseEvent,
  executeScene,
  flagExecution,
  getEventDetail,
  getEvents,
  getExecutions,
  getExecution,
  getGrayRules,
  getOperationsMetrics,
  getRunbooks,
  rollbackExecution,
  saveGrayRule,
  setRunbookStatus,
  takeoverExecution,
  transitionEvent,
  triggerDetect,
  type ExecutionDetail,
  type ExecutionListItem,
  type GrayRule,
  type OperationsMetrics,
  type OpsEvent,
  type OpsEventDetail,
  type Runbook,
} from '@/services/ops/decision';

const { Paragraph } = Typography;

const eventStatusColor: Record<string, string> = {
  open: 'orange',
  describing: 'blue',
  diagnosing: 'blue',
  deciding: 'purple',
  executing: 'geekblue',
  verifying: 'cyan',
  closed: 'green',
  failed: 'red',
  escalated: 'volcano',
};
const executionStatusColor: Record<string, string> = {
  pending: 'default',
  running: 'processing',
  success: 'green',
  failed: 'red',
  rolling_back: 'orange',
  rolled_back: 'volcano',
  takeover: 'purple',
  aborted: 'default',
};
const verifyColor: Record<string, string> = {
  pending: 'default',
  passed: 'green',
  failed: 'red',
  dry_run: 'blue',
  skipped: 'default',
};
const eventStatusLabels: Record<string, string> = {
  open: '待处置',
  describing: '描述中',
  diagnosing: '诊断中',
  deciding: '决策中',
  executing: '执行中',
  verifying: '验证中',
  closed: '已闭环',
  failed: '失败',
  escalated: '已升级',
};
const executionStatusLabels: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  success: '成功',
  failed: '失败',
  rolling_back: '回退中',
  rolled_back: '已回退',
  takeover: '人工接管',
  aborted: '已中止',
};
const verifyStatusLabels: Record<string, string> = {
  pending: '待验证',
  passed: '通过',
  failed: '未通过',
  dry_run: '试运行',
  skipped: '跳过',
};
const riskLevelLabels: Record<string, string> = { low: '低', medium: '中', high: '高', critical: '严重' };
const grayStatusLabels: Record<string, string> = { enabled: '启用', paused: '暂停', disabled: '停用' };
const modeLabels: Record<string, string> = { suggest: '建议', confirm: '确认', auto: '自动' };
const flagLabels: Record<string, string> = { none: '正常', wrong: '误动作', correct: '已校正' };
const rollbackStatusLabels: Record<string, string> = {
  none: '无',
  pending: '待回退',
  running: '回退中',
  success: '回退成功',
  failed: '回退失败',
};
const onFailLabels: Record<string, string> = { abort: '中止', continue: '继续', rollback: '回退' };
/** 按字典翻译，未命中时保留原值 */
const zh = (map: Record<string, string>, value?: string | null) =>
  value ? map[value] || value : '-';
const percent = (value: number | null | undefined) =>
  value === null || value === undefined ? '-' : `${(value * 100).toFixed(1)}%`;
const shortTime = (value?: string | null) => (value ? String(value).replace('T', ' ').slice(0, 19) : '-');

const DecisionPage: React.FC = () => {
  const [sceneCode, setSceneCode] = useState('S-09');
  const [eventStatus, setEventStatus] = useState<string | undefined>();
  const [events, setEvents] = useState<OpsEvent[]>([]);
  const [eventTotal, setEventTotal] = useState(0);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [detail, setDetail] = useState<OpsEventDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // AI 综合裁决（P2 A5+A6+A7）
  const [aiDiagnosing, setAiDiagnosing] = useState(false);
  const [aiResult, setAiResult] = useState<AgentDiagnoseResponse | null>(null);
  const [executions, setExecutions] = useState<ExecutionListItem[]>([]);
  const [executionTotal, setExecutionTotal] = useState(0);
  const [executionsLoading, setExecutionsLoading] = useState(false);
  const [executionDetail, setExecutionDetail] = useState<ExecutionDetail | null>(null);
  const [runbooks, setRunbooks] = useState<Runbook[]>([]);
  const [runbookDetail, setRunbookDetail] = useState<Runbook | null>(null);
  const [grayRules, setGrayRules] = useState<GrayRule[]>([]);
  const [metrics, setMetrics] = useState<OperationsMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [executeOpen, setExecuteOpen] = useState(false);
  const [executeTarget, setExecuteTarget] = useState<{ id: number; sceneCode: string } | null>(null);
  const [grayOpen, setGrayOpen] = useState(false);
  const [createForm] = Form.useForm();
  const [executeForm] = Form.useForm();
  const [grayForm] = Form.useForm();

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const result = await getEvents({ sceneCode, status: eventStatus, page: 1, pageSize: 50 });
      setEvents(result.list);
      setEventTotal(result.total);
    } catch (error) {
      message.error((error as Error).message || '事件加载失败');
    } finally {
      setEventsLoading(false);
    }
  }, [sceneCode, eventStatus]);

  const loadExecutions = useCallback(async () => {
    setExecutionsLoading(true);
    try {
      const result = await getExecutions({ sceneCode, page: 1, pageSize: 50 });
      setExecutions(result.list);
      setExecutionTotal(result.total);
    } catch (error) {
      message.error((error as Error).message || '执行记录加载失败');
    } finally {
      setExecutionsLoading(false);
    }
  }, [sceneCode]);

  const loadStatic = useCallback(async () => {
    try {
      const [runbookResult, grayResult] = await Promise.all([
        getRunbooks({ sceneCode }),
        getGrayRules({ sceneCode }),
      ]);
      setRunbooks(runbookResult.list);
      setGrayRules(grayResult.list);
    } catch (error) {
      message.error((error as Error).message || '处置手册加载失败');
    }
  }, [sceneCode]);

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    try {
      setMetrics(await getOperationsMetrics({ sceneCode }));
    } catch (error) {
      message.error((error as Error).message || '运营指标加载失败');
    } finally {
      setMetricsLoading(false);
    }
  }, [sceneCode]);

  useEffect(() => {
    loadEvents();
    loadExecutions();
    loadStatic();
    loadMetrics();
  }, [loadEvents, loadExecutions, loadStatic, loadMetrics]);

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    setAiResult(null); // 切换事件时清空 AI 结果
    try {
      setDetail(await getEventDetail(id));
    } catch (error) {
      message.error((error as Error).message || '事件详情加载失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDetect = async () => {
    setSubmitting(true);
    try {
      const result = await triggerDetect({ limit: 20, decide: true });
      message.success(
        `检测完成：新增 ${result.detected.created}，合并 ${result.detected.merged}，决策 ${
          result.decisions?.decided || 0
        }`,
      );
      await Promise.all([loadEvents(), loadMetrics()]);
    } catch (error) {
      message.error((error as Error).message || '检测失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDiagnose = async (id: number) => {
    setSubmitting(true);
    try {
      const result = await diagnoseEvent(id);
      message.success(
        `诊断完成：${result.rootCauseLabel}，评分 ${result.score}，${result.a3Eligible ? 'A3 准入通过' : 'A3 未通过'}`,
      );
      await Promise.all([loadEvents(), openDetail(id), loadMetrics()]);
    } catch (error) {
      message.error((error as Error).message || '诊断失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateEvent = async () => {
    try {
      const values = await createForm.validateFields();
      let evidence: Array<{ type: string; ref?: string; summary?: string; value?: unknown }>;
      try {
        evidence = JSON.parse(values.evidence);
        if (!Array.isArray(evidence)) throw new Error('evidence 必须是数组');
      } catch (error) {
        message.error(`证据 JSON 解析失败：${(error as Error).message}`);
        return;
      }
      setSubmitting(true);
      const result = await createEvent({
        assetId: values.assetId,
        sceneCode: values.sceneCode,
        eventType: values.eventType,
        symptom: values.symptom,
        confidence: values.confidence,
        evidence,
      });
      message.success(result.duplicated ? '命中活跃事件，已合并证据' : '事件创建成功');
      setCreateOpen(false);
      createForm.resetFields();
      await Promise.all([loadEvents(), loadMetrics()]);
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  const openExecute = (event: OpsEventDetail | OpsEvent) => {
    const decision = 'decisions' in event ? event.decisions[0] : undefined;
    setExecuteTarget({ id: event.id, sceneCode: event.sceneCode });
    executeForm.setFieldsValue({
      mode: 'confirm',
      planCode: decision?.planCode || 'RB-S09-RESTART-SERVICE',
      approvedBy: 'admin',
    });
    setExecuteOpen(true);
  };

  const handleExecute = async () => {
    if (!executeTarget) return;
    try {
      const values = await executeForm.validateFields();
      setSubmitting(true);
      const result = await executeScene(
        executeTarget.sceneCode,
        {
          eventId: executeTarget.id,
          planCode: values.planCode,
          mode: values.mode,
          approvedBy: values.approvedBy,
        },
        values.mode === 'auto' ? `ui-${executeTarget.id}-${Date.now()}` : undefined,
      );
      if (result.duplicated) {
        message.warning(`已存在执行实例 #${result.executionId}`);
      } else {
        message.success(`执行结束：${zh(executionStatusLabels, result.status)}，验证 ${zh(verifyStatusLabels, result.verifyStatus)}`);
      }
      setExecuteOpen(false);
      await Promise.all([
        refreshDetailIfOpen(executeTarget.id),
        loadEvents(),
        loadExecutions(),
        loadMetrics(),
      ]);
    } catch (error) {
      message.error((error as Error).message || '执行失败');
    } finally {
      setSubmitting(false);
    }
  };

  const refreshDetailIfOpen = async (id: number) => {
    if (detail?.id === id) await openDetail(id);
  };

  const handleTransition = async (id: number, toStatus: string) => {
    setSubmitting(true);
    try {
      await transitionEvent(id, { toStatus, action: 'manual_transition' });
      message.success(`事件已流转到${zh(eventStatusLabels, toStatus)}`);
      await Promise.all([openDetail(id), loadEvents()]);
    } catch (error) {
      message.error((error as Error).message || '流转失败');
    } finally {
      setSubmitting(false);
    }
  };

  const openExecutionDetail = async (id: number) => {
    try {
      setExecutionDetail(await getExecution(id));
    } catch (error) {
      message.error((error as Error).message || '执行详情加载失败');
    }
  };

  const runExecutionAction = async (action: 'takeover' | 'rollback', id: number) => {
    setSubmitting(true);
    try {
      if (action === 'takeover') {
        await takeoverExecution(id);
        message.success('已人工接管');
      } else {
        await rollbackExecution(id);
        message.success('已触发回退');
      }
      await Promise.all([loadExecutions(), openExecutionDetail(id), loadMetrics()]);
    } catch (error) {
      message.error((error as Error).message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const runFlag = async (id: number, flag: 'wrong' | 'correct') => {
    setSubmitting(true);
    try {
      const result = await flagExecution(id, flag);
      message.success(
        result.downgrade
          ? `已标记，场景降级为 ${result.downgrade.currentLevel} 并暂停灰度`
          : '已标记',
      );
      await Promise.all([loadExecutions(), openExecutionDetail(id), loadStatic()]);
    } catch (error) {
      message.error((error as Error).message || '标记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGraySave = async () => {
    try {
      const values = await grayForm.validateFields();
      setSubmitting(true);
      await saveGrayRule({
        sceneCode: values.sceneCode,
        datacenterCode: values.datacenterCode,
        mode: values.mode,
        ratio: values.ratio,
        status: values.status,
        note: values.note,
      });
      message.success('灰度规则已保存');
      setGrayOpen(false);
      await loadStatic();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer
      title="决策与执行"
      subTitle="事件 → 诊断决策 → 受控执行 → 验证/回退 → 审计，默认试运行"
      extra={[
        <Select
          key="scene"
          value={sceneCode}
          onChange={setSceneCode}
          style={{ width: 140 }}
          options={[
            { value: 'S-09', label: 'S-09 服务重启' },
            { value: 'S-07', label: 'S-07 磁盘清理' },
            { value: 'S-08', label: 'S-08 端口隔离' },
            { value: 'S-05', label: 'S-05 容量预测' },
            { value: 'S-06', label: 'S-06 部件故障预测' },
          ]}
        />,
      ]}
    >
      <Tabs
        items={[
          {
            key: 'events',
            label: '事件',
            children: (
              <Card
                extra={[
                  <Space key="ops">
                    <Select
                      allowClear
                      placeholder="事件状态"
                      style={{ width: 140 }}
                      value={eventStatus}
                      onChange={setEventStatus}
                      options={[
                        'open',
                        'deciding',
                        'executing',
                        'closed',
                        'escalated',
                        'failed',
                      ].map((value) => ({ value, label: eventStatusLabels[value] || value }))}
                    />
                    <Button icon={<RefreshCw size={14} />} onClick={loadEvents}>
                      刷新
                    </Button>
                    <Button icon={<Search size={14} />} loading={submitting} onClick={handleDetect}>
                      检测
                    </Button>
                    <Button type="primary" icon={<Siren size={14} />} onClick={() => setCreateOpen(true)}>
                      登记事件
                    </Button>
                  </Space>,
                ]}
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={eventsLoading}
                  dataSource={events}
                  pagination={{ total: eventTotal, pageSize: 50, showSizeChanger: false }}
                  columns={[
                    { title: '事件号', dataIndex: 'eventNo', width: 180 },
                    { title: '资产', dataIndex: 'assetId', width: 150 },
                    { title: '类型', dataIndex: 'eventType', width: 150 },
                    { title: '症状', dataIndex: 'symptom', width: 160 },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: string) => <Tag color={eventStatusColor[value]}>{zh(eventStatusLabels, value)}</Tag>,
                    },
                    {
                      title: '置信度',
                      dataIndex: 'confidence',
                      width: 90,
                      render: (value: number) => percent(value),
                    },
                    { title: '最近发生', dataIndex: 'lastSeen', width: 170, render: shortTime },
                    {
                      title: '操作',
                      width: 260,
                      render: (_: unknown, record: OpsEvent) => (
                        <Space wrap>
                          <Button size="small" onClick={() => openDetail(record.id)}>
                            详情
                          </Button>
                          <Button size="small" loading={submitting} onClick={() => handleDiagnose(record.id)}>
                            诊断
                          </Button>
                          <Button
                            size="small"
                            type="primary"
                            disabled={record.status === 'closed'}
                            onClick={() => {
                              openDetail(record.id);
                              openExecute(record);
                            }}
                          >
                            执行
                          </Button>
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'executions',
            label: '执行',
            children: (
              <Card extra={<Button icon={<RefreshCw size={14} />} onClick={loadExecutions}>刷新</Button>}>
                <Table
                  rowKey="id"
                  size="small"
                  loading={executionsLoading}
                  dataSource={executions}
                  pagination={{ total: executionTotal, pageSize: 50, showSizeChanger: false }}
                  columns={[
                    { title: '执行号', dataIndex: 'executionNo', width: 180 },
                    { title: '事件', dataIndex: 'eventId', width: 80 },
                    { title: '处置手册', dataIndex: 'runbookCode', width: 210 },
                    { title: '模式', dataIndex: 'mode', width: 90, render: (value: string) => zh(modeLabels, value) },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 110,
                      render: (value: string) => <Tag color={executionStatusColor[value]}>{zh(executionStatusLabels, value)}</Tag>,
                    },
                    {
                      title: '验证',
                      dataIndex: 'verifyStatus',
                      width: 100,
                      render: (value: string) => <Tag color={verifyColor[value]}>{zh(verifyStatusLabels, value)}</Tag>,
                    },
                    {
                      title: '运行方式/误动作',
                      dataIndex: 'manualFlag',
                      width: 130,
                      render: (value: string, record: ExecutionListItem) => (
                        <Space size={4}>
                          <Tag color={record.dryRun ? 'blue' : 'green'}>{record.dryRun ? '试运行' : '正式执行'}</Tag>
                          {value === 'wrong' ? <Tag color="red">误动作</Tag> : null}
                        </Space>
                      ),
                    },
                    { title: '开始时间', dataIndex: 'startedAt', width: 170, render: shortTime },
                    {
                      title: '操作',
                      width: 230,
                      render: (_: unknown, record: ExecutionListItem) => (
                        <Space wrap>
                          <Button size="small" onClick={() => openExecutionDetail(record.id)}>
                            详情
                          </Button>
                          {['pending', 'running', 'rolling_back'].includes(record.status) ? (
                            <Button size="small" loading={submitting} onClick={() => runExecutionAction('takeover', record.id)}>
                              接管
                            </Button>
                          ) : null}
                          {['failed', 'rolled_back', 'takeover', 'success'].includes(record.status) ? (
                            <Button size="small" loading={submitting} onClick={() => runExecutionAction('rollback', record.id)}>
                              回退
                            </Button>
                          ) : null}
                          {record.manualFlag !== 'wrong' ? (
                            <Button size="small" danger loading={submitting} onClick={() => runFlag(record.id, 'wrong')}>
                              误动作
                            </Button>
                          ) : (
                            <Button size="small" loading={submitting} onClick={() => runFlag(record.id, 'correct')}>
                              撤销误动作
                            </Button>
                          )}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'runbooks',
            label: '处置手册',
            children: (
              <Card extra={<Button icon={<RefreshCw size={14} />} onClick={loadStatic}>刷新</Button>}>
                <Table
                  rowKey="id"
                  size="small"
                  dataSource={runbooks}
                  pagination={false}
                  columns={[
                    { title: '编码', dataIndex: 'code', width: 230 },
                    { title: '名称', dataIndex: 'name', width: 180 },
                    { title: '版本', dataIndex: 'version', width: 70 },
                    { title: '场景', dataIndex: 'sceneCode', width: 90 },
                    { title: '风险', dataIndex: 'riskLevel', width: 80 },
                    {
                      title: '模式',
                      dataIndex: 'modes',
                      width: 180,
                      render: (value: string[]) => value.map((mode) => zh(modeLabels, mode)).join(' / '),
                    },
                    { title: '步骤', dataIndex: 'steps', width: 70, render: (value: unknown[]) => value.length },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 90,
                      render: (value: string) => <Tag color={value === 'enabled' ? 'green' : 'default'}>{value === 'enabled' ? '启用' : '停用'}</Tag>,
                    },
                    {
                      title: '操作',
                      width: 180,
                      render: (_: unknown, record: Runbook) => (
                        <Space>
                          <Button size="small" onClick={() => setRunbookDetail(record)}>
                            查看
                          </Button>
                          <Button
                            size="small"
                            loading={submitting}
                            onClick={async () => {
                              setSubmitting(true);
                              try {
                                await setRunbookStatus(record.id, record.status === 'enabled' ? 'disabled' : 'enabled');
                                message.success('状态已更新');
                                await loadStatic();
                              } catch (error) {
                                message.error((error as Error).message);
                              } finally {
                                setSubmitting(false);
                              }
                            }}
                          >
                            {record.status === 'enabled' ? '停用' : '启用'}
                          </Button>
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'gray',
            label: '灰度',
            children: (
              <Card
                extra={[
                  <Button key="add" type="primary" onClick={() => {
                    grayForm.setFieldsValue({
                      sceneCode,
                      datacenterCode: '*',
                      mode: 'suggest',
                      ratio: 1,
                      status: 'enabled',
                    });
                    setGrayOpen(true);
                  }}>
                    新增规则
                  </Button>,
                ]}
              >
                <Table
                  rowKey="id"
                  size="small"
                  dataSource={grayRules}
                  pagination={false}
                  columns={[
                    { title: '场景', dataIndex: 'sceneCode', width: 100 },
                    { title: '机房', dataIndex: 'datacenterCode', width: 140 },
                    { title: '模式', dataIndex: 'mode', width: 100, render: (value: string) => zh(modeLabels, value) },
                    { title: '放量比例', dataIndex: 'ratio', width: 100, render: (value: number) => percent(value) },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: string) => (
                        <Tag color={value === 'enabled' ? 'green' : value === 'paused' ? 'orange' : 'default'}>
                          {zh(grayStatusLabels, value)}
                        </Tag>
                      ),
                    },
                    { title: '备注', dataIndex: 'note', render: (value: string) => value || '-' },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'metrics',
            label: '效果指标',
            children: (
              <Card
                loading={metricsLoading}
                extra={<Button icon={<RefreshCw size={14} />} onClick={loadMetrics}>刷新</Button>}
              >
                {metrics ? (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 16 }}
                      message={`统计窗口 ${metrics.window.start} ~ ${metrics.window.end}`}
                      description="全部指标来自本库真实事件与执行记录；无样本时显示 “-”，不按 0 计达标。"
                    />
                    <Row gutter={[16, 16]}>
                      {[
                        { title: 'L-01 闭环率', value: percent(metrics.l01.rate), suffix: `${metrics.l01.closed}/${metrics.l01.total}` },
                        { title: 'L-02 自动闭环率', value: percent(metrics.l02.rate), suffix: `${metrics.l02.autoClosed}/${metrics.l02.total}` },
                        { title: 'L-04 平均恢复时长（分钟）', value: metrics.l04.mttrMinutes ?? '-', suffix: `样本 ${metrics.l04.sample}` },
                        { title: 'L-05 决策采纳率', value: percent(metrics.l05.rate), suffix: `${metrics.l05.accepted}/${metrics.l05.total}` },
                        { title: 'L-06 知识复用率', value: percent(metrics.l06.rate), suffix: `${metrics.l06.reused}/${metrics.l06.total}` },
                        { title: 'L-07 误动作率', value: percent(metrics.l07.rate), suffix: `${metrics.l07.wrong}/${metrics.l07.total}` },
                        { title: '执行成功率', value: percent(metrics.execution.successRate), suffix: `正式执行 ${metrics.execution.realTotal}` },
                        { title: '审计完整率', value: percent(metrics.audit.rate), suffix: `${metrics.audit.complete}/${metrics.audit.total}` },
                      ].map((item) => (
                        <Col span={6} key={item.title}>
                          <Card size="small">
                            <Statistic title={item.title} value={item.value} />
                            <span style={{ color: '#8c8c8c', fontSize: 12 }}>{item.suffix}</span>
                          </Card>
                        </Col>
                      ))}
                    </Row>
                    <Descriptions size="small" column={4} style={{ marginTop: 16 }} title="L-03 链路断点">
                      <Descriptions.Item label="描述断点">{percent(metrics.l03.descriptionBreak)}</Descriptions.Item>
                      <Descriptions.Item label="决策断点">{percent(metrics.l03.decisionBreak)}</Descriptions.Item>
                      <Descriptions.Item label="执行断点">{percent(metrics.l03.executeBreak)}</Descriptions.Item>
                      <Descriptions.Item label="验证断点">{percent(metrics.l03.verifyBreak)}</Descriptions.Item>
                    </Descriptions>
                  </>
                ) : (
                  <Paragraph type="secondary">暂无指标数据</Paragraph>
                )}
              </Card>
            ),
          },
        ]}
      />

      <Drawer
        width={760}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.eventNo} · ${detail.assetId}` : '事件详情'}
        loading={detailLoading}
        extra={
          detail ? (
            <Space>
              <Button size="small" loading={submitting} onClick={() => handleDiagnose(detail.id)}>
                诊断
              </Button>
              <Button
                size="small"
                type="primary"
                disabled={detail.status === 'closed'}
                onClick={() => openExecute(detail)}
              >
                执行
              </Button>
              {detail.status !== 'closed' ? (
                <Button size="small" danger loading={submitting} onClick={() => handleTransition(detail.id, 'closed')}>
                  关闭
                </Button>
              ) : null}
            </Space>
          ) : null
        }
      >
        {detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="状态">
                <Tag color={eventStatusColor[detail.status]}>{zh(eventStatusLabels, detail.status)}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="置信度">{percent(detail.confidence)}</Descriptions.Item>
              <Descriptions.Item label="类型">{detail.eventType}</Descriptions.Item>
              <Descriptions.Item label="症状">{detail.symptom}</Descriptions.Item>
              <Descriptions.Item label="拓扑路径" span={2}>
                {detail.topologyPath.join(' → ') || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="影响服务" span={2}>
                {(detail.impact.services || []).join(', ') || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="健康副本">{detail.impact.replicasHealthy ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="业务等级">{detail.impact.businessLevel || '-'}</Descriptions.Item>
              <Descriptions.Item label="首次发生">{shortTime(detail.firstSeen)}</Descriptions.Item>
              <Descriptions.Item label="闭环时间">{shortTime(detail.verifiedAt)}</Descriptions.Item>
            </Descriptions>

            <Card size="small" title="证据链">
              <Table
                rowKey={(record) => `${record.type}-${record.ref}-${record.summary}`}
                size="small"
                pagination={false}
                dataSource={detail.evidence}
                columns={[
                  { title: '类型', dataIndex: 'type', width: 80 },
                  { title: '引用', dataIndex: 'ref', width: 140 },
                  { title: '摘要', dataIndex: 'summary' },
                ]}
              />
            </Card>

            <Card size="small" title="决策">
              {detail.decisions.length === 0 ? (
                <Paragraph type="secondary">尚未生成决策，请点击「诊断」。</Paragraph>
              ) : (
                <Space direction="vertical" style={{ width: '100%' }}>
                  {detail.decisions.map((decision) => (
                    <Card key={decision.id} size="small">
                      <Space wrap>
                        <Tag color={decision.a3Eligible ? 'green' : 'orange'}>
                          {decision.a3Eligible ? 'A3 准入通过' : 'A3 未通过'}
                        </Tag>
                        <Tag>{decision.rootCauseLabel || decision.rootCause}</Tag>
                        <Tag color="blue">评分 {decision.score}</Tag>
                        <Tag>置信度 {percent(decision.confidence)}</Tag>
                        <Tag>计划 {decision.planCode}</Tag>
                      </Space>
                      {decision.blockers.length > 0 ? (
                        <div style={{ marginTop: 8 }}>
                          {decision.blockers.map((blocker) => (
                            <Tag key={blocker.code} color="red" style={{ marginBottom: 4 }}>
                              {blocker.message}
                            </Tag>
                          ))}
                        </div>
                      ) : null}
                      <div style={{ marginTop: 8, color: '#8c8c8c' }}>
                        {shortTime(decision.createdAt)}
                      </div>
                    </Card>
                  ))}
                </Space>
              )}
            </Card>

            {/* AI 综合裁决（P2 A5+A6+A7） */}
            <Card
              size="small"
              title={
                <Space>
                  <Sparkles size={14} />
                  AI 综合裁决（A5 解释 + A6 裁决 + A7 草稿）
                </Space>
              }
              extra={
                <Button
                  size="small"
                  type="primary"
                  icon={<Sparkles size={12} />}
                  loading={aiDiagnosing}
                  onClick={async () => {
                    setAiDiagnosing(true);
                    try {
                      const res = await triggerAgentDiagnose({
                        eventNo: detail?.eventNo,
                        alertId: detail?.id,
                        assetId: detail?.assetId,
                        alertLevel: detail?.confidence != null && detail.confidence > 0.7 ? 'critical' : 'major',
                        symptom: detail?.symptom,
                        assetName: detail?.assetId,
                      });
                      setAiResult(res);
                      if (res?.degraded) {
                        message.warning('AI 裁决部分降级（规则兜底）');
                      } else {
                        message.success(`AI 裁决完成，耗时 ${res?.latencyMs}ms`);
                      }
                    } catch (error) {
                      message.error((error as Error).message || 'AI 裁决失败');
                    } finally {
                      setAiDiagnosing(false);
                    }
                  }}
                >
                  {aiResult ? '重新生成' : '触发 AI 裁决'}
                </Button>
              }
            >
              {!aiResult && !aiDiagnosing && (
                <Paragraph type="secondary">
                  ops 规则诊断（上方"诊断"按钮）给出确定性根因和准入评分；AI 裁决给出 LLM 综合解释。两者互补。
                </Paragraph>
              )}
              {aiDiagnosing && (
                <Paragraph type="secondary">AI 正在诊断（A5→A6→A7 串行编排，CPU 推理较慢）…</Paragraph>
              )}
              {aiResult && !aiDiagnosing && (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {/* A5 */}
                  {aiResult.explain && (
                    <Alert
                      type={aiResult.explain.degraded ? 'warning' : 'success'}
                      showIcon
                      icon={<CheckCircle2 size={14} />}
                      message={
                        <Space>
                          <Typography.Text strong>A5 RCA 解释</Typography.Text>
                          {aiResult.explain.degraded && <Tag color="orange">降级</Tag>}
                          <Tag>{aiResult.explain.latencyMs}ms</Tag>
                        </Space>
                      }
                      description={
                        <Space direction="vertical" size={4} style={{ width: '100%' }}>
                          <Paragraph style={{ marginBottom: 4 }}>{aiResult.explain.summary}</Paragraph>
                          {aiResult.explain.claims?.length > 0 && (
                            <ul style={{ margin: 0, paddingLeft: 18 }}>
                              {aiResult.explain.claims.slice(0, 3).map((c, i) => (
                                <li key={i}>
                                  {c.claim}{' '}
                                  <Tag color={c.confidence >= 0.7 ? 'green' : c.confidence >= 0.4 ? 'gold' : 'default'}>
                                    {(c.confidence * 100).toFixed(0)}%
                                  </Tag>
                                </li>
                              ))}
                            </ul>
                          )}
                        </Space>
                      }
                    />
                  )}
                  {/* A6 */}
                  {aiResult.decision && (
                    <Alert
                      type={aiResult.decision.decision === 'block' ? 'error' : 'info'}
                      showIcon
                      message={
                        <Space>
                          <Typography.Text strong>A6 准入裁决</Typography.Text>
                          <Tag color={aiResult.decision.decision === 'block' ? 'red' : 'blue'}>
                            {aiResult.decision.mode === 'suggest' ? '建议' : '确认'}:{' '}
                            {aiResult.decision.decision === 'block' ? '拦截' : '允许'}
                          </Tag>
                          <Tag>置信 {(aiResult.decision.confidence * 100).toFixed(0)}%</Tag>
                        </Space>
                      }
                      description={
                        <Space wrap>
                          {aiResult.decision.reasons?.map((r, i) => (
                            <Typography.Text key={i} type="secondary">
                              • {r}
                            </Typography.Text>
                          ))}
                        </Space>
                      }
                    />
                  )}
                  {/* A7 */}
                  {aiResult.draft && (
                    <Alert
                      type="info"
                      showIcon
                      message={
                        <Space>
                          <Typography.Text strong>A7 工单草稿</Typography.Text>
                          <Tag color="blue">{aiResult.draft.title}</Tag>
                          <Tag color={aiResult.draft.qualityGate?.passed ? 'green' : 'orange'}>
                            质量门 {aiResult.draft.qualityGate?.passed ? '通过' : '未过'}
                          </Tag>
                        </Space>
                      }
                      description={
                        <Space direction="vertical" size={4} style={{ width: '100%' }}>
                          <Space wrap>
                            <Tag>状态 {aiResult.draft.status}</Tag>
                            <Tag>严重级 {aiResult.draft.severity}</Tag>
                            <Tag>影响 {aiResult.draft.affectedServices?.length || 0} 服务</Tag>
                            <Tag>A3 {detail?.decisions?.[0]?.a3Eligible ? '通过' : '未通过'}</Tag>
                          </Space>
                          {aiResult.draft.recommendations?.length > 0 && (
                            <Space wrap>
                              {aiResult.draft.recommendations.map((r, i) => (
                                <Tag key={i} color={{ high: 'red', medium: 'gold', low: 'blue' }[r.priority] || 'default'}>
                                  [{r.priority}] {r.text}
                                </Tag>
                              ))}
                            </Space>
                          )}
                        </Space>
                      }
                    />
                  )}
                </Space>
              )}
            </Card>

            <Card size="small" title="执行记录">
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={detail.executions}
                columns={[
                  { title: '编号', dataIndex: 'id', width: 70 },
                  { title: '模式', dataIndex: 'mode', width: 90, render: (value: string) => zh(modeLabels, value) },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 110,
                    render: (value: string) => <Tag color={executionStatusColor[value]}>{zh(executionStatusLabels, value)}</Tag>,
                  },
                  {
                    title: '验证',
                    dataIndex: 'verifyStatus',
                    width: 100,
                    render: (value: string) => <Tag color={verifyColor[value]}>{zh(verifyStatusLabels, value)}</Tag>,
                  },
                  { title: '试运行', dataIndex: 'dryRun', width: 90, render: (value: boolean) => (value ? '是' : '否') },
                  {
                    title: '操作',
                    render: (_: unknown, record: ExecutionListItem) => (
                      <Button size="small" onClick={() => openExecutionDetail(record.id)}>
                        查看
                      </Button>
                    ),
                  },
                ]}
              />
            </Card>

            <Card size="small" title="状态流转">
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={detail.transitions}
                columns={[
                  { title: '动作', dataIndex: 'action', width: 130 },
                  {
                    title: '流转',
                    render: (_: unknown, record: { fromStatus?: string | null; toStatus: string }) =>
                      `${zh(eventStatusLabels, record.fromStatus)} → ${zh(eventStatusLabels, record.toStatus)}`,
                    width: 180,
                  },
                  { title: '操作人', dataIndex: 'operator', width: 120 },
                  { title: '时间', dataIndex: 'createTime', render: shortTime },
                ]}
              />
            </Card>
          </Space>
        ) : null}
      </Drawer>

      <Modal
        title="登记事件"
        open={createOpen}
        confirmLoading={submitting}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreateEvent}
        width={620}
      >
        <Form form={createForm} layout="vertical" initialValues={{ sceneCode, confidence: 0.85 }}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="assetId" label="资产 ID" rules={[{ required: true }]}>
                <Input placeholder="SRV-APP-0031" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="sceneCode" label="场景" rules={[{ required: true }]}>
                <Select options={[{ value: 'S-09' }, { value: 'S-07' }, { value: 'S-08' }, { value: 'S-05' }, { value: 'S-06' }]} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="eventType" label="事件类型" rules={[{ required: true }]}>
                <Input placeholder="service_unavailable" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="symptom" label="症状" rules={[{ required: true }]}>
                <Input placeholder="health_check_failed" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="confidence" label="置信度（0-1）">
                <InputNumber min={0} max={1} step={0.01} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="evidence"
            label="证据 JSON（必须含 1 条 metric + 1 条 log/event）"
            rules={[{ required: true }]}
          >
            <Input.TextArea
              rows={6}
              placeholder={'[{"type":"metric","ref":"health_status","value":0,"summary":"连续失败"},{"type":"log","ref":"syslog","summary":"OOMKilled"}]'}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="执行处置手册"
        open={executeOpen}
        confirmLoading={submitting}
        onCancel={() => setExecuteOpen(false)}
        onOk={handleExecute}
      >
        <Form form={executeForm} layout="vertical">
          <Form.Item name="planCode" label="处置手册" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="mode" label="模式" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'suggest', label: '建议（只提示）' },
                { value: 'confirm', label: '确认（人工确认）' },
                { value: 'auto', label: '自动（需 A3 + 灰度 + 幂等键）' },
              ]}
            />
          </Form.Item>
          <Form.Item name="approvedBy" label="审批人">
            <Input />
          </Form.Item>
          <Alert
            type="warning"
            showIcon
            message="执行器默认试运行；正式执行需将 OPS_EXECUTOR_MODE 设为 live，且动作在白名单内。"
          />
        </Form>
      </Modal>

      <Modal
        title="执行详情"
        open={Boolean(executionDetail)}
        footer={null}
        width={900}
        onCancel={() => setExecutionDetail(null)}
        loading={submitting}
      >
        {executionDetail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={3} bordered>
              <Descriptions.Item label="执行号">{executionDetail.executionNo}</Descriptions.Item>
              <Descriptions.Item label="模式">
                {zh(modeLabels, executionDetail.mode)} / {executionDetail.dryRun ? '试运行' : '正式执行'}
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={executionStatusColor[executionDetail.status]}>{zh(executionStatusLabels, executionDetail.status)}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="验证">
                <Tag color={verifyColor[executionDetail.verifyStatus]}>{zh(verifyStatusLabels, executionDetail.verifyStatus)}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="回退">{zh(rollbackStatusLabels, executionDetail.rollbackStatus)}</Descriptions.Item>
              <Descriptions.Item label="审批人">{executionDetail.approvedBy || '-'}</Descriptions.Item>
              <Descriptions.Item label="开始">{shortTime(executionDetail.startedAt)}</Descriptions.Item>
              <Descriptions.Item label="结束">{shortTime(executionDetail.finishedAt)}</Descriptions.Item>
              <Descriptions.Item label="误动作标记">{zh(flagLabels, executionDetail.manualFlag)}</Descriptions.Item>
            </Descriptions>
            <Space>
              {['pending', 'running', 'rolling_back'].includes(executionDetail.status) ? (
                <Button icon={<Undo2 size={14} />} onClick={() => runExecutionAction('takeover', executionDetail.id)}>
                  人工接管
                </Button>
              ) : null}
              {['failed', 'rolled_back', 'takeover', 'success'].includes(executionDetail.status) ? (
                <Button icon={<RotateCcw size={14} />} onClick={() => runExecutionAction('rollback', executionDetail.id)}>
                  强制回退
                </Button>
              ) : null}
              {executionDetail.manualFlag !== 'wrong' ? (
                <Button danger icon={<XCircle size={14} />} onClick={() => runFlag(executionDetail.id, 'wrong')}>
                  标记误动作
                </Button>
              ) : (
                <Button icon={<CheckCircle2 size={14} />} onClick={() => runFlag(executionDetail.id, 'correct')}>
                  撤销误动作
                </Button>
              )}
            </Space>
            <Card size="small" title="步骤">
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={executionDetail.steps}
                columns={[
                  { title: '步骤', dataIndex: 'stepId', width: 100 },
                  { title: '名称', dataIndex: 'stepName', width: 150 },
                  { title: '动作', dataIndex: 'action', width: 170 },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 100,
                    render: (value: string) => <Tag color={executionStatusColor[value] || 'default'}>{zh(executionStatusLabels, value)}</Tag>,
                  },
                  { title: '错误', dataIndex: 'errorMessage', render: (value: string) => value || '-' },
                ]}
              />
            </Card>
            <Card size="small" title="审计（谁/何时/输入/动作/结果/回退）">
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={executionDetail.audits}
                columns={[
                  { title: '动作', dataIndex: 'action', width: 110 },
                  { title: '操作人', dataIndex: 'operator', width: 120 },
                  { title: '类型', dataIndex: 'operatorType', width: 90 },
                  { title: '时间', dataIndex: 'createTime', width: 170, render: shortTime },
                  {
                    title: '详情',
                    dataIndex: 'detail',
                    render: (value: Record<string, unknown> | null) =>
                      value ? <Paragraph ellipsis={{ rows: 2 }}>{JSON.stringify(value)}</Paragraph> : '-',
                  },
                ]}
              />
            </Card>
          </Space>
        ) : null}
      </Modal>

      <Modal
        title="处置手册详情"
        open={Boolean(runbookDetail)}
        footer={null}
        width={820}
        onCancel={() => setRunbookDetail(null)}
      >
        {runbookDetail ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="编码">{runbookDetail.code}</Descriptions.Item>
              <Descriptions.Item label="版本">{runbookDetail.version}</Descriptions.Item>
              <Descriptions.Item label="模式">{runbookDetail.modes.map((mode) => zh(modeLabels, mode)).join(' / ')}</Descriptions.Item>
              <Descriptions.Item label="风险">{zh(riskLevelLabels, runbookDetail.riskLevel)}</Descriptions.Item>
              <Descriptions.Item label="前置条件" span={2}>
                {runbookDetail.preconditions.join('；') || '-'}
              </Descriptions.Item>
            </Descriptions>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={runbookDetail.steps}
              columns={[
                { title: '序号', dataIndex: 'order', width: 60 },
                { title: '步骤', dataIndex: 'id', width: 100 },
                { title: '动作', dataIndex: 'action', width: 170 },
                { title: '超时（秒）', dataIndex: 'timeout', width: 90 },
                { title: '失败处理', dataIndex: 'onFail', width: 100, render: (value: string) => zh(onFailLabels, value) },
                { title: '幂等键', dataIndex: 'idempotency', render: (value: string) => value || '-' },
              ]}
            />
            {runbookDetail.validation ? (
              <Alert
                type={runbookDetail.validation.valid ? 'success' : 'error'}
                showIcon
                message={runbookDetail.validation.valid ? '处置手册定义校验通过' : '处置手册定义校验失败'}
                description={runbookDetail.validation.errors.join('；') || '—'}
              />
            ) : null}
          </Space>
        ) : null}
      </Modal>

      <Modal
        title="灰度规则"
        open={grayOpen}
        confirmLoading={submitting}
        onCancel={() => setGrayOpen(false)}
        onOk={handleGraySave}
      >
        <Form form={grayForm} layout="vertical">
          <Form.Item name="sceneCode" label="场景" rules={[{ required: true }]}>
            <Select options={[{ value: 'S-09' }, { value: 'S-07' }, { value: 'S-08' }, { value: 'S-05' }, { value: 'S-06' }]} />
          </Form.Item>
          <Form.Item name="datacenterCode" label="机房（* 表示全部）">
            <Input />
          </Form.Item>
          <Form.Item name="mode" label="允许模式" rules={[{ required: true }]}>
            <Select options={Object.entries(modeLabels).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          <Form.Item name="ratio" label="放量比例（0-1）" rules={[{ required: true }]}>
            <InputNumber min={0} max={1} step={0.05} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="status" label="状态" rules={[{ required: true }]}>
            <Select options={Object.entries(grayStatusLabels).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default DecisionPage;
