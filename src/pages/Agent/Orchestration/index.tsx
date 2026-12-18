/**
 * AI 智能体 · 编排与模型分层 + 灰度放量
 *
 * P4 升级：
 *  - Tab 1 编排与运行态（保留 P1 内容）
 *  - Tab 2 灰度放量：按机房逐级推进灰度阶段、调比率、开关
 *  - Tab 3 Bad case 回流：查看与回流标记
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Steps,
  Switch,
  Table,
  Tabs,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import {
  getAgentSessions,
  getAgentStats,
  getBadCases,
  getBadCaseDetail,
  getBadCasesExportUrl,
  getGrayRules,
  deleteGrayRule,
  importGrayRules,
  getGrayRulesExportUrl,
  toggleRollout,
  updateGrayRule,
  flowbackBadCase,
  type AgentSession,
  type AgentStats,
  type BadCaseItem,
  type GrayRule,
  type GrayStage,
} from '@/services/agent';
import { ModelManager } from '../ChatDialog';
import {
  getPipeline, createPipeline, updatePipeline, deletePipeline,
  importPipeline, getPipelineExportUrl,
  type PipelineNode,
} from '@/services/agent';
import { Upload } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { BRANCH_RULES, MODEL_TIERS, PIPELINE } from '../data';

const intentLabel: Record<string, string> = {
  summarize: 'A2 摘要',
  query_asset: 'A3 资产查询',
  query_knowledge: 'A4 知识检索',
  clarify: '需澄清',
  explain: 'A5 解释',
  decide: 'A6 裁决',
  draft_case: 'A7 草稿',
};

const intentColor: Record<string, string> = {
  summarize: 'blue',
  query_asset: 'green',
  query_knowledge: 'purple',
  clarify: 'orange',
  explain: 'cyan',
  decide: 'geekblue',
  draft_case: 'volcano',
};

const statusDotColor: Record<string, string> = {
  pending: 'gray',
  routing: 'blue',
  running: 'processing',
  completed: 'green',
  degraded: 'orange',
  failed: 'red',
};
const statusLabel: Record<string, string> = {
  pending: '等待',
  routing: '路由中',
  running: '执行中',
  completed: '完成',
  degraded: '降级',
  failed: '失败',
};

const stageOrder = ['off', 'chatbot', 'summary', 'diagnose', 'workorder_mid'];
const stageLabel: Record<string, { text: string; color: string }> = {
  off: { text: '已关闭', color: 'default' },
  chatbot: { text: '对话助手', color: 'blue' },
  summary: { text: '摘要查询', color: 'cyan' },
  diagnose: { text: '诊断建议', color: 'purple' },
  workorder_mid: { text: '中风险工单', color: 'volcano' },
};

export default function AgentOrchestration() {
  // Tab 1
  const [stats, setStats] = useState<AgentStats | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loading, setLoading] = useState(true);
  // Tab 2 灰度
  const [grayLoading, setGrayLoading] = useState(false);
  const [grayRules, setGrayRules] = useState<GrayRule[]>([]);
  const [grayStages, setGrayStages] = useState<GrayStage[]>([]);
  const [grayDrawer, setGrayDrawer] = useState(false);
  const [grayTarget, setGrayTarget] = useState<GrayRule | null>(null);
  const [graySubmitting, setGraySubmitting] = useState(false);
  const [rolloutMode, setRolloutMode] = useState<'on' | 'off' | 'shadow' | null>(null);
  // Tab 3 Bad case
  const [badLoading, setBadLoading] = useState(false);
  const [badCases, setBadCases] = useState<BadCaseItem[]>([]);
  const [flowbackTarget, setFlowbackTarget] = useState<BadCaseItem | null>(null);
  const [badDetailOpen, setBadDetailOpen] = useState(false);
  const [badDetailLoading, setBadDetailLoading] = useState(false);
  const [badDetail, setBadDetail] = useState<{ session: any; messages: any[]; traces: any[] } | null>(null);

  // Pipeline（Tab1 增强）
  const [pipeline, setPipeline] = useState<PipelineNode[]>([]);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [pipelineEditOpen, setPipelineEditOpen] = useState(false);
  const [pipelineEditing, setPipelineEditing] = useState<PipelineNode | null>(null);
  const [pipelineForm] = Form.useForm();
  const [pipelineSaving, setPipelineSaving] = useState(false);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [s, sess] = await Promise.all([
        getAgentStats().catch(() => null),
        getAgentSessions({ limit: 15 }).catch(() => null),
      ]);
      setStats(s);
      setSessions(sess?.rows || []);
    } finally {
      setLoading(false);
    }
  };

  const fetchGray = async () => {
    setGrayLoading(true);
    try {
      const r = await getGrayRules().catch(() => null);
      if (r) {
        setGrayRules(r.datacenters);
        setGrayStages(r.stages);
      }
    } finally {
      setGrayLoading(false);
    }
  };

  const fetchBad = async () => {
    setBadLoading(true);
    try {
      const r = await getBadCases().catch(() => null);
      setBadCases(r?.list || []);
    } finally {
      setBadLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
    fetchGray();
  }, []);

  const totalBranches = useMemo(() => {
    if (!stats) return 0;
    return Object.values(stats.byIntent).reduce((a, b) => a + b, 0);
  }, [stats]);

  const branchData = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.byIntent)
      .map(([k, v]) => ({ key: intentLabel[k] || k, count: v }))
      .sort((a, b) => b.count - a.count);
  }, [stats]);

  const openGrayDrawer = (rule: GrayRule) => {
    setGrayTarget(rule);
    setGrayDrawer(true);
  };

  const handleGraySave = async () => {
    if (!grayTarget) return;
    setGraySubmitting(true);
    try {
      // 提交表单值由 Drawer 内部表单管理 —— 这里简化：直接提交 grayTarget 当前值
      await updateGrayRule({
        datacenter: grayTarget.code,
        stage: grayTarget.currentStage,
        ratio: grayTarget.ratio,
        running: grayTarget.running,
      });
      message.success(`${grayTarget.name} 灰度配置已更新`);
      setGrayDrawer(false);
      await fetchGray();
    } catch (e) {
      message.error((e as Error).message || '更新失败');
    } finally {
      setGraySubmitting(false);
    }
  };

  const handleRolloutToggle = async (mode: 'on' | 'off' | 'shadow') => {
    try {
      await toggleRollout(mode);
      setRolloutMode(mode);
      message.success(`全局 rollout 已切换为 ${mode}`);
    } catch (e) {
      message.error((e as Error).message || '切换失败');
    }
  };

  // Pipeline helpers
  const fetchPipeline = async () => {
    setPipelineLoading(true);
    try {
      const r = await getPipeline();
      setPipeline(r?.list || []);
    } catch (e) { message.error('加载 Pipeline 失败: ' + (e as Error).message); }
    finally { setPipelineLoading(false); }
  };
  useEffect(() => { fetchPipeline(); }, []);

  const openPipelineCreate = () => {
    setPipelineEditing(null); pipelineForm.resetFields();
    pipelineForm.setFieldsValue({ name: '', skill_code: '', stage: 'L1', order: pipeline.length + 1, enabled: true });
    setPipelineEditOpen(true);
  };
  const openPipelineEdit = (n: PipelineNode) => {
    setPipelineEditing(n);
    pipelineForm.setFieldsValue({ name: n.name, skill_code: n.skill_code, stage: n.stage, order: n.order, enabled: n.enabled });
    setPipelineEditOpen(true);
  };
  const handlePipelineSave = async () => {
    setPipelineSaving(true);
    try {
      const v = await pipelineForm.validateFields();
      if (pipelineEditing) {
        await updatePipeline(pipelineEditing.id, v); message.success('更新成功');
      } else {
        await createPipeline(v); message.success('新增成功');
      }
      setPipelineEditOpen(false); await fetchPipeline();
    } catch (e) {
      const msg = (e as any)?.errorFields ? '请检查表单填写' : ((e as Error).message || '保存失败');
      message.error(msg);
    } finally { setPipelineSaving(false); }
  };
  const handlePipelineDelete = (n: PipelineNode) => {
    Modal.confirm({
      title: '删除 Pipeline 节点？', content: `将删除 ${n.name}（${n.skill_code}）`,
      okButtonProps: { danger: true },
      onOk: async () => { await deletePipeline(n.id); message.success('已删除'); await fetchPipeline(); },
    });
  };

  // Bad case detail
  const openBadDetail = async (item: BadCaseItem) => {
    setBadDetailOpen(true); setBadDetailLoading(true); setBadDetail(null);
    try {
      const r = await getBadCaseDetail(item.sessionId);
      setBadDetail(r);
    } catch (e) { message.error((e as Error).message || '加载失败'); }
    finally { setBadDetailLoading(false); }
  };

  // Batch import JSON handler (generic — pass label + setter)
  const readJsonFile = (file: File): Promise<any> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { try { resolve(JSON.parse(reader.result as string)); } catch (err) { reject(new Error('JSON 解析失败: ' + (err as Error).message)); } };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsText(file);
  });

  const stageStepIndex = (stage: string) => stageOrder.indexOf(stage);

  return (
    <PageContainer
      header={{
        title: '智能体编排',
        subTitle: '流转链路、灰度放量与异常案例回流',
      }}
    >
      <Spin spinning={loading && !stats && !grayRules.length}>
        <Tabs
          items={[
            // ========== Tab 1: 编排与运行态 ==========
            {
              key: 'pipeline',
              label: '编排与运行态',
              children: (
                <>
                  {/* 典型流转链路 */}
                  <Card title="典型流转链路" style={{ marginBottom: 16 }} size="small">
                    <Steps current={-1} size="small" items={PIPELINE.map((title) => ({ title }))} />
                    <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
                      链路由 A1 意图路由自动决定下游分支：默认走 A2 告警摘要，用户显式查询时走 A3 资产 / A4 知识检索；
                      诊断类意图进入 A5 RCA 解释 → A6 准入裁决 → A7 工单草稿串行编排。A8 知识沉淀由实训与复盘触发。
                    </Typography.Paragraph>
                  </Card>

                  {/* 运行态统计 */}
                  {stats && stats.total > 0 && (
                    <Row gutter={16} style={{ marginBottom: 16 }}>
                      <Col xs={12} sm={6}>
                        <Card>
                          <Statistic title="总会话" value={stats.total} />
                        </Card>
                      </Col>
                      <Col xs={12} sm={6}>
                        <Card>
                          <Statistic title="分支命中" value={totalBranches} suffix="次" />
                        </Card>
                      </Col>
                      <Col xs={12} sm={6}>
                        <Card>
                          <Statistic
                            title="降级触发"
                            value={stats.degradedCount}
                            suffix="次"
                            valueStyle={{ color: stats.degradedCount > 0 ? '#fa8c16' : undefined }}
                          />
                        </Card>
                      </Col>
                      <Col xs={12} sm={6}>
                        <Card>
                          <Statistic
                            title="平均时延"
                            value={stats.avgLatency ?? '-'}
                            suffix={stats.avgLatency ? 'ms' : ''}
                          />
                        </Card>
                      </Col>
                    </Row>
                  )}

                  <Row gutter={16} style={{ marginBottom: 16 }}>
                    <Col xs={24} lg={12}>
                      <Card title="分支命中统计" size="small">
                        {branchData.length === 0 ? (
                          <div style={{ color: 'rgba(0,0,0,0.45)' }}>
                            暂无运行数据，触发 AI 摘要后会看到意图命中分布
                          </div>
                        ) : (
                          <Table
                            rowKey="key"
                            size="small"
                            pagination={false}
                            dataSource={branchData}
                            columns={[
                              { title: '分支（意图）', dataIndex: 'key', width: 180 },
                              { title: '命中次数', dataIndex: 'count', width: 120 },
                              {
                                title: '占比',
                                key: 'ratio',
                                width: 140,
                                render: (_v: unknown, r: { count: number }) =>
                                  totalBranches > 0 ? `${((r.count / totalBranches) * 100).toFixed(1)}%` : '-',
                              },
                            ]}
                          />
                        )}
                      </Card>
                    </Col>
                    <Col xs={24} lg={12}>
                      <Card title="状态机分支判定" size="small">
                        <Table
                          rowKey="key"
                          size="small"
                          pagination={false}
                          dataSource={BRANCH_RULES}
                          columns={[
                            { title: '判定条件', dataIndex: 'condition' },
                            { title: '命中分支', dataIndex: 'branch', width: 200 },
                            { title: '未命中兜底', dataIndex: 'fallback', width: 220 },
                          ]}
                        />
                      </Card>
                    </Col>
                  </Row>

                  <Row gutter={16}>
                    <Col xs={24} lg={14}>
                      <Card title="最近会话流转">
                        {sessions.length === 0 ? (
                          <div style={{ color: 'rgba(0,0,0,0.45)' }}>
                            暂无会话。首次触发 AI 摘要后会在此展示 session 时间线。
                          </div>
                        ) : (
                          <Timeline
                            items={sessions.map((s) => ({
                              color: statusDotColor[s.status] || 'gray',
                              children: (
                                <div style={{ fontSize: 13 }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span>
                                      <Typography.Text strong>#{s.id}</Typography.Text>{' '}
                                      <Tag>{s.event_no}</Tag>
                                    </span>
                                    <span style={{ color: 'rgba(0,0,0,0.45)' }}>{s.create_time}</span>
                                  </div>
                                  <div style={{ marginTop: 4, color: 'rgba(0,0,0,0.65)' }}>
                                    {s.intent ? (
                                      <Tag color={intentColor[s.intent] || 'default'}>
                                        {intentLabel[s.intent] || s.intent}
                                      </Tag>
                                    ) : null}
                                    <Tag color={statusDotColor[s.status] || 'default'}>{statusLabel[s.status] || s.status}</Tag>
                                    {typeof s.intent_confidence === 'number' && s.intent_confidence > 0 && (
                                      <Typography.Text type="secondary">
                                        置信 {(s.intent_confidence * 100).toFixed(0)}%
                                      </Typography.Text>
                                    )}
                                    {typeof s.latency_ms === 'number' && (
                                      <Typography.Text type="secondary"> · 时延 {s.latency_ms}ms</Typography.Text>
                                    )}
                                  </div>
                                </div>
                              ),
                            }))}
                          />
                        )}
                      </Card>
                    </Col>
                    <Col xs={24} lg={10}>
                      <Card title="模型分层策略">
                        <Table
                          rowKey="key"
                          size="small"
                          pagination={false}
                          dataSource={MODEL_TIERS}
                          columns={[
                            { title: '档位', dataIndex: 'tier', width: 120, render: (v: string) => <Tag>{v}</Tag> },
                            { title: '承担任务', dataIndex: 'task' },
                            { title: '时延预算', dataIndex: 'latency', width: 110 },
                            { title: '资源', dataIndex: 'pool', width: 180 },
                          ]}
                        />
                        <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
                          LLM 不可用时自动切规则引擎模板，输出带 degraded 标记。
                        </Typography.Paragraph>
                      </Card>
                    </Col>
                  </Row>

                  {/* Pipeline 节点 CRUD */}
                  <Card
                    title="Agent 编排节点 Pipeline"
                    style={{ marginTop: 16 }}
                    size="small"
                    extra={
                      <Space>
                        <Upload
                          showUploadList={false}
                          beforeUpload={async (f) => {
                            try {
                              const json = await readJsonFile(f);
                              const arr = (json.list || json.nodes || [json]).filter(Boolean);
                              if (!arr.length) { message.error('JSON 里没找到 list/nodes'); return false; }
                              const r = await importPipeline(arr);
                              message.success(`批量导入 Pipeline 成功：${r.imported}/${r.total}`);
                              await fetchPipeline();
                            } catch (e) { message.error((e as Error).message || '导入失败'); }
                            return false;
                          }}
                        >
                          <Button size="small" icon={<InboxOutlined />}>📥 批量导入</Button>
                        </Upload>
                        <Button size="small" onClick={() => window.open(getPipelineExportUrl(), '_blank')}>📤 导出</Button>
                        <Button size="small" onClick={openPipelineCreate} type="primary">+ 新增节点</Button>
                      </Space>
                    }
                  >
                    <Spin spinning={pipelineLoading}>
                      <Table
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={pipeline}
                        columns={[
                          { title: 'ID', dataIndex: 'id', width: 70 },
                          { title: '节点名称', dataIndex: 'name', width: 180 },
                          { title: 'Skill Code', dataIndex: 'skill_code', width: 200 },
                          {
                            title: '阶段', dataIndex: 'stage', width: 100,
                            render: (v: string) => {
                              const color: Record<string, string> = { L0: 'red', L1: 'blue', L2: 'purple', L3: 'geekblue' };
                              return <Tag color={color[v] || 'default'}>{v}</Tag>;
                            },
                          },
                          { title: '顺序', dataIndex: 'order', width: 80 },
                          {
                            title: '状态', dataIndex: 'enabled', width: 90,
                            render: (v: boolean) => v ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
                          },
                          {
                            title: '操作', width: 150,
                            render: (_v: unknown, r: PipelineNode) => (
                              <Space>
                                <Button size="small" type="link" onClick={() => openPipelineEdit(r)}>编辑</Button>
                                <Popconfirm
                                  title={`删除 ${r.name}?`}
                                  okText="删除" okButtonProps={{ danger: true }}
                                  cancelText="取消"
                                  onConfirm={() => handlePipelineDelete(r)}
                                >
                                  <Button size="small" type="link" danger>删除</Button>
                                </Popconfirm>
                              </Space>
                            ),
                          },
                        ]}
                      />
                    </Spin>
                  </Card>
                </>
              ),
            },

            // ========== Tab 2: 灰度放量 ==========
            {
              key: 'gray',
              label: '灰度放量',
              children: (
                <>
                  {/* 全局 rollout 开关 */}
                  <Card
                    title="全局 Rollout 开关"
                    style={{ marginBottom: 16 }}
                    size="small"
                    extra={<Typography.Text type="secondary">ops_ai_rollout</Typography.Text>}
                  >
                    <Row gutter={16} align="middle">
                      <Col xs={24} sm={8}>
                        <Space>
                          <Button
                            type={rolloutMode === 'on' ? 'primary' : 'default'}
                            onClick={() => handleRolloutToggle('on')}
                          >
                            ✅ on（全量启用）
                          </Button>
                          <Button
                            type={rolloutMode === 'shadow' ? 'primary' : 'default'}
                            onClick={() => handleRolloutToggle('shadow')}
                          >
                            👁 shadow（影子）
                          </Button>
                          <Button
                            danger
                            type={rolloutMode === 'off' ? 'primary' : 'default'}
                            onClick={() => handleRolloutToggle('off')}
                          >
                            ⛔ off（关闭）
                          </Button>
                        </Space>
                      </Col>
                      <Col xs={24} sm={16}>
                        <Alert
                          type="info"
                          showIcon
                          message="off 回退演练：切换到 off 后 1 分钟内应无 Agent 产出，规则主链路正常。"
                        />
                      </Col>
                    </Row>
                  </Card>

                  {/* 灰度阶段说明 */}
                  <Card
                    title="灰度阶段顺序（逐级放量）"
                    style={{ marginBottom: 16 }}
                    size="small"
                  >
                    <Steps
                      current={4}
                      size="small"
                      items={[
                        { title: 'off' },
                        ...grayStages.map((s) => ({ title: s.name, subTitle: s.desc })),
                      ]}
                    />
                  </Card>

                  {/* 机房灰度配置表 */}
                  <Card
                    title="机房灰度配置"
                    size="small"
                    extra={
                      <Space>
                        <Typography.Text type="secondary">
                          共 {grayRules.length} 个机房
                        </Typography.Text>
                        <Upload
                          showUploadList={false}
                          beforeUpload={async (f) => {
                            try {
                              const json = await readJsonFile(f);
                              const arr = (json.rules || json.list || [json]).filter(Boolean);
                              if (!arr.length) { message.error('JSON 里没找到 rules/list'); return false; }
                              const r = await importGrayRules(arr);
                              message.success(`批量导入成功：${r.imported}/${r.total}`);
                              await fetchGray();
                            } catch (e) { message.error((e as Error).message || '导入失败'); }
                            return false;
                          }}
                        >
                          <Button size="small" icon={<InboxOutlined />}>📥 批量导入</Button>
                        </Upload>
                        <Button size="small" onClick={() => window.open(getGrayRulesExportUrl(), '_blank')}>📤 导出</Button>
                        <Button size="small" onClick={fetchGray} loading={grayLoading}>刷新</Button>
                      </Space>
                    }
                  >
                    <Spin spinning={grayLoading}>
                      <Table
                        rowKey="code"
                        size="small"
                        dataSource={grayRules}
                        pagination={false}
                        columns={[
                          { title: '机房编码', dataIndex: 'code', width: 130 },
                          { title: '机房名称', dataIndex: 'name', width: 140 },
                          {
                            title: '当前灰度阶段',
                            dataIndex: 'currentStage',
                            width: 140,
                            render: (v: string) => {
                              const cfg = stageLabel[v] || { text: v, color: 'default' };
                              return <Tag color={cfg.color}>{cfg.text}</Tag>;
                            },
                          },
                          {
                            title: '阶段进度',
                            width: 200,
                            render: (_v: unknown, r: GrayRule) => {
                              const idx = stageStepIndex(r.currentStage);
                              const steps = stageOrder.filter((s) => s !== 'off');
                              return (
                                <Steps
                                  size="small"
                                  current={Math.max(0, idx - 1)}
                                  items={steps.map((s) => ({ title: stageLabel[s]?.text || s }))}
                                />
                              );
                            },
                          },
                          {
                            title: '灰度比率',
                            dataIndex: 'ratio',
                            width: 120,
                            render: (v: number) => `${(v * 100).toFixed(0)}%`,
                          },
                          {
                            title: '运行状态',
                            dataIndex: 'running',
                            width: 110,
                            render: (v: boolean) =>
                              v ? <Tag color="success">启用</Tag> : <Tag color="default">停止</Tag>,
                          },
                          { title: '更新时间', dataIndex: 'updatedAt', width: 170 },
                          {
                            title: '操作',
                            width: 180,
                            render: (_v: unknown, r: GrayRule) => (
                              <Space>
                                <Button size="small" type="link" onClick={() => openGrayDrawer(r)}>编辑</Button>
                                <Popconfirm
                                  title={`删除 ${r.name}（${r.code}）?`}
                                  okText="删除" okButtonProps={{ danger: true }}
                                  cancelText="取消"
                                  onConfirm={async () => { await deleteGrayRule(r.code); message.success('已删除'); await fetchGray(); }}
                                >
                                  <Button size="small" type="link" danger>删除</Button>
                                </Popconfirm>
                              </Space>
                            ),
                          },
                        ]}
                      />
                    </Spin>
                  </Card>
                </>
              ),
            },

            // ========== Tab 3: Bad case 回流 ==========
            {
              key: 'badcase',
              label: '异常案例回流',
              children: (
                <Card
                  title="异常案例列表（失败 / 降级 / 低置信度会话）"
                  size="small"
                  extra={
                    <Space>
                      <Button size="small" onClick={() => window.open(getBadCasesExportUrl(), '_blank')}>📤 导出 JSON</Button>
                      <Button size="small" onClick={fetchBad} loading={badLoading}>刷新</Button>
                    </Space>
                  }
                >
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="复核标记的会话写 ops_a4_exception，进入提示词与知识库迭代闭环。"
                  />
                  <Spin spinning={badLoading}>
                    <Table
                      rowKey="sessionId"
                      size="small"
                      dataSource={badCases}
                      pagination={{ pageSize: 10 }}
                      locale={{ emptyText: '暂无异常案例' }}
                      columns={[
                        { title: 'Session ID', dataIndex: 'sessionId', width: 110 },
                        { title: '事件号', dataIndex: 'eventNo', width: 180 },
                        {
                          title: '状态',
                          dataIndex: 'status',
                          width: 110,
                          render: (v: string) => <Tag color={statusDotColor[v] || 'default'}>{statusLabel[v] || v}</Tag>,
                        },
                        {
                          title: '意图',
                          dataIndex: 'intent',
                          width: 120,
                          render: (v: string | null) => v ? <Tag color={intentColor[v] || 'default'}>{intentLabel[v] || v}</Tag> : '-',
                        },
                        {
                          title: '置信度',
                          dataIndex: 'confidence',
                          width: 100,
                          render: (v: number | null) => (v != null ? `${(v * 100).toFixed(0)}%` : '-'),
                        },
                        {
                          title: '时延(ms)',
                          dataIndex: 'latencyMs',
                          width: 100,
                          render: (v: number | null) => (v != null ? v : '-'),
                        },
                        {
                          title: '需回流',
                          dataIndex: 'needFlowback',
                          width: 90,
                          render: (v: number) =>
                            v ? <Tag color="orange">是</Tag> : <Tag color="default">否</Tag>,
                        },
                        { title: '时间', dataIndex: 'createTime', width: 170 },
                        {
                          title: '操作',
                          width: 180,
                          render: (_v: unknown, r: BadCaseItem) => (
                            <Space>
                              <Button size="small" type="link" onClick={() => openBadDetail(r)}>🔍 详情</Button>
                              <Button size="small" type="link" onClick={() => setFlowbackTarget(r)}>回流</Button>
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Spin>
                </Card>
              ),
            },

            // ========== Tab 4: 模型分层 ==========
            {
              key: 'models',
              label: '🧠 模型分层',
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="模型增删改查共用智能对话 /models 接口。"
                  />
                  <ModelManager />
                </>
              ),
            },
          ]}
        />
      </Spin>

      {/* 灰度编辑 Drawer */}
      <Drawer
        title={grayTarget ? `编辑灰度配置：${grayTarget.name}` : '灰度配置'}
        open={grayDrawer}
        onClose={() => setGrayDrawer(false)}
        width={480}
        extra={
          <Space>
            <Button onClick={() => setGrayDrawer(false)}>取消</Button>
            <Button type="primary" loading={graySubmitting} onClick={handleGraySave}>
              保存
            </Button>
          </Space>
        }
      >
        {grayTarget && (
          <Form layout="vertical" initialValues={grayTarget}>
            <Form.Item label="机房编码">
              <Input disabled value={grayTarget.code} />
            </Form.Item>
            <Form.Item label="机房名称">
              <Input disabled value={grayTarget.name} />
            </Form.Item>
            <Form.Item label="灰度阶段" required>
              <Select
                value={grayTarget.currentStage}
                onChange={(v) => setGrayTarget({ ...grayTarget, currentStage: v })}
                options={[
                  { value: 'off', label: 'off（关闭）' },
                  ...grayStages.map((s) => ({ value: s.code, label: `${s.name} — ${s.desc}` })),
                ]}
              />
            </Form.Item>
            <Form.Item label="灰度比率（0~1）" required>
              <InputNumber
                min={0}
                max={1}
                step={0.1}
                value={grayTarget.ratio}
                onChange={(v) => setGrayTarget({ ...grayTarget, ratio: Number(v || 0) })}
                style={{ width: '100%' }}
              />
            </Form.Item>
            <Form.Item label="运行状态">
              <Switch
                checked={grayTarget.running}
                onChange={(v) => setGrayTarget({ ...grayTarget, running: v })}
                checkedChildren="启用"
                unCheckedChildren="停止"
              />
            </Form.Item>
            <Alert
              type="info"
              showIcon
              message="保存后立即生效。off 阶段自动将比率置 0。"
            />
          </Form>
        )}
      </Drawer>

      {/* 异常案例回流 Drawer */}
      <Drawer
        title={flowbackTarget ? `异常案例回流 #${flowbackTarget.sessionId}` : '回流'}
        open={Boolean(flowbackTarget)}
        onClose={() => setFlowbackTarget(null)}
        width={440}
      >
        {flowbackTarget && (
          <Space direction="vertical" style={{ width: '100%' }} size={16}>
            <Card size="small" bordered={false}>
              <Typography.Text type="secondary">
                Event: <Tag>{flowbackTarget.eventNo}</Tag> · Status: <Tag>{flowbackTarget.status}</Tag>
              </Typography.Text>
            </Card>
            <Form
              layout="vertical"
              onFinish={async (values) => {
                try {
                  await flowbackBadCase(flowbackTarget.sessionId, values);
                  message.success('回流已登记');
                  setFlowbackTarget(null);
                  await fetchBad();
                } catch (e) {
                  message.error((e as Error).message || '回流失败');
                }
              }}
            >
              <Form.Item name="reason" label="回流原因" rules={[{ required: true, message: '请输入原因' }]}>
                <Input.TextArea rows={3} placeholder="简要描述为什么需要回流迭代" />
              </Form.Item>
              <Form.Item name="action" label="迭代方向">
                <Select
                  placeholder="选择迭代方向"
                  options={[
                    { value: 'prompt_iterate', label: '提示词迭代' },
                    { value: 'knowledge_add', label: '补充知识库' },
                    { value: 'skill_fix', label: '技能修复' },
                    { value: 'model_upgrade', label: '模型升级' },
                    { value: 'other', label: '其他' },
                  ]}
                />
              </Form.Item>
              <Form.Item name="by" label="处理人" initialValue="admin">
                <Input />
              </Form.Item>
              <Button type="primary" htmlType="submit" block>
                确认回流
              </Button>
            </Form>
          </Space>
        )}
      </Drawer>

      {/* Pipeline 节点编辑 Modal */}
      <Modal
        title={pipelineEditing ? `编辑节点：${pipelineEditing.name}` : '新增 Pipeline 节点'}
        open={pipelineEditOpen}
        onCancel={() => setPipelineEditOpen(false)}
        onOk={handlePipelineSave}
        confirmLoading={pipelineSaving}
        okText="保存"
        cancelText="取消"
        width={520}
      >
        <Form form={pipelineForm} layout="vertical" style={{ marginTop: 8 }}>
          <Row gutter={12}>
            <Col span={16}>
              <Form.Item name="name" label="节点名称" rules={[{ required: true, message: '必填' }]}>
                <Input placeholder="如 A1 意图路由" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="skill_code" label="技能编码" rules={[{ required: true, message: '必填' }]}>
                <Input placeholder="格式如 skill_reasoning" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="stage" label="阶段">
                <Select options={['L0', 'L1', 'L2', 'L3'].map((s) => ({ value: s, label: s }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="order" label="顺序">
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="enabled" label="启用" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 异常案例详情 Drawer */}
      <Drawer
        title={badDetail?.session ? `异常案例详情 #${badDetail.session.id || badDetail.sessionId}` : '异常案例详情'}
        open={badDetailOpen}
        onClose={() => setBadDetailOpen(false)}
        width={640}
      >
        <Spin spinning={badDetailLoading}>
          {badDetail && (
            <Space direction="vertical" style={{ width: '100%' }} size={12}>
              {badDetail.session && (
                <Card size="small" title="Session 概览">
                  <Row gutter={8}>
                    <Col span={8}>ID: {badDetail.session.id}</Col>
                    <Col span={8}>Status: <Tag>{badDetail.session.status}</Tag></Col>
                    <Col span={8}>User: {badDetail.session.user_id || '-'}</Col>
                    <Col span={12}>Title: {badDetail.session.title || '-'}</Col>
                    <Col span={12}>Started: {badDetail.session.started_at || '-'}</Col>
                  </Row>
                </Card>
              )}
              <Card size="small" title={`消息流（${badDetail.messages?.length || 0} 条）`}>
                {badDetail.messages?.length > 0 ? (
                  badDetail.messages.map((m: any) => (
                    <div key={m.id} style={{ marginBottom: 8 }}>
                      <Tag color={m.role === 'user' ? 'blue' : 'green'}>{m.role}</Tag>
                      <Typography.Text> {m.content || '(空)'}</Typography.Text>
                    </div>
                  ))
                ) : (
                  <Typography.Text type="secondary">暂无消息记录</Typography.Text>
                )}
              </Card>
              {badDetail.traces?.length > 0 && (
                <Card size="small" title={`证据链（${badDetail.traces.length} 条）`}>
                  <pre style={{ fontSize: 12, maxHeight: 300, overflow: 'auto', background: '#f5f5f5', padding: 8, borderRadius: 4 }}>
                    {JSON.stringify(badDetail.traces, null, 2)}
                  </pre>
                </Card>
              )}
            </Space>
          )}
        </Spin>
      </Drawer>
    </PageContainer>
  );
}
