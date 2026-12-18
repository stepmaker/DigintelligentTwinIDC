import { PageContainer } from '@ant-design/pro-components';
import { Link } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getAlgoAssets } from '@/services/algo/asset';
import {
  getAlgoEvaluateHistory,
  getAlgoEvaluateSummary,
} from '@/services/algo/evaluate';
import type {
  AlgoAssetSummary,
  AlgoDriftRecord,
  AlgoEvaluateHistoryItem,
  AlgoEvaluateSummary,
  AlgoRetrainRecord,
} from '@/services/algo/types';

const WINDOW_OPTIONS = [
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
  { value: 90, label: '近 90 天' },
];

const DRIFT_LABELS: Record<string, string> = {
  ok: '正常',
  watch: '观察',
  drift: '漂移',
  insufficient: '样本不足',
};
const DRIFT_COLORS: Record<string, string> = {
  ok: 'green',
  watch: 'orange',
  drift: 'red',
  insufficient: 'default',
};
const RETRAIN_LABELS: Record<string, string> = {
  pending: '待审批',
  approved: '已审批',
  rejected: '已驳回',
  published: '已发布',
  cancelled: '已取消',
};
const RETRAIN_COLORS: Record<string, string> = {
  pending: 'orange',
  approved: 'blue',
  rejected: 'red',
  published: 'green',
  cancelled: 'default',
};

function formatPercent(value: number | null): string {
  if (value === null || value === undefined) return '样本不足';
  return `${(value * 100).toFixed(2)}%`;
}

function formatLatency(value: number | null): string {
  if (value === null || value === undefined) return '样本不足';
  return `${value.toFixed(0)} ms`;
}

export default function AlgoEvaluatePage() {
  useGovernanceIdentity();
  const [windowDays, setWindowDays] = useState(30);
  const [algoCode, setAlgoCode] = useState<string>();
  const [assets, setAssets] = useState<AlgoAssetSummary[]>([]);
  const [summary, setSummary] = useState<AlgoEvaluateSummary>();
  const [history, setHistory] = useState<AlgoEvaluateHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const pageSize = 10;

  useEffect(() => {
    getAlgoAssets({ page: 1, pageSize: 200, includeDemo: 0 })
      .then((result) => setAssets(result.list))
      .catch(() => setAssets([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryResult, historyResult] = await Promise.all([
        getAlgoEvaluateSummary({ windowDays, algoCode, includeDemo: 0 }),
        getAlgoEvaluateHistory({
          windowDays,
          algoCode,
          includeDemo: 0,
          page,
          pageSize,
        }),
      ]);
      setSummary(summaryResult);
      setHistory(historyResult.list);
      setTotal(historyResult.total);
      setError(undefined);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '评估数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [windowDays, algoCode, page]);

  useEffect(() => {
    load();
  }, [load]);

  const driftSummary = summary?.drift;
  const retrainSummary = summary?.retrain;

  return (
    <PageContainer
      subTitle="评估历史、漂移趋势与再训练状态（数据来源与智慧运维模块同源）"
      extra={
        <Button icon={<RefreshCw size={16} />} onClick={() => load()} loading={loading}>
          刷新
        </Button>
      }
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="评估数据加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => load()}>
              重试
            </Button>
          }
        />
      ) : null}

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap size="middle">
          <Typography.Text strong>统计窗口</Typography.Text>
          <Select
            style={{ width: 140 }}
            value={windowDays}
            options={WINDOW_OPTIONS}
            onChange={(value) => {
              setWindowDays(value);
              setPage(1);
            }}
          />
          <Typography.Text strong>算法</Typography.Text>
          <Select
            style={{ width: 320 }}
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部算法"
            value={algoCode}
            onChange={(value) => {
              setAlgoCode(value);
              setPage(1);
            }}
            options={assets.map((asset) => ({
              value: asset.algoCode,
              label: `${asset.algoCode} · ${asset.modelName} (v${asset.modelVersion})`,
            }))}
          />
          {summary ? (
            <Typography.Text type="secondary">
              口径：{summary.sourceTable} · 截至 {summary.computedAt}
            </Typography.Text>
          ) : null}
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={12} xl={6}>
          <Card size="small">
            <Statistic title="评估次数" value={summary?.totals.evalCount ?? 0} suffix="次" />
            <Typography.Text type="secondary">
              覆盖模型 {summary?.totals.modelCount ?? 0} 个 · 样本{' '}
              {summary?.totals.sampleCount ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={6}>
          <Card size="small">
            <Statistic
              title="最新平均准确率"
              value={formatPercent(summary?.latestMetrics.metrics.accuracy ?? null)}
            />
            <Typography.Text type="secondary">
              召回 {formatPercent(summary?.latestMetrics.metrics.recall ?? null)} · 误报率{' '}
              {formatPercent(summary?.latestMetrics.metrics.falsePositiveRate ?? null)}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={6}>
          <Card size="small">
            <Statistic
              title="漂移告警"
              value={(driftSummary?.drift ?? 0) + (driftSummary?.watch ?? 0)}
              suffix="个"
            />
            <Typography.Text type="secondary">
              漂移 {driftSummary?.drift ?? 0} · 观察 {driftSummary?.watch ?? 0} · 需重跑门禁{' '}
              {driftSummary?.needsGateRerun ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={6}>
          <Card size="small">
            <Statistic title="待再训练" value={retrainSummary?.pending ?? 0} suffix="条" />
            <Typography.Text type="secondary">
              已审批 {retrainSummary?.approved ?? 0} · 已发布{' '}
              {retrainSummary?.published ?? 0}
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="评估历史" style={{ marginTop: 16 }}>
        <Table<AlgoEvaluateHistoryItem>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={history}
          scroll={{ x: 1180 }}
          locale={{ emptyText: <Empty description="暂无评估记录" /> }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: false,
            onChange: (nextPage) => setPage(nextPage),
            showTotal: (count) => `共 ${count} 条评估`,
          }}
          columns={[
            {
              title: '算法',
              dataIndex: 'algoCode',
              width: 200,
              render: (code: string, row) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text strong>{row.modelName}</Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {code} · v{row.modelVersion}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: '准确率',
              dataIndex: 'accuracy',
              width: 100,
              render: (value: number | null) => (
                <Typography.Text type={value === null ? 'secondary' : undefined}>
                  {formatPercent(value)}
                </Typography.Text>
              ),
            },
            {
              title: '召回率',
              dataIndex: 'recall',
              width: 100,
              render: (value: number | null) => formatPercent(value),
            },
            {
              title: '误报率',
              dataIndex: 'falsePositiveRate',
              width: 100,
              render: (value: number | null) =>
                value === null ? '样本不足' : `${(value * 100).toFixed(2)}%`,
            },
            {
              title: '时延',
              dataIndex: 'latencyMs',
              width: 100,
              render: (value: number | null) => formatLatency(value),
            },
            { title: '样本数', dataIndex: 'sampleCount', width: 90 },
            {
              title: '漂移状态',
              width: 160,
              render: (_, row) => {
                if (!row.drift) {
                  return <Typography.Text type="secondary">暂无漂移记录</Typography.Text>;
                }
                return (
                  <Space size={4} wrap>
                    <Tag color={DRIFT_COLORS[row.drift.status] || 'default'}>
                      {DRIFT_LABELS[row.drift.status] || row.drift.status}
                    </Tag>
                    {row.drift.needsGateRerun ? (
                      <Tag color="volcano" icon={<ShieldAlert size={12} />}>
                        需重跑门禁
                      </Tag>
                    ) : null}
                  </Space>
                );
              },
            },
            { title: '评估人', dataIndex: 'evaluatedBy', width: 110 },
            { title: '评估时间', dataIndex: 'createTime', width: 170 },
            {
              title: '操作',
              width: 220,
              fixed: 'right',
              render: (_, row) => (
                <Space size={4} wrap>
                  <Link to={row.links.opsModel}>模型详情</Link>
                  <Link to={row.links.opsAdaptive}>查看漂移</Link>
                  {row.drift?.needsGateRerun ? (
                    <Link to={row.links.gate}>重跑门禁</Link>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={14}>
          <Card
            size="small"
            title={
              <Space>
                漂移趋势
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  数据源 ops_model_drift
                </Typography.Text>
              </Space>
            }
          >
            <Table<AlgoDriftRecord>
              size="small"
              rowKey="id"
              loading={loading}
              dataSource={summary?.driftList ?? []}
              pagination={false}
              scroll={{ x: 720 }}
              locale={{ emptyText: <Empty description="暂无漂移记录；请在智慧运维执行漂移扫描" /> }}
              columns={[
                {
                  title: '算法版本',
                  width: 190,
                  render: (_, row) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text>{row.modelCode}</Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        v{row.modelVersion} · {row.sceneCode}
                      </Typography.Text>
                    </Space>
                  ),
                },
                {
                  title: '漂移分数',
                  dataIndex: 'driftScore',
                  width: 110,
                  render: (value: number | null) =>
                    value === null ? '样本不足' : value.toFixed(4),
                },
                {
                  title: '阈值',
                  dataIndex: 'threshold',
                  width: 90,
                  render: (value: number | null) => (value === null ? '—' : value.toFixed(4)),
                },
                {
                  title: '状态',
                  width: 200,
                  render: (_, row) => (
                    <Space size={4} wrap>
                      <Tag color={DRIFT_COLORS[row.status] || 'default'}>
                        {DRIFT_LABELS[row.status] || row.status}
                      </Tag>
                      {row.needsGateRerun ? (
                        <Link to={`/algorithm/gate?algoCode=${encodeURIComponent(row.modelCode)}`}>
                          重跑门禁
                        </Link>
                      ) : null}
                    </Space>
                  ),
                },
                { title: '计算时间', dataIndex: 'computedAt', width: 170 },
                {
                  title: '',
                  width: 100,
                  render: (_, row) => (
                    <Link to={`/ops/adaptive?modelCode=${encodeURIComponent(row.modelCode)}`}>
                      <Space size={2}>
                        运维详情
                        <ExternalLink size={12} />
                      </Space>
                    </Link>
                  ),
                },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card size="small" title="再训练状态">
            <Table<AlgoRetrainRecord>
              size="small"
              rowKey="id"
              loading={loading}
              dataSource={summary?.retrainList ?? []}
              pagination={false}
              scroll={{ x: 480 }}
              locale={{ emptyText: <Empty description="暂无再训练申请" /> }}
              columns={[
                { title: '申请编号', dataIndex: 'requestNo', width: 150 },
                { title: '算法', dataIndex: 'modelCode', width: 120 },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 100,
                  render: (status: string) => (
                    <Tag color={RETRAIN_COLORS[status] || 'default'}>
                      {RETRAIN_LABELS[status] || status}
                    </Tag>
                  ),
                },
                {
                  title: '触发',
                  dataIndex: 'triggerType',
                  width: 90,
                  render: (value: string) =>
                    value === 'drift' ? '漂移' : value === 'schedule' ? '定时' : '人工',
                },
                { title: '发起时间', dataIndex: 'createTime', width: 170 },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </PageContainer>
  );
}
