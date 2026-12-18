/**
 * 供电拓扑与影响推演（方案 7.1 / 7.2）
 *
 * 节点为资产，边为 ops_topology_rel(rel_type='power_feed')。
 * 拓扑不完整时明确返回空树/缺失节点，不猜测连接关系。
 */
const { query, toNumber, round, dateTimeText, formatNow } = require('../common');

function mapEdge(row) {
  return {
    id: row.id,
    srcType: row.src_type,
    srcId: row.src_id,
    dstType: row.dst_type,
    dstId: row.dst_id,
    relType: row.rel_type,
    source: row.source,
    createTime: dateTimeText(row.create_time),
    updateTime: dateTimeText(row.update_time),
  };
}

function buildNode(asset, circuit) {
  const status =
    circuit && Number(circuit.status) === 0
      ? 'critical'
      : circuit
        ? 'normal'
        : 'unknown';
  return {
    nodeId: asset.asset_id,
    nodeCode: asset.asset_code || asset.asset_id,
    nodeName: asset.asset_name || asset.asset_id,
    nodeType: circuit?.circuit_type || asset.asset_type || 'device',
    assetId: asset.asset_id,
    assetName: asset.asset_name || null,
    ratedValue: toNumber(circuit?.rated_power) ?? toNumber(circuit?.rated_current),
    currentValue: toNumber(circuit?.current_value),
    loadRate: toNumber(circuit?.load_rate),
    status,
  };
}

async function loadGraph() {
  const [relations, assets, circuits] = await Promise.all([
    query(
      `SELECT src_id, dst_id
         FROM ops_topology_rel
        WHERE deleted = 0 AND rel_type = 'power_feed'
        ORDER BY id ASC`,
    ),
    query(
      `SELECT asset_id, asset_code, asset_name, asset_type, cabinet_code
         FROM ops_asset_ref
        WHERE deleted = 0`,
    ),
    query(
      `SELECT asset_id, circuit_code, circuit_name, circuit_type, rated_current,
              rated_power, voltage, current_value, load_rate, status
         FROM ops_donghuan_power
        WHERE deleted = 0
        ORDER BY id ASC`,
    ),
  ]);

  const circuitByAsset = new Map();
  for (const circuit of circuits) {
    if (!circuitByAsset.has(circuit.asset_id)) {
      circuitByAsset.set(circuit.asset_id, circuit);
    }
  }

  const nodeMap = new Map();
  for (const asset of assets) {
    nodeMap.set(asset.asset_id, buildNode(asset, circuitByAsset.get(asset.asset_id)));
  }
  // 拓扑关系里存在但资产投影缺失的节点，也要可见
  for (const relation of relations) {
    for (const id of [relation.src_id, relation.dst_id]) {
      if (!nodeMap.has(id)) {
        nodeMap.set(id, buildNode({ asset_id: id }, circuitByAsset.get(id)));
      }
    }
  }

  const childrenMap = new Map();
  const incoming = new Set();
  for (const relation of relations) {
    if (!childrenMap.has(relation.src_id)) childrenMap.set(relation.src_id, []);
    childrenMap.get(relation.src_id).push(relation.dst_id);
    incoming.add(relation.dst_id);
  }

  return { nodeMap, childrenMap, incoming, circuitByAsset, relations };
}

function buildTree(graph, rootId, visited = new Set()) {
  if (visited.has(rootId)) return null;
  const node = graph.nodeMap.get(rootId);
  if (!node) return null;
  visited.add(rootId);
  const childIds = graph.childrenMap.get(rootId) || [];
  const children = childIds
    .map((childId) => buildTree(graph, childId, visited))
    .filter(Boolean);
  return children.length > 0 ? { ...node, children } : { ...node };
}

async function buildTopology({ rootId } = {}) {
  const graph = await loadGraph();
  if (rootId) {
    const tree = buildTree(graph, String(rootId));
    return { rootId: String(rootId), list: tree ? [tree] : [], total: tree ? 1 : 0 };
  }

  const candidateIds = new Set([...graph.childrenMap.keys(), ...graph.incoming]);
  for (const assetId of graph.circuitByAsset.keys()) candidateIds.add(assetId);
  let roots = [...candidateIds].filter((id) => !graph.incoming.has(id));
  // 脏数据成环时没有根节点，退化为全量节点，避免页面空白
  if (roots.length === 0 && candidateIds.size > 0) roots = [...candidateIds];
  const list = roots
    .map((id) => buildTree(graph, id))
    .filter(Boolean)
    .sort((a, b) => String(a.nodeName).localeCompare(String(b.nodeName)));
  return { rootId: null, list, total: candidateIds.size };
}

async function runImpact(nodeId) {
  const rootId = String(nodeId);
  const descendants = await query(
    `WITH RECURSIVE down AS (
       SELECT dst_id AS asset_id, 1 AS depth
         FROM ops_topology_rel
        WHERE deleted = 0 AND rel_type = 'power_feed' AND src_id = ?
       UNION ALL
       SELECT r.dst_id, d.depth + 1
         FROM ops_topology_rel r
         JOIN down d ON r.src_id = d.asset_id
        WHERE r.deleted = 0 AND r.rel_type = 'power_feed' AND d.depth < 20
     )
     SELECT DISTINCT asset_id FROM down`,
    [rootId],
  );

  const ids = [rootId, ...descendants.map((row) => row.asset_id)];
  const uniqueIds = [...new Set(ids)];
  const placeholders = uniqueIds.map(() => '?').join(', ');

  const [assetRows, circuitRows, loadRows, totalRows, relationRows] =
    await Promise.all([
      query(
        `SELECT asset_id, asset_name, asset_type, cabinet_code
           FROM ops_asset_ref
          WHERE deleted = 0 AND asset_id IN (${placeholders})`,
        uniqueIds,
      ),
      query(
        `SELECT asset_id, redundancy_group
           FROM ops_donghuan_power
          WHERE deleted = 0 AND asset_id IN (${placeholders})`,
        uniqueIds,
      ),
      query(
        `SELECT SUM(value_num) AS load_kw,
                SUM(CASE WHEN meter_role = 'total' THEN value_num END) AS total_role_kw,
                MAX(collect_time) AS sample_time
           FROM ops_donghuan_point
          WHERE deleted = 0 AND point_type = 'power'
            AND value_num IS NOT NULL AND asset_id IN (${placeholders})`,
        uniqueIds,
      ),
      query(
        `SELECT SUM(value_num) AS total_kw,
                SUM(CASE WHEN meter_role = 'total' THEN value_num END) AS total_role_kw
           FROM ops_donghuan_point
          WHERE deleted = 0 AND point_type = 'power' AND value_num IS NOT NULL`,
      ),
      query(
        `SELECT COUNT(*) AS edges
           FROM ops_topology_rel
          WHERE deleted = 0 AND rel_type = 'power_feed'`,
      ),
    ]);

  // 多级供电存在重复计量：每侧优先使用 meter_role='total' 的计量点，
  // 该侧完全没有总计量点时退回全部功率点，避免上下级重复累加。
  const affectedTotalKw = toNumber(loadRows[0]?.total_role_kw);
  const affectedLoadKw =
    affectedTotalKw !== null
      ? affectedTotalKw
      : toNumber(loadRows[0]?.load_kw);
  const globalTotalKw = toNumber(totalRows[0]?.total_role_kw);
  const totalLoadKw =
    globalTotalKw !== null
      ? globalTotalKw
      : toNumber(totalRows[0]?.total_kw);
  const loadRatioPct =
    affectedLoadKw !== null && totalLoadKw
      ? (affectedLoadKw / totalLoadKw) * 100
      : null;
  const cabinets = new Set(
    assetRows.map((row) => row.cabinet_code).filter(Boolean),
  );
  const groups = [...new Set(
    circuitRows.map((row) => row.redundancy_group).filter(Boolean),
  )];

  const suggestions = [];
  if (groups.length > 0) suggestions.push(`切换冗余组 ${groups.join(' / ')}`);
  if (assetRows.length > 0) suggestions.push('核查下游设备与机柜影响');
  if (loadRatioPct !== null && loadRatioPct > 50) {
    suggestions.push('限制该链路新增负载');
  }

  return {
    nodeId: rootId,
    affectedAssets: uniqueIds.length,
    affectedCabinets: cabinets.size,
    affectedLoadKw: round(affectedLoadKw, 2),
    loadRatioPct: round(loadRatioPct, 2),
    suggestions,
    evidence: {
      topologyEdges: Number(relationRows[0]?.edges || 0),
      sampleTime: dateTimeText(loadRows[0]?.sample_time),
    },
  };
}

/**
 * 影响面门禁：受影响设备数超过阈值时禁止直接执行控制（方案 8.3-7）。
 * 阈值未配置或非正数时不做限制。
 */
function isImpactBlocked(affectedAssets, limit) {
  const count = Number(affectedAssets) || 0;
  const threshold = Number(limit);
  return Number.isFinite(threshold) && threshold > 0 && count > threshold;
}

async function ensureNodeExists(nodeId) {
  const id = String(nodeId).trim();
  const rows = await query(
    `SELECT 1 AS hit FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0
     UNION
     SELECT 1 AS hit FROM ops_donghuan_power WHERE asset_id = ? AND deleted = 0
     LIMIT 1`,
    [id, id],
  );
  return rows.length > 0;
}

/** 拓扑补边：幂等写入 power_feed 关系，重复提交只更新时间 */
async function addEdge({
  srcId,
  dstId,
  srcType = 'asset',
  dstType = 'asset',
  relType = 'power_feed',
  operator = 'system',
}) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_topology_rel
       (src_type, src_id, dst_type, dst_id, rel_type, source,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       update_time = VALUES(update_time), update_by = VALUES(update_by)`,
    [srcType, srcId, dstType, dstId, relType, now, now, operator, operator],
  );
  const rows = await query(
    `SELECT id, src_type, src_id, dst_type, dst_id, rel_type, source,
            create_time, update_time
       FROM ops_topology_rel
      WHERE deleted = 0 AND src_type = ? AND src_id = ? AND dst_type = ?
        AND dst_id = ? AND rel_type = ?
      LIMIT 1`,
    [srcType, srcId, dstType, dstId, relType],
  );
  return rows.length > 0 ? mapEdge(rows[0]) : null;
}

/** 拓扑完整率：进线为天然根节点，其余供电资产必须有入边 */
async function topologyCompleteness() {
  const [assetRows, incomingRows, orphanRows] = await Promise.all([
    query(
      `SELECT asset_id, circuit_type
         FROM ops_donghuan_power
        WHERE deleted = 0`,
    ),
    query(
      `SELECT DISTINCT dst_id
         FROM ops_topology_rel
        WHERE deleted = 0 AND rel_type = 'power_feed'`,
    ),
    query(
      `SELECT COUNT(*) AS cnt
         FROM ops_topology_rel r
        WHERE r.deleted = 0 AND r.rel_type = 'power_feed'
          AND (
            NOT EXISTS (
              SELECT 1 FROM ops_asset_ref a
               WHERE a.asset_id = r.src_id AND a.deleted = 0
            )
            OR NOT EXISTS (
              SELECT 1 FROM ops_asset_ref a
               WHERE a.asset_id = r.dst_id AND a.deleted = 0
            )
          )`,
    ),
  ]);

  const incoming = new Set(incomingRows.map((row) => row.dst_id));
  const total = assetRows.length;
  let covered = 0;
  const roots = [];
  const missing = [];
  for (const row of assetRows) {
    const isRoot = row.circuit_type === 'acinput';
    if (isRoot) roots.push(row.asset_id);
    if (isRoot || incoming.has(row.asset_id)) {
      covered += 1;
    } else {
      missing.push(row.asset_id);
    }
  }

  return {
    total,
    covered,
    completenessPct: total > 0 ? round((covered / total) * 100, 2) : null,
    roots,
    missing: missing.slice(0, 200),
    missingCount: missing.length,
    orphanEdges: Number(orphanRows[0]?.cnt || 0),
  };
}

module.exports = {
  loadGraph,
  buildTopology,
  runImpact,
  addEdge,
  topologyCompleteness,
  ensureNodeExists,
  isImpactBlocked,
};
