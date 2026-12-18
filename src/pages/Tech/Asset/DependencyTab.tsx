/**
 * 资产详情 · 依赖拓扑 Tab（T1）
 *
 * 依赖边只读 dg_lineage（job_type=tech-dependency），写入走 report 接口；
 * 页面按上下游分层展示，缺版本时显示空态而不是报错。
 */
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type TechAssetVersion,
  type TechDependencyEdge,
  type TechDependencyGraph,
  type TechDependencyNode,
  fetchTechDependencies,
  reportTechDependencies,
} from '@/services/tech/assets';

interface Props {
  assetCode: string;
  versions: TechAssetVersion[];
  canWrite: boolean;
}

function NodeTag({ node }: { node: TechDependencyNode }) {
  return (
    <Space size={4} wrap>
      <Tag color={node.directions?.includes('anchor') ? 'blue' : 'default'}>
        L{node.layer}
      </Tag>
      <Typography.Text>{node.label}</Typography.Text>
      {node.assetCode ? (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {node.assetCode}
        </Typography.Text>
      ) : null}
      {node.status ? <Tag>{node.status}</Tag> : null}
    </Space>
  );
}

function LayerList({ layers }: { layers: TechDependencyNode[][] }) {
  if (!layers || layers.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无依赖节点" />;
  }
  return (
    <Space direction="vertical" size={8} style={{ width: '100%' }}>
      {layers.map((nodes, index) => (
        <Card key={`layer-${index + 1}`} size="small" title={`第 ${index + 1} 层`}>
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            {nodes.map((node) => (
              <NodeTag key={node.id} node={node} />
            ))}
          </Space>
        </Card>
      ))}
    </Space>
  );
}

export default function DependencyTab({ assetCode, versions, canWrite }: Props) {
  const [graph, setGraph] = useState<TechDependencyGraph | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTechDependencies(assetCode, { direction: 'both', depth: 3 });
      setGraph(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '依赖拓扑加载失败');
      setGraph(null);
    } finally {
      setLoading(false);
    }
  }, [assetCode]);

  useEffect(() => {
    load();
  }, [load]);

  const nodeLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of graph?.nodes || []) map.set(node.id, node.label);
    return map;
  }, [graph]);

  const edgeColumns: ColumnsType<TechDependencyEdge> = [
    {
      title: '方向',
      dataIndex: 'direction',
      width: 90,
      render: (value: string) => (
        <Tag color={value === 'up' ? 'orange' : 'green'}>
          {value === 'up' ? '上游' : '下游'}
        </Tag>
      ),
    },
    {
      title: '上游组件',
      key: 'from',
      render: (_, record) => nodeLabels.get(record.from.id) || `组件 ${record.from.id}`,
    },
    {
      title: '下游组件',
      key: 'to',
      render: (_, record) => nodeLabels.get(record.to.id) || `组件 ${record.to.id}`,
    },
    { title: '层级', dataIndex: 'layer', width: 80 },
    { title: '批次', dataIndex: 'batchId', width: 220, ellipsis: true },
  ];

  const versionOptions = versions.map((item) => ({
    value: item.id,
    label: `v${item.version} · ${item.status}`,
  }));

  const handleReport = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const result = await reportTechDependencies(assetCode, {
        upstreamVersionId: Number(values.upstreamVersionId),
        downstreamVersionIds: (values.downstreamVersionIds || []).map((item: string) =>
          Number(item),
        ),
      });
      message.success(
        `依赖上报完成：新增 ${result.written} 条，幂等跳过 ${result.skipped} 条`,
      );
      setReportOpen(false);
      form.resetFields();
      await load();
    } catch (err) {
      if (err instanceof Error) message.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Space style={{ width: '100%', justifyContent: 'center', padding: 24 }}>
        <Spin />
      </Space>
    );
  }

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {error ? (
        <Alert
          type="error"
          showIcon
          message="依赖拓扑加载失败"
          description={error}
          action={
            <Button size="small" icon={<RefreshCw size={14} />} onClick={load}>
              重试
            </Button>
          }
        />
      ) : null}

      {graph?.message ? (
        <Alert type="info" showIcon message={graph.message} />
      ) : null}

      <Descriptions size="small" column={2} bordered>
        <Descriptions.Item label="锚点版本">
          {graph?.anchor ? `v${graph.anchor.version}（${graph.anchor.status}）` : '-'}
        </Descriptions.Item>
        <Descriptions.Item label="依赖边">
          {graph?.summary.edgeCount ?? 0}
        </Descriptions.Item>
        <Descriptions.Item label="上游组件">
          {graph?.summary.upstreamCount ?? 0}
        </Descriptions.Item>
        <Descriptions.Item label="下游组件">
          {graph?.summary.downstreamCount ?? 0}
        </Descriptions.Item>
        <Descriptions.Item label="最大层级">
          {graph?.summary.maxLayer ?? 0}
        </Descriptions.Item>
        <Descriptions.Item label="孤儿节点">
          {graph?.summary.orphanNodes ?? 0}
        </Descriptions.Item>
      </Descriptions>

      <Space>
        <Button icon={<RefreshCw size={14} />} onClick={load}>
          刷新
        </Button>
        {canWrite ? (
          <Button
            type="primary"
            icon={<Plus size={14} />}
            onClick={() => {
              form.setFieldsValue({
                upstreamVersionId: versions[0]?.id,
                downstreamVersionIds: [],
              });
              setReportOpen(true);
            }}
            disabled={versions.length === 0}
          >
            上报依赖
          </Button>
        ) : null}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          依赖边写入 dg_lineage（component 节点），重复上报幂等。
        </Typography.Text>
      </Space>

      <Card size="small" title="上游（依赖当前组件的技术资产）">
        <LayerList layers={graph?.layers.upstream || []} />
      </Card>
      <Card size="small" title="下游（当前组件依赖的技术资产）">
        <LayerList layers={graph?.layers.downstream || []} />
      </Card>
      <Card size="small" title="依赖边明细">
        <Table<TechDependencyEdge>
          rowKey={(record) => `${record.from.id}-${record.to.id}-${record.layer}`}
          size="small"
          columns={edgeColumns}
          dataSource={graph?.edges || []}
          pagination={false}
          locale={{ emptyText: '暂无依赖边' }}
        />
      </Card>

      <Modal
        title="上报依赖边"
        open={reportOpen}
        onCancel={() => setReportOpen(false)}
        onOk={handleReport}
        okText="提交"
        cancelText="取消"
        confirmLoading={submitting}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          message="上游默认取当前版本，下游填写被依赖的资产版本 ID"
          description="同一对节点重复上报不会产生重复边；版本 ID 可在其它资产详情的版本列表中查看。"
          style={{ marginBottom: 12 }}
        />
        <Form form={form} layout="vertical">
          <Form.Item
            name="upstreamVersionId"
            label="上游版本"
            rules={[{ required: true, message: '请选择上游版本' }]}
          >
            <Select options={versionOptions} placeholder="选择当前资产版本" />
          </Form.Item>
          <Form.Item
            name="downstreamVersionIds"
            label="下游版本 ID"
            rules={[{ required: true, message: '至少填写一个下游版本 ID' }]}
          >
            <Select
              mode="tags"
              placeholder="输入版本 ID 后回车，可填多个"
              tokenSeparators={[',', ' ']}
              open={false}
            />
          </Form.Item>
          <Form.Item label="提示">
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              版本 ID 为数字，可在浏览器地址或接口返回中获取。
            </Typography.Text>
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
