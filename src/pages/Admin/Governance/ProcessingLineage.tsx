import { PageContainer } from '@ant-design/pro-components';
import { Graph } from '@antv/g6';
import {
  Alert,
  AutoComplete,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { FullscreenOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useSearchParams } from '@umijs/max';
import { useEffect, useRef, useState } from 'react';
import {
  getLineageBatch,
  getLineageConstants,
  queryLineage,
  searchLineageNodes,
  type LineageBatchTrace,
  type LineageDirection,
  type LineageEdge,
  type LineageGraph,
  type LineageNode,
  type LineageNodeOption,
  type LineageQuery,
} from '@/services/governance/processing';

const NODE_TYPE_META: Record<string, { label: string; color: string; fill: string }> = {
  source: { label: '数据源', color: 'orange', fill: '#fa8c16' },
  metadata: { label: '元数据', color: 'cyan', fill: '#13c2c2' },
  asset: { label: '治理资产', color: 'blue', fill: '#1677ff' },
  import: { label: '导入批次', color: 'lime', fill: '#a0d911' },
  clean: { label: '清洗任务', color: 'purple', fill: '#722ed1' },
  quality: { label: '质检任务', color: 'red', fill: '#f5222d' },
  ledger: { label: '资产台账', color: 'green', fill: '#52c41a' },
};

const DETAIL_LABELS: Record<string, string> = {
  assetCode: '资产编码',
  assetName: '资产名称',
  entityType: '实体类型',
  entityCode: '实体类型',
  datacenterCode: '所属机房',
  cabinetCode: '所属机柜',
  managementIp: '管理 IP',
  qualityStatus: '质量状态',
  status: '状态',
  sourceCode: '数据源编码',
  sourceName: '数据源名称',
  sourceType: '数据源类型',
  entityName: '实体名称',
  itopClass: 'iTop 类',
  qualityScore: '质量分',
  jobCode: '任务编码',
  jobName: '任务名称',
  intervalMin: '调度间隔（分钟）',
  lastRunAt: '上次执行时间',
  lastStatus: '上次执行状态',
  lastScore: '最近质量分',
  importCode: '导入编码',
  fileName: '导入文件',
  importMode: '导入模式',
  runStatus: '执行状态',
  insertCount: '新增条数',
  updateCount: '更新条数',
  skipCount: '跳过条数',
  operator: '操作人',
  batchId: '批次号',
  startTime: '开始时间',
  endTime: '结束时间',
  snapshotDate: '快照日期',
  externalId: '外部 ID',
};

function nodeKey(node: { type: string; id: string }) {
  return `${node.type}:${node.id}`;
}

function nodeLabel(node: LineageNode) {
  return node.label || `${NODE_TYPE_META[node.type]?.label || node.type} #${node.id}`;
}

const ProcessingLineage: React.FC = () => {
  const [constants, setConstants] = useState<{
    nodeTypes: string[];
    directions: Array<{ value: LineageDirection; label: string }>;
    depths: number[];
  } | null>(null);
  const [form] = Form.useForm();
  const [searchParams] = useSearchParams();
  const [result, setResult] = useState<LineageGraph | null>(null);
  const [loading, setLoading] = useState(false);
  const [nodeOptions, setNodeOptions] = useState<LineageNodeOption[]>([]);
  const [selectedNode, setSelectedNode] = useState<LineageNode | null>(null);
  const [batchTrace, setBatchTrace] = useState<LineageBatchTrace | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);

  async function executeQuery(values: LineageQuery) {
    setLoading(true);
    try {
      const graph = await queryLineage(values);
      setResult(graph);
      setSelectedNode(null);
      if (graph.nodes.length <= 1) message.info('该节点存在，但暂未形成血缘关系，请先执行采集、清洗或质量校验');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    getLineageConstants()
      .then((value) => {
        setConstants(value);
        const depth = Number(searchParams.get('depth'));
        const requestedDirection = searchParams.get('direction');
        const values: LineageQuery = {
          nodeType: searchParams.get('nodeType') || 'asset',
          nodeId: searchParams.get('nodeId') || '',
          direction: ['up', 'down', 'both'].includes(requestedDirection || '')
            ? (requestedDirection as LineageDirection)
            : 'both',
          depth: depth >= 1 && depth <= 5 ? depth : 3,
        };
        form.setFieldsValue(values);
        if (values.nodeId) void executeQuery(values);
      })
      .catch(() => message.warning('血缘字典加载失败'));
  }, []);

  useEffect(() => {
    if (!containerRef.current || !result || result.nodes.length === 0) return;
    if (graphRef.current) {
      graphRef.current.destroy();
      graphRef.current = null;
    }

    const focusKey = nodeKey(result.focus);
    const graph = new Graph({
      container: containerRef.current,
      width: containerRef.current.clientWidth || 1000,
      height: 520,
      autoFit: 'view',
      padding: [50, 80, 50, 80],
      data: {
        nodes: result.nodes.map((node) => ({
          id: nodeKey(node),
          data: {
            label: nodeLabel(node),
            type: node.type,
            direction: node.direction,
          },
          style: {
            size: nodeKey(node) === focusKey ? 58 : 46,
            fill: NODE_TYPE_META[node.type]?.fill || '#8c8c8c',
            stroke: nodeKey(node) === focusKey ? '#faad14' : '#ffffff',
            lineWidth: nodeKey(node) === focusKey ? 5 : 2,
            labelText: nodeLabel(node),
          },
        })),
        edges: result.edges.map((edge, index) => ({
          id: `${nodeKey(edge.from)}-${nodeKey(edge.to)}-${edge.batchId}-${index}`,
          source: nodeKey(edge.from),
          target: nodeKey(edge.to),
          data: { jobType: edge.jobType, batchId: edge.batchId },
          style: { stroke: '#91a4b7', lineWidth: 1.8, endArrow: true },
        })),
      },
      layout: { type: 'dagre', rankdir: 'LR', nodesep: 45, ranksep: 100 },
      node: {
        style: {
          labelPlacement: 'bottom',
          labelFill: '#262626',
          labelFontSize: 11,
          labelFontWeight: 500,
          labelOffsetY: 8,
          labelMaxWidth: 150,
          labelWordWrap: true,
        },
        state: { hover: { lineWidth: 4, shadowBlur: 12 }, selected: { stroke: '#1677ff', lineWidth: 4 } },
      },
      edge: { style: { endArrowSize: 7 }, state: { hover: { stroke: '#1677ff', lineWidth: 3 } } },
      behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element', { type: 'hover-activate', degree: 1, state: 'hover' }],
    });
    graphRef.current = graph;
    graph.on('node:click', (event: any) => {
      const id = event.target?.id || event.itemId;
      const node = result.nodes.find((item) => nodeKey(item) === id);
      if (node) setSelectedNode(node);
    });
    graph.render().catch((error) => message.error(`血缘图渲染失败：${error.message}`));

    return () => {
      graph.destroy();
      if (graphRef.current === graph) graphRef.current = null;
    };
  }, [result]);

  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current && graphRef.current) graphRef.current.setSize(containerRef.current.clientWidth, 520);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleQuery = async () => {
    const values = await form.validateFields();
    await executeQuery(values);
  };

  const handleNodeSearch = async (keyword: string) => {
    try {
      const nodeType = form.getFieldValue('nodeType');
      const response = await searchLineageNodes({ keyword, nodeType, limit: 20 });
      setNodeOptions(response.list);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const focusNode = async (node: LineageNode) => {
    const values: LineageQuery = {
      nodeType: node.type,
      nodeId: node.id,
      direction: form.getFieldValue('direction') || 'both',
      depth: form.getFieldValue('depth') || 3,
    };
    form.setFieldsValue(values);
    setSelectedNode(null);
    await executeQuery(values);
  };

  const directions = constants?.directions || [
    { value: 'both' as const, label: '双向血缘' },
    { value: 'up' as const, label: '上游追溯' },
    { value: 'down' as const, label: '下游影响' },
  ];

  const showBatchTrace = async (batchId: string) => {
    if (!batchId) return;
    setBatchLoading(true);
    try {
      setBatchTrace(await getLineageBatch(batchId));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBatchLoading(false);
    }
  };

  const makeEdgeColumns = (nodes: LineageNode[], withBatchLink: boolean) => [
    {
      title: '上游节点',
      key: 'from',
      width: 260,
      render: (_: unknown, row: LineageEdge) => {
        const node = nodes.find((item) => nodeKey(item) === nodeKey(row.from));
        return <Space><Tag color={NODE_TYPE_META[row.from.type]?.color}>{NODE_TYPE_META[row.from.type]?.label || row.from.type}</Tag><span>{node ? nodeLabel(node) : row.from.id}</span></Space>;
      },
    },
    {
      title: '下游节点',
      key: 'to',
      width: 260,
      render: (_: unknown, row: LineageEdge) => {
        const node = nodes.find((item) => nodeKey(item) === nodeKey(row.to));
        return <Space><Tag color={NODE_TYPE_META[row.to.type]?.color}>{NODE_TYPE_META[row.to.type]?.label || row.to.type}</Tag><span>{node ? nodeLabel(node) : row.to.id}</span></Space>;
      },
    },
    { title: '处理环节', dataIndex: 'jobType', width: 140, render: (value: string) => <Tag>{value}</Tag> },
    {
      title: '执行批次',
      dataIndex: 'batchId',
      width: 220,
      render: (value: string) =>
        withBatchLink && value ? (
          <Button type="link" size="small" style={{ padding: 0 }} onClick={() => showBatchTrace(value)}>
            {value}
          </Button>
        ) : (
          value || '-'
        ),
    },
  ];

  const nodeTable = (
    <Table<LineageNode>
      rowKey={nodeKey}
      dataSource={result?.nodes || []}
      pagination={{ pageSize: 20 }}
      columns={[
        { title: '节点类型', dataIndex: 'type', width: 130, render: (value: string) => <Tag color={NODE_TYPE_META[value]?.color}>{NODE_TYPE_META[value]?.label || value}</Tag> },
        { title: '节点名称', dataIndex: 'label', render: (_: unknown, row) => nodeLabel(row) },
        { title: '节点 ID', dataIndex: 'id', width: 110 },
        { title: '方向', dataIndex: 'direction', width: 110, render: (value: string) => value === 'center' ? <Tag color="gold">中心</Tag> : value === 'upstream' ? '上游' : value === 'downstream' ? '下游' : '-' },
        { title: '最短层级', dataIndex: 'layer', width: 100 },
        { title: '操作', key: 'action', width: 180, render: (_: unknown, row) => <Space><Button size="small" type="link" onClick={() => setSelectedNode(row)}>属性</Button><Button size="small" type="link" onClick={() => focusNode(row)}>设为中心</Button></Space> },
      ]}
    />
  );

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        message="采集 → 清洗 → 质量校验 → 台账全链路血缘"
        description="按编码或名称搜索中心节点，支持双向展开、缩放拖拽、节点属性和影响分析；点击关系明细中的执行批次可追溯该次采集、导入、清洗或质检的全部影响。图形箭头始终表示数据实际流向。"
        style={{ marginBottom: 16 }}
      />

      <Card title="血缘查询">
        <Form form={form} layout="inline" onFinish={handleQuery} initialValues={{ nodeType: 'asset', direction: 'both', depth: 3 }}>
          <Form.Item label="中心类型" name="nodeType" rules={[{ required: true }]}>
            <Select
              style={{ width: 140 }}
              options={(constants?.nodeTypes || Object.keys(NODE_TYPE_META)).map((type) => ({ label: NODE_TYPE_META[type]?.label || type, value: type }))}
              onChange={() => { form.setFieldValue('nodeId', undefined); setNodeOptions([]); }}
            />
          </Form.Item>
          <Form.Item label="中心节点" name="nodeId" rules={[{ required: true, message: '请搜索并选择节点，或输入节点 ID' }]}>
            <AutoComplete
              style={{ width: 320 }}
              placeholder="输入资产编码 / 任务名称 / 节点 ID"
              options={nodeOptions.map((item) => ({ value: String(item.nodeId), label: `${item.label}｜${item.description || item.nodeId}` }))}
              onSearch={handleNodeSearch}
              onFocus={() => handleNodeSearch(form.getFieldValue('nodeId') || '')}
              notFoundContent="未找到匹配节点"
            />
          </Form.Item>
          <Form.Item label="方向" name="direction" rules={[{ required: true }]}><Select style={{ width: 130 }} options={directions} /></Form.Item>
          <Form.Item label="深度" name="depth"><Select style={{ width: 90 }} options={(constants?.depths || [1, 2, 3, 4, 5]).map((depth) => ({ label: `${depth} 层`, value: depth }))} /></Form.Item>
          <Form.Item>
            <Space>
              <Button type="primary" htmlType="submit" icon={<SearchOutlined />} loading={loading}>查询</Button>
              <Button icon={<ReloadOutlined />} onClick={() => { setResult(null); setSelectedNode(null); form.resetFields(); }}>重置</Button>
            </Space>
          </Form.Item>
        </Form>
      </Card>

      {result && (
        <>
          <Card
            style={{ marginTop: 16 }}
            title={
              <Space wrap>
                <span>血缘分析</span>
                <Tag color="gold">中心 {result.focus.type}:{result.focus.id}</Tag>
                <Tag color="cyan">{result.nodes.length} 节点</Tag>
                <Tag color="orange">{result.edges.length} 关系</Tag>
              </Space>
            }
            extra={<Space>{Object.entries(NODE_TYPE_META).map(([type, meta]) => <Tag key={type} color={meta.color}>{meta.label}</Tag>)}<Button size="small" icon={<FullscreenOutlined />} onClick={() => graphRef.current?.fitView()}>适应画布</Button></Space>}
          >
            <Tabs
              items={[
                {
                  key: 'graph',
                  label: '有向关系图（点击节点查看属性）',
                  children: (
                    <Spin spinning={loading}>
                      <div ref={containerRef} style={{ width: '100%', height: 520, minHeight: 520, border: '1px solid #f0f0f0', borderRadius: 8, overflow: 'hidden' }} />
                    </Spin>
                  ),
                },
                { key: 'nodes', label: '节点清单', children: nodeTable },
              ]}
            />
          </Card>
          <Card title="血缘关系明细" style={{ marginTop: 16 }}>
            <Table<LineageEdge>
              rowKey={(row, index) => `${row.batchId}-${row.jobType}-${nodeKey(row.from)}-${nodeKey(row.to)}-${index}`}
              columns={makeEdgeColumns(result.nodes, true)}
              dataSource={result.edges}
              pagination={{ pageSize: 20 }}
              locale={{ emptyText: <Empty description="暂无血缘关系" /> }}
            />
          </Card>
        </>
      )}

      <Drawer
        title={selectedNode ? nodeLabel(selectedNode) : '节点属性'}
        open={Boolean(selectedNode)}
        onClose={() => setSelectedNode(null)}
        width={520}
        extra={selectedNode && <Button type="primary" onClick={() => focusNode(selectedNode)}>以此节点为中心</Button>}
      >
        {selectedNode && (
          <>
            <Space style={{ marginBottom: 20 }}>
              <Tag color={NODE_TYPE_META[selectedNode.type]?.color}>{NODE_TYPE_META[selectedNode.type]?.label || selectedNode.type}</Tag>
              <Tag>ID {selectedNode.id}</Tag>
              <Tag>层级 {selectedNode.layer}</Tag>
            </Space>
            <Descriptions
              bordered
              column={1}
              size="small"
              items={[
                { key: 'id', label: '节点标识', children: nodeKey(selectedNode) },
                ...Object.entries(selectedNode.details || {}).map(([key, value]) => ({
                  key,
                  label: DETAIL_LABELS[key] || key,
                  children: <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{typeof value === 'object' ? JSON.stringify(value) : String(value ?? '-')}</Typography.Text>,
                })),
              ]}
            />
            {selectedNode.type === 'asset' && <Alert style={{ marginTop: 16 }} type="info" showIcon message="可从质量校验的问题清单一键定位到该资产，再向上追溯来源、向下分析影响。" />}
          </>
        )}
      </Drawer>

      <Drawer
        title={`批次追溯${batchTrace ? ` · ${batchTrace.batchId}` : ''}`}
        open={batchLoading || Boolean(batchTrace)}
        onClose={() => setBatchTrace(null)}
        width={980}
      >
        <Spin spinning={batchLoading}>
          {batchTrace && (
            <>
              <Descriptions
                bordered
                column={2}
                size="small"
                style={{ marginBottom: 16 }}
                items={[
                  { key: 'jobTypes', label: '处理环节', children: batchTrace.jobTypes.join(' / ') || '-' },
                  { key: 'counts', label: '规模', children: `${batchTrace.edgeCount} 关系 / ${batchTrace.nodeCount} 节点` },
                  { key: 'start', label: '开始时间', children: batchTrace.startTime || '-' },
                  { key: 'end', label: '结束时间', children: batchTrace.endTime || '-' },
                ]}
              />
              {batchTrace.truncated && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="该批次关系数量超过 500，当前仅展示前 500 条。"
                />
              )}
              <Table<LineageEdge>
                rowKey={(row, index) => `${nodeKey(row.from)}-${nodeKey(row.to)}-${index}`}
                size="small"
                columns={makeEdgeColumns(batchTrace.nodes, false)}
                dataSource={batchTrace.edges}
                pagination={{ pageSize: 20 }}
                locale={{ emptyText: <Empty description="该批次暂无血缘关系" /> }}
              />
            </>
          )}
        </Spin>
      </Drawer>
    </PageContainer>
  );
};

export default ProcessingLineage;
