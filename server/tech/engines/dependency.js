/**
 * 技术依赖拓扑引擎（方案 3.3 / 8 / T1）
 *
 * 不新建拓扑表：依赖边写入治理库 dg_lineage，
 *   upstream_type / downstream_type 固定 'component'（节点 id = tech_asset_version.id），
 *   job_type 固定 'tech-dependency'，重复上报幂等（NOT EXISTS，不产生重复边）。
 *
 * 节点类型白名单来自治理引擎（12 类，含 component），写入前经 ensureNodeType 校验；
 * 读取时只取 component 两侧的边，避免与数据治理血缘混淆。
 */
const { query, withTransaction, getGovernanceSchema } = require('../db');
const { OpsError } = require('../../ops/middleware/errors');
const { ensureNodeType } = require('../../governance/engines/lineage');
const { getTechConfig } = require('../config');

const COMPONENT = 'component';
const JOB_TYPE = getTechConfig().dependency.jobType || 'tech-dependency';
const MAX_DEPTH = 5;
const FRONTIER_BATCH_SIZE = 200;

function sanitizeSchema(value) {
  return String(value || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '') || 'itop_dg';
}

function lineageTable() {
  return `\`${sanitizeSchema(getGovernanceSchema())}\`.dg_lineage`;
}

function makeBatchId() {
  return `${JOB_TYPE}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function edgeKey(edge) {
  return `${edge.upstreamType}:${edge.upstreamId}>${edge.downstreamType}:${edge.downstreamId}`;
}

function toPositiveId(value, label) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new OpsError('OPS-4001', `${label}非法：${value}`, 400);
  }
  return parsed;
}

/** 纯函数：构造依赖边（去重、禁止自依赖），便于单元测试 */
function buildDependencyEdges(upstreamVersionId, downstreamVersionIds = []) {
  const upstreamId = toPositiveId(upstreamVersionId, 'upstreamVersionId');
  const edges = new Map();
  for (const raw of downstreamVersionIds) {
    const downstreamId = toPositiveId(raw, 'downstreamVersionId');
    if (downstreamId === upstreamId) {
      throw new OpsError('OPS-4001', '依赖边不允许指向自身', 400);
    }
    const edge = {
      upstreamType: COMPONENT,
      upstreamId: String(upstreamId),
      downstreamType: COMPONENT,
      downstreamId: String(downstreamId),
      jobType: JOB_TYPE,
    };
    ensureNodeType(edge.upstreamType);
    ensureNodeType(edge.downstreamType);
    edges.set(edgeKey(edge), edge);
  }
  return [...edges.values()];
}

/** 幂等写入：同一四元组已存在则跳过 */
async function insertEdgeIfAbsent(conn, batchId, edge) {
  const table = lineageTable();
  const [result] = await conn.execute(
    `INSERT INTO ${table}
       (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
     SELECT ?, ?, ?, ?, ?, ?, NOW() FROM DUAL
      WHERE NOT EXISTS (
        SELECT 1 FROM ${table}
         WHERE job_type = ? COLLATE utf8mb4_unicode_ci
           AND upstream_type = ? COLLATE utf8mb4_unicode_ci
           AND upstream_id = ? COLLATE utf8mb4_unicode_ci
           AND downstream_type = ? COLLATE utf8mb4_unicode_ci
           AND downstream_id = ? COLLATE utf8mb4_unicode_ci
      )`,
    [
      batchId,
      edge.jobType,
      edge.upstreamType,
      edge.upstreamId,
      edge.downstreamType,
      edge.downstreamId,
      edge.jobType,
      edge.upstreamType,
      edge.upstreamId,
      edge.downstreamType,
      edge.downstreamId,
    ],
  );
  return Number(result?.affectedRows || 0) === 1;
}

async function writeDependencyEdges(edges, options = {}) {
  const batchId = options.batchId || makeBatchId();
  if (!Array.isArray(edges) || edges.length === 0) {
    return { batchId, edgeCount: 0, written: 0, skipped: 0, edges: [] };
  }
  let written = 0;
  await withTransaction(async (conn) => {
    for (const edge of edges) {
      if (await insertEdgeIfAbsent(conn, batchId, edge)) written += 1;
    }
  });
  return {
    batchId,
    edgeCount: edges.length,
    written,
    skipped: edges.length - written,
    edges,
  };
}

/** 校验版本存在并归属同一资产（versionIds 可为空） */
async function assertVersionsExist(versionIds, assetId) {
  if (versionIds.length === 0) return;
  const placeholders = versionIds.map(() => '?').join(', ');
  const rows = await query(
    `SELECT v.id, v.asset_id, v.version, a.asset_code
       FROM tech_asset_version v
       JOIN tech_asset a ON a.id = v.asset_id AND a.deleted = 0
      WHERE v.id IN (${placeholders})`,
    versionIds,
  );
  const found = new Map(rows.map((row) => [Number(row.id), row]));
  for (const id of versionIds) {
    const row = found.get(Number(id));
    if (!row) {
      throw new OpsError('OPS-4040', `资产版本不存在：${id}`, 404);
    }
    if (assetId !== undefined && assetId !== null && Number(row.asset_id) !== Number(assetId)) {
      throw new OpsError(
        'OPS-4001',
        `版本 ${id} 不属于资产 ${row.asset_code}，禁止跨资产建立依赖`,
        400,
      );
    }
  }
}

/**
 * 解析锚点版本：显式 id → 显式版本号 → 最新版本（按发布日期与 id 倒序）。
 * current_version 仅用于展示，可能与版本表不同步，不作为拓扑锚点。
 */
async function resolveAnchorVersion(asset, { versionId, version } = {}) {
  if (versionId !== undefined && versionId !== null && versionId !== '') {
    const rows = await query(
      `SELECT id, asset_id, version, status FROM tech_asset_version
        WHERE id = ? AND asset_id = ?`,
      [toPositiveId(versionId, 'versionId'), asset.id],
    );
    if (!rows[0]) throw new OpsError('OPS-4040', `资产版本不存在：${versionId}`, 404);
    return rows[0];
  }
  if (version) {
    const rows = await query(
      'SELECT id, asset_id, version, status FROM tech_asset_version WHERE asset_id = ? AND version = ?',
      [asset.id, version],
    );
    if (!rows[0]) throw new OpsError('OPS-4040', `资产版本不存在：${version}`, 404);
    return rows[0];
  }
  const latest = await query(
    `SELECT id, asset_id, version, status FROM tech_asset_version
      WHERE asset_id = ?
      ORDER BY COALESCE(release_date, '1970-01-01') DESC, id DESC
      LIMIT 1`,
    [asset.id],
  );
  if (!latest[0]) {
    throw new OpsError('OPS-4090', '资产尚无版本，无法查看或上报依赖', 409);
  }
  return latest[0];
}

/** 版本节点详情（含所属资产编码名称），批量查询 */
async function loadComponentDetails(ids) {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await query(
    `SELECT v.id, v.asset_id, v.version, v.status, v.release_date, v.eol_date,
            v.image_digest, a.asset_code, a.asset_name, a.category
       FROM tech_asset_version v
       JOIN tech_asset a ON a.id = v.asset_id
      WHERE v.id IN (${placeholders})`,
    ids,
  );
  return new Map(
    rows.map((row) => [
      String(row.id),
      {
        nodeId: String(row.id),
        nodeType: COMPONENT,
        label: `${row.asset_name} v${row.version}`,
        assetId: Number(row.asset_id),
        assetCode: row.asset_code,
        assetName: row.asset_name,
        category: row.category,
        version: row.version,
        status: row.status,
        releaseDate: row.release_date,
        eolDate: row.eol_date,
        imageDigest: row.image_digest,
      },
    ]),
  );
}

function normalizeDepth(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 3;
  return Math.min(MAX_DEPTH, Math.max(1, Math.trunc(parsed)));
}

/** 逐层扩展依赖边；visited 同时防环与取最短层级 */
async function traverse(anchorId, direction, depth) {
  const visited = new Set([String(anchorId)]);
  const nodes = new Map([[String(anchorId), { id: String(anchorId), layer: 0 }]]);
  const edges = [];
  let frontier = [String(anchorId)];
  let truncated = false;

  for (let layer = 1; layer <= depth && frontier.length > 0; layer += 1) {
    const nextFrontier = [];
    for (let offset = 0; offset < frontier.length; offset += FRONTIER_BATCH_SIZE) {
      const batch = frontier.slice(offset, offset + FRONTIER_BATCH_SIZE);
      const placeholders = batch.map(() => '?').join(', ');
      const near = direction === 'up' ? 'downstream' : 'upstream';
      const far = direction === 'up' ? 'upstream' : 'downstream';
      const rows = await query(
        `SELECT CAST(upstream_id AS CHAR) AS upstream_id,
                CAST(downstream_id AS CHAR) AS downstream_id,
                batch_id, job_type, create_time
           FROM ${lineageTable()}
          WHERE job_type = ? COLLATE utf8mb4_unicode_ci
            AND upstream_type = ? COLLATE utf8mb4_unicode_ci
            AND downstream_type = ? COLLATE utf8mb4_unicode_ci
            AND ${near}_id IN (${placeholders})
          ORDER BY id ASC`,
        [JOB_TYPE, COMPONENT, COMPONENT, ...batch],
      );
      for (const row of rows) {
        const from = String(row.upstream_id);
        const to = String(row.downstream_id);
        const farId = direction === 'up' ? from : to;
        edges.push({
          from: { type: COMPONENT, id: from },
          to: { type: COMPONENT, id: to },
          jobType: row.job_type,
          batchId: row.batch_id,
          direction,
          layer,
        });
        if (visited.has(farId)) continue;
        visited.add(farId);
        nodes.set(farId, { id: farId, layer, direction });
        nextFrontier.push(farId);
      }
    }
    if (layer === depth && nextFrontier.length > 0) truncated = true;
    frontier = nextFrontier;
  }
  return { nodes, edges, truncated };
}

function uniqueEdges(edges) {
  const map = new Map();
  for (const edge of edges) {
    const key = `${edge.from.type}:${edge.from.id}>${edge.to.type}:${edge.to.id}`;
    const existing = map.get(key);
    // 同一对节点可能同时出现在上下游两个方向，保留最长层级
    if (!existing || existing.layer < edge.layer) map.set(key, edge);
  }
  return [...map.values()];
}

/**
 * 依赖拓扑：锚点版本 + 上下游层级。
 * @param {object} asset tech_asset 行
 * @param {object} options versionId/version/direction/depth
 */
async function getDependencyGraph(asset, options = {}) {
  const direction = ['up', 'down', 'both'].includes(options.direction)
    ? options.direction
    : 'both';
  const depth = normalizeDepth(options.depth);
  const anchor = await resolveAnchorVersion(asset, options);

  const up = direction === 'up' || direction === 'both'
    ? await traverse(anchor.id, 'up', depth)
    : { nodes: new Map(), edges: [], truncated: false };
  const down = direction === 'down' || direction === 'both'
    ? await traverse(anchor.id, 'down', depth)
    : { nodes: new Map(), edges: [], truncated: false };

  const nodeMeta = new Map();
  for (const source of [up.nodes, down.nodes]) {
    for (const [id, node] of source) {
      const existing = nodeMeta.get(id);
      nodeMeta.set(id, {
        id,
        layer: existing ? Math.min(existing.layer, node.layer) : node.layer,
        directions: existing
          ? [...new Set([...existing.directions, node.direction || 'anchor'])]
          : [node.direction || 'anchor'],
      });
    }
  }
  nodeMeta.set(String(anchor.id), { id: String(anchor.id), layer: 0, directions: ['anchor'] });

  const details = await loadComponentDetails([...nodeMeta.keys()].map(Number));
  const nodes = [...nodeMeta.values()].map((node) => ({
    ...(details.get(node.id) || {
      nodeId: node.id,
      nodeType: COMPONENT,
      label: `未知组件 ${node.id}`,
      mapped: false,
    }),
    layer: node.layer,
    directions: node.directions,
  }));

  const edges = uniqueEdges([...up.edges, ...down.edges]);
  const upstreamNodes = nodes.filter((node) => node.directions.includes('up'));
  const downstreamNodes = nodes.filter((node) => node.directions.includes('down'));

  return {
    anchor: {
      versionId: String(anchor.id),
      version: anchor.version,
      status: anchor.status,
      assetCode: asset.asset_code,
      assetName: asset.asset_name,
      assetId: Number(asset.id),
    },
    direction,
    depth,
    nodes,
    edges,
    layers: {
      upstream: groupByLayer(upstreamNodes),
      downstream: groupByLayer(downstreamNodes),
    },
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      upstreamCount: upstreamNodes.length,
      downstreamCount: downstreamNodes.length,
      maxLayer: nodes.reduce((max, node) => Math.max(max, node.layer), 0),
      orphanNodes: nodes.filter((node) => node.mapped === false).length,
      truncated: up.truncated || down.truncated,
    },
  };
}

function groupByLayer(nodes) {
  const layers = [];
  for (const node of nodes) {
    const index = Math.max(0, node.layer - 1);
    if (!layers[index]) layers[index] = [];
    layers[index].push(node);
  }
  return layers.filter(Boolean);
}

/** 上报依赖：校验版本归属后幂等写入 */
async function reportDependencies(asset, payload = {}, options = {}) {
  const downstreamRaw = payload.downstreamVersionIds
    || payload.downstreamIds
    || [];
  if (!Array.isArray(downstreamRaw)) {
    throw new OpsError('OPS-4001', 'downstreamVersionIds 必须为数组', 400);
  }
  const upstreamVersionId = payload.upstreamVersionId
    || (await resolveAnchorVersion(asset, payload)).id;
  const downstreamIds = [...new Set(downstreamRaw.map((item) => toPositiveId(item, 'downstreamVersionId')))];
  if (downstreamIds.length === 0) {
    throw new OpsError('OPS-4001', '至少提供一个下游版本（downstreamVersionIds）', 400);
  }
  await assertVersionsExist([Number(upstreamVersionId)], asset.id);
  await assertVersionsExist(downstreamIds);

  const edges = buildDependencyEdges(upstreamVersionId, downstreamIds);
  const result = await writeDependencyEdges(edges, { operator: options.operator });
  return {
    assetCode: asset.asset_code,
    upstreamVersionId: Number(upstreamVersionId),
    ...result,
  };
}

/**
 * T8 机检：技术依赖边类型非法 + 孤儿边（component id 不在 tech_asset_version）。
 * @param {Function} [queryFn] 可注入查询函数（单元测试用）
 */
async function countDependencyIssues(queryFn = query) {
  const table = lineageTable();
  const invalidRows = await queryFn(
    `SELECT COUNT(*) AS total FROM ${table}
      WHERE job_type = ? COLLATE utf8mb4_unicode_ci
        AND (upstream_type <> ? COLLATE utf8mb4_unicode_ci
          OR downstream_type <> ? COLLATE utf8mb4_unicode_ci)`,
    [JOB_TYPE, COMPONENT, COMPONENT],
  );
  const orphanRows = await queryFn(
    `SELECT COUNT(*) AS total FROM ${table}
      WHERE job_type = ? COLLATE utf8mb4_unicode_ci
        AND (
          (upstream_type = ? COLLATE utf8mb4_unicode_ci
            AND upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM tech_asset_version))
          OR
          (downstream_type = ? COLLATE utf8mb4_unicode_ci
            AND downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM tech_asset_version))
        )`,
    [JOB_TYPE, COMPONENT, COMPONENT],
  );
  const invalidTypeEdges = Number(invalidRows[0]?.total || 0);
  const orphanEdges = Number(orphanRows[0]?.total || 0);
  return {
    jobType: JOB_TYPE,
    nodeType: COMPONENT,
    invalidTypeEdges,
    orphanEdges,
    totalIssues: invalidTypeEdges + orphanEdges,
  };
}

module.exports = {
  COMPONENT,
  JOB_TYPE,
  MAX_DEPTH,
  buildDependencyEdges,
  edgeKey,
  writeDependencyEdges,
  assertVersionsExist,
  resolveAnchorVersion,
  getDependencyGraph,
  reportDependencies,
  countDependencyIssues,
  normalizeDepth,
  lineageTable,
};
