import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getAlgoConsistency, getAlgoOverview } from '@/services/algo/overview';
import type {
  AlgoConsistencyItem,
  AlgoConsistencyStatus,
  AlgoOverview,
} from '@/services/algo/types';

const POLL_INTERVAL_MS = 30_000;

const RISK_LABELS: Record<string, string> = {
  high: '一级（高）',
  medium: '二级（中）',
  low: '三级（低）',
};
const RISK_COLORS: Record<string, string> = {
  high: '#cf1322',
  medium: '#d46b08',
  low: '#237804',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  draft: '草稿',
  developing: '开发中',
  gated: '已过门禁',
  approved: '已审批',
  published: '已发布',
  deprecated: '已弃用',
  retired: '已下线',
};
const EXEC_MODE_LABELS: Record<string, string> = {
  simulate: '仿真推演',
  assist: '辅助建议',
  shadow: '影子',
  auto: '自动决策',
};
const CONSISTENCY_LABELS: Record<AlgoConsistencyStatus, string> = {
  pass: '通过',
  fail: '未通过',
  not_ready: '尚未启用',
};
const CONSISTENCY_COLORS: Record<AlgoConsistencyStatus, string> = {
  pass: 'green',
  fail: 'red',
  not_ready: 'default',
};

function describeUnknown(dict: Record<string, string>, key: string): string {
  // 未知枚举原样回退，不阻断展示
  return dict[key] ?? key;
}

function formatPercent(value: number | null): string {
  if (value === null || value === undefined) return '样本不足';
  return `${(value * 100).toFixed(1)}%`;
}

const AlgorithmOverviewPage: React.FC = () => {
  useGovernanceIdentity();
  const [overview, setOverview] = useState<AlgoOverview>();
  const [items, setItems] = useState<AlgoConsistencyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [updatedAt, setUpdatedAt] = useState<string>();

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, consistency] = await Promise.all([
        getAlgoOverview(),
        getAlgoConsistency(),
      ]);
      setOverview(data);
      setItems(consistency.items);
      setUpdatedAt(new Date().toLocaleString('zh-CN', { hour12: false }));
      setError(undefined);
    } catch (requestError) {
      const message =
        requestError instanceof Error ? requestError.message : '治理总览加载失败';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      if (!document.hidden) load(true);
    }, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (!document.hidden) load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const total = overview?.assets.total ?? 0;
  const consistencySummary = overview?.consistency;

  return (
    <PageContainer
      subTitle="资产、准入、发布、漂移与一致性的统一视图"
      extra={
        <Space>
          {overview?.cached ? <Tag color="blue">缓存</Tag> : null}
          <Typography.Text type="secondary">
            {updatedAt ? `更新于 ${updatedAt}` : '尚未加载'}
          </Typography.Text>
          <Button size="small" onClick={() => load()} loading={loading}>
            刷新
          </Button>
        </Space>
      }
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="治理总览加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => load()}>
              重试
            </Button>
          }
        />
      ) : null}

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="数据口径说明"
        description="本页全部指标来自真实表统计：算法资产取治理扩展台账，门禁与漂移取智慧运维模型评估结果，放量比例以智慧运维灰度规则为唯一来源。样本不足时显示“样本不足”，不以 0 或默认值替代。"
      />

      <Row gutter={[16, 16]}>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic title="算法资产" value={total} suffix="个" />
            <Typography.Text type="secondary">
              已发布 {overview?.assets.byLifecycle.published ?? 0} 个 · 已下线{' '}
              {overview?.assets.byLifecycle.retired ?? 0} 个
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic
              title="待准入审批"
              value={overview?.approvals.pending ?? 0}
              suffix="条"
            />
            <Typography.Text type="secondary">
              双人复核，一级风险需关联变更单
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic
              title="门禁通过率"
              value={formatPercent(overview?.gates.passRate ?? null)}
            />
            <Typography.Text type="secondary">
              近 {overview?.windowDays ?? 30} 天：通过 {overview?.gates.pass ?? 0} ·
              阻断 {overview?.gates.blocked ?? 0} · 样本不足{' '}
              {overview?.gates.insufficient ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic
              title="漂移告警"
              value={(overview?.drift.drift ?? 0) + (overview?.drift.watch ?? 0)}
              suffix="个"
            />
            <Typography.Text type="secondary">
              漂移 {overview?.drift.drift ?? 0} · 观察 {overview?.drift.watch ?? 0} ·
              样本不足 {overview?.drift.insufficient ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic title="在营版本" value={overview?.releases.active ?? 0} suffix="个" />
            <Typography.Text type="secondary">
              影子 {overview?.releases.shadow ?? 0} · 灰度 {overview?.releases.canary ?? 0}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={12} xl={8}>
          <Card size="small">
            <Statistic
              title="一致性机检"
              value={`${consistencySummary?.pass ?? 0}/${consistencySummary?.total ?? 10}`}
            />
            <Typography.Text type="secondary">
              未通过 {consistencySummary?.fail ?? 0} · 尚未启用{' '}
              {consistencySummary?.notReady ?? 10}
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card size="small" title="风险等级分布">
            {total === 0 ? (
              <Empty description="暂无算法资产，完成存量回填后展示" />
            ) : (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {(['high', 'medium', 'low'] as const).map((level) => {
                  const value = overview?.assets.byRisk[level] ?? 0;
                  return (
                    <div key={level}>
                      <Space>
                        <Tag color={RISK_COLORS[level]}>{RISK_LABELS[level]}</Tag>
                        <Typography.Text>{value} 个</Typography.Text>
                      </Space>
                    </div>
                  );
                })}
              </Space>
            )}
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="生命周期与执行模式">
            {total === 0 ? (
              <Empty description="暂无算法资产" />
            ) : (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <div>
                  <Typography.Text type="secondary">生命周期</Typography.Text>
                  <div style={{ marginTop: 6 }}>
                    <Space wrap size={[8, 8]}>
                      {Object.entries(overview?.assets.byLifecycle ?? {}).map(
                        ([key, value]) => (
                          <Tag key={key}>
                            {describeUnknown(LIFECYCLE_LABELS, key)} {value}
                          </Tag>
                        ),
                      )}
                    </Space>
                  </div>
                </div>
                <div>
                  <Typography.Text type="secondary">执行模式</Typography.Text>
                  <div style={{ marginTop: 6 }}>
                    <Space wrap size={[8, 8]}>
                      {Object.entries(overview?.assets.byExecMode ?? {}).map(
                        ([key, value]) => (
                          <Tag key={key} color={key === 'auto' ? 'red' : 'blue'}>
                            {describeUnknown(EXEC_MODE_LABELS, key)} {value}
                          </Tag>
                        ),
                      )}
                    </Space>
                  </div>
                </div>
              </Space>
            )}
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={
          <Space>
            一致性机检（通过 {consistencySummary?.pass ?? 0}/{consistencySummary?.total ?? 10}）
            <Tooltip title="C1–C10 逐项校验，可展开查看证据与修复建议；未实现项显示“尚未启用”，不视为通过">
              <Tag color={consistencySummary?.ok ? 'green' : 'orange'}>
                {consistencySummary?.ok ? '全部通过' : '存在待办'}
              </Tag>
            </Tooltip>
          </Space>
        }
        style={{ marginTop: 16 }}
      >
        <Table<AlgoConsistencyItem>
          size="small"
          rowKey="code"
          loading={loading && items.length === 0}
          dataSource={items}
          pagination={false}
          scroll={{ x: 760 }}
          rowClassName={(record) => (record.status === 'fail' ? 'algo-consistency-row-fail' : '')}
          onRow={(record) =>
            record.status === 'fail' ? { style: { background: '#fff1f0' } } : {}
          }
          expandable={{
            expandedRowRender: (record) => (
              <Space direction="vertical" size={4} style={{ paddingLeft: 8 }}>
                <Typography.Text>
                  证据：{record.detail || '未发现异常'}
                  {record.evidence ? `（${JSON.stringify(record.evidence)}）` : ''}
                </Typography.Text>
                {record.suggestion ? (
                  <Typography.Text type="warning">
                    修复建议：{record.suggestion}
                  </Typography.Text>
                ) : null}
              </Space>
            ),
          }}
          columns={[
            { title: '编号', dataIndex: 'code', width: 80 },
            { title: '检查项', dataIndex: 'name', width: 300 },
            { title: '计划阶段', dataIndex: 'phase', width: 100 },
            {
              title: '结果',
              dataIndex: 'status',
              width: 110,
              render: (status: AlgoConsistencyStatus) => (
                <Tag color={CONSISTENCY_COLORS[status]}>
                  {CONSISTENCY_LABELS[status]}
                </Tag>
              ),
            },
            {
              title: '说明',
              dataIndex: 'detail',
              render: (detail: string | null) =>
                detail || <Typography.Text type="secondary">—</Typography.Text>,
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
};

export default AlgorithmOverviewPage;
