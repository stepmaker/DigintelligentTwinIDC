import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Form,
  Input,
  Modal,
  Progress,
  Row,
  Select,
  Segmented,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  FileWarning,
  RefreshCw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getAlgoAssets } from '@/services/algo/asset';
import {
  getExplainAudit,
  listExplains,
  submitExplain,
} from '@/services/algo/explains';
import type {
  AlgoAssetSummary,
  AlgoExplainAudit,
  AlgoExplainAuditItem,
  AlgoExplainRow,
} from '@/services/algo/types';

const RISK_COLORS: Record<number, string> = { 1: 'red', 2: 'orange', 3: 'green' };
const RISK_LABELS: Record<number, string> = {
  1: '一级（高）',
  2: '二级（中）',
  3: '三级（低）',
};
const METHOD_LABELS: Record<string, string> = {
  shap: 'SHAP',
  feature_importance: '特征重要性',
  rule_trace: '规则溯源',
  external: '外部平台',
};
const DIRECTION_COLORS: Record<string, string> = { up: 'red', down: 'green', neutral: 'default' };
const DIRECTION_LABELS: Record<string, string> = {
  up: '正向',
  down: '负向',
  neutral: '中性',
};

export default function AlgoExplainPage() {
  useGovernanceIdentity();
  const access = useAccess();
  const canWrite = access.canAlgoWrite;

  // ====== 全局审计 Tab 状态 ======
  const [audit, setAudit] = useState<AlgoExplainAudit | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditFilter, setAuditFilter] = useState<'all' | 'missing' | 'r1'>('all');

  // ====== 单算法详情 Tab 状态 ======
  const [assets, setAssets] = useState<AlgoAssetSummary[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [list, setList] = useState<AlgoExplainRow[]>([]);
  const [riskLevel, setRiskLevel] = useState<number>(0);

  // ====== 提交归因 Modal 状态 ======
  const [createOpen, setCreateOpen] = useState(false);
  const [method, setMethod] = useState<'shap' | 'feature_importance' | 'rule_trace' | 'external'>('shap');
  const [topkInput, setTopkInput] = useState('');
  const [sampleRef, setSampleRef] = useState('');
  /** 来自审计表格的快速提交：可直接锁定 algoCode */
  const [quickSubmitCode, setQuickSubmitCode] = useState<string | null>(null);

  // ====== 初始化：加载资产列表 + 审计数据 ======
  useEffect(() => {
    Promise.all([
      getAlgoAssets({ page: 1, pageSize: 200, includeDemo: 0 }).catch(() => ({ list: [] })),
      getExplainAudit().catch(() => ({ total: 0, withExplain: 0, missing: 0, items: [] })),
    ]).then(([assetsRes, auditRes]) => {
      const assetList = 'list' in assetsRes ? assetsRes.list : [];
      setAssets(assetList);
      setAudit(auditRes);
      // 选默认：优先选有归因数据的 → 其次一级风险 → 再其次列表第一个
      if (!selected) {
        const auditMap = new Map(auditRes.items.map((x) => [x.assetCode, x]));
        const withExplain = assetList.find((a) => auditMap.get(a.algoCode)?.hasExplain);
        const firstHigh = assetList.find((a) => a.riskLevel === 1);
        const first = withExplain || firstHigh || assetList[0];
        if (first) {
          setSelected(first.algoCode);
          setRiskLevel(first.riskLevel);
        }
      }
    });
  }, []);

  async function loadAudit() {
    setAuditLoading(true);
    try {
      const data = await getExplainAudit();
      setAudit(data);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setAuditLoading(false);
    }
  }

  // ====== 单算法详情加载 ======
  useEffect(() => {
    if (!selected && assets.length > 0) {
      const firstHigh = assets.find((a) => a.riskLevel === 1);
      const first = firstHigh || assets[0];
      if (first) {
        setSelected(first.algoCode);
        setRiskLevel(first.riskLevel);
      }
    }
  }, [assets, selected]);

  const loadDetail = useCallback(async (algoCode: string) => {
    if (!algoCode) return;
    setDetailLoading(true);
    try {
      const r = await listExplains(algoCode);
      setList(r.list);
      setRiskLevel(r.riskLevel);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selected) return;
    loadDetail(selected);
  }, [selected, loadDetail]);

  // ====== 提交归因 ======
  async function handleSubmit() {
    const targetCode = quickSubmitCode || selected;
    if (!targetCode) {
      message.warning('请选择算法');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(topkInput);
    } catch {
      message.error('Top-N JSON 解析失败');
      return;
    }
    if (!Array.isArray(parsed)) {
      message.error('Top-N 必须是数组');
      return;
    }
    try {
      await submitExplain(
        {
          algoCode: targetCode,
          method,
          sampleRef: sampleRef || null,
          topk: parsed.map((t) => ({
            feature: String((t as Record<string, unknown>).feature),
            contribution: Number((t as Record<string, unknown>).contribution),
            direction: String((t as Record<string, unknown>).direction),
          })),
        },
        `explain-${targetCode}-${Date.now()}`,
      );
      message.success('归因已提交');
      setCreateOpen(false);
      setTopkInput('');
      setSampleRef('');
      setMethod('shap');
      setQuickSubmitCode(null);
      // 同时刷新两个 Tab 的数据
      loadAudit();
      if (targetCode === selected) loadDetail(targetCode);
    } catch (err) {
      message.error((err as Error).message);
    }
  }

  function openSubmitFor(algoCode?: string) {
    if (algoCode && algoCode !== selected) {
      setQuickSubmitCode(algoCode);
    } else {
      setQuickSubmitCode(null);
    }
    setCreateOpen(true);
  }

  // ====== 派生：过滤后的审计列表 ======
  const filteredAuditItems = useMemo(() => {
    if (!audit) return [];
    switch (auditFilter) {
      case 'missing':
        return audit.items.filter((x) => !x.hasExplain || x.blocker);
      case 'r1':
        return audit.items.filter((x) => x.riskLevel === 1);
      default:
        return audit.items;
    }
  }, [audit, auditFilter]);

  // ====== 渲染 Top-N 条形图（正负双向）======
  function renderTopNBars(topk?: { feature: string; contribution: number; direction: string }[]) {
    if (!topk || topk.length === 0) return <Empty description="无 Top-N 数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
    const maxAbs = Math.max(...topk.map((t) => Math.abs(t.contribution)), 0.0001);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
        {topk.map((t, idx) => {
          const pct = Math.round((Math.abs(t.contribution) / maxAbs) * 100);
          const isUp = t.direction === 'up';
          const isDown = t.direction === 'down';
          const color = isUp ? '#cf1322' : isDown ? '#389e0d' : '#8c8c8c';
          return (
            <div key={`${t.feature}-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Tag color={DIRECTION_COLORS[t.direction]} style={{ width: 64, textAlign: 'center', margin: 0 }}>
                {DIRECTION_LABELS[t.direction]}
              </Tag>
              <Tooltip title={`贡献度 ${t.contribution.toFixed(4)}`}>
                <div style={{ width: 240, flexShrink: 0 }}>
                  <Progress
                    percent={pct}
                    showInfo={false}
                    strokeColor={color}
                    size="small"
                  />
                </div>
              </Tooltip>
              <Typography.Text code style={{ flex: 1, minWidth: 0, ellipsis: true }}>
                {t.feature}
              </Typography.Text>
              <Typography.Text strong style={{ width: 84, textAlign: 'right', color }}>
                {isUp ? '+' : isDown ? '' : ' '}
                {t.contribution.toFixed(4)}
              </Typography.Text>
            </div>
          );
        })}
      </div>
    );
  }

  // ====== Tab 1：全局审计 ======
  const auditTab = (
    <>
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title="算法资产总数"
              value={audit?.total ?? 0}
              suffix="个"
              prefix={<RefreshCw size={16} />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title="已提交归因"
              value={audit?.withExplain ?? 0}
              suffix="个"
              valueStyle={{ color: '#3f8600' }}
              prefix={<CheckCircle2 size={16} />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title={
                <Tooltip title="一级风险且缺失归因的算法 → 门禁阻断">
                  <span style={{ cursor: 'help' }}>门禁阻断数</span>
                </Tooltip>
              }
              value={audit?.missing ?? 0}
              suffix="个"
              valueStyle={{ color: '#cf1322' }}
              prefix={<XCircle size={16} />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small">
            <Statistic
              title="归因覆盖率"
              value={
                audit && audit.total > 0
                  ? Math.round((audit.withExplain / audit.total) * 100)
                  : 0
              }
              suffix="%"
              valueStyle={{
                color:
                  audit && audit.total > 0 && audit.withExplain / audit.total >= 0.8
                    ? '#3f8600'
                    : '#cf1322',
              }}
              prefix={<FileWarning size={16} />}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="归因健康度审计" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 12, marginBottom: 12, alignItems: 'center' }}>
          <Typography.Text strong>筛选：</Typography.Text>
          <Segmented
            value={auditFilter}
            onChange={(v) => setAuditFilter(v as typeof auditFilter)}
            options={[
              { label: '全部', value: 'all' },
              { label: '仅阻断/缺失', value: 'missing' },
              { label: '仅一级风险', value: 'r1' },
            ]}
          />
          <div style={{ flex: 1 }} />
          <Button icon={<RefreshCw size={14} />} onClick={loadAudit} loading={auditLoading}>
            刷新审计
          </Button>
        </div>

        <Table<AlgoExplainAuditItem>
          size="small"
          rowKey="assetCode"
          loading={auditLoading}
          dataSource={filteredAuditItems}
          pagination={{ pageSize: 8 }}
          rowClassName={(r) => (r.blocker ? 'ant-table-row-red' : '')}
          columns={[
            {
              title: '算法资产',
              dataIndex: 'modelName',
              render: (v, r) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text strong>{v}</Typography.Text>
                  <Typography.Text type="secondary" code style={{ fontSize: 12 }}>
                    {r.assetCode} · v{r.version}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: '风险',
              dataIndex: 'riskLevel',
              width: 110,
              render: (v: number) => (
                <Tag color={RISK_COLORS[v]}>{RISK_LABELS[v]}</Tag>
              ),
            },
            {
              title: '归因要求',
              width: 110,
              render: (_, r) => {
                if (!r.requiresExplain)
                  return <Tag color="default">可选</Tag>;
                return <Tag color="red">强制</Tag>;
              },
            },
            {
              title: '归因状态',
              width: 140,
              render: (_, r) => {
                if (r.blocker)
                  return (
                    <Badge
                      status="error"
                      text={
                        <span style={{ color: '#cf1322', fontWeight: 600 }}>
                          缺失（阻断）
                        </span>
                      }
                    />
                  );
                if (r.hasExplain)
                  return <Badge status="success" text="已提交" />;
                return <Badge status="default" text="未提交" />;
              },
            },
            {
              title: '留存剩余',
              width: 120,
              sorter: (a, b) =>
                (a.retentionDaysLeft ?? -1) - (b.retentionDaysLeft ?? -1),
              render: (_, r) => {
                if (!r.hasExplain) return <Typography.Text type="secondary">—</Typography.Text>;
                const left = r.retentionDaysLeft ?? 0;
                const warn = left <= 30;
                return (
                  <Tooltip title="设计文档 5.7：归因留存 180 天">
                    <span>
                      <Clock size={12} style={{ marginInlineEnd: 4, verticalAlign: -2 }} />
                      <Typography.Text strong={warn} type={warn ? 'danger' : undefined}>
                        {left} 天
                      </Typography.Text>
                    </span>
                  </Tooltip>
                );
              },
            },
            {
              title: '方法',
              dataIndex: 'method',
              width: 110,
              render: (v) => (v ? METHOD_LABELS[v] || v : <Typography.Text type="secondary">—</Typography.Text>),
            },
            {
              title: 'Top-N',
              dataIndex: 'topkCount',
              width: 90,
              render: (v: number, r) => (r.hasExplain ? `${v} 项` : <Typography.Text type="secondary">—</Typography.Text>),
            },
            {
              title: '最近归因',
              dataIndex: 'explainTime',
              width: 170,
              render: (v) => v || <Typography.Text type="secondary">—</Typography.Text>,
            },
            {
              title: '操作',
              width: 160,
              fixed: 'right',
              render: (_, r) => (
                <Space size={4}>
                  <Button
                    size="small"
                    type="primary"
                    icon={<Sparkles size={14} />}
                    disabled={!canWrite}
                    onClick={() => {
                      setSelected(r.assetCode);
                      openSubmitFor(r.assetCode);
                    }}
                  >
                    {r.hasExplain ? '更新归因' : '提交归因'}
                  </Button>
                  {r.blocker && (
                    <Tooltip title="门禁阻断：一级风险算法缺失归因将无法提升为全量">
                      <AlertTriangle size={16} color="#cf1322" />
                    </Tooltip>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {audit?.missing && audit.missing > 0 && (
        <Alert
          type="error"
          showIcon
          icon={<AlertTriangle size={16} />}
          message={`有 ${audit.missing} 个一级风险算法缺失归因，门禁将阻断其全量发布`}
          style={{ marginBottom: 16 }}
        />
      )}
    </>
  );

  // ====== Tab 2：单算法详情 ======
  const detailTab = (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Typography.Text strong style={{ whiteSpace: 'nowrap' }}>
            算法：
          </Typography.Text>
          <Select
            value={selected || undefined}
            onChange={(v) => {
              setSelected(v as string);
              setQuickSubmitCode(null);
            }}
            placeholder="请选择算法"
            style={{ flex: 1, minWidth: 320 }}
            showSearch
            optionFilterProp="label"
            options={assets.map((a) => ({
              value: a.algoCode,
              label: `${a.modelName}（${a.algoCode}）`,
              riskLevel: a.riskLevel,
            }))}
            optionRender={(option) => (
              <Space size={8}>
                <span>{option.data.label}</span>
                <Tag
                  color={RISK_COLORS[option.data.riskLevel as number]}
                  style={{ marginInlineStart: 4 }}
                >
                  R{option.data.riskLevel}
                </Tag>
              </Space>
            )}
          />
          {assets.find((a) => a.algoCode === selected) && (
            <Tag color={RISK_COLORS[assets.find((a) => a.algoCode === selected)!.riskLevel]}>
              {RISK_LABELS[assets.find((a) => a.algoCode === selected)!.riskLevel]}
            </Tag>
          )}
        </div>

        {riskLevel === 1 && (
          <Alert
            type="warning"
            showIcon
            icon={<AlertTriangle size={16} />}
            message="一级风险算法 — 未提交归因将无法提升为全量发布"
            description="设计文档 5.7：一级风险算法必须提交 Top-N 特征贡献归因，门禁强制校验（Top-N ≥ 3）"
            style={{ marginTop: 12 }}
          />
        )}
      </Card>

      {list.length === 0 ? (
        <Empty description="该算法暂无归因留存；点击右上角“提交归因”进行创建" />
      ) : (
        <Table<AlgoExplainRow>
          size="small"
          rowKey="id"
          loading={detailLoading}
          dataSource={list}
          pagination={{ pageSize: 5 }}
          expandable={{
            expandedRowRender: (row) => (
              <div style={{ padding: '8px 0', width: '100%' }}>
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {/* 元信息条 */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      版本: <Typography.Text strong>v{row.modelVersion}</Typography.Text>
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      方法: <Typography.Text strong>{METHOD_LABELS[row.method] || row.method}</Typography.Text>
                    </Typography.Text>
                    {row.sampleRef && (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        样本引用: <code>{row.sampleRef}</code>
                      </Typography.Text>
                    )}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      校验码:{' '}
                      <Space size={4}>
                        <Typography.Text code ellipsis style={{ maxWidth: 260 }} copyable>
                          {row.checksum}
                        </Typography.Text>
                        <Button
                          size="small"
                          type="text"
                          icon={<Copy size={14} />}
                          onClick={() => navigator.clipboard.writeText(row.checksum)}
                        />
                      </Space>
                    </Typography.Text>
                  </div>
                  <Divider />
                  <Typography.Text strong>Top-N 特征贡献可视化</Typography.Text>
                  {renderTopNBars(row.topk)}
                </Space>
              </div>
            ),
          }}
          columns={[
            {
              title: '方法',
              dataIndex: 'method',
              width: 140,
              render: (v) => METHOD_LABELS[v] || v,
            },
            {
              title: '样本引用',
              dataIndex: 'sampleRef',
              width: 180,
              render: (v) => v || <Typography.Text type="secondary">—</Typography.Text>,
            },
            {
              title: 'Top-N 规模',
              width: 110,
              render: (_, r) => (
                <Space size={4}>
                  {r.topk?.length >= 3 ? (
                    <CheckCircle2 size={14} color="#3f8600" />
                  ) : (
                    <AlertTriangle size={14} color="#d48806" />
                  )}
                  {r.topk?.length || 0} 项
                </Space>
              ),
            },
            { title: '归因时间', dataIndex: 'explainTime', width: 180 },
            { title: '提交人', dataIndex: 'createBy', width: 120 },
            {
              title: '校验码',
              render: (_, r) => (
                <Space size={4}>
                  <Typography.Text code ellipsis style={{ maxWidth: 200 }}>
                    {r.checksum}
                  </Typography.Text>
                  <Button
                    size="small"
                    type="text"
                    icon={<Copy size={14} />}
                    onClick={() => navigator.clipboard.writeText(r.checksum)}
                  />
                </Space>
              ),
            },
          ]}
        />
      )}
    </>
  );

  return (
    <PageContainer
      header={{ title: '可解释归因', breadcrumb: undefined }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={16} />}
          onClick={() => {
            loadAudit();
            loadDetail(selected);
          }}
        >
          刷新全部
        </Button>,
        <Button
          key="new"
          type="primary"
          icon={<Sparkles size={16} />}
          disabled={!canWrite}
          onClick={() => openSubmitFor()}
        >
          提交归因
        </Button>,
      ]}
    >
      <Tabs
        items={[
          {
            key: 'audit',
            label: (
              <Space size={6}>
                <FileWarning size={14} />
                全局审计
                {audit?.missing && audit.missing > 0 ? (
                  <Badge count={audit.missing} color="#cf1322" />
                ) : null}
              </Space>
            ),
            children: auditTab,
          },
          {
            key: 'detail',
            label: (
              <Space size={6}>
                <Sparkles size={14} />
                单算法详情
              </Space>
            ),
            children: detailTab,
          },
        ]}
      />

      {/* 提交 Modal */}
      <Modal
        open={createOpen}
        onCancel={() => {
          setCreateOpen(false);
          setQuickSubmitCode(null);
        }}
        onOk={handleSubmit}
        title={`提交归因 · ${quickSubmitCode || selected || '(未选择)'}`}
        width={720}
        destroyOnClose
        okButtonProps={{ disabled: !canWrite }}
      >
        {quickSubmitCode && (
          <Alert
            type="info"
            showIcon
            message={`已从审计表锁定算法：${quickSubmitCode}`}
            style={{ marginBottom: 12 }}
          />
        )}
        <Form layout="vertical">
          <Form.Item label="归因方法" required>
            <Segmented
              block
              value={method}
              onChange={(v) => setMethod(v as typeof method)}
              options={[
                { label: 'SHAP', value: 'shap' },
                { label: '特征重要性', value: 'feature_importance' },
                { label: '规则溯源', value: 'rule_trace' },
                { label: '外部平台', value: 'external' },
              ]}
            />
          </Form.Item>
          <Form.Item label="样本引用（可选）" extra="如 dataset_id:sample_key 或线上请求 ID">
            <Input
              value={sampleRef}
              maxLength={128}
              onChange={(e) => setSampleRef(e.target.value)}
              placeholder="留空表示通用归因"
            />
          </Form.Item>
          <Form.Item
            label="Top-N 特征贡献（JSON）"
            required
            extra="数组，每项 {feature, contribution, direction}；按 contribution 绝对值降序排列；一级风险必须 ≥ 3 项"
          >
            <Input.TextArea
              rows={10}
              value={topkInput}
              onChange={(e) => setTopkInput(e.target.value)}
              placeholder={JSON.stringify(
                [
                  { feature: 'cpu_usage', contribution: 0.4521, direction: 'up' },
                  { feature: 'mem_usage', contribution: 0.2208, direction: 'up' },
                  { feature: 'disk_io', contribution: -0.1187, direction: 'down' },
                ],
                null,
                2,
              )}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
