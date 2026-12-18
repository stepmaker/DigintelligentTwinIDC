import { PageContainer } from '@ant-design/pro-components';
import { Button, Card, Input, Space, Table, Tag, Tabs } from 'antd';
import { RefreshCw, Share2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  getTopologyLinks,
  getTopologyNodes,
  type TopologyLink,
  type TopologyNode,
} from '@/services/ops/topology';
import { OPS_STATUS_LABELS, OPS_TYPE_LABELS, opsLabel } from '../labels';

const statusColor: Record<string, string> = {
  up: 'green',
  down: 'red',
  unknown: 'default',
};

const TopologyPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState('nodes');
  const [loading, setLoading] = useState(true);
  const [nodes, setNodes] = useState<TopologyNode[]>([]);
  const [links, setLinks] = useState<TopologyLink[]>([]);
  const [assetId, setAssetId] = useState('');
  const [datacenterCode, setDatacenterCode] = useState('');

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [nodeResult, linkResult] = await Promise.all([
        getTopologyNodes({
          assetId: assetId || undefined,
          datacenterCode: datacenterCode || undefined,
        }),
        getTopologyLinks({ assetId: assetId || undefined }),
      ]);
      setNodes(nodeResult.nodes);
      setLinks(linkResult.links);
    } finally {
      setLoading(false);
    }
  }, [assetId, datacenterCode]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const nodeColumns = [
    {
      title: '节点',
      key: 'node',
      render: (_: unknown, record: TopologyNode) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.label}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.id}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 110,
      render: (value: string) => <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => (
        <Tag color={statusColor[value] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '管理 IP',
      dataIndex: 'managementIp',
      key: 'managementIp',
      width: 150,
      render: (value: string | null | undefined) => value || '-',
    },
    {
      title: '位置',
      key: 'location',
      width: 220,
      render: (_: unknown, record: TopologyNode) => (
        <Space size={4} wrap>
          {record.domainCode && <Tag>{record.domainCode}</Tag>}
          {record.datacenterCode && <Tag>{record.datacenterCode}</Tag>}
          {record.cabinetCode && <Tag>{record.cabinetCode}</Tag>}
        </Space>
      ),
    },
  ];

  const linkColumns = [
    {
      title: '源节点',
      dataIndex: 'source',
      key: 'source',
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '目标节点',
      dataIndex: 'target',
      key: 'target',
      render: (value: string) => <Tag color="cyan">{value}</Tag>,
    },
    {
      title: '关系',
      dataIndex: 'relType',
      key: 'relType',
      width: 100,
      render: (value: string) => <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>,
    },
    {
      title: '链路类型',
      dataIndex: 'linkType',
      key: 'linkType',
      width: 110,
      render: (value: string | null) => opsLabel(value, OPS_TYPE_LABELS),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '运维拓扑',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">拓扑关系</Tag>
            <Tag color="blue">网络链路</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={fetchAll}
        >
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="资产 ID"
            style={{ width: 220 }}
            value={assetId}
            onChange={(event) => setAssetId(event.target.value)}
            onSearch={fetchAll}
          />
          <Input.Search
            allowClear
            placeholder="数据中心编码"
            style={{ width: 200 }}
            value={datacenterCode}
            onChange={(event) => setDatacenterCode(event.target.value)}
            onSearch={fetchAll}
          />
        </Space>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'nodes',
              label: (
                <span>
                  <Share2 size={14} /> 拓扑节点（{nodes.length}）
                </span>
              ),
              children: (
                <Table
                  loading={loading}
                  columns={nodeColumns}
                  dataSource={nodes}
                  rowKey="id"
                  pagination={{ pageSize: 20, showTotal: (count) => `共 ${count} 个节点` }}
                />
              ),
            },
            {
              key: 'links',
              label: `拓扑关系（${links.length}）`,
              children: (
                <Table
                  loading={loading}
                  columns={linkColumns}
                  dataSource={links}
                  rowKey="key"
                  pagination={{ pageSize: 20, showTotal: (count) => `共 ${count} 条关系` }}
                />
              ),
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
};

export default TopologyPage;
