import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  List,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Tag,
  Tree,
  Typography,
  message,
} from 'antd';
import type { TreeDataNode } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addPowerTopologyEdge,
  getPowerRca,
  getPowerTopology,
  getPowerTopologyCompleteness,
  runPowerImpact,
} from '@/services/power';
import type {
  PowerImpactResult,
  PowerRcaResult,
  PowerTopologyCompleteness,
  PowerTopologyNode,
} from '@/services/power';
import { formatNumber } from '../components/PowerPolling';

const CAUSE_LEVEL_META: Record<string, { color: string; text: string }> = {
  critical: { color: 'error', text: '严重' },
  warning: { color: 'warning', text: '警告' },
  info: { color: 'processing', text: '提示' },
};

const NODE_TYPE_META: Record<string, { color: string; text: string }> = {
  acinput: { color: 'blue', text: '市电进线' },
  dist: { color: 'geekblue', text: '配电' },
  ups: { color: 'purple', text: 'UPS' },
  pdu: { color: 'cyan', text: 'PDU' },
  cabinet: { color: 'orange', text: '机柜' },
  device: { color: 'default', text: '设备' },
};

interface TreeMeta {
  name: string;
  code: string;
  type: string;
  status: string;
  loadRate: number | null;
  currentValue: number | null;
  ratedValue: number | null;
}

interface TopoTreeNode {
  key: string;
  meta: TreeMeta;
  isLeaf?: boolean;
  isGroup?: boolean;
  children?: TopoTreeNode[];
}

const TYPE_ORDER = ['acinput', 'dist', 'ups', 'pdu', 'cabinet', 'device'];

function toMeta(node: PowerTopologyNode): TreeMeta {
  return {
    name: node.nodeName || node.nodeCode || node.nodeId,
    code: node.nodeCode || node.nodeId,
    type: node.nodeType || 'device',
    status: node.status,
    loadRate: node.loadRate ?? null,
    currentValue: node.currentValue ?? null,
    ratedValue: node.ratedValue ?? null,
  };
}

function statusColor(meta: TreeMeta): string {
  if (meta.status === 'critical') return '#ff4d4f';
  if (meta.loadRate !== null && meta.loadRate >= 90) return '#ff4d4f';
  if (meta.status === 'unknown') return '#bfbfbf';
  if (meta.loadRate !== null && meta.loadRate >= 80) return '#fa8c16';
  if (meta.loadRate !== null && meta.loadRate >= 60) return '#fadb14';
  return '#52c41a';
}

function loadRateColor(rate: number | null): string {
  if (rate === null) return 'default';
  if (rate >= 90) return 'error';
  if (rate >= 80) return 'warning';
  if (rate >= 60) return 'gold';
  return 'success';
}

function keepFull(node: PowerTopologyNode): TopoTreeNode {
  const children = node.children?.map(keepFull);
  return {
    key: node.nodeId,
    meta: toMeta(node),
    children: children && children.length > 0 ? children : undefined,
    isLeaf: !children || children.length === 0,
  };
}

function matchKeyword(meta: TreeMeta, keyword: string): boolean {
  if (!keyword) return true;
  const kw = keyword.toLowerCase();
  return meta.name.toLowerCase().includes(kw) || meta.code.toLowerCase().includes(kw);
}

function pruneTree(
  list: PowerTopologyNode[],
  keyword: string,
  type: string,
): TopoTreeNode[] {
  const result: TopoTreeNode[] = [];
  for (const node of list) {
    const meta = toMeta(node);
    const selfMatch = matchKeyword(meta, keyword) && (type === 'all' || meta.type === type);
    if (selfMatch) {
      result.push(keepFull(node));
      continue;
    }
    const keptChildren = node.children ? pruneTree(node.children, keyword, type) : [];
    if (keptChildren.length > 0) {
      result.push({ key: node.nodeId, meta, children: keptChildren, isLeaf: false });
    }
  }
  return result;
}

function collectKeys(list: TopoTreeNode[]): string[] {
  const keys: string[] = [];
  const walk = (nodes: TopoTreeNode[]) => {
    for (const node of nodes) {
      keys.push(node.key);
      if (node.children && node.children.length > 0) walk(node.children);
    }
  };
  walk(list);
  return keys;
}

function countTreeNodes(list: TopoTreeNode[]): number {
  let total = 0;
  const walk = (nodes: TopoTreeNode[]) => {
    for (const node of nodes) {
      if (!node.isGroup) total += 1;
      if (node.children && node.children.length > 0) walk(node.children);
    }
  };
  walk(list);
  return total;
}

/** 顶层根节点按类型分组，避免数百个根节点平铺 */
function groupByType(list: PowerTopologyNode[]): TopoTreeNode[] {
  const groups = new Map<string, TopoTreeNode[]>();
  for (const node of list) {
    const tree = keepFull(node);
    const type = tree.meta.type;
    const bucket = groups.get(type);
    if (bucket) {
      bucket.push(tree);
    } else {
      groups.set(type, [tree]);
    }
  }
  return [...groups.entries()]
    .sort((a, b) => {
      const ia = TYPE_ORDER.indexOf(a[0]);
      const ib = TYPE_ORDER.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a[0].localeCompare(b[0]);
    })
    .map(([type, children]) => ({
      key: `group:${type}`,
      isGroup: true,
      meta: {
        name: NODE_TYPE_META[type]?.text || type,
        code: '',
        type,
        status: '',
        loadRate: null,
        currentValue: null,
        ratedValue: null,
      },
      children,
    }));
}

function countNodes(list: PowerTopologyNode[]): number {
  let total = 0;
  const walk = (nodes: PowerTopologyNode[]) => {
    for (const node of nodes) {
      total += 1;
      if (node.children && node.children.length > 0) walk(node.children);
    }
  };
  walk(list);
  return total;
}

function highlight(text: string, keyword: string) {
  if (!keyword) return text;
  const index = text.toLowerCase().indexOf(keyword.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <span style={{ color: '#1677ff', fontWeight: 600 }}>
        {text.slice(index, index + keyword.length)}
      </span>
      {text.slice(index + keyword.length)}
    </>
  );
}

export default function PowerTopologyPage() {
  const access = useAccess();
  const [data, setData] = useState<PowerTopologyNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [completeness, setCompleteness] = useState<PowerTopologyCompleteness>();
  const [activeNode, setActiveNode] = useState<string>();
  const [impact, setImpact] = useState<PowerImpactResult>();
  const [rca, setRca] = useState<PowerRcaResult>();
  const [impactLoading, setImpactLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [edgeForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [topology, coverage] = await Promise.all([
        getPowerTopology(),
        getPowerTopologyCompleteness(),
      ]);
      setData(topology.list || []);
      setCompleteness(coverage);
      setError('');
    } catch (err) {
      setError((err as Error).message || '拓扑加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [load]);

  const totalCount = useMemo(() => countNodes(data), [data]);

  const typeOptions = useMemo(() => {
    const types = new Set<string>();
    const walk = (nodes: PowerTopologyNode[]) => {
      for (const node of nodes) {
        if (node.nodeType) types.add(node.nodeType);
        if (node.children && node.children.length > 0) walk(node.children);
      }
    };
    walk(data);
    return [
      { value: 'all', label: '全部类型' },
      ...[...types].sort().map((type) => ({
        value: type,
        label: NODE_TYPE_META[type]?.text || type,
      })),
    ];
  }, [data]);

  const filterActive = keyword !== '' || typeFilter !== 'all';

  const treeData = useMemo(() => {
    if (filterActive) return pruneTree(data, keyword, typeFilter);
    return groupByType(data);
  }, [data, keyword, typeFilter, filterActive]);

  const matchedCount = useMemo(() => countTreeNodes(treeData), [treeData]);

  useEffect(() => {
    if (filterActive) {
      setExpandedKeys(collectKeys(treeData));
    }
  }, [filterActive, treeData]);

  // 默认展开类型分组，根节点层级即可见
  useEffect(() => {
    if (!filterActive) {
      setExpandedKeys(
        groupByType(data)
          .filter((node) => node.isGroup)
          .map((node) => node.key),
      );
    }
  }, [data, filterActive]);

  const openImpact = async (nodeId: string) => {
    setActiveNode(nodeId);
    setImpact(undefined);
    setRca(undefined);
    setImpactLoading(true);
    try {
      const [impactResult, rcaResult] = await Promise.all([
        runPowerImpact({ nodeId }),
        getPowerRca({ nodeId }).catch(() => undefined),
      ]);
      setImpact(impactResult);
      setRca(rcaResult);
    } catch (err) {
      message.error((err as Error).message || '影响推演失败');
    } finally {
      setImpactLoading(false);
    }
  };

  const submitEdge = async () => {
    const values = await edgeForm.validateFields();
    await addPowerTopologyEdge(values);
    message.success('拓扑关系已补充');
    edgeForm.resetFields();
    load();
  };

  const renderTitle = (node: TopoTreeNode) => {
    const meta = NODE_TYPE_META[node.meta.type] || {
      color: 'default',
      text: node.meta.type,
    };
    if (node.isGroup) {
      return (
        <Space size={8}>
          <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
            {meta.text}
          </Tag>
          <Typography.Text strong>{meta.text}分组</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {node.children?.length ?? 0} 个根节点
          </Typography.Text>
        </Space>
      );
    }
    return (
      <Space size={8} wrap={false}>
        <Badge color={statusColor(node.meta)} />
        <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
          {meta.text}
        </Tag>
        <Typography.Text strong>{highlight(node.meta.name, keyword)}</Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {highlight(node.meta.code, keyword)}
        </Typography.Text>
        {node.meta.loadRate !== null ? (
          <Tag color={loadRateColor(node.meta.loadRate)}>{node.meta.loadRate}%</Tag>
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            负载 --
          </Typography.Text>
        )}
      </Space>
    );
  };

  return (
    <PageContainer title="供电拓扑" subTitle="电源管理 · 树形供电链路、影响推演与拓扑补边">
      {error ? (
        <Alert
          type="error"
          showIcon
          message="拓扑加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card
            size="small"
            title="供电链路"
            extra={
              <Space>
                <Tag color="success">正常</Tag>
                <Tag color="warning">≥80%</Tag>
                <Tag color="error">≥90%/异常</Tag>
                <Typography.Link onClick={load}>刷新</Typography.Link>
              </Space>
            }
          >
            <Space wrap style={{ marginBottom: 12 }}>
              <Input.Search
                allowClear
                placeholder="搜索节点名称 / 编码"
                style={{ width: 240 }}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
              <Select
                style={{ width: 150 }}
                value={typeFilter}
                options={typeOptions}
                onChange={(value) => setTypeFilter(value)}
              />
              <Button onClick={() => setExpandedKeys(collectKeys(treeData))}>展开全部</Button>
              <Button onClick={() => setExpandedKeys([])}>收起全部</Button>
              <Typography.Text type="secondary">
                共 {totalCount} 个节点
                {filterActive ? `，命中 ${matchedCount} 个` : '，按类型分组展示'}
              </Typography.Text>
            </Space>

            {loading && data.length === 0 ? (
              <div style={{ padding: 120, textAlign: 'center' }}>
                <Spin size="large" />
              </div>
            ) : treeData.length === 0 ? (
              <Empty
                description={filterActive ? '无匹配的供电节点' : '暂无供电拓扑数据，请先补充拓扑关系'}
                style={{ padding: 100 }}
              />
            ) : (
              <div style={{ maxHeight: 560, overflow: 'auto' }}>
                <Tree
                  blockNode
                  showLine={{ showLeafIcon: false }}
                  treeData={treeData as unknown as TreeDataNode[]}
                  expandedKeys={expandedKeys}
                  onExpand={(keys) => setExpandedKeys(keys as string[])}
                  selectedKeys={activeNode ? [activeNode] : []}
                  onSelect={(keys, info) => {
                    const node = info.node as unknown as TopoTreeNode;
                    if (node.isGroup) return;
                    const key = keys[0];
                    if (key) openImpact(String(key));
                  }}
                  titleRender={(node) => renderTitle(node as unknown as TopoTreeNode)}
                />
              </div>
            )}
            <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
              点击节点查看故障影响推演；拓扑不完整时结果仅覆盖已配置链路。
            </Typography.Paragraph>
          </Card>
        </Col>

        <Col xs={24} xl={8}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card size="small" title="拓扑完整率">
              <Row gutter={8}>
                <Col span={12}>
                  <Statistic
                    title="完整率"
                    value={completeness?.completenessPct ?? 0}
                    suffix="%"
                    valueStyle={{
                      color: (completeness?.completenessPct ?? 100) < 100 ? '#d48806' : '#3f8600',
                    }}
                  />
                </Col>
                <Col span={12}>
                  <Statistic
                    title="缺失入边"
                    value={completeness?.missingCount ?? 0}
                    valueStyle={{
                      color: (completeness?.missingCount ?? 0) > 0 ? '#cf1322' : undefined,
                    }}
                  />
                </Col>
              </Row>
              <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                进线视为根节点；孤立边 {completeness?.orphanEdges ?? 0} 条。
              </Typography.Paragraph>
              {completeness?.missing?.length ? (
                <List
                  size="small"
                  header={<span>缺失入边的资产</span>}
                  dataSource={completeness.missing}
                  renderItem={(item) => <List.Item>{item}</List.Item>}
                  style={{ maxHeight: 160, overflow: 'auto' }}
                />
              ) : null}
            </Card>

            {access.canPowerWrite ? (
              <Card size="small" title="拓扑补边">
                <Form form={edgeForm} layout="vertical">
                  <Form.Item
                    name="srcId"
                    label="上游节点 ID"
                    rules={[{ required: true, message: '请输入上游节点 ID' }]}
                  >
                    <Input placeholder="如 AC-IN-01" />
                  </Form.Item>
                  <Form.Item
                    name="dstId"
                    label="下游节点 ID"
                    rules={[{ required: true, message: '请输入下游节点 ID' }]}
                  >
                    <Input placeholder="如 UPS-01" />
                  </Form.Item>
                  <Button type="primary" block onClick={submitEdge}>
                    保存供电关系
                  </Button>
                </Form>
              </Card>
            ) : null}
          </Space>
        </Col>
      </Row>

      <Drawer
        title={activeNode ? `影响推演 · ${activeNode}` : '影响推演'}
        width={560}
        open={activeNode !== undefined}
        onClose={() => setActiveNode(undefined)}
        loading={impactLoading}
      >
        {impact ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Row gutter={16}>
              <Col span={8}>
                <Statistic title="受影响资产" value={impact.affectedAssets} />
              </Col>
              <Col span={8}>
                <Statistic title="受影响机柜" value={impact.affectedCabinets} />
              </Col>
              <Col span={8}>
                <Statistic
                  title="受影响负载"
                  value={formatNumber(impact.affectedLoadKw)}
                  suffix="kW"
                />
              </Col>
            </Row>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="负载占比">
                {impact.loadRatioPct === null ? '--' : `${formatNumber(impact.loadRatioPct)}%`}
              </Descriptions.Item>
              <Descriptions.Item label="证据">
                <Typography.Text type="secondary">
                  采样时间 {String(impact.evidence?.sampleTime || '--')} · 拓扑边{' '}
                  {String(impact.evidence?.topologyEdges ?? '--')}
                </Typography.Text>
              </Descriptions.Item>
            </Descriptions>
            {rca ? (
              <Card size="small" title="根因分析">
                {rca.path.length > 0 ? (
                  <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                    供电路径：{rca.path.map((item) => item.nodeName).join(' → ')}
                  </Typography.Paragraph>
                ) : null}
                {rca.causes.length > 0 ? (
                  <List
                    size="small"
                    dataSource={rca.causes}
                    renderItem={(item) => {
                      const meta = CAUSE_LEVEL_META[item.level] || {
                        color: 'default',
                        text: item.level,
                      };
                      return (
                        <List.Item>
                          <Space direction="vertical" size={2} style={{ width: '100%' }}>
                            <Space size={8} wrap>
                              <Tag color={meta.color}>{meta.text}</Tag>
                              <Typography.Text strong>{item.title}</Typography.Text>
                            </Space>
                            <Typography.Text>{item.summary}</Typography.Text>
                            {(item.evidence || []).map((evidence, index) => (
                              <Typography.Text
                                key={`${item.code}-${index}`}
                                type="secondary"
                                style={{ fontSize: 12 }}
                              >
                                证据：{evidence.summary}
                              </Typography.Text>
                            ))}
                          </Space>
                        </List.Item>
                      );
                    }}
                  />
                ) : (
                  <Typography.Text type="secondary">未发现明显供电根因</Typography.Text>
                )}
              </Card>
            ) : null}
            <Card size="small" title="处置建议">
              {impact.suggestions.length > 0 ? (
                <List
                  size="small"
                  dataSource={impact.suggestions}
                  renderItem={(item) => <List.Item>{item}</List.Item>}
                />
              ) : (
                <Typography.Text type="secondary">暂无建议</Typography.Text>
              )}
            </Card>
          </Space>
        ) : (
          <Empty description="暂无推演结果" />
        )}
      </Drawer>
    </PageContainer>
  );
}
