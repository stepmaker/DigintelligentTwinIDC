/**
 * 算法治理血缘引擎（方案 10.7 A5-F1 / A5-F2）
 *
 * 节点（新增四类，写 dg_lineage）：
 *   feature → model      特征口径
 *   dataset → model      评估集冻结版本
 *   model   → release    发布轨迹
 *   model   → asset      数据治理资产（按 model_code 映射）
 *
 * 约定：
 *   - 类型白名单来自治理引擎 NODE_TYPES（12 类），写入前经 ensureNodeType 校验；
 *   - dg_lineage 位于治理库，经跨 schema 名写入，不新建副本表；
 *   - 重复上报幂等（NOT EXISTS），不产生重复边。
 */
const { query, withTransaction, getGovernanceSchema } = require('../db');
const {
  NODE_TYPES,
  ensureNodeType,
} = require('../../governance/engines/lineage');

const ALGO_LINEAGE_TYPES = Object.freeze(['model', 'feature', 'dataset', 'release', 'asset']);
const EDGE_JOB_TYPES = Object.freeze({
  feature: 'algo-feature',
  dataset: 'algo-dataset',
  release: 'algo-release',
  asset: 'algo-asset',
});

/** 节点类型映射的权威表（用于 C9 可映射校验） */
const NODE_TABLES = Object.freeze({
  source: 'dg_metadata_source',
  metadata: 'dg_metadata',
  asset: 'dg_asset',
  import: 'dg_import_task',
  clean: 'dg_clean_job',
  quality: 'dg_quality_job',
  ledger: 'dg_asset_ledger',
  model: 'ops_model',
  feature: 'ops_feature',
  dataset: 'ops_scene_dataset',
  release: 'algo_release',
  component: 'tech_asset_version',
});

const OPS_TABLES = new Set([
  'ops_model',
  'ops_feature',
  'ops_scene_dataset',
  'algo_release',
  'tech_asset_version',
]);

function sanitizeSchema(value) {
  return String(value || 'itop_dg').replace(/[^A-Za-z0-9_]/g, '') || 'itop_dg';
}

function lineageTable() {
  return `\`${sanitizeSchema(getGovernanceSchema())}\`.dg_lineage`;
}

function tableRef(name) {
  return OPS_TABLES.has(name) ? `\`${name}\`` : `\`${sanitizeSchema(getGovernanceSchema())}\`.\`${name}\``;
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function makeBatchId(prefix = 'algo-lineage') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function edgeKey(edge) {
  return `${edge.upstreamType}:${edge.upstreamId}>${edge.downstreamType}:${edge.downstreamId}`;
}

/** 构造边并校验类型；非法类型直接抛错，不静默丢弃 */
function buildEdge(upstreamType, upstreamId, downstreamType, downstreamId, jobType) {
  ensureNodeType(upstreamType);
  ensureNodeType(downstreamType);
  if (!ALGO_LINEAGE_TYPES.includes(upstreamType) && !ALGO_LINEAGE_TYPES.includes(downstreamType)) {
    // 非算法治理边不应由本引擎写入
    throw new Error(`不支持的算法血缘类型组合：${upstreamType} → ${downstreamType}`);
  }
  return {
    upstreamType,
    upstreamId: String(upstreamId),
    downstreamType,
    downstreamId: String(downstreamId),
    jobType: jobType || EDGE_JOB_TYPES[upstreamType] || 'algo',
  };
}

/** 纯函数：根据资产上下文字段生成四类边（便于单元测试） */
function buildAssetEdges({
  modelId,
  featureIds = [],
  datasetId = null,
  releaseIds = [],
  assetIds = [],
}) {
  const edges = new Map();
  for (const featureId of featureIds) {
    const edge = buildEdge('feature', featureId, 'model', modelId, EDGE_JOB_TYPES.feature);
    edges.set(edgeKey(edge), edge);
  }
  if (datasetId !== null && datasetId !== undefined) {
    const edge = buildEdge('dataset', datasetId, 'model', modelId, EDGE_JOB_TYPES.dataset);
    edges.set(edgeKey(edge), edge);
  }
  for (const releaseId of releaseIds) {
    const edge = buildEdge('model', modelId, 'release', releaseId, EDGE_JOB_TYPES.release);
    edges.set(edgeKey(edge), edge);
  }
  for (const assetId of assetIds) {
    const edge = buildEdge('model', modelId, 'asset', assetId, EDGE_JOB_TYPES.asset);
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
         WHERE upstream_type = ? COLLATE utf8mb4_unicode_ci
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
      edge.upstreamType,
      edge.upstreamId,
      edge.downstreamType,
      edge.downstreamId,
    ],
  );
  return Number(result?.affectedRows || 0) === 1;
}

async function writeEdges(edges, { batchId = makeBatchId(), operator = 'system' } = {}) {
  if (!Array.isArray(edges) || edges.length === 0) {
    return { batchId, edgeCount: 0, written: 0, skipped: 0 };
  }
  const normalized = edges.map((edge) =>
    buildEdge(
      edge.upstreamType,
      edge.upstreamId,
      edge.downstreamType,
      edge.downstreamId,
      edge.jobType,
    ),
  );
  let written = 0;
  await withTransaction(async (conn) => {
    for (const edge of normalized) {
      if (await insertEdgeIfAbsent(conn, batchId, edge)) written += 1;
    }
  });
  return {
    batchId,
    edgeCount: normalized.length,
    written,
    skipped: normalized.length - written,
    operator,
  };
}

/** 加载算法资产上下文：模型/特征/数据集/发布/资产节点 */
async function loadAssetContext(algoCode) {
  const rows = await query(
    `SELECT a.id AS asset_id, a.algo_code, a.model_id, m.model_code, m.model_name,
            m.version, m.feature_codes, m.dataset_id
       FROM algo_asset a
       JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
      WHERE a.deleted = 0 AND a.algo_code = ?
      LIMIT 1`,
    [algoCode],
  );
  const asset = rows[0];
  if (!asset) return null;

  const featureCodes = (parseJson(asset.feature_codes) || []).map(String);
  const featureRows = featureCodes.length > 0
    ? await query(
        `SELECT f.id, f.feature_code, f.version
           FROM ops_feature f
           JOIN (
             SELECT feature_code, MAX(version) AS max_version
               FROM ops_feature
              WHERE deleted = 0 AND feature_code IN (${featureCodes.map(() => '?').join(', ')})
              GROUP BY feature_code
           ) latest
             ON latest.feature_code = f.feature_code AND latest.max_version = f.version
          WHERE f.deleted = 0`,
        featureCodes,
      )
    : [];

  const releaseRows = await query(
    'SELECT id FROM algo_release WHERE model_id = ? AND deleted = 0',
    [asset.model_id],
  );

  const assetRows = await query(
    `SELECT id FROM \`${sanitizeSchema(getGovernanceSchema())}\`.dg_asset
      WHERE external_id = ? COLLATE utf8mb4_unicode_ci
         OR asset_code = ? COLLATE utf8mb4_unicode_ci`,
    [asset.model_code, asset.model_code],
  );

  return {
    algoCode: asset.algo_code,
    modelId: asset.model_id,
    modelCode: asset.model_code,
    modelName: asset.model_name,
    modelVersion: asset.version,
    datasetId: asset.dataset_id ? Number(asset.dataset_id) : null,
    featureIds: featureRows.map((row) => Number(row.id)),
    featureCodes: featureRows.map((row) => row.feature_code),
    releaseIds: releaseRows.map((row) => Number(row.id)),
    assetIds: assetRows.map((row) => Number(row.id)),
  };
}

/** 上报算法资产血缘（资产详情页“重新上报”与定时回填共用） */
async function reportAssetLineage(algoCode, { operator = 'system' } = {}) {
  const context = await loadAssetContext(algoCode);
  if (!context) {
    const error = new Error('算法资产不存在或模型已删除');
    error.code = 'ALGO_ASSET_NOT_FOUND';
    throw error;
  }
  const edges = buildAssetEdges(context);
  const result = await writeEdges(edges, { operator });
  return {
    algoCode: context.algoCode,
    modelId: context.modelId,
    ...result,
    nodes: {
      features: context.featureIds.length,
      datasets: context.datasetId ? 1 : 0,
      releases: context.releaseIds.length,
      assets: context.assetIds.length,
    },
    edges,
  };
}

async function loadNodeDetails(nodeType, ids) {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => '?').join(', ');
  const dg = sanitizeSchema(getGovernanceSchema());
  let rows = [];
  if (nodeType === 'feature') {
    rows = await query(
      `SELECT id, feature_code, feature_name, version, status, scene_code
         FROM ops_feature WHERE id IN (${placeholders}) AND deleted = 0`,
      ids,
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        {
          label: row.feature_name || row.feature_code,
          details: {
            featureCode: row.feature_code,
            featureVersion: Number(row.version),
            status: Number(row.status),
            sceneCode: row.scene_code,
          },
        },
      ]),
    );
  }
  if (nodeType === 'dataset') {
    rows = await query(
      `SELECT id, dataset_code, dataset_name, version, status, sample_count, checksum
         FROM ops_scene_dataset WHERE id IN (${placeholders}) AND deleted = 0`,
      ids,
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        {
          label: row.dataset_name || row.dataset_code,
          details: {
            datasetCode: row.dataset_code,
            datasetVersion: Number(row.version),
            status: row.status,
            sampleCount: Number(row.sample_count || 0),
            checksum: row.checksum,
          },
        },
      ]),
    );
  }
  if (nodeType === 'release') {
    rows = await query(
      `SELECT id, release_no, channel, model_version, started_at, ended_at
         FROM algo_release WHERE id IN (${placeholders}) AND deleted = 0`,
      ids,
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        {
          label: `发布 ${row.release_no}`,
          details: {
            releaseNo: row.release_no,
            channel: row.channel,
            modelVersion: row.model_version,
            startedAt: row.started_at,
            endedAt: row.ended_at,
          },
        },
      ]),
    );
  }
  if (nodeType === 'asset') {
    rows = await query(
      `SELECT id, asset_code, asset_name, entity_type, quality_status
         FROM \`${dg}\`.dg_asset WHERE id IN (${placeholders})`,
      ids,
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        {
          label: row.asset_name || row.asset_code,
          details: {
            assetCode: row.asset_code,
            entityType: row.entity_type,
            qualityStatus: row.quality_status,
          },
        },
      ]),
    );
  }
  return new Map();
}

function mapEdge(row) {
  return {
    batchId: row.batch_id,
    jobType: row.job_type,
    upstreamType: row.upstream_type,
    upstreamId: String(row.upstream_id),
    downstreamType: row.downstream_type,
    downstreamId: String(row.downstream_id),
    createTime: row.create_time,
  };
}

/** 查询资产上下游：特征/数据集（上游）、发布/资产（下游） */
async function getAssetLineage(algoCode) {
  const context = await loadAssetContext(algoCode);
  if (!context) {
    const error = new Error('算法资产不存在或模型已删除');
    error.code = 'ALGO_ASSET_NOT_FOUND';
    throw error;
  }

  const pairs = [{ type: 'model', id: context.modelId }];
  for (const id of context.featureIds) pairs.push({ type: 'feature', id });
  if (context.datasetId) pairs.push({ type: 'dataset', id: context.datasetId });
  for (const id of context.releaseIds) pairs.push({ type: 'release', id });
  for (const id of context.assetIds) pairs.push({ type: 'asset', id });

  const where = pairs
    .map(
      () =>
        '(upstream_type = ? COLLATE utf8mb4_unicode_ci AND upstream_id = ? COLLATE utf8mb4_unicode_ci) OR (downstream_type = ? COLLATE utf8mb4_unicode_ci AND downstream_id = ? COLLATE utf8mb4_unicode_ci)',
    )
    .join(' OR ');
  const params = pairs.flatMap((pair) => [pair.type, String(pair.id), pair.type, String(pair.id)]);
  const rows = await query(
    `SELECT CAST(upstream_type AS CHAR) AS upstream_type,
            CAST(upstream_id AS CHAR) AS upstream_id,
            CAST(downstream_type AS CHAR) AS downstream_type,
            CAST(downstream_id AS CHAR) AS downstream_id,
            batch_id, job_type, create_time
       FROM ${lineageTable()}
      WHERE ${where}
      ORDER BY create_time DESC, id DESC
      LIMIT 500`,
    params,
  );
  const edges = rows.map(mapEdge);

  const collect = (predicate) => {
    const ids = new Set();
    for (const edge of edges) {
      const id = predicate(edge);
      if (id !== null && id !== undefined) ids.add(String(id));
    }
    return [...ids];
  };

  const featureIds = collect((edge) =>
    edge.upstreamType === 'feature' && edge.downstreamType === 'model' ? edge.upstreamId : null,
  );
  const datasetIds = collect((edge) =>
    edge.upstreamType === 'dataset' && edge.downstreamType === 'model' ? edge.upstreamId : null,
  );
  const releaseIds = collect((edge) =>
    edge.upstreamType === 'model' && edge.downstreamType === 'release' ? edge.downstreamId : null,
  );
  const assetIds = collect((edge) =>
    edge.upstreamType === 'model' && edge.downstreamType === 'asset' ? edge.downstreamId : null,
  );

  const [featureDetails, datasetDetails, releaseDetails, assetDetails] = await Promise.all([
    loadNodeDetails('feature', featureIds),
    loadNodeDetails('dataset', datasetIds),
    loadNodeDetails('release', releaseIds),
    loadNodeDetails('asset', assetIds),
  ]);

  const toNode = (type, details) => (id) => {
    const mapped = details.get(String(id));
    return {
      nodeType: type,
      nodeId: String(id),
      label: mapped?.label || `${type}:${id}`,
      details: mapped?.details || {},
      mapped: Boolean(mapped),
    };
  };

  return {
    algoCode: context.algoCode,
    model: {
      nodeType: 'model',
      nodeId: String(context.modelId),
      modelCode: context.modelCode,
      modelName: context.modelName,
      modelVersion: context.modelVersion,
    },
    upstream: {
      features: featureIds.map(toNode('feature', featureDetails)),
      datasets: datasetIds.map(toNode('dataset', datasetDetails)),
    },
    downstream: {
      releases: releaseIds.map(toNode('release', releaseDetails)),
      assets: assetIds.map(toNode('asset', assetDetails)),
    },
    edges,
    reported: edges.length > 0,
    hint: edges.length > 0 ? null : '尚未上报血缘，可点击“重新上报血缘”生成上下游关系',
    sourceTable: 'dg_lineage',
    computedAt: new Date().toISOString(),
  };
}

/**
 * C9 证据：非法类型边 + 各类型不可映射（孤儿）边。
 * @param {Function} queryFn 可注入查询函数，便于单元测试
 */
async function countLineageIssues(queryFn = query) {
  const dg = sanitizeSchema(getGovernanceSchema());
  const table = `\`${dg}\`.dg_lineage`;
  const placeholders = NODE_TYPES.map(() => '? COLLATE utf8mb4_unicode_ci').join(', ');
  const invalidRows = await queryFn(
    `SELECT COUNT(*) AS total FROM ${table}
      WHERE upstream_type NOT IN (${placeholders})
         OR downstream_type NOT IN (${placeholders})`,
    [...NODE_TYPES, ...NODE_TYPES],
  );
  const invalidTypeEdges = Number(invalidRows[0]?.total || 0);

  const byType = [];
  let orphanEdges = 0;
  for (const [type, tableName] of Object.entries(NODE_TABLES)) {
    const rows = await queryFn(
      `SELECT COUNT(*) AS total FROM ${table}
        WHERE (upstream_type = ? COLLATE utf8mb4_unicode_ci AND upstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM ${tableRef(tableName)}))
           OR (downstream_type = ? COLLATE utf8mb4_unicode_ci AND downstream_id NOT IN (SELECT CAST(id AS CHAR) COLLATE utf8mb4_unicode_ci FROM ${tableRef(tableName)}))`,
      [type, type],
    );
    const total = Number(rows[0]?.total || 0);
    if (total > 0) byType.push({ nodeType: type, unmappedEdges: total });
    orphanEdges += total;
  }

  return {
    invalidTypeEdges,
    orphanEdges,
    totalIssues: invalidTypeEdges + orphanEdges,
    byType,
  };
}

module.exports = {
  ALGO_LINEAGE_TYPES,
  EDGE_JOB_TYPES,
  NODE_TABLES,
  buildEdge,
  buildAssetEdges,
  writeEdges,
  loadAssetContext,
  reportAssetLineage,
  getAssetLineage,
  countLineageIssues,
  sanitizeSchema,
  lineageTable,
};
