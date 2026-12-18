import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { useRef, useState } from 'react';
import { history } from '@umijs/max';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  ENTITY_TYPE_OPTIONS,
  QUALITY_STATUS_OPTIONS,
  QUALITY_STATUS_COLORS,
  getLedgerStats,
  type LedgerStats,
} from '@/services/governance/service';
import { getTags } from '@/services/governance/metadata';
import { getMapDetail, searchMap } from '@/services/governance/map';
import type { MapAsset, MapDetail } from '@/services/governance/map';

const ENTITY_TYPE_LABEL: Record<string, { label: string; color: string }> = {
  datacenter: { label: '数据中心', color: 'geekblue' },
  cabinet: { label: '机柜', color: 'purple' },
  device: { label: '服务器', color: 'blue' },
  network: { label: '网络设备', color: 'cyan' },
  connection: { label: '连接', color: 'magenta' },
};

const QUALITY_TAG: Record<string, { color: string; text: string }> = {
  unchecked: { color: 'default', text: '未校验' },
  pass: { color: 'green', text: '通过' },
  warn: { color: 'orange', text: '告警' },
  fail: { color: 'red', text: '失败' },
};

const ServiceMap: React.FC = () => {
  useGovernanceIdentity();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<MapDetail | null>(null);
  const [scoped, setScoped] = useState(false);
  const [stats, setStats] = useState<LedgerStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const loadStats = async () => {
    setStatsLoading(true);
    try {
      const data = await getLedgerStats();
      setStats(data);
    } catch {
      setStats(null);
    } finally {
      setStatsLoading(false);
    }
  };

  useState(() => {
    loadStats();
  });

  const openDetail = async (row: MapAsset) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetail(null);
    try {
      const data = await getMapDetail(row.id);
      setDetail(data);
    } catch (error) {
      message.error((error as Error).message);
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const columns: ProColumns<MapAsset>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '编码 / 名称 / IP / 机柜' },
    },
    {
      title: '实体类型',
      dataIndex: 'entityType',
      hideInTable: true,
      valueType: 'select',
      valueEnum: Object.fromEntries(
        ENTITY_TYPE_OPTIONS.map((item) => [item.value, { text: item.label }]),
      ),
    },
    {
      title: '机房编码',
      dataIndex: 'datacenterCode',
      hideInTable: true,
      fieldProps: { placeholder: '如 DC-BJ01' },
    },
    {
      title: '质量状态',
      dataIndex: 'qualityStatus',
      hideInTable: true,
      valueType: 'select',
      valueEnum: Object.fromEntries(
        QUALITY_STATUS_OPTIONS.map((item) => [item.value, { text: item.label }]),
      ),
    },
    {
      title: '标签',
      dataIndex: 'tagId',
      hideInTable: true,
      valueType: 'select',
      request: async () => {
        try {
          const tags = await getTags({ pageSize: 200 });
          return (tags?.list || []).map((tag) => ({
            label: tag.tagName,
            value: tag.id,
          }));
        } catch {
          return [];
        }
      },
    },
    {
      title: '资产编码',
      dataIndex: 'assetCode',
      width: 160,
      render: (_, row) => row.assetCode || row.externalId || '-',
    },
    {
      title: '资产名称',
      dataIndex: 'assetName',
      width: 200,
      ellipsis: true,
    },
    {
      title: '类型',
      dataIndex: 'entityType',
      width: 110,
      render: (_, row) => {
        const meta = ENTITY_TYPE_LABEL[row.entityType] || {
          label: row.entityType,
          color: 'blue',
        };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'iTop 类',
      dataIndex: 'itopClass',
      width: 130,
      hideInSearch: true,
      render: (_, row) => row.itopClass || '-',
    },
    {
      title: '机房 / 机柜',
      key: 'location',
      width: 170,
      render: (_, row) => (
        <Space size={4}>
          <span>{row.datacenterCode || '-'}</span>
          <span style={{ color: '#bbb' }}>/</span>
          <span>{row.cabinetCode || '-'}</span>
        </Space>
      ),
    },
    {
      title: '管理 IP',
      dataIndex: 'managementIp',
      width: 140,
      render: (_, row) => row.managementIp || '-',
    },
    {
      title: '质量',
      dataIndex: 'qualityStatus',
      width: 100,
      render: (_, row) => {
        const meta = QUALITY_TAG[row.qualityStatus] || {
          color: 'default',
          text: row.qualityStatus,
        };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '标签',
      dataIndex: 'tags',
      width: 180,
      render: (_, row) =>
        row.tags && row.tags.length > 0 ? (
          <Space size={4} wrap>
            {row.tags.map((tag) => (
              <Tag key={tag.id} color={tag.color || 'blue'}>
                {tag.tagName}
              </Tag>
            ))}
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 150,
      render: (_, row) => [
        <Typography.Link key="detail" onClick={() => openDetail(row)}>
          详情
        </Typography.Link>,
        <Typography.Link
          key="ledger"
          onClick={() =>
            history.push(
              `/governance/service/ledger?keyword=${encodeURIComponent(row.assetCode || row.externalId || '')}`,
            )
          }
        >
          台账
        </Typography.Link>,
        <Typography.Link
          key="lineage"
          onClick={() =>
            history.push(
              `/governance/processing/lineage?nodeType=asset&nodeId=${row.id}&direction=up&depth=2`,
            )
          }
        >
          血缘
        </Typography.Link>,
      ],
    },
  ];

  const typeSummary = stats
    ? ENTITY_TYPE_OPTIONS.map((opt) => ({
        ...opt,
        count: stats.byEntityType[opt.value] || 0,
      }))
    : ENTITY_TYPE_OPTIONS.map((opt) => ({ ...opt, count: 0 }));

  const qualitySummary = stats
    ? QUALITY_STATUS_OPTIONS.map((opt) => ({
        ...opt,
        count: stats.byQuality[opt.value] || 0,
      }))
    : QUALITY_STATUS_OPTIONS.map((opt) => ({ ...opt, count: 0 }));

  const topDatacenters = stats
    ? Object.entries(stats.byDatacenter || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
    : [];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        message="数据地图"
        description="按关键字、实体类型、标签与质量状态检索已采集的资产，查看元数据、质量评分并跳转血缘。非管理员仅可见授权机房数据。"
        style={{ marginBottom: 16 }}
      />
      {scoped && (
        <Alert
          type="warning"
          showIcon
          message="当前身份受数据范围限制，仅展示授权机房的数据"
          style={{ marginBottom: 16 }}
        />
      )}

      {/* 统计卡片 */}
      <Card size="small" title="资产概览" style={{ marginBottom: 16 }} loading={statsLoading}>
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="资产总数" value={stats?.total || 0} valueStyle={{ color: '#1677ff' }} />
          </Col>
          {typeSummary.map((item) => (
            <Col key={item.value} xs={12} sm={8} md={6}>
              <Statistic
                title={item.label}
                value={item.count}
                valueStyle={{
                  color: ENTITY_TYPE_LABEL[item.value]?.color || '#1677ff',
                }}
              />
            </Col>
          ))}
        </Row>
      </Card>

      <Card size="small" title="质量分布" style={{ marginBottom: 16 }} loading={statsLoading}>
        <Row gutter={[16, 16]}>
          {qualitySummary.map((item) => (
            <Col key={item.value} xs={12} sm={6} md={6}>
              <Space direction="vertical" size={4}>
                <Statistic
                  title={item.label}
                  value={item.count}
                  valueStyle={{
                    color: QUALITY_STATUS_COLORS[item.value] || '#666',
                    fontSize: 20,
                  }}
                />
              </Space>
            </Col>
          ))}
        </Row>
      </Card>

      {topDatacenters.length > 0 && (
        <Card size="small" title="TOP 机房资产数" style={{ marginBottom: 16 }} loading={statsLoading}>
          <Row gutter={[8, 8]}>
            {topDatacenters.map(([dc, count]) => (
              <Col key={dc} xs={12} sm={8} md={4}>
                <Tag color="blue">{dc}</Tag>
                <span style={{ marginLeft: 4 }}>{count} 项</span>
              </Col>
            ))}
          </Row>
        </Card>
      )}

      <ProTable<MapAsset>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await searchMap({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              entityType: params.entityType,
              datacenterCode: params.datacenterCode,
              qualityStatus: params.qualityStatus,
              tagId: params.tagId,
            });
            setScoped(result.scoped);
            // 每次搜索后刷新统计
            loadStats();
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
      />

      <Drawer
        title={detail ? `地图详情 · ${detail.asset.assetCode || detail.asset.id}` : '地图详情'}
        width={720}
        open={detailOpen}
        loading={detailLoading}
        onClose={() => setDetailOpen(false)}
      >
        {detail ? (
          <Space direction="vertical" style={{ width: '100%' }} size={16}>
            <Descriptions column={2} bordered size="small" title="资产信息">
              <Descriptions.Item label="资产编码">
                {detail.asset.assetCode || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="资产名称">
                {detail.asset.assetName || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="实体类型">
                {ENTITY_TYPE_LABEL[detail.asset.entityType]?.label || detail.asset.entityType}
              </Descriptions.Item>
              <Descriptions.Item label="iTop 类">
                {detail.asset.itopClass || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="机房">{detail.asset.datacenterCode || '-'}</Descriptions.Item>
              <Descriptions.Item label="机柜">{detail.asset.cabinetCode || '-'}</Descriptions.Item>
              <Descriptions.Item label="管理 IP">
                {detail.asset.managementIp || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="状态">{detail.asset.status || '-'}</Descriptions.Item>
              <Descriptions.Item label="质量状态">
                <Tag color={QUALITY_TAG[detail.asset.qualityStatus]?.color || 'default'}>
                  {QUALITY_TAG[detail.asset.qualityStatus]?.text || detail.asset.qualityStatus}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="最近同步">
                {detail.asset.lastSyncTime || '-'}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Typography.Text strong>标签</Typography.Text>
              <div style={{ marginTop: 8 }}>
                {detail.tags.length > 0 ? (
                  <Space size={4} wrap>
                    {detail.tags.map((tag) => (
                      <Tag key={tag.id} color={tag.color || 'blue'}>
                        {tag.tagName}
                      </Tag>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">暂无标签</Typography.Text>
                )}
              </div>
            </div>

            <div>
              <Typography.Text strong>质量摘要</Typography.Text>
              {detail.quality ? (
                <Descriptions column={3} size="small" style={{ marginTop: 8 }}>
                  <Descriptions.Item label="质量分">
                    <Tag
                      color={
                        detail.quality.score >= 90
                          ? 'green'
                          : detail.quality.score >= 60
                            ? 'orange'
                            : 'red'
                      }
                    >
                      {detail.quality.score.toFixed(2)}
                    </Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="批次">{detail.quality.batchId}</Descriptions.Item>
                  <Descriptions.Item label="时间">{detail.quality.startTime}</Descriptions.Item>
                  <Descriptions.Item label="资产总数">
                    {detail.quality.totalCount}
                  </Descriptions.Item>
                  <Descriptions.Item label="通过">{detail.quality.passCount}</Descriptions.Item>
                  <Descriptions.Item label="本资产违规">
                    {detail.quality.assetIssues.length}
                  </Descriptions.Item>
                </Descriptions>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无质量结果" />
              )}
            </div>

            <div>
              <Typography.Text strong>关联元数据</Typography.Text>
              <Table
                rowKey="id"
                size="small"
                style={{ marginTop: 8 }}
                pagination={false}
                dataSource={detail.metadata}
                columns={[
                  { title: '实体编码', dataIndex: 'entityCode', width: 140 },
                  { title: '实体名称', dataIndex: 'entityName' },
                  { title: '负责人', dataIndex: 'owner', width: 100 },
                  {
                    title: '质量分',
                    dataIndex: 'qualityScore',
                    width: 90,
                    render: (value: number | null) => (value === null ? '-' : value),
                  },
                ]}
              />
            </div>

            <div>
              <Typography.Text strong>血缘</Typography.Text>
              <div style={{ marginTop: 8 }}>
                <Space>
                  <Tag color="orange">上游 1 跳 {detail.lineage.upstreamCount}</Tag>
                  <Tag color="cyan">下游 1 跳 {detail.lineage.downstreamCount}</Tag>
                  <Typography.Link
                    onClick={() =>
                      history.push(
                        `/governance/processing/lineage?nodeType=asset&nodeId=${detail.asset.id}&direction=up&depth=2`,
                      )
                    }
                  >
                    打开血缘视图
                  </Typography.Link>
                </Space>
              </div>
            </div>
          </Space>
        ) : (
          <Empty description={detailLoading ? '加载中...' : '暂无数据'} />
        )}
      </Drawer>
    </PageContainer>
  );
};

export default ServiceMap;
