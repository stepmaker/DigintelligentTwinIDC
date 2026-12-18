/**
 * I2 拓扑图构建与质量检查（纯函数，不访问数据库）。
 *
 * 关系语义（与 001_init.sql / ops_topology_rel 一致）：
 *   - depend：src 依赖 dst，即 dst 是上游提供方；
 *   - contain：src 包含 dst，即 src 是父级（机柜/机房）；
 *   - connect：对等连接（链路），双向；
 *   - 网络链路 ops_network_link 统一按 connect 处理。
 *
 * 方向约定：
 *   - 上游（up）：dependent → provider；child → parent；
 *   - 下游（down）：provider → dependent；parent → child；
 *   - 对等（peer）：connect 的双向。
 */
const REL_TYPES = ['connect', 'contain', 'depend'];

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function edgeKey(relType, from, to) {
  return `${relType}:${from}->${to}`;
}

/** 把拓扑关系与网络链路归一为 from/to 边 */
function normalizeEdges(relations = [], links = []) {
  const edges = [];
  const seen = new Set();
  const push = (from, to, relType, source) => {
    if (!from || !to || from === to) return;
    const key = edgeKey(relType, from, to);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({
      id: key,
      from: String(from),
      to: String(to),
      relType,
      source: source || 'manual',
      undirected: relType === 'connect',
    });
  };

  for (const rel of relations) {
    const relType = REL_TYPES.includes(rel.relType ?? rel.rel_type)
      ? rel.relType ?? rel.rel_type
      : 'connect';
    push(
      rel.srcId ?? rel.src_id,
      rel.dstId ?? rel.dst_id,
      relType,
      rel.source,
    );
  }
  for (const link of links) {
    push(
      link.aAssetId ?? link.a_asset_id,
      link.bAssetId ?? link.b_asset_id,
      'connect',
      link.linkType ?? link.link_type ?? 'link',
    );
  }
  return edges;
}

/**
 * 构建图。assets 为 ops_asset_ref 投影：
 *   [{ assetId, assetName, domainCode, datacenterCode, cabinetCode, status }]
 */
function buildGraph({ assets = [], relations = [], links = [] } = {}) {
  const nodes = new Map();
  const adjacency = new Map();
  const addNode = (id) => {
    if (!id) return null;
    const key = String(id);
    if (!nodes.has(key)) {
      nodes.set(key, {
        assetId: key,
        assetName: key,
        domainCode: null,
        datacenterCode: null,
        cabinetCode: null,
        status: null,
      });
      adjacency.set(key, []);
    }
    return nodes.get(key);
  };

  for (const asset of assets) {
    const id = asset.assetId ?? asset.asset_id;
    if (!id) continue;
    const node = addNode(id);
    node.assetName = asset.assetName ?? asset.asset_name ?? id;
    node.domainCode = asset.domainCode ?? asset.domain_code ?? null;
    node.datacenterCode = asset.datacenterCode ?? asset.datacenter_code ?? null;
    node.cabinetCode = asset.cabinetCode ?? asset.cabinet_code ?? null;
    node.status = asset.status ?? null;
  }

  const edges = normalizeEdges(relations, links);
  for (const edge of edges) {
    addNode(edge.from);
    addNode(edge.to);
    adjacency.get(edge.from).push({ to: edge.to, edge, reverse: false });
    adjacency.get(edge.to).push({ to: edge.from, edge, reverse: true });
  }

  return { nodes, edges, adjacency };
}

/** 判断一步移动的方向：up / down / peer */
function movement(step) {
  if (step.edge.relType === 'depend') return step.reverse ? 'down' : 'up';
  if (step.edge.relType === 'contain') return step.reverse ? 'up' : 'down';
  return 'peer';
}

function traversalAllowed(direction, move) {
  if (move === 'peer') return true;
  return move === direction;
}

/**
 * 从起点做有界 BFS。
 * @param {'up'|'down'} direction
 * @returns {Map<string, {hops:number, path:Array<{from:string,to:string,relType:string,direction:string}>}>}
 */
function traverse(graph, start, { direction = 'up', maxDepth = 3 } = {}) {
  const id = String(start);
  const visited = new Map([[id, { hops: 0, path: [] }]]);
  if (!graph.adjacency.has(id)) return visited;
  let frontier = [id];
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const next = [];
    for (const current of frontier) {
      for (const step of graph.adjacency.get(current) || []) {
        if (visited.has(step.to)) continue;
        const move = movement(step);
        if (!traversalAllowed(direction, move)) continue;
        const parent = visited.get(current);
        visited.set(step.to, {
          hops: depth,
          path: [
            ...parent.path,
            {
              from: current,
              to: step.to,
              relType: step.edge.relType,
              direction: move,
            },
          ],
        });
        next.push(step.to);
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return visited;
}

/** 有向环检测：仅 depend / contain 参与（connect 不构成因果环）。 */
function detectDirectedCycles(graph) {
  const directed = new Map();
  const add = (from, to) => {
    if (!directed.has(from)) directed.set(from, new Set());
    directed.get(from).add(to);
  };
  for (const edge of graph.edges) {
    if (edge.relType === 'depend') add(edge.from, edge.to);
    else if (edge.relType === 'contain') add(edge.to, edge.from);
  }

  const state = new Map();
  const cycles = [];
  const seenCycles = new Set();
  const stack = [];

  const visit = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of directed.get(node) || []) {
      const current = state.get(next) || 0;
      if (current === 0) {
        visit(next);
      } else if (current === 1) {
        const index = stack.indexOf(next);
        if (index >= 0) {
          const cycle = [...stack.slice(index), next];
          const canonical = [...new Set(cycle)].sort().join('>');
          if (!seenCycles.has(canonical)) {
            seenCycles.add(canonical);
            cycles.push(cycle);
          }
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const node of graph.nodes.keys()) {
    if ((state.get(node) || 0) === 0) visit(node);
  }
  return cycles;
}

/** 拓扑质量报告（方案 I2-1：校验环路与孤儿） */
function qualityReport({ assets = [], graph } = {}) {
  const assetIds = assets.map((asset) => String(asset.assetId ?? asset.asset_id)).filter(Boolean);
  const assetCount = assetIds.length;
  const linked = assetIds.filter((id) => (graph.adjacency.get(id) || []).length > 0);
  const contained = assets.filter((asset) => asset.cabinetCode ?? asset.cabinet_code);
  const orphans = assetIds.filter((id) => (graph.adjacency.get(id) || []).length === 0);
  const loops = detectDirectedCycles(graph);
  const coverage = assetCount === 0 ? 0 : linked.length / assetCount;
  const containment = assetCount === 0 ? 0 : contained.length / assetCount;
  const loopPenalty = Math.min(1, loops.length / Math.max(1, Math.ceil(assetCount / 10)));
  const score = assetCount === 0
    ? 0
    : 0.6 * coverage + 0.25 * containment + 0.15 * (1 - loopPenalty);
  const status = assetCount === 0
    ? 'insufficient'
    : loops.length === 0 && score >= 0.9
      ? 'ok'
      : score >= 0.75
        ? 'warning'
        : 'critical';

  return {
    assetCount,
    nodeCount: graph.nodes.size,
    edgeCount: graph.edges.length,
    containedAssets: contained.length,
    linkedAssets: linked.length,
    orphanCount: orphans.length,
    loopCount: loops.length,
    coverage: round(coverage),
    containment: round(containment),
    score: round(score),
    status,
    orphans,
    loops,
    evidence: {
      linkedAssets: linked.length,
      containedAssets: contained.length,
      orphanRatio: round(assetCount === 0 ? 0 : orphans.length / assetCount),
      relationships: graph.edges.reduce((acc, edge) => {
        acc[edge.relType] = (acc[edge.relType] || 0) + 1;
        return acc;
      }, {}),
      thresholds: { ok: 0.9, warning: 0.75 },
    },
  };
}

module.exports = {
  REL_TYPES,
  normalizeEdges,
  buildGraph,
  movement,
  traverse,
  detectDirectedCycles,
  qualityReport,
};
