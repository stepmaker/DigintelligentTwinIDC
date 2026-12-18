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
  Radio,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowUp,
  ArrowDown,
  CloudUpload,
  Eye,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createRelease,
  getCatalog,
  getRelease,
  listReleases,
  promoteRelease,
  rollbackRelease,
  submitShadowCompare,
} from '@/services/algo/releases';
import { getAlgoAssets } from '@/services/algo/asset';
import { getExplainLatest } from '@/services/algo/explains';
import type {
  AlgoCatalogRow,
  AlgoPaged,
  AlgoReleaseChannel,
  AlgoReleaseDetail,
  AlgoReleaseRow,
  AlgoShadowCompareRow,
} from '@/services/algo/types';

const CHANNEL_LABELS: Record<AlgoReleaseChannel, string> = {
  shadow: '影子运行中',
  canary: '灰度放量',
  active: '全量上线',
  rolled_back: '已回滚',
  retired: '已归档',
};
const CHANNEL_COLORS: Record<AlgoReleaseChannel, string> = {
  shadow: 'geekblue',
  canary: 'orange',
  active: 'green',
  rolled_back: 'volcano',
  retired: 'default',
};
const SHADOW_STATUS_LABELS: Record<string, string> = {
  ok: '一致',
  watch: '观察',
  drift: '漂移',
  insufficient: '样本不足',
};
const SHADOW_STATUS_COLORS: Record<string, string> = {
  ok: 'green',
  watch: 'gold',
  drift: 'red',
  insufficient: 'default',
};

interface ChannelBucket {
  channel: AlgoReleaseChannel;
  label: string;
  color: string;
  items: AlgoReleaseRow[];
}

function bucketChannels(list: AlgoReleaseRow[]): ChannelBucket[] {
  const order: AlgoReleaseChannel[] = ['shadow', 'canary', 'active', 'rolled_back', 'retired'];
  const map = new Map<AlgoReleaseChannel, AlgoReleaseRow[]>();
  order.forEach((c) => map.set(c, []));
  list.forEach((r) => {
    const bucket = map.get(r.channel);
    if (bucket) bucket.push(r);
  });
  return order.map((c) => ({
    channel: c,
    label: CHANNEL_LABELS[c],
    color: CHANNEL_COLORS[c],
    items: map.get(c) || [],
  }));
}

export default function AlgoReleasePage() {
  const access = useAccess();
  useGovernanceIdentity();
  const canWrite = access.canAlgoWrite;
  const canExecute = access.canAlgoExecute;

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AlgoReleaseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [channelFilter, setChannelFilter] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<AlgoReleaseDetail | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm();
  const [assets, setAssets] = useState<Array<{ algoCode: string; modelName: string; lifecycleStatus: string; riskLevel: number }>>([]);

  const [promoteTarget, setPromoteTarget] = useState<AlgoReleaseRow | null>(null);
  const [promoteChannel, setPromoteChannel] = useState<'canary' | 'active'>('canary');
  const [promoteApprovalId, setPromoteApprovalId] = useState<number | null>(null);

  const [rollbackTarget, setRollbackTarget] = useState<AlgoReleaseRow | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalog, setCatalog] = useState<AlgoCatalogRow[]>([]);
  const [catalogCached, setCatalogCached] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result: AlgoPaged<AlgoReleaseRow> = await listReleases({
        page,
        pageSize,
        keyword: keyword || undefined,
        channel: channelFilter,
      });
      setData(result.list);
      setTotal(result.total);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, keyword, channelFilter]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (createOpen && assets.length === 0) {
      getAlgoAssets({ page: 1, pageSize: 200, includeDemo: 0 }).then((r) => {
        setAssets(r.list.filter((a) => ['approved', 'published'].includes(a.lifecycleStatus)));
      });
    }
  }, [createOpen]);

  const buckets = useMemo(() => bucketChannels(data), [data]);

  async function handleCreate(values: { algoCode: string }) {
    try {
      await createRelease({ algoCode: values.algoCode });
      message.success('影子发布已创建');
      setCreateOpen(false);
      refresh();
    } catch (err) {
      message.error((err as Error).message);
    }
  }

  async function openDetail(row: AlgoReleaseRow) {
    const d = await getRelease(row.id);
    setDetail(d);
    setDetailOpen(true);
  }

  async function handlePromote() {
    if (!promoteTarget) return;
    try {
      await promoteRelease(promoteTarget.id, {
        channel: promoteChannel,
        approvalId: promoteApprovalId || undefined,
      }, `promote-${promoteTarget.id}-${promoteChannel}-${Date.now()}`);
      message.success(`已提升为 ${CHANNEL_LABELS[promoteChannel]}`);
      setPromoteTarget(null);
      refresh();
    } catch (err) {
      message.error((err as Error).message);
    }
  }

  async function handleRollback() {
    if (!rollbackTarget) return;
    if (!rollbackReason.trim()) {
      message.warning('请填写回滚原因');
      return;
    }
    try {
      await rollbackRelease(rollbackTarget.id, { reason: rollbackReason.trim() }, `rollback-${rollbackTarget.id}-${Date.now()}`);
      message.success('已回滚');
      setRollbackTarget(null);
      setRollbackReason('');
      refresh();
    } catch (err) {
      message.error((err as Error).message);
    }
  }

  async function openCatalog() {
    const result = await getCatalog(0);
    setCatalog(result.list);
    setCatalogCached(result.cached);
    setCatalogOpen(true);
  }

  const channelToolbar = (channel: AlgoReleaseChannel, count: number) => (
    <Space>
      <Tag color={CHANNEL_COLORS[channel]}>{CHANNEL_LABELS[channel]}</Tag>
      <Typography.Text type="secondary">{count} 条</Typography.Text>
      <Button
        size="small"
        type={channelFilter === channel ? 'primary' : 'default'}
        onClick={() => setChannelFilter(channelFilter === channel ? undefined : channel)}
      >
        筛选
      </Button>
    </Space>
  );

  const shadowColumns = [
    { title: '时间窗', key: 'window', render: (_: unknown, r: AlgoShadowCompareRow) => `${r.windowStart} ~ ${r.windowEnd}` },
    { title: '生产', dataIndex: 'prodCount', width: 80 },
    { title: '影子', dataIndex: 'shadowCount', width: 80 },
    { title: '差异', dataIndex: 'diffCount', width: 80 },
    {
      title: '差异率',
      width: 100,
      render: (_: unknown, r: AlgoShadowCompareRow) => r.diffRate === null ? '-' : `${(r.diffRate * 100).toFixed(2)}%`,
    },
    {
      title: '状态',
      width: 100,
      render: (_: unknown, r: AlgoShadowCompareRow) => (
        <Space size={4}>
          <Tag color={SHADOW_STATUS_COLORS[r.status]}>{SHADOW_STATUS_LABELS[r.status]}</Tag>
          {r.decisionImpact && <Tag color="red">decision_impact</Tag>}
        </Space>
      ),
    },
    { title: '上报人', dataIndex: 'reportedBy', width: 100 },
    { title: '上报时间', dataIndex: 'createTime', width: 180 },
  ];

  return (
    <PageContainer
      header={{ title: '发布与灰度', breadcrumb: undefined }}
      extra={[
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={refresh} loading={loading}>
          刷新
        </Button>,
        <Button key="catalog" icon={<Eye size={16} />} onClick={openCatalog}>
          能力目录
        </Button>,
        <Button
          key="create"
          type="primary"
          disabled={!canWrite}
          icon={<CloudUpload size={16} />}
          onClick={() => setCreateOpen(true)}
        >
          发起影子发布
        </Button>,
      ]}
    >
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Input.Search
            placeholder="按发布号 / 算法编码 / 模型名称搜索"
            allowClear
            style={{ width: 320 }}
            onSearch={(v) => { setKeyword(v); setPage(1); }}
          />
          <Segmented
            value={channelFilter || 'all'}
            onChange={(v) => { setChannelFilter(v === 'all' ? undefined : (v as AlgoReleaseChannel)); setPage(1); }}
            options={[
              { label: '全部', value: 'all' },
              { label: '影子', value: 'shadow' },
              { label: '灰度', value: 'canary' },
              { label: '全量', value: 'active' },
              { label: '已回滚', value: 'rolled_back' },
            ]}
          />
          <Typography.Text type="secondary">共 {total} 条发布轨迹</Typography.Text>
        </Space>
      </Card>

      <Card size="small" title={<Space><GitBranch size={16} />通道看板</Space>} className="mb-16">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
          {buckets.map((b) => (
            <Card
              key={b.channel}
              size="small"
              title={channelToolbar(b.channel, b.items.length)}
              style={{ borderLeft: `4px solid ${b.color}` }}
              bodyStyle={{ padding: 12 }}
            >
              {b.items.length === 0 ? (
                <Typography.Text type="secondary">暂无</Typography.Text>
              ) : (
                b.items.map((row) => (
                  <Card
                    key={row.id}
                    size="small"
                    style={{ marginBottom: 8, cursor: 'pointer' }}
                    onClick={() => openDetail(row)}
                  >
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      <Space>
                        <Typography.Text strong>{row.releaseNo}</Typography.Text>
                        <Tag>{row.algoCode}</Tag>
                        {row.channel === 'active' && row.endedAt === null && (
                          <Tag color="green">● 在线</Tag>
                        )}
                      </Space>
                      <Typography.Text type="secondary" ellipsis>
                        {row.modelName} · v{row.modelVersion}
                      </Typography.Text>
                      <Space size={8}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {row.startedAt} 开始
                        </Typography.Text>
                        {row.grayRatio !== null && row.grayRatio < 1 && row.channel !== 'shadow' && (
                          <Tag color="orange" style={{ marginInlineStart: 8 }}>
                            放量 {(row.grayRatio * 100).toFixed(0)}%
                          </Tag>
                        )}
                        {row.approvalNo && (
                          <Tag color="purple">审批 {row.approvalNo}</Tag>
                        )}
                      </Space>
                      {['shadow', 'canary'].includes(row.channel) && row.endedAt === null && canWrite && (
                        <Space style={{ marginTop: 4 }}>
                          <Tooltip title="提升为灰度（需审批）">
                            <Button
                              size="small"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (row.channel === 'shadow') {
                                  setPromoteTarget(row);
                                  setPromoteChannel('canary');
                                } else {
                                  setPromoteTarget(row);
                                  setPromoteChannel('active');
                                }
                              }}
                              icon={<ArrowUp size={14} />}
                            >
                              {row.channel === 'shadow' ? '→ 灰度' : '→ 全量'}
                            </Button>
                          </Tooltip>
                          <Button
                            size="small"
                            danger
                            onClick={(e) => { e.stopPropagation(); setRollbackTarget(row); }}
                            icon={<RotateCcw size={14} />}
                          >
                            回滚
                          </Button>
                        </Space>
                      )}
                      {row.channel === 'active' && row.endedAt === null && canWrite && (
                        <Space style={{ marginTop: 4 }}>
                          <Button
                            size="small"
                            danger
                            onClick={(e) => { e.stopPropagation(); setRollbackTarget(row); }}
                            icon={<RotateCcw size={14} />}
                          >
                            回滚
                          </Button>
                        </Space>
                      )}
                    </Space>
                  </Card>
                ))
              )}
            </Card>
          ))}
        </div>
      </Card>

      {/* 发起影子发布 Modal */}
      <Modal
        open={createOpen}
        onCancel={() => { setCreateOpen(false); createForm.resetFields(); }}
        onOk={() => {
          createForm.validateFields().then(handleCreate);
        }}
        title="发起影子发布"
        destroyOnClose
      >
        <Form form={createForm} layout="vertical">
          <Form.Item name="algoCode" label="算法" rules={[{ required: true, message: '选择一个已审批的算法' }]}>
            <Select
              showSearch
              placeholder="选择要发起影子发布的算法"
              style={{ width: '100%' }}
              filterOption={(input, option) =>
                `${option?.label}`.toLowerCase().includes(input.toLowerCase())
              }
              options={assets.map((a) => ({
                value: a.algoCode,
                label: (
                  <Space>
                    <span>{a.modelName}</span>
                    <Tag color={a.lifecycleStatus === 'published' ? 'green' : 'gold'}>
                      {a.lifecycleStatus}
                    </Tag>
                    <Tag color={a.riskLevel === 1 ? 'red' : a.riskLevel === 2 ? 'orange' : 'default'}>
                      R{a.riskLevel}
                    </Tag>
                  </Space>
                ),
              }))}
            />
          </Form.Item>
          <Alert
            type="info"
            showIcon
            message="影子发布可无审批；后续提升灰度 / 全量必须提供 approved 且未过期的审批"
          />
        </Form>
      </Modal>

      {/* 提升 Modal */}
      <Modal
        open={!!promoteTarget}
        onCancel={() => setPromoteTarget(null)}
        title={`提升发布 ${promoteTarget?.releaseNo || ''}`}
        width={560}
        destroyOnClose
        onOk={handlePromote}
        okButtonProps={{ disabled: !canWrite }}
      >
        {promoteTarget && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions column={2} bordered size="small">
              <Descriptions.Item label="当前通道">{CHANNEL_LABELS[promoteTarget.channel as AlgoReleaseChannel]}</Descriptions.Item>
              <Descriptions.Item label="目标通道">
                <Tag color={CHANNEL_COLORS[promoteChannel]}>{CHANNEL_LABELS[promoteChannel]}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="算法">{promoteTarget.algoCode}</Descriptions.Item>
              <Descriptions.Item label="模型版本">v{promoteTarget.modelVersion}</Descriptions.Item>
              <Descriptions.Item label="风险等级">R{promoteTarget.riskLevel ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="审批">{promoteTarget.approvalNo || '未关联'}</Descriptions.Item>
            </Descriptions>
            <Form.Item label="审批 ID" required>
              <InputNumber
                placeholder="输入 approved 且未过期的 approvalId"
                style={{ width: '100%' }}
                min={1}
                onChange={(v) => setPromoteApprovalId(v as number)}
              />
            </Form.Item>
            <Alert
              type={promoteChannel === 'active' ? 'warning' : 'info'}
              showIcon
              message={
                promoteChannel === 'active'
                  ? '提升为全量前，系统会检查：① 影子对比无 drift / decision_impact ② 一级风险算法存在可解释归因 ③ 审批未过期'
                  : '提升为灰度前，系统会检查：审批 approved 且未过期'
              }
            />
          </Space>
        )}
      </Modal>

      {/* 回滚 Modal */}
      <Modal
        open={!!rollbackTarget}
        onCancel={() => { setRollbackTarget(null); setRollbackReason(''); }}
        title={`回滚发布 ${rollbackTarget?.releaseNo || ''}`}
        destroyOnClose
        onOk={handleRollback}
        okButtonProps={{ disabled: !canWrite }}
      >
        {rollbackTarget && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="error"
              showIcon
              icon={<ShieldAlert size={16} />}
              message={`回滚会将通道置为 rolled_back，若当前为 active，算法生命周期将从 published 退回到 approved`}
            />
            <Input.TextArea
              rows={3}
              maxLength={512}
              showCount
              placeholder="必填：回滚原因（512 字符内）"
              value={rollbackReason}
              onChange={(e) => setRollbackReason(e.target.value)}
            />
          </Space>
        )}
      </Modal>

      {/* 发布明细 Drawer */}
      <Drawer
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail?.releaseNo ? `发布明细 · ${detail.releaseNo}` : '发布明细'}
        width={720}
        destroyOnClose
      >
        {detail && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions column={2} bordered size="small">
              <Descriptions.Item label="通道">
                <Tag color={CHANNEL_COLORS[detail.channel as AlgoReleaseChannel]}>{CHANNEL_LABELS[detail.channel as AlgoReleaseChannel]}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="算法">{detail.algoCode}</Descriptions.Item>
              <Descriptions.Item label="模型">{detail.modelName}</Descriptions.Item>
              <Descriptions.Item label="版本">v{detail.modelVersion}</Descriptions.Item>
              <Descriptions.Item label="场景">{detail.sceneCode}</Descriptions.Item>
              <Descriptions.Item label="风险">R{detail.riskLevel ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="放量比例">
                {detail.grayRatio === null ? '-' : `${(detail.grayRatio * 100).toFixed(0)}%`}
                {detail.grayMode && <Tag style={{ marginInlineStart: 8 }}>{detail.grayMode}</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="审批">
                {detail.approvalNo
                  ? <Tag color="purple">{detail.approvalNo}</Tag>
                  : <Typography.Text type="secondary">未关联</Typography.Text>}
              </Descriptions.Item>
              <Descriptions.Item label="开始">{detail.startedAt}</Descriptions.Item>
              <Descriptions.Item label="结束">{detail.endedAt || '进行中'}</Descriptions.Item>
              <Descriptions.Item label="发起人" span={2}>{detail.operatorName}</Descriptions.Item>
              {detail.reason && <Descriptions.Item label="原因" span={2}>{detail.reason}</Descriptions.Item>}
            </Descriptions>

            <Card size="small" title={<Space><Eye size={16} />影子对比趋势</Space>}>
              {detail.shadowCompares?.length === 0 ? (
                <Typography.Text type="secondary">暂无影子对比数据（由算法影子运行模块上报）</Typography.Text>
              ) : (
                <Table<AlgoShadowCompareRow>
                  size="small"
                  rowKey="id"
                  pagination={false}
                  columns={shadowColumns}
                  dataSource={detail.shadowCompares || []}
                />
              )}
            </Card>
          </Space>
        )}
      </Drawer>

      {/* 能力目录 Drawer（只读预览） */}
      <Drawer
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        title={<Space><Eye size={16} />能力目录预览（只读）</Space>}
        width={960}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type={catalogCached ? 'success' : 'info'}
            showIcon
            message={catalogCached ? '命中 15 秒缓存' : '实时查询'}
            description="仅显示 published 且审批 approved 未过期的算法。仅供联调，页面不可改数据。"
          />
          <Table<AlgoCatalogRow>
            size="small"
            rowKey="algoCode"
            dataSource={catalog}
            pagination={{ pageSize: 10 }}
            columns={[
              { title: '算法编码', dataIndex: 'algoCode', width: 140 },
              { title: '模型名称', dataIndex: 'modelName', width: 160 },
              { title: '版本', dataIndex: 'modelVersion', width: 90 },
              { title: '风险', width: 80, render: (_, r) => <Tag color={r.riskLevel === 1 ? 'red' : r.riskLevel === 2 ? 'orange' : 'default'}>R{r.riskLevel}</Tag> },
              { title: '执行模式', dataIndex: 'execMode', width: 100 },
              { title: '场景', dataIndex: 'sceneCode', width: 120 },
              {
                title: '调用地址',
                render: (_, r) => (
                  <Space>
                    <Typography.Text copyable code style={{ fontSize: 12 }}>{r.callUrl}</Typography.Text>
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      </Drawer>
    </PageContainer>
  );
}

/* ==========================================================
 * 影子对比上报（供算法影子运行模块在测试时调用；
 *                正式环境会由调用方系统直接 POST /shadow/compare）
 * ========================================================== */
export function AlgoShadowReportInline({ releaseId }: { releaseId: number }) {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  return (
    <Card size="small" title="影子对比上报（测试用）" className="mb-16">
      <Form
        form={form}
        layout="inline"
        onFinish={async (values) => {
          setSubmitting(true);
          try {
            await submitShadowCompare({
              releaseId,
              windowStart: values.windowStart,
              windowEnd: values.windowEnd,
              prodCount: values.prodCount,
              shadowCount: values.shadowCount,
              diffCount: values.diffCount,
              decisionImpact: Boolean(values.decisionImpact),
            });
            message.success('影子对比已上报');
            form.resetFields();
          } catch (err) {
            message.error((err as Error).message);
          } finally {
            setSubmitting(false);
          }
        }}
      >
        <Form.Item name="windowStart" label="窗口起始" rules={[{ required: true }]}>
          <Input placeholder="2026-12-08 08:00:00" style={{ width: 200 }} />
        </Form.Item>
        <Form.Item name="windowEnd" label="窗口结束" rules={[{ required: true }]}>
          <Input placeholder="2026-12-08 09:00:00" style={{ width: 200 }} />
        </Form.Item>
        <Form.Item name="prodCount" label="生产样本" rules={[{ required: true }]}>
          <Input style={{ width: 100 }} />
        </Form.Item>
        <Form.Item name="shadowCount" label="影子样本" rules={[{ required: true }]}>
          <Input style={{ width: 100 }} />
        </Form.Item>
        <Form.Item name="diffCount" label="差异样本" rules={[{ required: true }]}>
          <Input style={{ width: 100 }} />
        </Form.Item>
        <Form.Item name="decisionImpact" label="影响下发">
          <Segmented options={[{ label: '否', value: false }, { label: '是', value: true }]} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={submitting} icon={<ArrowDown size={16} />}>
          上报
        </Button>
      </Form>
    </Card>
  );
}

/* ==========================================================
 * 可解释归因提交卡片（发布 / 资产详情内嵌入）
 * ========================================================== */
export function AlgoExplainInline({ algoCode }: { algoCode: string }) {
  const [listOpen, setListOpen] = useState(false);
  const [latest, setLatest] = useState<{ exists: boolean; requiresExplain: boolean; riskLevel: number; latest: unknown } | null>(null);

  useEffect(() => {
    if (algoCode) getExplainLatest(algoCode).then(setLatest).catch(() => undefined);
  }, [algoCode]);

  if (!latest) return null;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {latest.requiresExplain && !latest.exists && (
        <Alert
          type="warning"
          showIcon
          icon={<ShieldAlert size={16} />}
          message="一级风险算法未提交可解释归因，提升为全量会被拦截"
        />
      )}
      <Button size="small" icon={<Eye size={14} />} onClick={() => setListOpen(!listOpen)}>
        {listOpen ? '收起归因历史' : '查看归因历史'}
      </Button>
    </Space>
  );
}
