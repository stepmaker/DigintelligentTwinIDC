import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Row,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { RefreshCw, Upload } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getAlgoAssetLineage, reportAlgoAssetLineage } from '@/services/algo/lineage';
import type { AlgoAssetLineage, AlgoLineageNode } from '@/services/algo/types';

interface AssetLineageTabProps {
  algoCode: string;
  canWrite?: boolean;
}

type NodeDetailValue = string | number | boolean | null | undefined;

function detailOf(record: AlgoLineageNode, key: string): NodeDetailValue {
  return (record.details || {})[key] as NodeDetailValue;
}

function textOf(record: AlgoLineageNode, key: string, fallback = '—'): string {
  const value = detailOf(record, key);
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function MappedTag({ mapped }: { mapped: boolean }) {
  return mapped ? <Tag color="green">已映射</Tag> : <Tag color="red">未映射</Tag>;
}

function nodeColumns(type: 'feature' | 'dataset' | 'release' | 'asset') {
  if (type === 'feature') {
    return [
      { title: '特征', dataIndex: 'label', width: 220 },
      {
        title: '特征版本',
        width: 100,
        render: (_: unknown, record: AlgoLineageNode) =>
          detailOf(record, 'featureVersion') === undefined
            ? '—'
            : `v${textOf(record, 'featureVersion')}`,
      },
      {
        title: '状态',
        width: 90,
        render: (_: unknown, record: AlgoLineageNode) =>
          Number(detailOf(record, 'status')) === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
      },
      {
        title: '映射',
        width: 90,
        render: (_: unknown, record: AlgoLineageNode) => <MappedTag mapped={record.mapped} />,
      },
    ];
  }
  if (type === 'dataset') {
    return [
      { title: '数据集', dataIndex: 'label', width: 220 },
      {
        title: '版本/状态',
        width: 140,
        render: (_: unknown, record: AlgoLineageNode) =>
          `v${textOf(record, 'datasetVersion')} · ${textOf(record, 'status')}`,
      },
      {
        title: '样本数',
        width: 100,
        render: (_: unknown, record: AlgoLineageNode) => textOf(record, 'sampleCount'),
      },
      {
        title: '校验和',
        render: (_: unknown, record: AlgoLineageNode) => (
          <Typography.Text code style={{ fontSize: 12 }}>
            {textOf(record, 'checksum')}
          </Typography.Text>
        ),
      },
    ];
  }
  if (type === 'release') {
    return [
      { title: '发布记录', dataIndex: 'label', width: 220 },
      {
        title: '通道',
        width: 100,
        render: (_: unknown, record: AlgoLineageNode) => textOf(record, 'channel'),
      },
      {
        title: '版本',
        width: 90,
        render: (_: unknown, record: AlgoLineageNode) => `v${textOf(record, 'modelVersion')}`,
      },
      {
        title: '开始时间',
        width: 170,
        render: (_: unknown, record: AlgoLineageNode) => textOf(record, 'startedAt'),
      },
    ];
  }
  return [
    { title: '数据资产', dataIndex: 'label', width: 220 },
    {
      title: '资产编码',
      width: 180,
      render: (_: unknown, record: AlgoLineageNode) => textOf(record, 'assetCode'),
    },
    {
      title: '类型',
      width: 100,
      render: (_: unknown, record: AlgoLineageNode) => textOf(record, 'entityType'),
    },
    {
      title: '映射',
      width: 90,
      render: (_: unknown, record: AlgoLineageNode) => <MappedTag mapped={record.mapped} />,
    },
  ];
}

function NodeTable({
  nodes,
  type,
}: {
  nodes: AlgoLineageNode[];
  type: 'feature' | 'dataset' | 'release' | 'asset';
}) {
  return (
    <Table<AlgoLineageNode>
      size="small"
      rowKey={(record) => `${record.nodeType}-${record.nodeId}`}
      dataSource={nodes}
      pagination={false}
      scroll={{ x: 640 }}
      locale={{
        emptyText: (
          <Empty description="暂无此方向血缘节点" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ),
      }}
      columns={nodeColumns(type)}
    />
  );
}

export default function AssetLineageTab({ algoCode, canWrite = false }: AssetLineageTabProps) {
  const [lineage, setLineage] = useState<AlgoAssetLineage>();
  const [loading, setLoading] = useState(true);
  const [reporting, setReporting] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await getAlgoAssetLineage(algoCode);
      setLineage(payload);
      setError(undefined);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '血缘加载失败');
    } finally {
      setLoading(false);
    }
  }, [algoCode]);

  useEffect(() => {
    load();
  }, [load]);

  const handleReport = async () => {
    setReporting(true);
    try {
      const result = await reportAlgoAssetLineage(algoCode);
      message.success(`血缘上报完成：新增 ${result.written} 条，已存在 ${result.skipped} 条`);
      await load();
    } catch (reportError) {
      message.error(reportError instanceof Error ? reportError.message : '血缘上报失败');
    } finally {
      setReporting(false);
    }
  };

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message="血缘加载失败"
        description={error}
        action={
          <Button size="small" onClick={() => load()}>
            重试
          </Button>
        }
      />
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {lineage && !lineage.reported ? (
        <Alert
          type="warning"
          showIcon
          message="尚未上报血缘"
          description={lineage.hint || '可点击“重新上报血缘”生成特征/数据集/发布/资产关系'}
          action={
            canWrite ? (
              <Button size="small" type="primary" loading={reporting} onClick={handleReport}>
                重新上报血缘
              </Button>
            ) : null
          }
        />
      ) : null}

      <Card
        size="small"
        loading={loading}
        title="模型节点"
        extra={
          <Space>
            <Button size="small" icon={<RefreshCw size={14} />} onClick={() => load()}>
              刷新
            </Button>
            {canWrite ? (
              <Button
                size="small"
                icon={<Upload size={14} />}
                loading={reporting}
                onClick={handleReport}
              >
                重新上报血缘
              </Button>
            ) : null}
          </Space>
        }
      >
        {lineage ? (
          <Descriptions column={3} size="small">
            <Descriptions.Item label="算法编码">{lineage.model.modelCode}</Descriptions.Item>
            <Descriptions.Item label="模型名称">{lineage.model.modelName}</Descriptions.Item>
            <Descriptions.Item label="模型版本">v{lineage.model.modelVersion}</Descriptions.Item>
          </Descriptions>
        ) : null}
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card size="small" title="上游：特征">
            <NodeTable nodes={lineage?.upstream.features ?? []} type="feature" />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="上游：数据集">
            <NodeTable nodes={lineage?.upstream.datasets ?? []} type="dataset" />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="下游：发布">
            <NodeTable nodes={lineage?.downstream.releases ?? []} type="release" />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="下游：数据资产">
            <NodeTable nodes={lineage?.downstream.assets ?? []} type="asset" />
          </Card>
        </Col>
      </Row>

      {lineage ? (
        <Typography.Text type="secondary">
          数据源 {lineage.sourceTable} · 截至 {lineage.computedAt} · 共 {lineage.edges.length} 条边
        </Typography.Text>
      ) : null}
    </Space>
  );
}
