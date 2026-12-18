/**
 * S5 血缘引擎：写 dg_lineage + 防环分层查询
 *
 * 节点类型（12 类）：
 *   source / metadata / asset / import / clean / quality / ledger
 *   model / feature / dataset / release（A5 算法治理扩展）
 *   component（技术治理依赖节点，id = tech_asset_version.id）
 * 边：upstream_type + upstream_id → downstream_type + downstream_id
 */
const { query, withTransaction } = require('../db');

const NODE_TYPES = Object.freeze([
  'source',
  'metadata',
  'asset',
  'import',
  'clean',
  'quality',
  'ledger',
  'model',
  'feature',
  'dataset',
  'release',
  'component',
]);

/** 算法治理四类节点的权威表位于运维库，需跨 schema 只读 */
const OPS_SCHEMA = String(process.env.OPS_DB_NAME || 'itop_ops').replace(/[^A-Za-z0-9_]/g, '') || 'itop_ops';
const opsTable = (name) => `\`${OPS_SCHEMA}\`.\`${name}\``;

function ensureNodeType(nodeType) {
  if (!NODE_TYPES.includes(nodeType)) {
    throw new Error(`未知节点类型 ${nodeType}`);
  }
}

async function writeEdges(conn, batchId, edges) {
  if (!edges || edges.length === 0) return 0;
  const placeholders = edges.map(() => '(?, ?, ?, ?, ?, ?, NOW())').join(', ');
  const params = [];
  for (const edge of edges) {
    ensureNodeType(edge.upstreamType);
    ensureNodeType(edge.downstreamType);
    params.push(
      batchId,
      edge.jobType || 'collect',
      edge.upstreamType,
      String(edge.upstreamId),
      edge.downstreamType,
      String(edge.downstreamId),
    );
  }
  await conn.execute(
    `INSERT INTO dg_lineage
       (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
     VALUES ${placeholders}`,
    params,
  );
  return edges.length;
}

async function appendLineage(batchId, jobType, edges) {
  return withTransaction(async (conn) => {
    await writeEdges(conn, batchId, [{ jobType, ...edges }]);
  });
}

const MAX_DEPTH = 5;
const FRONTIER_BATCH_SIZE = 200;
const SEARCH_NODE_TYPES = Object.freeze([
  'asset',
  'source',
  'metadata',
  'import',
  'clean',
  'quality',
  'ledger',
  'model',
  'feature',
  'dataset',
  'release',
  'component',
]);

function nodeKey(type, id) {
  return `${type}:${String(id)}`;
}

function fallbackLabel(type, id) {
  return `${type}:${String(id)}`;
}

function joinDescription(...values) {
  return values
    .filter((value) => value !== undefined && value !== null && String(value).trim())
    .map(String)
    .join(' · ');
}

function nullableNumber(value) {
  return value === undefined || value === null ? null : Number(value);
}

const NODE_DEFINITIONS = Object.freeze({
  asset: {
    table: 'dg_asset',
    columns:
      'id, asset_name, asset_code, entity_type, external_id, datacenter_code, cabinet_code, management_ip, quality_status',
    searchColumns: ['asset_code', 'asset_name', 'external_id'],
    map(row) {
      return {
        label: row.asset_name || row.asset_code || fallbackLabel('asset', row.id),
        description: joinDescription(
          row.asset_code,
          row.entity_type,
          row.datacenter_code,
          row.cabinet_code,
          row.management_ip,
        ),
        details: {
          assetName: row.asset_name ?? null,
          assetCode: row.asset_code ?? null,
          entityType: row.entity_type ?? null,
          externalId: row.external_id ?? null,
          datacenterCode: row.datacenter_code ?? null,
          cabinetCode: row.cabinet_code ?? null,
          managementIp: row.management_ip ?? null,
          qualityStatus: row.quality_status ?? null,
        },
      };
    },
  },
  source: {
    table: 'dg_metadata_source',
    columns: 'id, source_name, source_code, source_type, base_url, status',
    searchColumns: ['source_code', 'source_name'],
    map(row) {
      return {
        label: row.source_name || row.source_code || fallbackLabel('source', row.id),
        description: joinDescription(row.source_code, row.source_type, row.base_url),
        details: {
          sourceName: row.source_name ?? null,
          sourceCode: row.source_code ?? null,
          sourceType: row.source_type ?? null,
          baseUrl: row.base_url ?? null,
          status: row.status ?? null,
        },
      };
    },
  },
  metadata: {
    table: 'dg_metadata',
    columns:
      'id, entity_name, entity_code, source_id, itop_class, owner, quality_score, last_sync_time',
    searchColumns: ['entity_code', 'entity_name'],
    map(row) {
      return {
        label: row.entity_name || row.entity_code || fallbackLabel('metadata', row.id),
        description: joinDescription(row.entity_code, row.itop_class, row.owner),
        details: {
          entityName: row.entity_name ?? null,
          entityCode: row.entity_code ?? null,
          sourceId: row.source_id ?? null,
          itopClass: row.itop_class ?? null,
          owner: row.owner ?? null,
          qualityScore: nullableNumber(row.quality_score),
          lastSyncTime: row.last_sync_time ?? null,
        },
      };
    },
  },
  import: {
    table: 'dg_import_task',
    columns:
      'id, import_code, entity_code, file_name, import_mode, run_status, insert_count, update_count, skip_count, operator, batch_id, start_time, end_time',
    hasDeleted: false,
    searchColumns: ['import_code', 'file_name'],
    map(row) {
      return {
        label: row.file_name || row.import_code || fallbackLabel('import', row.id),
        description: joinDescription(
          row.import_code,
          row.entity_code,
          row.run_status,
          row.operator,
        ),
        details: {
          importCode: row.import_code ?? null,
          entityCode: row.entity_code ?? null,
          fileName: row.file_name ?? null,
          importMode: row.import_mode ?? null,
          runStatus: row.run_status ?? null,
          insertCount: nullableNumber(row.insert_count),
          updateCount: nullableNumber(row.update_count),
          skipCount: nullableNumber(row.skip_count),
          operator: row.operator ?? null,
          batchId: row.batch_id ?? null,
          startTime: row.start_time ?? null,
          endTime: row.end_time ?? null,
        },
      };
    },
  },
  clean: {
    table: 'dg_clean_job',
    columns: 'id, job_name, job_code, entity_code, status, last_run_at, last_status',
    searchColumns: ['job_code', 'job_name'],
    map(row) {
      return {
        label: row.job_name || row.job_code || fallbackLabel('clean', row.id),
        description: joinDescription(row.job_code, row.entity_code),
        details: {
          jobName: row.job_name ?? null,
          jobCode: row.job_code ?? null,
          entityCode: row.entity_code ?? null,
          status: row.status ?? null,
          lastRunAt: row.last_run_at ?? null,
          lastStatus: row.last_status ?? null,
        },
      };
    },
  },
  quality: {
    table: 'dg_quality_job',
    columns:
      'id, job_name, job_code, entity_code, status, last_run_at, last_status, last_score',
    searchColumns: ['job_code', 'job_name'],
    map(row) {
      return {
        label: row.job_name || row.job_code || fallbackLabel('quality', row.id),
        description: joinDescription(row.job_code, row.entity_code),
        details: {
          jobName: row.job_name ?? null,
          jobCode: row.job_code ?? null,
          entityCode: row.entity_code ?? null,
          status: row.status ?? null,
          lastRunAt: row.last_run_at ?? null,
          lastStatus: row.last_status ?? null,
          lastScore: nullableNumber(row.last_score),
        },
      };
    },
  },
  ledger: {
    table: 'dg_asset_ledger',
    columns: 'id, snapshot_date, entity_type, external_id',
    hasDeleted: false,
    searchColumns: ['external_id', 'entity_type'],
    map(row) {
      const snapshotDate = row.snapshot_date
        ? String(row.snapshot_date).slice(0, 10)
        : null;
      return {
        label: `台账快照 ${snapshotDate || ''} ${row.entity_type || ''}`.trim(),
        description: joinDescription(snapshotDate, row.entity_type, row.external_id),
        details: {
          snapshotDate,
          entityType: row.entity_type ?? null,
          externalId: row.external_id ?? null,
        },
      };
    },
  },
  /* ------------------ A5 算法治理扩展节点（跨 schema 只读） ------------------ */
  model: {
    table: opsTable('ops_model'),
    columns:
      'id, model_code, model_name, scene_code, version, status, model_type, owner_name',
    searchColumns: ['model_code', 'model_name'],
    map(row) {
      return {
        label: `${row.model_name || row.model_code} v${row.version}`,
        description: joinDescription(row.model_code, row.scene_code, row.status),
        details: {
          modelCode: row.model_code ?? null,
          modelName: row.model_name ?? null,
          sceneCode: row.scene_code ?? null,
          modelVersion: row.version ?? null,
          status: row.status ?? null,
          modelType: row.model_type ?? null,
          ownerName: row.owner_name ?? null,
        },
      };
    },
  },
  feature: {
    table: opsTable('ops_feature'),
    columns: 'id, feature_code, feature_name, scene_code, feature_type, version, status',
    searchColumns: ['feature_code', 'feature_name'],
    map(row) {
      return {
        label: row.feature_name || row.feature_code || fallbackLabel('feature', row.id),
        description: joinDescription(row.feature_code, row.feature_type, `v${row.version}`),
        details: {
          featureCode: row.feature_code ?? null,
          featureName: row.feature_name ?? null,
          sceneCode: row.scene_code ?? null,
          featureType: row.feature_type ?? null,
          featureVersion: row.version === undefined ? null : Number(row.version),
          status: row.status === undefined ? null : Number(row.status),
        },
      };
    },
  },
  dataset: {
    table: opsTable('ops_scene_dataset'),
    columns: 'id, dataset_code, dataset_name, scene_code, version, status, sample_count, checksum',
    searchColumns: ['dataset_code', 'dataset_name'],
    map(row) {
      return {
        label: row.dataset_name || row.dataset_code || fallbackLabel('dataset', row.id),
        description: joinDescription(row.dataset_code, row.scene_code, `v${row.version}`, row.status),
        details: {
          datasetCode: row.dataset_code ?? null,
          datasetName: row.dataset_name ?? null,
          sceneCode: row.scene_code ?? null,
          datasetVersion: row.version === undefined ? null : Number(row.version),
          status: row.status ?? null,
          sampleCount: nullableNumber(row.sample_count),
          checksum: row.checksum ?? null,
        },
      };
    },
  },
  release: {
    table: opsTable('algo_release'),
    columns: 'id, release_no, model_version, channel, started_at, ended_at',
    searchColumns: ['release_no'],
    map(row) {
      return {
        label: `发布 ${row.release_no || fallbackLabel('release', row.id)}`,
        description: joinDescription(row.channel, `v${row.model_version}`, row.started_at),
        details: {
          releaseNo: row.release_no ?? null,
          modelVersion: row.model_version ?? null,
          channel: row.channel ?? null,
          startedAt: row.started_at ?? null,
          endedAt: row.ended_at ?? null,
        },
      };
    },
  },
  /* ------------------ T1 技术治理：依赖组件节点（运维库 tech_asset_version） ------------------ */
  component: {
    table: opsTable('tech_asset_version'),
    columns: 'id, asset_id, version, status, release_date, eol_date, image_digest',
    hasDeleted: false,
    searchColumns: ['version', 'image_digest'],
    map(row) {
      return {
        label: `技术组件 v${row.version || fallbackLabel('component', row.id)}`,
        description: joinDescription(`版本 ${row.version}`, row.status, row.release_date),
        details: {
          versionId: Number(row.id),
          assetId: row.asset_id === null ? null : Number(row.asset_id),
          version: row.version ?? null,
          status: row.status ?? null,
          releaseDate: row.release_date ?? null,
          eolDate: row.eol_date ?? null,
          imageDigest: row.image_digest ?? null,
        },
      };
    },
  },
});

/** 仅带 deleted 列的表追加软删除条件 */
function definitionWhere(definition, extraWhere = []) {
  const where = [...extraWhere];
  if (definition.hasDeleted !== false) where.push('deleted = 0');
  return where;
}

function toEdge(row) {
  return {
    from: { type: String(row.from_type), id: String(row.from_id) },
    to: { type: String(row.to_type), id: String(row.to_id) },
    jobType: row.job_type,
    batchId: row.batch_id,
  };
}

function edgeKey(edge) {
  return `${nodeKey(edge.from.type, edge.from.id)}>${nodeKey(edge.to.type, edge.to.id)}`;
}

/** 按层批量扩展；visited 同时保证防环和最短距离。 */
async function traverseDirection(
  { nodeType, nodeId, direction, depth },
  queryFn = query,
) {
  const anchor = { type: nodeType, id: String(nodeId) };
  const distances = new Map([
    [nodeKey(nodeType, nodeId), { ...anchor, layer: 0 }],
  ]);
  const edges = new Map();
  let frontier = [anchor];

  for (let layer = 1; layer <= depth && frontier.length > 0; layer += 1) {
    const nextFrontier = [];
    for (let offset = 0; offset < frontier.length; offset += FRONTIER_BATCH_SIZE) {
      const batch = frontier.slice(offset, offset + FRONTIER_BATCH_SIZE);
      const matchSide = direction === 'up' ? 'downstream' : 'upstream';
      const where = batch
        .map(
          () =>
            `(l.${matchSide}_type = ? COLLATE utf8mb4_unicode_ci AND l.${matchSide}_id = ? COLLATE utf8mb4_unicode_ci)`,
        )
        .join(' OR ');
      const params = batch.flatMap((node) => [node.type, node.id]);
      const rows = await queryFn(
        `SELECT CAST(l.upstream_type AS CHAR) AS from_type,
                CAST(l.upstream_id AS CHAR) AS from_id,
                CAST(l.downstream_type AS CHAR) AS to_type,
                CAST(l.downstream_id AS CHAR) AS to_id,
                l.job_type, l.batch_id
           FROM dg_lineage l
          WHERE ${where}
          ORDER BY l.create_time DESC, l.id DESC`,
        params,
      );

      for (const row of rows) {
        const edge = toEdge(row);
        const key = edgeKey(edge);
        if (!edges.has(key)) edges.set(key, edge);

        const next = direction === 'up' ? edge.from : edge.to;
        const nextKey = nodeKey(next.type, next.id);
        if (!distances.has(nextKey)) {
          distances.set(nextKey, { ...next, layer });
          nextFrontier.push(next);
        }
      }
    }
    frontier = nextFrontier;
  }

  return { nodes: distances, edges };
}

async function enrichNodes(nodes, queryFn = query) {
  const mappedByNode = new Map();
  for (const [type, definition] of Object.entries(NODE_DEFINITIONS)) {
    const ids = [
      ...new Set(
        nodes
          .filter((node) => node.type === type)
          .map((node) => String(node.id)),
      ),
    ];
    if (ids.length === 0) continue;

    const placeholders = ids.map(() => '?').join(', ');
    const rows = await queryFn(
      `SELECT ${definition.columns} FROM ${definition.table}
        WHERE ${definitionWhere(definition, [`id IN (${placeholders})`]).join(' AND ')}`,
      ids,
    );
    for (const row of rows) {
      mappedByNode.set(nodeKey(type, row.id), definition.map(row));
    }
  }

  return nodes.map((node) => {
    const mapped = mappedByNode.get(nodeKey(node.type, node.id));
    return {
      ...node,
      label: mapped?.label || fallbackLabel(node.type, node.id),
      details: mapped?.details || {},
    };
  });
}

/**
 * 查询血缘：direction=up/down/both，depth 1..5。
 * both 合并两个方向；锚点优先，其次上游，最后下游，layer 取最短距离。
 */
async function queryLineage(
  { nodeType, nodeId, direction = 'up', depth = 2 },
  queryFn = query,
) {
  ensureNodeType(nodeType);
  const mode = direction === 'both' ? 'both' : direction === 'down' ? 'down' : 'up';
  const numericDepth = Number(depth);
  const d = Number.isFinite(numericDepth)
    ? Math.min(MAX_DEPTH, Math.max(1, Math.trunc(numericDepth)))
    : 2;
  const input = { nodeType, nodeId: String(nodeId), depth: d };
  const focusKey = nodeKey(nodeType, nodeId);

  const upstream =
    mode === 'down'
      ? { nodes: new Map(), edges: new Map() }
      : await traverseDirection({ ...input, direction: 'up' }, queryFn);
  const downstream =
    mode === 'up'
      ? { nodes: new Map(), edges: new Map() }
      : await traverseDirection({ ...input, direction: 'down' }, queryFn);

  const nodes = new Map([
    [focusKey, { type: nodeType, id: String(nodeId), layer: 0, direction: 'center' }],
  ]);
  const keys = new Set([...upstream.nodes.keys(), ...downstream.nodes.keys()]);
  for (const key of keys) {
    if (key === focusKey) continue;
    const upNode = upstream.nodes.get(key);
    const downNode = downstream.nodes.get(key);
    const current = upNode || downNode;
    const layers = [upNode?.layer, downNode?.layer].filter(Number.isFinite);
    nodes.set(key, {
      type: current.type,
      id: current.id,
      layer: Math.min(...layers),
      direction: upNode ? 'upstream' : 'downstream',
    });
  }

  const edges = new Map();
  for (const graph of [upstream, downstream]) {
    for (const [key, edge] of graph.edges) {
      if (!edges.has(key)) edges.set(key, edge);
    }
  }

  return {
    nodes: await enrichNodes([...nodes.values()], queryFn),
    edges: [...edges.values()],
    focus: { type: nodeType, id: String(nodeId) },
    direction: mode,
    depth: d,
  };
}

const BATCH_EDGE_LIMIT = 2000;

/**
 * 按批次追溯：返回该批次全部边及其节点，用于定位某次采集/导入/清洗/质量的影响范围。
 */
async function queryBatchLineage({ batchId, limit = 500 }, queryFn = query) {
  const id = String(batchId || '').trim();
  if (!id) throw new Error('batchId 必填');
  const parsed = Number(limit);
  const max = Number.isFinite(parsed)
    ? Math.min(BATCH_EDGE_LIMIT, Math.max(1, Math.trunc(parsed)))
    : 500;

  const rows = await queryFn(
    `SELECT CAST(l.upstream_type AS CHAR) AS from_type,
            CAST(l.upstream_id AS CHAR) AS from_id,
            CAST(l.downstream_type AS CHAR) AS to_type,
            CAST(l.downstream_id AS CHAR) AS to_id,
            l.job_type, l.batch_id, l.create_time
       FROM dg_lineage l
      WHERE l.batch_id = ?
      ORDER BY l.id ASC
      LIMIT ?`,
    [id, max],
  );

  const edges = rows.map(toEdge);
  const nodeMap = new Map();
  for (const edge of edges) {
    for (const node of [edge.from, edge.to]) {
      nodeMap.set(nodeKey(node.type, node.id), { type: node.type, id: node.id });
    }
  }
  const nodes = await enrichNodes([...nodeMap.values()], queryFn);
  const times = rows.map((row) => (row.create_time ? String(row.create_time) : null)).filter(Boolean);

  return {
    batchId: id,
    jobTypes: [...new Set(edges.map((edge) => edge.jobType))],
    edgeCount: edges.length,
    nodeCount: nodes.length,
    truncated: edges.length === max,
    startTime: times[0] || null,
    endTime: times[times.length - 1] || null,
    nodes,
    edges,
  };
}

/** 搜索可选血缘节点；各类型批量查询后交错合并，避免单类型占满全量搜索。 */
async function searchLineageNodes(
  { keyword = '', nodeType = '', limit = 20 } = {},
  queryFn = query,
) {
  const text = String(keyword || '').trim();
  const parsedLimit = Number(limit);
  const resultLimit = Number.isFinite(parsedLimit)
    ? Math.min(50, Math.max(1, Math.trunc(parsedLimit)))
    : 20;
  const types = nodeType ? [nodeType] : SEARCH_NODE_TYPES;
  const groups = [];

  for (const type of types) {
    const definition = NODE_DEFINITIONS[type];
    if (!definition) continue;
    const where = definitionWhere(definition);
    const params = [];
    if (text) {
      const searchColumns = ['CAST(id AS CHAR)', ...definition.searchColumns];
      where.push(`(${searchColumns.map((column) => `${column} LIKE ?`).join(' OR ')})`);
      params.push(...searchColumns.map(() => `%${text}%`));
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await queryFn(
      `SELECT ${definition.columns} FROM ${definition.table}
        ${whereSql}
        ORDER BY id DESC LIMIT ?`,
      [...params, resultLimit],
    );
    groups.push(
      rows.map((row) => {
        const mapped = definition.map(row);
        return {
          nodeType: type,
          nodeId: String(row.id),
          label: mapped.label,
          description: mapped.description,
        };
      }),
    );
  }

  const list = [];
  for (let index = 0; list.length < resultLimit; index += 1) {
    let found = false;
    for (const group of groups) {
      if (index >= group.length) continue;
      found = true;
      list.push(group[index]);
      if (list.length === resultLimit) break;
    }
    if (!found) break;
  }
  return { list };
}

module.exports = {
  NODE_TYPES,
  ensureNodeType,
  writeEdges,
  appendLineage,
  queryLineage,
  queryBatchLineage,
  searchLineageNodes,
};
