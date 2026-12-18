import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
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
  BadgeCheck,
  BookOpen,
  CheckCircle2,
  FileText,
  GitBranch,
  RefreshCw,
  ShieldOff,
  TrendingDown,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  approveRetrain,
  buildReview,
  certifyAutonomy,
  createA4Exception,
  getA4Exceptions,
  getAdaptiveOverview,
  getAutonomyCerts,
  getCases,
  getDriftReports,
  getKnowledgeReport,
  getRetrainRequests,
  getReviews,
  precipitateKnowledge,
  publishRetrain,
  publishReview,
  rejectRetrain,
  revokeCert,
  scanDrift,
  updateA4Exception,
  type A4Exception,
  type AdaptiveOverview,
  type AutonomyCert,
  type CaseRecord,
  type DriftReport,
  type KnowledgeReport,
  type RetrainRequest,
  type ReviewReport,
} from '@/services/ops/adaptive';

const { Paragraph } = Typography;

const driftColor: Record<string, string> = {
  ok: 'green',
  watch: 'blue',
  drift: 'red',
  insufficient: 'default',
};
const certColor: Record<string, string> = {
  approved: 'green',
  rejected: 'red',
  revoked: 'orange',
  pending: 'blue',
};
/** 场景编码 → 中文名称 */
const sceneLabels: Record<string, string> = {
  'S-09': 'S-09 服务重启',
  'S-07': 'S-07 磁盘清理',
  'S-08': 'S-08 端口隔离',
};
/** 例外状态与类别中文化 */
const exceptionStatusLabels: Record<string, string> = {
  open: '待处理',
  handled: '处理中',
  closed: '已闭环',
};
const exceptionCategoryLabels: Record<string, string> = {
  manual_intervention: '人工介入',
  rollback: '回退',
  knowledge_miss: '知识缺失',
  other: '其他',
};
const zh = (map: Record<string, string>, value?: string | null) =>
  value ? map[value] || value : '-';
const percent = (value: number | null | undefined) =>
  value === null || value === undefined ? '-' : `${(value * 100).toFixed(1)}%`;
const shortTime = (value?: string | null) => (value ? String(value).replace('T', ' ').slice(0, 19) : '-');

const AdaptivePage: React.FC = () => {
  const [sceneCode, setSceneCode] = useState('S-09');
  const [driftReports, setDriftReports] = useState<DriftReport[]>([]);
  const [retrainRequests, setRetrainRequests] = useState<RetrainRequest[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeReport | null>(null);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [certs, setCerts] = useState<AutonomyCert[]>([]);
  const [reviews, setReviews] = useState<ReviewReport[]>([]);
  const [exceptions, setExceptions] = useState<A4Exception[]>([]);
  const [overview, setOverview] = useState<AdaptiveOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [certifyOpen, setCertifyOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishTarget, setPublishTarget] = useState<number | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<number | null>(null);
  const [reviewDetail, setReviewDetail] = useState<ReviewReport | null>(null);
  const [exceptionOpen, setExceptionOpen] = useState(false);
  const [certifyForm] = Form.useForm();
  const [publishForm] = Form.useForm();
  const [revokeForm] = Form.useForm();
  const [exceptionForm] = Form.useForm();

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        driftResult,
        retrainResult,
        knowledgeResult,
        caseResult,
        certResult,
        reviewResult,
        exceptionResult,
        overviewResult,
      ] = await Promise.all([
          getDriftReports({ sceneCode, limit: 100 }),
          getRetrainRequests({ limit: 100 }),
          getKnowledgeReport(),
          getCases({ page: 1, pageSize: 50 }),
          getAutonomyCerts({ sceneCode, limit: 100 }),
          getReviews({ limit: 50 }),
          getA4Exceptions({ sceneCode }),
          getAdaptiveOverview(),
        ]);
      setDriftReports(driftResult.list);
      setRetrainRequests(retrainResult.list);
      setKnowledge(knowledgeResult);
      setCases(caseResult.list);
      setCerts(certResult.list);
      setReviews(reviewResult.list);
      setExceptions(exceptionResult.list);
      setOverview(overviewResult);
    } catch (error) {
      message.error((error as Error).message || '自适应数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [sceneCode]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleScan = async () => {
    setSubmitting(true);
    try {
      const result = await scanDrift({ sceneCode });
      message.success(
        `扫描 ${result.scanned} 个模型：漂移 ${result.drift}，观察 ${result.watch}，样本不足 ${result.insufficient}`,
      );
      await loadAll();
    } catch (error) {
      message.error((error as Error).message || '漂移扫描失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCertify = async () => {
    try {
      const values = await certifyForm.validateFields();
      setSubmitting(true);
      const result = await certifyAutonomy({
        sceneCode: values.sceneCode,
        level: values.level,
        reviewer: values.reviewer,
      });
      if (result.eligible) {
        message.success(`${result.sceneCode} 认证 ${result.level} 通过`);
      } else {
        message.warning(
          `认证未通过：${result.blockers.map((item) => item.message).join('；')}`,
        );
      }
      setCertifyOpen(false);
      await loadAll();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '认证失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublish = async () => {
    if (!publishTarget) return;
    try {
      const values = await publishForm.validateFields();
      setSubmitting(true);
      const result = await publishRetrain(publishTarget, values.version);
      message.success(`已发布模型版本 ${result.version}`);
      setPublishOpen(false);
      await loadAll();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '发布失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    try {
      const values = await revokeForm.validateFields();
      setSubmitting(true);
      const result = await revokeCert(revokeTarget, values.reason);
      message.success(`${result.sceneCode} 已降级为 ${result.currentLevel}`);
      setRevokeOpen(false);
      await loadAll();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '撤销失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExceptionCreate = async () => {
    try {
      const values = await exceptionForm.validateFields();
      setSubmitting(true);
      await createA4Exception({
        sceneCode: values.sceneCode,
        category: values.category,
        description: values.description,
      });
      message.success('例外已登记');
      setExceptionOpen(false);
      exceptionForm.resetFields();
      await loadAll();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (reviewType: string) => {
    setSubmitting(true);
    try {
      const result = await buildReview({ reviewType });
      message.success(`已生成复盘 ${result.reviewNo}`);
      setReviewDetail(result);
      await loadAll();
    } catch (error) {
      message.error((error as Error).message || '复盘生成失败');
    } finally {
      setSubmitting(false);
    }
  };

  const sceneAutonomy =
    overview?.autonomy.scenes.find((item) => item.sceneCode === sceneCode)?.currentAutonomy || '-';
  const driftCount = driftReports.filter((item) => item.status === 'drift').length;
  const watchCount = driftReports.filter((item) => item.status === 'watch').length;
  const pendingRetrain = retrainRequests.filter((item) => item.status === 'pending').length;
  const openExceptions = exceptions.filter((item) => item.status !== 'closed').length;

  return (
    <PageContainer
      title="自适应与运营"
      subTitle="模型漂移与再训练、知识沉淀闭环、自治等级认证、运营复盘与例外审批"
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
          ]}
        />,
        <Button key="refresh" icon={<RefreshCw size={14} />} onClick={loadAll}>
          刷新
        </Button>,
      ]}
    >
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic title="当前自治等级" value={sceneAutonomy} prefix={<BadgeCheck size={16} />} />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic
              title="漂移 / 观察"
              value={`${driftCount} / ${watchCount}`}
              prefix={<TrendingDown size={16} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic title="待审批再训练" value={pendingRetrain} prefix={<RefreshCw size={16} />} />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic title="案例总数" value={knowledge?.cases.total ?? 0} prefix={<FileText size={16} />} />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic title="复盘报告" value={reviews.length} prefix={<GitBranch size={16} />} />
          </Card>
        </Col>
        <Col xs={12} sm={8} xl={4}>
          <Card size="small" loading={loading}>
            <Statistic title="未闭环例外" value={openExceptions} prefix={<ShieldOff size={16} />} />
          </Card>
        </Col>
      </Row>

      <Tabs
        items={[
          {
            key: 'drift',
            label: '漂移与再训练',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card
                  title="模型漂移报告"
                  extra={
                    <Button type="primary" icon={<TrendingDown size={14} />} loading={submitting} onClick={handleScan}>
                      扫描漂移
                    </Button>
                  }
                >
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="漂移基于 ops_model_eval 的真实评估准确率；评估次数不足时标记 insufficient，不伪造结论。"
                  />
                  <Table
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={driftReports}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: '模型', dataIndex: 'modelCode', width: 180 },
                      { title: '版本', dataIndex: 'modelVersion', width: 90 },
                      { title: '场景', dataIndex: 'sceneCode', width: 90 },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 110,
                        render: (value: string) => <Tag color={driftColor[value]}>{value}</Tag>,
                      },
                      {
                        title: '基线/当前准确率',
                        width: 170,
                        render: (_: unknown, record: DriftReport) =>
                          `${percent(record.baselineAccuracy)} / ${percent(record.currentAccuracy)}`,
                      },
                      {
                        title: '漂移度',
                        dataIndex: 'driftScore',
                        width: 100,
                        render: (value: number | null) => percent(value),
                      },
                      {
                        title: '动作',
                        dataIndex: 'action',
                        width: 100,
                        render: (value: string) => (value === 'retrain' ? <Tag color="orange">再训练</Tag> : '-'),
                      },
                      { title: '计算时间', dataIndex: 'computedAt', width: 170, render: shortTime },
                    ]}
                  />
                </Card>

                <Card title="再训练流程">
                  <Table
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={retrainRequests}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: '申请号', dataIndex: 'requestNo', width: 170 },
                      { title: '模型', dataIndex: 'modelCode', width: 170 },
                      { title: '触发', dataIndex: 'triggerType', width: 90 },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 110,
                        render: (value: string) => <Tag>{value}</Tag>,
                      },
                      { title: '版本', dataIndex: 'publishedVersion', width: 100, render: (value: string) => value || '-' },
                      { title: '原因', dataIndex: 'reason', render: (value: string) => value || '-' },
                      {
                        title: '操作',
                        width: 260,
                        render: (_: unknown, record: RetrainRequest) => (
                          <Space wrap>
                            {record.status === 'pending' ? (
                              <>
                                <Button
                                  size="small"
                                  loading={submitting}
                                  onClick={async () => {
                                    setSubmitting(true);
                                    try {
                                      await approveRetrain(record.id, 'admin');
                                      message.success('已审批');
                                      await loadAll();
                                    } catch (error) {
                                      message.error((error as Error).message);
                                    } finally {
                                      setSubmitting(false);
                                    }
                                  }}
                                >
                                  审批
                                </Button>
                                <Button
                                  size="small"
                                  danger
                                  loading={submitting}
                                  onClick={async () => {
                                    setSubmitting(true);
                                    try {
                                      await rejectRetrain(record.id, '人工驳回');
                                      message.success('已驳回');
                                      await loadAll();
                                    } catch (error) {
                                      message.error((error as Error).message);
                                    } finally {
                                      setSubmitting(false);
                                    }
                                  }}
                                >
                                  驳回
                                </Button>
                              </>
                            ) : null}
                            {record.status === 'approved' ? (
                              <Button
                                size="small"
                                type="primary"
                                onClick={() => {
                                  setPublishTarget(record.id);
                                  publishForm.setFieldsValue({ version: `${record.modelCode}-r` });
                                  setPublishOpen(true);
                                }}
                              >
                                发布新版本
                              </Button>
                            ) : null}
                          </Space>
                        ),
                      },
                    ]}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'knowledge',
            label: '知识沉淀',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card title="沉淀闭环" loading={loading}>
                  {knowledge ? (
                    <Row gutter={[16, 16]}>
                      <Col span={6}>
                        <Card size="small">
                          <Statistic title="案例总数" value={knowledge.cases.total} prefix={<FileText size={16} />} />
                        </Card>
                      </Col>
                      <Col span={6}>
                        <Card size="small">
                          <Statistic
                            title="知识沉淀率"
                            value={percent(knowledge.cases.precipitateRate)}
                            prefix={<BookOpen size={16} />}
                          />
                        </Card>
                      </Col>
                      <Col span={6}>
                        <Card size="small">
                          <Statistic title="新增知识" value={knowledge.knowledgeCreated} />
                        </Card>
                      </Col>
                      <Col span={6}>
                        <Card size="small">
                          <Statistic title="知识复用率" value={percent(knowledge.knowledgeReuse.rate)} />
                        </Card>
                      </Col>
                    </Row>
                  ) : (
                    <Paragraph type="secondary">暂无数据</Paragraph>
                  )}
                </Card>
                <Card title="案例">
                  <Table
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={cases}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: '案例号', dataIndex: 'caseNo', width: 190 },
                      { title: '事件', dataIndex: 'eventId', width: 80, render: (value: number) => value || '-' },
                      { title: '资产', dataIndex: 'assetId', width: 150 },
                      { title: '症状', dataIndex: 'symptom', width: 160 },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 100,
                        render: (value: string) => <Tag color={value === 'published' ? 'green' : 'default'}>{value}</Tag>,
                      },
                      {
                        title: '知识',
                        dataIndex: 'knowledgeId',
                        width: 90,
                        render: (value: number) => (value ? <Tag color="blue">已沉淀</Tag> : '-'),
                      },
                      {
                        title: '操作',
                        width: 150,
                        render: (_: unknown, record: CaseRecord) => (
                          <Button
                            size="small"
                            disabled={Boolean(record.knowledgeId)}
                            loading={submitting}
                            onClick={async () => {
                              setSubmitting(true);
                              try {
                                const result = await precipitateKnowledge(record.id);
                                message.success(result.duplicated ? '知识已存在' : `已沉淀 ${result.knowledgeNo}`);
                                await loadAll();
                              } catch (error) {
                                message.error((error as Error).message);
                              } finally {
                                setSubmitting(false);
                              }
                            }}
                          >
                            沉淀知识
                          </Button>
                        ),
                      },
                    ]}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'autonomy',
            label: '自治认证',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card
                  title="认证记录"
                  extra={
                    <Button
                      type="primary"
                      icon={<BadgeCheck size={14} />}
                      onClick={() => {
                        certifyForm.setFieldsValue({ sceneCode, level: 'A3', reviewer: 'admin' });
                        setCertifyOpen(true);
                      }}
                    >
                      发起认证
                    </Button>
                  }
                >
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="认证只依据真实非 dry-run 执行统计；任一硬指标不达标即拒绝并记录阻断原因。"
                  />
                  <Table
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={certs}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: '认证号', dataIndex: 'certNo', width: 150 },
                      { title: '场景', dataIndex: 'sceneCode', width: 90 },
                      { title: '等级', dataIndex: 'level', width: 70 },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 100,
                        render: (value: string) => <Tag color={certColor[value]}>{value}</Tag>,
                      },
                      { title: '观察期(天)', dataIndex: 'observationDays', width: 100 },
                      { title: '成功率', dataIndex: 'successRate', width: 100, render: percent },
                      { title: '回退成功率', dataIndex: 'rollbackSuccessRate', width: 110, render: percent },
                      { title: '误动作', dataIndex: 'falseActionCount', width: 80 },
                      { title: '夜间(h/天)', dataIndex: 'nightHours', width: 100 },
                      {
                        title: '操作',
                        width: 120,
                        render: (_: unknown, record: AutonomyCert) =>
                          record.status === 'approved' ? (
                            <Button
                              size="small"
                              danger
                              icon={<ShieldOff size={14} />}
                              onClick={() => {
                                setRevokeTarget(record.id);
                                revokeForm.setFieldsValue({ reason: '人工强制降级' });
                                setRevokeOpen(true);
                              }}
                            >
                              撤销
                            </Button>
                          ) : (
                            <Paragraph ellipsis={{ rows: 1 }} style={{ marginBottom: 0 }}>
                              {record.revokeReason || '-'}
                            </Paragraph>
                          ),
                      },
                    ]}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'reviews',
            label: '运营复盘',
            children: (
              <Card
                title="复盘报告"
                extra={
                  <Space>
                    <Button loading={submitting} onClick={() => handleReview('monthly')}>
                      生成月度
                    </Button>
                    <Button loading={submitting} onClick={() => handleReview('quarterly')}>
                      生成季度
                    </Button>
                    <Button loading={submitting} onClick={() => handleReview('halfyear')}>
                      生成半年
                    </Button>
                  </Space>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  dataSource={reviews}
                  pagination={{ pageSize: 10 }}
                  columns={[
                    { title: '报告号', dataIndex: 'reviewNo', width: 190 },
                    { title: '类型', dataIndex: 'reviewType', width: 100 },
                    {
                      title: '周期',
                      width: 200,
                      render: (_: unknown, record: ReviewReport) => `${record.periodStart} ~ ${record.periodEnd}`,
                    },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 90,
                      render: (value: string) => <Tag color={value === 'published' ? 'green' : 'default'}>{value}</Tag>,
                    },
                    { title: '改进闭环率', dataIndex: 'improvementClosureRate', width: 110, render: percent },
                    {
                      title: '操作',
                      width: 200,
                      render: (_: unknown, record: ReviewReport) => (
                        <Space>
                          <Button size="small" onClick={() => setReviewDetail(record)}>
                            查看
                          </Button>
                          {record.status !== 'published' ? (
                            <Button
                              size="small"
                              type="primary"
                              loading={submitting}
                              onClick={async () => {
                                setSubmitting(true);
                                try {
                                  await publishReview(record.id);
                                  message.success('报告已发布');
                                  await loadAll();
                                } catch (error) {
                                  message.error((error as Error).message);
                                } finally {
                                  setSubmitting(false);
                                }
                              }}
                            >
                              发布
                            </Button>
                          ) : null}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'exceptions',
            label: '例外审批',
            children: (
              <Card
                title="例外处理"                extra={
                  <Button
                    type="primary"
                    onClick={() => {
                      exceptionForm.setFieldsValue({
                        sceneCode,
                        category: 'manual_intervention',
                      });
                      setExceptionOpen(true);
                    }}
                  >
                    登记例外
                  </Button>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  dataSource={exceptions}
                  pagination={{ pageSize: 10 }}
                  columns={[
                    { title: '例外号', dataIndex: 'exceptionNo', width: 150 },
                    { title: '场景', dataIndex: 'sceneCode', width: 120, render: (value: string) => zh(sceneLabels, value) },
                    { title: '类别', dataIndex: 'category', width: 160, render: (value: string) => zh(exceptionCategoryLabels, value) },
                    { title: '描述', dataIndex: 'description' },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: string) => <Tag color={value === 'closed' ? 'green' : value === 'handled' ? 'blue' : 'orange'}>{zh(exceptionStatusLabels, value)}</Tag>,
                    },
                    { title: '处理人', dataIndex: 'handler', width: 110, render: (value: string) => value || '-' },
                    {
                      title: '操作',
                      width: 130,
                      render: (_: unknown, record: A4Exception) =>
                        record.status !== 'closed' ? (
                          <Button
                            size="small"
                            icon={<CheckCircle2 size={14} />}
                            loading={submitting}
                            onClick={async () => {
                              setSubmitting(true);
                              try {
                                await updateA4Exception(record.id, { status: 'closed', handler: 'admin' });
                                message.success('例外已闭环');
                                await loadAll();
                              } catch (error) {
                                message.error((error as Error).message);
                              } finally {
                                setSubmitting(false);
                              }
                            }}
                          >
                            闭环
                          </Button>
                        ) : (
                          <Tag color="green">已闭环</Tag>
                        ),
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      <Modal
        title="发起自治认证"
        open={certifyOpen}
        confirmLoading={submitting}
        onCancel={() => setCertifyOpen(false)}
        onOk={handleCertify}
      >
        <Form form={certifyForm} layout="vertical">
          <Form.Item name="sceneCode" label="场景" rules={[{ required: true }]}>
            <Select options={Object.entries(sceneLabels).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          <Form.Item name="level" label="目标等级" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'A3', label: 'A3 级' },
                { value: 'A4', label: 'A4 级' },
              ]}
            />
          </Form.Item>
          <Form.Item name="reviewer" label="评审人">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="发布再训练版本"
        open={publishOpen}
        confirmLoading={submitting}
        onCancel={() => setPublishOpen(false)}
        onOk={handlePublish}
      >
        <Form form={publishForm} layout="vertical">
          <Form.Item name="version" label="新版本号" rules={[{ required: true }]}>
            <Input placeholder="v2" />
          </Form.Item>
          <Alert type="info" showIcon message="发布会新增已发布模型并退役旧版本，不影响现有执行记录。" />
        </Form>
      </Modal>

      <Modal
        title="撤销认证并降级"
        open={revokeOpen}
        confirmLoading={submitting}
        onCancel={() => setRevokeOpen(false)}
        onOk={handleRevoke}
      >
        <Form form={revokeForm} layout="vertical">
          <Form.Item name="reason" label="降级原因" rules={[{ required: true }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
          <Alert type="warning" showIcon message="撤销后场景自治等级降为 A1，并暂停灰度。" />
        </Form>
      </Modal>

      <Modal
        title="登记例外"
        open={exceptionOpen}
        confirmLoading={submitting}
        onCancel={() => setExceptionOpen(false)}
        onOk={handleExceptionCreate}
      >
        <Form form={exceptionForm} layout="vertical">
          <Form.Item name="sceneCode" label="场景" rules={[{ required: true }]}>
            <Select options={Object.entries(sceneLabels).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          <Form.Item name="category" label="类别" rules={[{ required: true }]}>
            <Select
              options={Object.entries(exceptionCategoryLabels).map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item name="description" label="描述" rules={[{ required: true }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={reviewDetail ? `复盘 ${reviewDetail.reviewNo}` : '复盘详情'}
        open={Boolean(reviewDetail)}
        footer={null}
        width={860}
        onCancel={() => setReviewDetail(null)}
      >
        {reviewDetail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={3} bordered>
              <Descriptions.Item label="类型">{reviewDetail.reviewType}</Descriptions.Item>
              <Descriptions.Item label="周期">
                {reviewDetail.periodStart} ~ {reviewDetail.periodEnd}
              </Descriptions.Item>
              <Descriptions.Item label="状态">{reviewDetail.status}</Descriptions.Item>
              <Descriptions.Item label="事件总数">
                {reviewDetail.metrics?.operations?.l01.total ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="闭环率">
                {percent(reviewDetail.metrics?.operations?.l01.rate)}
              </Descriptions.Item>
              <Descriptions.Item label="自动闭环率">
                {percent(reviewDetail.metrics?.operations?.l02.rate)}
              </Descriptions.Item>
              <Descriptions.Item label="执行成功率">
                {percent(reviewDetail.metrics?.operations?.execution.successRate)}
              </Descriptions.Item>
              <Descriptions.Item label="误动作">
                {reviewDetail.metrics?.operations?.l07.wrong ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="MTTR(分钟)">
                {reviewDetail.metrics?.mttrMinutes ?? '-'}
              </Descriptions.Item>
            </Descriptions>
            <Paragraph>{reviewDetail.conclusion}</Paragraph>
            <Card size="small" title={`发现 ${reviewDetail.findings.length} 项`}>
              {reviewDetail.findings.map((item) => (
                <Tag key={item.code} color="orange" style={{ marginBottom: 4 }}>
                  {item.message}
                </Tag>
              ))}
            </Card>
            <Card size="small" title={`改进项 ${reviewDetail.improvements.length} 项`}>
              <Table
                rowKey="code"
                size="small"
                pagination={false}
                dataSource={reviewDetail.improvements}
                columns={[
                  { title: '改进项', dataIndex: 'item' },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 100,
                    render: (value: string) => <Tag color={value === 'closed' ? 'green' : 'orange'}>{value}</Tag>,
                  },
                ]}
              />
            </Card>
            <Space>
              <Tag icon={<GitBranch size={12} />} color="blue">
                改进闭环率 {percent(reviewDetail.improvementClosureRate)}
              </Tag>
            </Space>
          </Space>
        ) : null}
      </Modal>
    </PageContainer>
  );
};

export default AdaptivePage;
