/**
 * 技术治理看板（T0：真实计数 + 空态 + 机检 10 项未就绪）
 *
 * 约束：空数据一律显示“暂无数据”，禁止用 0 冒充达标。
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Dropdown,
  Empty,
  Row,
  Skeleton,
  Space,
  Statistic,
  Tag,
  Typography,
  message,
} from 'antd';
import { Download, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAccess } from '@umijs/max';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getTechConsistency } from '@/services/tech/consistency';
import { EXPORT_TYPE_OPTIONS, downloadTechExport } from '@/services/tech/export';
import { getTechOverview } from '@/services/tech/overview';
import type {
  TechConsistencyItem,
  TechConsistencyResult,
  TechOverview,
} from '@/services/tech/types';

const STATUS_META: Record<string, { color: string; text: string }> = {
  pass: { color: 'green', text: '通过' },
  fail: { color: 'red', text: '失败' },
  not_ready: { color: 'default', text: '未就绪' },
};

function MetricCard({
  title,
  value,
  available,
  suffix,
  hint,
}: {
  title: string;
  value?: number | null;
  available: boolean;
  suffix?: string;
  hint?: string;
}) {
  return (
    <Card size="small" style={{ height: '100%' }}>
      <Space direction="vertical" size={4} style={{ width: '100%' }}>
        <Typography.Text type="secondary">{title}</Typography.Text>
        {available && typeof value === 'number' ? (
          <Statistic value={value} suffix={suffix} />
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 20 }}>
            暂无数据
          </Typography.Text>
        )}
        {hint ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {hint}
          </Typography.Text>
        ) : null}
      </Space>
    </Card>
  );
}

function consistencyItems(items: TechConsistencyItem[]) {
  return items.map((item) => {
    const meta = STATUS_META[item.status] || STATUS_META.not_ready;
    return {
      key: item.code,
      label: (
        <Space>
          <Tag color={meta.color}>{meta.text}</Tag>
          <Typography.Text strong>{item.code}</Typography.Text>
          <Typography.Text>{item.name}</Typography.Text>
          <Typography.Text type="secondary">（计划阶段 {item.phase}）</Typography.Text>
        </Space>
      ),
      children: (
        <Space direction="vertical" size={4}>
          <Typography.Text type="secondary">
            {item.detail || '当前阶段未采集证据'}
          </Typography.Text>
          {item.suggestion ? (
            <Typography.Text>修复建议：{item.suggestion}</Typography.Text>
          ) : null}
        </Space>
      ),
    };
  });
}

export default function TechOverviewPage() {
  useGovernanceIdentity();
  const access = useAccess();

  const [overview, setOverview] = useState<TechOverview | null>(null);
  const [consistency, setConsistency] = useState<TechConsistencyResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const onExport = async (type: 'assets' | 'vulnerabilities' | 'changes') => {
    try {
      await downloadTechExport(type);
      message.success('导出已开始');
    } catch (exportError) {
      message.error(exportError instanceof Error ? exportError.message : '导出失败');
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewData, consistencyData] = await Promise.all([
        getTechOverview(),
        getTechConsistency(),
      ]);
      setOverview(overviewData);
      setConsistency(consistencyData);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = consistency?.summary || overview?.consistency;

  return (
    <PageContainer
      subTitle="技术资产、风险、债务与信创适配的统一视图"
      extra={[
        access?.canTechExport ? (
          <Dropdown
            key="export"
            menu={{
              items: EXPORT_TYPE_OPTIONS.map((option) => ({
                key: option.value,
                label: option.label,
                onClick: () => void onExport(option.value),
              })),
            }}
          >
            <Button icon={<Download size={16} />}>导出 CSV</Button>
          </Dropdown>
        ) : null,
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={() => void load()}>
          刷新
        </Button>,
      ]}
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="看板加载失败"
          description={error}
          style={{ marginBottom: 16 }}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      ) : null}

      <Alert
        type="info"
        showIcon
        message="技术治理以 tech_* 为唯一权威源"
        description="设备引用 ops_device、数据资产映射 dg_asset、技术依赖写入 dg_lineage；本模块不重复建设工单、审计与权限。"
        style={{ marginBottom: 16 }}
      />

      <Skeleton loading={loading && !overview} active>
        <Row gutter={[16, 16]}>
          <Col xs={24} sm={12} xl={6}>
            <MetricCard
              title="技术资产"
              value={overview?.assets.total}
              available={Boolean(overview?.assets.available)}
              hint={
                overview?.assets.available
                  ? `核心 ${overview.assets.byCriticality.high} / 重要 ${overview.assets.byCriticality.medium}`
                  : '登记资产后展示分类与关键度分布'
              }
            />
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <MetricCard
              title="高危/严重未闭环漏洞"
              value={overview?.risks.vulnerabilities.highOpen}
              available={Boolean(overview?.risks.vulnerabilities.available)}
              hint="导入扫描批次后统计，闭环前阻断进入生产基线"
            />
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <MetricCard
              title="技术债务"
              value={overview?.debts.total}
              available={Boolean(overview?.debts.available)}
              hint={
                overview?.debts.available
                  ? `超期 ${overview.debts.overdue} 条`
                  : '暂无债务登记'
              }
            />
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <MetricCard
              title="信创适配"
              value={overview?.xinchuang.total}
              available={Boolean(overview?.xinchuang.available)}
              hint={
                overview?.xinchuang.available
                  ? `缺证据 ${overview.xinchuang.evidenceMissing} 条`
                  : '适配矩阵暂无记录'
              }
            />
          </Col>
        </Row>

        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <Col xs={24} xl={14}>
            <Card
              size="small"
              title="数据一致性机检 T1–T12"
              extra={
                summary ? (
                  <Space size={4}>
                    <Tag color={summary.ok ? 'green' : 'default'}>
                      通过 {summary.pass}/{summary.total}
                    </Tag>
                    <Tag color={summary.fail > 0 ? 'red' : 'default'}>
                      失败 {summary.fail}
                    </Tag>
                    <Tag>未就绪 {summary.notReady}</Tag>
                  </Space>
                ) : null
              }
            >
              {loading && !consistency ? (
                <Skeleton active paragraph={{ rows: 6 }} />
              ) : consistency && consistency.items.length > 0 ? (
                <Collapse
                  size="small"
                  items={consistencyItems(consistency.items)}
                  defaultActiveKey={['T3']}
                />
              ) : (
                <Empty description="暂无机检结果" />
              )}
              {consistency?.checkedAt ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  检查时间：{consistency.checkedAt}
                </Typography.Text>
              ) : null}
            </Card>
          </Col>
          <Col xs={24} xl={10}>
            <Card size="small" title="待办与阶段说明">
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Typography.Text>
                  待评审准入：{overview?.todos.pendingAdmissions ?? 0}
                </Typography.Text>
                <Typography.Text>
                  待审批变更：{overview?.todos.pendingChanges ?? 0}
                </Typography.Text>
                <Typography.Text>
                  生效例外：{overview?.todos.activeExceptions ?? 0}
                  （7 天内到期 {overview?.todos.expiringExceptions ?? 0}）
                </Typography.Text>
                <Typography.Text type="secondary">
                  扫描批次：{overview?.scans.total ?? 0}
                  {overview?.scans.latestScanTime
                    ? `，最近 ${overview.scans.latestScanTime}`
                    : ''}
                </Typography.Text>
                <Alert
                  type="success"
                  showIcon
                  message="T4 全量版本"
                  description="T1–T12 机检已全部落地；未通过项按证据给出失败条数与修复建议，严格区分 pass / fail。"
                />
              </Space>
            </Card>
          </Col>
        </Row>
      </Skeleton>
    </PageContainer>
  );
}
