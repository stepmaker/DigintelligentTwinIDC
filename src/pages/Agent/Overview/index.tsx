/**
 * AI 智能体 · 模块总览 + 运营指标看板
 *
 * P4 升级：
 *  - 保留顶部基础统计卡
 *  - 新增"运营指标看板"区块：调用量/时延/证据完整率/采纳率/no_answer率/成本，
 *    每项带样本量和 insufficient 判定（样本 < 10 显式标记）
 *  - 新增"Bad case & 版本台账"区块
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Card,
  Col,
  Descriptions,
  Row,
  Segmented,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import {
  getAgentAlgoAssets,
  getAgentLLMHealth,
  getAgentOpsMetrics,
  getAgentSessions,
  getAgentStats,
  getItssMapping,
  getSelfMonitorThresholds,
  type AgentIntent,
  type AgentLLMHealth,
  type AgentOpsMetrics,
  type AgentSession,
  type AgentStats,
  type AlgoAssetItem,
  type ItssMappingItem,
  type SelfMonitorThreshold,
} from '@/services/agent';
import { AGENT_ROLES, EXTERNAL_DEPS } from '../data';

const ROLE_INTENT_MAP: Record<string, AgentIntent> = {
  A1: 'clarify',
  A2: 'summarize',
  A3: 'query_asset',
  A4: 'query_knowledge',
};
const P1_CODES = new Set(['A1', 'A2', 'A3', 'A4']);
const P2_CODES = new Set(['A5', 'A6', 'A7']);
const P3_CODES = new Set(['A8']);
const phaseColor: Record<string, string> = {
  试点: 'blue',
  补齐: 'gold',
  扩展: 'cyan',
  运营: 'purple',
  基线: 'orange',
};
const phaseLabel: Record<string, string> = {
  P0: '基线',
  P1: '试点',
  P2: '补齐',
  P3: '扩展',
  P4: '运营',
};
const intentLabel: Record<string, string> = {
  summarize: 'A2 摘要',
  query_asset: 'A3 资产查询',
  query_knowledge: 'A4 知识检索',
  clarify: '需澄清',
  explain: 'A5 解释',
  decide: 'A6 裁决',
  draft_case: 'A7 草稿',
};

const percent = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? '-' : `${(v * 100).toFixed(1)}%`;

export default function AgentOverview() {
  // P1 基础
  const [stats, setStats] = useState<AgentStats | null>(null);
  const [llm, setLlm] = useState<AgentLLMHealth | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loading, setLoading] = useState(true);
  // P4 运营指标
  const [metrics, setMetrics] = useState<AgentOpsMetrics | null>(null);
  const [windowDays, setWindowDays] = useState<number>(30);
  const [metricsLoading, setMetricsLoading] = useState(false);
  // P4 版本台账 / ITSS / 阈值
  const [algoAssets, setAlgoAssets] = useState<AlgoAssetItem[]>([]);
  const [itssMapping, setItssMapping] = useState<ItssMappingItem[]>([]);
  const [thresholds, setThresholds] = useState<SelfMonitorThreshold[]>([]);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [s, l, sess] = await Promise.all([
        getAgentStats().catch(() => null),
        getAgentLLMHealth().catch(() => null),
        getAgentSessions({ limit: 10 }).catch(() => null),
      ]);
      setStats(s);
      setLlm(l);
      setSessions(sess?.rows || []);
    } finally {
      setLoading(false);
    }
  };

  const fetchMetrics = async () => {
    setMetricsLoading(true);
    try {
      const m = await getAgentOpsMetrics(windowDays).catch(() => null);
      setMetrics(m);
    } finally {
      setMetricsLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useEffect(() => {
    fetchMetrics();
  }, [windowDays]);

  // 版本台账 / ITSS / 阈值 一次性拉取
  useEffect(() => {
    Promise.all([
      getAgentAlgoAssets().catch(() => null),
      getItssMapping().catch(() => null),
      getSelfMonitorThresholds().catch(() => null),
    ]).then(([a, i, t]) => {
      setAlgoAssets(a?.list || []);
      setItssMapping(i?.list || []);
      setThresholds(t?.list || []);
    });
  }, []);

  const completedCount = useMemo(
    () => (stats?.byStatus.completed || 0) + (stats?.byStatus.degraded || 0),
    [stats],
  );

  const roleStatus = useMemo(() => {
    const result: Record<string, { status: 'active' | 'degraded' | 'offline'; hint?: string }> = {};
    if (!stats) {
      for (const r of AGENT_ROLES) {
        result[r.code] = { status: 'offline' };
      }
      return result;
    }
    for (const r of AGENT_ROLES) {
      const code = r.code;
      const isOn =
        P1_CODES.has(code) || P2_CODES.has(code) || P3_CODES.has(code);
      if (!isOn) {
        result[code] = { status: 'offline' };
        continue;
      }
      const intent = ROLE_INTENT_MAP[code];
      const hit = intent ? stats.byIntent[intent] || 0 : 0;
      if (code === 'A2') {
        const degradedRatio = stats.total > 0 ? stats.degradedCount / stats.total : 0;
        if (stats.total === 0) result[code] = { status: 'offline' };
        else if (degradedRatio > 0.5 || (llm && !llm.ok))
          result[code] = { status: 'degraded', hint: 'LLM 不可用，模板降级' };
        else result[code] = { status: 'active' };
      } else if (hit > 0) {
        result[code] = { status: 'active' };
      } else {
        result[code] = { status: 'degraded', hint: '暂无命中' };
      }
    }
    return result;
  }, [stats, llm]);

  const statusTag = (code: string) => {
    const s = roleStatus[code]?.status || 'offline';
    const hint = roleStatus[code]?.hint;
    const map: Record<string, { color: string; text: string }> = {
      active: { color: 'success', text: '运行中' },
      degraded: { color: 'warning', text: '降级' },
      offline: { color: 'default', text: '未接入' },
    };
    const cfg = map[s];
    return <Tag color={cfg.color} title={hint}>{cfg.text}</Tag>;
  };

  const statusColumns = [
    { title: '会话号', dataIndex: 'id', width: 80 },
    { title: '事件号', dataIndex: 'event_no', width: 180, render: (v: string) => <Typography.Text code>{v}</Typography.Text> },
    { title: '意图', dataIndex: 'intent', width: 130, render: (v: string) => intentLabel[v] || v || '-' },
    {
      title: '置信度',
      dataIndex: 'intent_confidence',
      width: 100,
      render: (v: number | null) => (v != null ? `${(v * 100).toFixed(0)}%` : '-'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (v: string) => {
        const cfg: Record<string, { color: string; text: string }> = {
          pending: { color: 'default', text: '等待' },
          routing: { color: 'blue', text: '路由中' },
          running: { color: 'processing', text: '执行中' },
          completed: { color: 'success', text: '完成' },
          degraded: { color: 'warning', text: '降级' },
          failed: { color: 'error', text: '失败' },
        };
        const c = cfg[v] || { color: 'default', text: v };
        return <Tag color={c.color}>{c.text}</Tag>;
      },
    },
    { title: '时延(ms)', dataIndex: 'latency_ms', width: 100, render: (v: number | null) => (v != null ? v : '-') },
    { title: '时间', dataIndex: 'create_time', width: 160 },
  ];

  return (
    <PageContainer
      header={{
        title: '智能体总览',
        subTitle: 'AI Agent 模块 · 灰度放量 + 运营指标 + 版本管控',
        extra: (
          <Segmented
            value={windowDays}
            onChange={(v) => setWindowDays(Number(v))}
            options={[
              { label: '近 7 天', value: 7 },
              { label: '近 30 天', value: 30 },
              { label: '近 90 天', value: 90 },
            ]}
          />
        ),
      }}
    >
      <Spin spinning={loading && !stats}>
        {/* ====== 顶部 6 张基础统计卡（P1 保留） ====== */}
        <Row gutter={16} style={{ marginBottom: 16 }}>
          <Col xs={8} sm={4}>
            <Card><Statistic title="总会话数" value={stats?.total ?? 0} suffix="次" /></Card>
          </Col>
          <Col xs={8} sm={4}>
            <Card>
              <Statistic
                title="完成/降级"
                value={completedCount}
                suffix={stats?.total ? `/ ${stats.total}` : ''}
              />
            </Card>
          </Col>
          <Col xs={8} sm={4}>
            <Card>
              <Statistic
                title="降级触发"
                value={stats?.degradedCount ?? 0}
                suffix="次"
                valueStyle={{ color: (stats?.degradedCount || 0) > 0 ? '#fa8c16' : undefined }}
              />
            </Card>
          </Col>
          <Col xs={8} sm={4}>
            <Card>
              <Statistic title="平均时延" value={stats?.avgLatency ?? '-'} suffix={stats?.avgLatency ? 'ms' : ''} />
            </Card>
          </Col>
          <Col xs={8} sm={4}>
            <Card>
              <Statistic
                title="LLM 网关"
                value={llm === null ? '-' : llm.ok ? '正常' : '不可用'}
                valueStyle={{
                  color: llm === null ? undefined : llm.ok ? '#3f8600' : '#cf1322',
                  fontSize: 16,
                }}
              />
            </Card>
          </Col>
          <Col xs={8} sm={4}>
            <Card><Statistic title="实施阶段" value="灰度运营" /></Card>
          </Col>
        </Row>

        {/* ====== P4 运营指标看板 ====== */}
        <Card
          title={
            <SpaceInline>
              <strong>运营指标看板</strong>
              <Tag color={metrics?.insufficient ? 'orange' : 'green'} style={{ marginLeft: 8 }}>
                样本 {metrics?.sampleCount ?? 0} · {metrics?.insufficient ? '不足' : '充足'}
              </Tag>
            </SpaceInline>
          }
          extra={
            metrics ? (
              <Typography.Text type="secondary">
                统计窗口：{metrics.windowDays} 天 · 更新于 {metrics.generatedAt}
              </Typography.Text>
            ) : null
          }
          style={{ marginBottom: 16 }}
        >
          <Spin spinning={metricsLoading}>
            {metrics?.insufficient && (
              <Alert
                type="warning"
                showIcon
                message={`样本量 ${metrics.sampleCount} < 10，指标仅供参考，不用于决策。`}
                style={{ marginBottom: 16 }}
              />
            )}
            <Row gutter={[16, 16]}>
              <MetricCard
                title="调用总量"
                value={metrics?.callCount ?? '-'}
                suffix="次"
                desc="窗口内 Agent 总调用量"
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="平均时延"
                value={metrics?.latencyMs?.avg ?? '-'}
                suffix={metrics?.latencyMs?.avg != null ? 'ms' : ''}
                desc={`P95: ${metrics?.latencyMs?.p95 ?? '-'} ms`}
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="成功率"
                value={percent(metrics?.successRate)}
                desc={`失败率 ${percent(metrics?.failRate)} / 降级率 ${percent(metrics?.degradeRate)}`}
                valueStyle={{ color: metrics && metrics.failRate > 0.05 ? '#cf1322' : '#3f8600' }}
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="证据完整率"
                value={percent(metrics?.evidenceCompleteRate)}
                desc="每条结论是否绑定 evidence_ids"
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="采纳率"
                value={percent(metrics?.adoptedRate)}
                desc="summary 被 ops_event.summary 引用占比"
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="no_answer 率"
                value={percent(metrics?.noAnswerRate)}
                desc="意图需澄清 / need_clarify=1 占比"
                valueStyle={{ color: metrics && metrics.noAnswerRate > 0.1 ? '#fa8c16' : undefined }}
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
              <MetricCard
                title="估算成本"
                value={metrics?.costEstimate?.totalCostYuan ?? '-'}
                suffix="元"
                desc={`tokens ≈ ${metrics?.costEstimate?.totalTokens ?? 0}`}
                insufficient={metrics?.insufficient}
                sampleCount={metrics?.sampleCount ?? 0}
              />
            </Row>

            {/* 意图分布 */}
            {metrics?.byIntent && Object.keys(metrics.byIntent).length > 0 && (
              <div style={{ marginTop: 16 }}>
                <Typography.Text type="secondary">意图分布：</Typography.Text>
                {Object.entries(metrics.byIntent).map(([k, v]) => (
                  <Tag key={k} style={{ marginRight: 6 }}>
                    {intentLabel[k] || k}: {v}
                  </Tag>
                ))}
              </div>
            )}
          </Spin>
        </Card>

        {/* ====== P4 角色矩阵 + 外部依赖 ====== */}
        <Row gutter={16} style={{ marginBottom: 16 }}>
          <Col xs={24} lg={16}>
            <Card title="Agent 角色矩阵">
              <Table
                rowKey="key"
                size="small"
                pagination={false}
                dataSource={AGENT_ROLES}
                columns={[
                  { title: '角色', dataIndex: 'name', width: 160 },
                  { title: '核心职责', dataIndex: 'duty' },
                  { title: '输出产物', dataIndex: 'outputs', width: 220 },
                  {
                    title: '阶段',
                    dataIndex: 'phase',
                    width: 80,
                    render: (v: string) => {
                      const label = phaseLabel[v] || v;
                      return <Tag color={phaseColor[label] ?? 'default'}>{label}</Tag>;
                    },
                  },
                  {
                    title: '状态',
                    width: 100,
                    render: (_v: unknown, r: { code: string }) => statusTag(r.code),
                  },
                ]}
              />
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card title="监控阈值" size="small" style={{ marginBottom: 16 }}>
              <Table
                rowKey="code"
                size="small"
                pagination={false}
                dataSource={thresholds}
                columns={[
                  { title: '阈值', dataIndex: 'name' },
                  { title: '值', dataIndex: 'current', width: 120, render: (v: number, r: SelfMonitorThreshold) => `${v} ${r.unit}` },
                ]}
              />
            </Card>
            <Card title="LLM 网关状态" size="small" style={{ marginBottom: 16 }}>
              {llm === null ? (
                <div style={{ color: 'rgba(0,0,0,0.45)' }}>探测中…</div>
              ) : (
                <Descriptions column={1} size="small">
                  <Descriptions.Item label="状态">
                    <Tag color={llm.ok ? 'success' : 'error'}>{llm.ok ? '可用' : '不可用'}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="模型">{llm.model?.name || '-'}</Descriptions.Item>
                  <Descriptions.Item label="时延">{llm.latencyMs != null ? `${llm.latencyMs}ms` : '-'}</Descriptions.Item>
                </Descriptions>
              )}
            </Card>
            <Card title="外部依赖" size="small">
              <Table
                rowKey="key"
                size="small"
                pagination={false}
                dataSource={EXTERNAL_DEPS}
                columns={[
                  { title: '组件', dataIndex: 'name', width: 170 },
                  { title: '用途', dataIndex: 'note' },
                ]}
              />
            </Card>
          </Col>
        </Row>

        {/* ====== P4 版本台账 + ITSS 映射 ====== */}
        <Row gutter={16} style={{ marginBottom: 16 }}>
          <Col xs={24} lg={16}>
            <Card title="模型与技能台账" size="small">
              <Table
                rowKey="asset_code"
                size="small"
                pagination={{ pageSize: 8 }}
                dataSource={algoAssets}
                locale={{ emptyText: '暂无登记' }}
                columns={[
                  { title: '资产编码', dataIndex: 'asset_code', width: 200 },
                  { title: '名称', dataIndex: 'asset_name', width: 160 },
                  { title: '类型', dataIndex: 'asset_type', width: 80 },
                  { title: '版本', dataIndex: 'version', width: 80 },
                  {
                    title: '生命周期',
                    dataIndex: 'lifecycle_status',
                    width: 110,
                    render: (v: string) => <Tag color={v === 'published' ? 'success' : 'default'}>{v}</Tag>,
                  },
                  { title: '风险', dataIndex: 'risk_level', width: 60, render: (v: number) => v },
                  {
                    title: '门禁',
                    dataIndex: 'gate_passed',
                    width: 70,
                    render: (v: number) => v ? <Tag color="green">PASS</Tag> : <Tag color="red">FAIL</Tag>,
                  },
                  { title: '登记时间', dataIndex: 'create_time', width: 170 },
                ]}
              />
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card title="ITSS 流程映射" size="small">
              <Table
                rowKey="flow"
                size="small"
                pagination={false}
                dataSource={itssMapping}
                locale={{ emptyText: '暂无映射' }}
                columns={[
                  { title: '流程', dataIndex: 'flow', width: 100 },
                  { title: 'Agent 动作', dataIndex: 'agentAction', width: 150 },
                  { title: 'iTop', dataIndex: 'itopAction' },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 90,
                    render: (v: string) => (
                      <Tag color={v === 'connected' ? 'green' : 'orange'}>
                        {v === 'connected' ? '已接入' : '手工'}
                      </Tag>
                    ),
                  },
                ]}
              />
            </Card>
          </Col>
        </Row>

        {/* ====== 最近会话（P1 保留） ====== */}
        <Card title="最近 Agent 会话" style={{ marginBottom: 16 }}>
          <Table
            rowKey="id"
            size="small"
            loading={loading && sessions.length === 0}
            pagination={false}
            dataSource={sessions}
            columns={statusColumns}
            locale={{
              emptyText: <span style={{ color: 'rgba(0,0,0,0.45)' }}>暂无会话记录</span>,
            }}
          />
        </Card>
      </Spin>
    </PageContainer>
  );
}

// ========== P4 运营指标卡小组件 ==========

function SpaceInline({ children }: { children: React.ReactNode }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center' }}>{children}</span>;
}

function MetricCard({
  title,
  value,
  suffix,
  desc,
  valueStyle,
  insufficient,
  sampleCount,
}: {
  title: string;
  value: string | number | null | undefined;
  suffix?: string;
  desc?: string;
  valueStyle?: React.CSSProperties;
  insufficient?: boolean;
  sampleCount: number;
}) {
  // Statistic.value 不接受 null（AntD valueType 为 string | number | ValueType）
  const safeValue = value ?? undefined;
  return (
    <Col xs={12} sm={8} xl={4}>
      <Card size="small" bordered>
        <Statistic
          title={
            <span>
              {title}
              {insufficient && sampleCount < 10 && (
                <Tag color="orange" style={{ marginLeft: 6, fontSize: 10, padding: '0 4px' }}>
                  insufficient
                </Tag>
              )}
            </span>
          }
          value={safeValue}
          suffix={suffix}
          valueStyle={{ ...valueStyle, fontSize: 20 }}
        />
        {desc && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {desc}
          </Typography.Text>
        )}
      </Card>
    </Col>
  );
}
