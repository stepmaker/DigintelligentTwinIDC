import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  NODE_TYPES,
  queryLineage,
  queryBatchLineage,
  searchLineageNodes,
} = require('../governance/engines/lineage.js');

const SEARCH_FIELDS = {
  dg_asset: ['id', 'asset_code', 'asset_name', 'external_id'],
  dg_metadata_source: ['id', 'source_code', 'source_name'],
  dg_metadata: ['id', 'entity_code', 'entity_name'],
  dg_clean_job: ['id', 'job_code', 'job_name'],
  dg_quality_job: ['id', 'job_code', 'job_name'],
  dg_import_task: ['id', 'import_code', 'file_name'],
  dg_asset_ledger: ['id', 'external_id', 'entity_type'],
};

function edge(fromType, fromId, toType, toId, batchId = 'B1') {
  return {
    from_type: fromType,
    from_id: String(fromId),
    to_type: toType,
    to_id: String(toId),
    job_type: 'collect',
    batch_id: batchId,
  };
}

function createFakeQuery(edges = [], records = {}) {
  return vi.fn(async (sql, params = []) => {
    if (/FROM\s+dg_lineage\b/.test(sql)) {
      if (sql.includes('l.batch_id = ?')) {
        return edges
          .filter((item) => item.batch_id === params[0])
          .slice(0, Number(params[1]) || 500);
      }
      const upstream = sql.includes('l.downstream_type = ?');
      const pairs = [];
      for (let index = 0; index < params.length; index += 2) {
        pairs.push([String(params[index]), String(params[index + 1])]);
      }
      return edges.filter((item) =>
        pairs.some(([type, id]) =>
          upstream
            ? item.to_type === type && item.to_id === id
            : item.from_type === type && item.from_id === id,
        ),
      );
    }

    const table = Object.keys(SEARCH_FIELDS).find((name) =>
      new RegExp(`FROM\\s+${name}\\b`).test(sql),
    );
    if (!table) return [];
    const rows = records[table] || [];
    if (sql.includes('WHERE id IN')) {
      const ids = new Set(params.map(String));
      return rows.filter((row) => ids.has(String(row.id)));
    }

    let filtered = rows;
    if (sql.includes('LIKE ?')) {
      const keyword = String(params[0]).replaceAll('%', '').toLowerCase();
      filtered = rows.filter((row) =>
        SEARCH_FIELDS[table].some((field) =>
          String(row[field] ?? '').toLowerCase().includes(keyword),
        ),
      );
    }
    return filtered.slice(0, params.at(-1));
  });
}

function findNode(graph, type, id) {
  return graph.nodes.find((node) => node.type === type && node.id === String(id));
}

const detailRecords = {
  dg_asset: [
    {
      id: 3,
      asset_name: '服务器三',
      asset_code: 'SRV-3',
      entity_type: 'device',
      external_id: 'ext-3',
      datacenter_code: 'DC01',
      cabinet_code: 'R02',
      management_ip: '10.0.0.3',
      quality_status: 'pass',
    },
    {
      id: 7,
      asset_name: '服务器七',
      asset_code: 'SRV-7',
      entity_type: 'device',
      external_id: 'ext-7',
      datacenter_code: 'DC01',
      cabinet_code: 'R03',
      management_ip: '10.0.0.7',
      quality_status: 'warn',
    },
  ],
  dg_metadata_source: [
    {
      id: 1,
      source_name: '核心数据源',
      source_code: 'core_source',
      source_type: 'itop',
      base_url: 'http://itop.local',
      status: 1,
    },
  ],
  dg_metadata: [
    {
      id: 2,
      entity_name: '服务器实体',
      entity_code: 'server',
      source_id: 1,
      itop_class: 'Server',
      owner: 'owner-a',
      quality_score: '98.50',
      last_sync_time: '2026-01-01 00:00:00',
    },
  ],
  dg_clean_job: [
    {
      id: 4,
      job_name: '服务器清洗',
      job_code: 'clean_server',
      entity_code: 'server',
      status: 1,
      last_run_at: '2026-01-02 00:00:00',
      last_status: 'success',
    },
  ],
  dg_quality_job: [
    {
      id: 5,
      job_name: '服务器质量',
      job_code: 'quality_server',
      entity_code: 'server',
      status: 1,
      last_run_at: '2026-01-03 00:00:00',
      last_status: 'success',
      last_score: '96.50',
    },
  ],
};

const importRecord = {
  id: 12,
  import_code: 'IMP20260101',
  entity_code: 'cabinet',
  file_name: 'cabinet.csv',
  import_mode: 'upsert',
  run_status: 'success',
  insert_count: 2,
  update_count: 1,
  skip_count: 0,
  operator: 'admin',
  batch_id: 'IMP1',
  start_time: '2026-01-01 10:00:00',
  end_time: '2026-01-01 10:00:05',
};

const ledgerRecord = {
  id: 6,
  snapshot_date: '2026-01-05',
  entity_type: 'device',
  external_id: 'ext-6',
};

describe('S5 血缘图遍历', () => {
  it('节点类型覆盖导入与台账且不引入 asset_clean', () => {
    expect(NODE_TYPES).toEqual([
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
    expect(NODE_TYPES).not.toContain('asset_clean');
  });

  it('资产向上追溯可解析导入批次节点', async () => {
    const fake = createFakeQuery([edge('import', 12, 'asset', 3)], {
      ...detailRecords,
      dg_import_task: [importRecord],
    });
    const graph = await queryLineage(
      { nodeType: 'asset', nodeId: 3, direction: 'up', depth: 2 },
      fake,
    );

    expect(findNode(graph, 'import', 12)).toMatchObject({
      layer: 1,
      direction: 'upstream',
      label: 'cabinet.csv',
    });
    expect(findNode(graph, 'import', 12).details).toMatchObject({
      importCode: 'IMP20260101',
      entityCode: 'cabinet',
      runStatus: 'success',
      insertCount: 2,
      updateCount: 1,
      operator: 'admin',
      batchId: 'IMP1',
    });
    const importCall = fake.mock.calls.find(([sql]) => sql.includes('dg_import_task'));
    expect(importCall[0]).not.toContain('deleted = 0');
  });

  it('质量节点下游可解析台账快照节点', async () => {
    const fake = createFakeQuery([edge('quality', 5, 'ledger', 6)], {
      ...detailRecords,
      dg_asset_ledger: [ledgerRecord],
    });
    const graph = await queryLineage(
      { nodeType: 'quality', nodeId: 5, direction: 'down', depth: 1 },
      fake,
    );

    expect(findNode(graph, 'ledger', 6)).toMatchObject({
      layer: 1,
      direction: 'downstream',
      label: '台账快照 2026-01-05 device',
    });
    expect(findNode(graph, 'ledger', 6).details).toEqual({
      snapshotDate: '2026-01-05',
      entityType: 'device',
      externalId: 'ext-6',
    });
    const ledgerCall = fake.mock.calls.find(([sql]) => sql.includes('dg_asset_ledger'));
    expect(ledgerCall[0]).not.toContain('deleted = 0');
  });

  it('批次追溯返回导入批次边与节点详情', async () => {
    const fake = createFakeQuery(
      [edge('import', 12, 'asset', 3, 'IMP1'), edge('import', 12, 'asset', 7, 'IMP1')],
      {
        ...detailRecords,
        dg_import_task: [importRecord],
      },
    );

    const result = await queryBatchLineage({ batchId: 'IMP1' }, fake);
    expect(result.edgeCount).toBe(2);
    expect(result.nodeCount).toBe(3);
    expect(result.jobTypes).toEqual(['collect']);
    const importNode = result.nodes.find((node) => node.type === 'import');
    expect(importNode.label).toBe('cabinet.csv');
    expect(importNode.details.importCode).toBe('IMP20260101');
    expect(importNode.details.entityCode).toBe('cabinet');
    const importSql = fake.mock.calls.find(([sql]) => sql.includes('dg_import_task'))?.[0] || '';
    expect(importSql).not.toContain('deleted = 0');
  });

  it('无连线时仍返回带详情的锚点', async () => {
    const query = createFakeQuery([], detailRecords);
    const graph = await queryLineage(
      { nodeType: 'asset', nodeId: 3, direction: 'up', depth: 5 },
      query,
    );

    expect(graph.edges).toEqual([]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({
      type: 'asset',
      id: '3',
      layer: 0,
      direction: 'center',
      label: '服务器三',
      details: {
        assetName: '服务器三',
        assetCode: 'SRV-3',
        entityType: 'device',
        datacenterCode: 'DC01',
        cabinetCode: 'R02',
        managementIp: '10.0.0.3',
        qualityStatus: 'pass',
      },
    });
  });

  it('上游遍历在环上停止并对重复边去重', async () => {
    const query = createFakeQuery([
      edge('metadata', 2, 'asset', 1, 'B-old'),
      edge('metadata', 2, 'asset', 1, 'B-new'),
      edge('source', 3, 'metadata', 2),
      edge('asset', 1, 'source', 3),
    ]);
    const graph = await queryLineage(
      { nodeType: 'asset', nodeId: 1, direction: 'up', depth: 5 },
      query,
    );

    expect(graph.edges).toHaveLength(3);
    expect(findNode(graph, 'metadata', 2)).toMatchObject({ layer: 1, direction: 'upstream' });
    expect(findNode(graph, 'source', 3)).toMatchObject({ layer: 2, direction: 'upstream' });
    expect(findNode(graph, 'asset', 1)).toMatchObject({ layer: 0, direction: 'center' });
    const lineageCalls = query.mock.calls.filter(([sql]) => /FROM\s+dg_lineage\b/.test(sql));
    expect(lineageCalls).toHaveLength(3);
  });

  it('下游查询遵守 depth 并保留下游方向语义', async () => {
    const query = createFakeQuery([
      edge('asset', 1, 'metadata', 2),
      edge('metadata', 2, 'source', 3),
    ]);
    const graph = await queryLineage(
      { nodeType: 'asset', nodeId: 1, direction: 'down', depth: 1 },
      query,
    );

    expect(graph.direction).toBe('down');
    expect(graph.depth).toBe(1);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    expect(findNode(graph, 'metadata', 2)).toMatchObject({ layer: 1, direction: 'downstream' });
    expect(findNode(graph, 'source', 3)).toBeUndefined();
  });

  it('both 合并图时按 center > upstream > downstream 归类并取最短距离', async () => {
    const query = createFakeQuery([
      edge('source', 3, 'metadata', 2),
      edge('metadata', 2, 'asset', 1),
      edge('asset', 1, 'source', 3),
      edge('asset', 1, 'clean', 4),
    ]);
    const graph = await queryLineage(
      { nodeType: 'asset', nodeId: 1, direction: 'both', depth: 5 },
      query,
    );

    expect(graph.direction).toBe('both');
    expect(graph.edges).toHaveLength(4);
    expect(findNode(graph, 'asset', 1)).toMatchObject({ layer: 0, direction: 'center' });
    expect(findNode(graph, 'metadata', 2)).toMatchObject({ layer: 1, direction: 'upstream' });
    expect(findNode(graph, 'source', 3)).toMatchObject({ layer: 1, direction: 'upstream' });
    expect(findNode(graph, 'clean', 4)).toMatchObject({ layer: 1, direction: 'downstream' });
  });

  it('各类节点各批量查询一次，ledger 返回快照详情', async () => {
    const query = createFakeQuery(
      [
        edge('source', 1, 'metadata', 2),
        edge('metadata', 2, 'asset', 3),
        edge('asset', 3, 'clean', 4),
        edge('asset', 3, 'asset', 7),
        edge('clean', 4, 'quality', 5),
        edge('quality', 5, 'ledger', 6),
      ],
      { ...detailRecords, dg_asset_ledger: [ledgerRecord] },
    );
    const graph = await queryLineage(
      { nodeType: 'source', nodeId: 1, direction: 'down', depth: 5 },
      query,
    );

    expect(findNode(graph, 'source', 1).label).toBe('核心数据源');
    expect(findNode(graph, 'metadata', 2).details).toMatchObject({
      entityName: '服务器实体',
      entityCode: 'server',
      itopClass: 'Server',
      qualityScore: 98.5,
    });
    expect(findNode(graph, 'clean', 4).details).toMatchObject({
      jobName: '服务器清洗',
      jobCode: 'clean_server',
      entityCode: 'server',
    });
    expect(findNode(graph, 'quality', 5).details).toMatchObject({
      jobName: '服务器质量',
      jobCode: 'quality_server',
      lastScore: 96.5,
    });
    expect(findNode(graph, 'ledger', 6)).toMatchObject({
      label: '台账快照 2026-01-05 device',
      details: {
        snapshotDate: '2026-01-05',
        entityType: 'device',
        externalId: 'ext-6',
      },
    });

    for (const table of Object.keys(detailRecords)) {
      const calls = query.mock.calls.filter(([sql]) =>
        new RegExp(`FROM\\s+${table}\\b`).test(sql),
      );
      expect(calls, table).toHaveLength(1);
    }
    const assetCall = query.mock.calls.find(([sql]) => /FROM\s+dg_asset\b/.test(sql));
    expect(assetCall[1]).toEqual(['3', '7']);
  });
});

describe('S5 血缘节点搜索', () => {
  it.each([
    ['asset', 'dg_asset', 'SRV-3', '服务器三'],
    ['source', 'dg_metadata_source', 'core_source', '核心数据源'],
    ['metadata', 'dg_metadata', 'server', '服务器实体'],
    ['clean', 'dg_clean_job', 'clean_server', '服务器清洗'],
    ['quality', 'dg_quality_job', 'quality_server', '服务器质量'],
  ])('%s 支持编码或名称搜索并返回统一结构', async (nodeType, table, keyword, label) => {
    const query = createFakeQuery([], detailRecords);
    const result = await searchLineageNodes({ nodeType, keyword, limit: 20 }, query);

    expect(result.list).toHaveLength(1);
    expect(result.list[0]).toEqual({
      nodeType,
      nodeId: expect.any(String),
      label,
      description: expect.any(String),
    });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain(`FROM ${table}`);
    expect(sql).toContain('CAST(id AS CHAR) LIKE ?');
    expect(params.at(-1)).toBe(20);
  });

  it('import / ledger 支持搜索且不追加软删除条件', async () => {
    const query = createFakeQuery([], {
      dg_import_task: [importRecord],
      dg_asset_ledger: [ledgerRecord],
    });

    const importResult = await searchLineageNodes(
      { nodeType: 'import', keyword: 'cabinet' },
      query,
    );
    expect(importResult.list).toEqual([
      {
        nodeType: 'import',
        nodeId: '12',
        label: 'cabinet.csv',
        description: 'IMP20260101 · cabinet · success · admin',
      },
    ]);

    const ledgerResult = await searchLineageNodes(
      { nodeType: 'ledger', keyword: 'ext-6' },
      query,
    );
    expect(ledgerResult.list).toEqual([
      {
        nodeType: 'ledger',
        nodeId: '6',
        label: '台账快照 2026-01-05 device',
        description: '2026-01-05 · device · ext-6',
      },
    ]);

    const importSql = query.mock.calls.find(([sql]) => sql.includes('dg_import_task'))[0];
    const ledgerSql = query.mock.calls.find(([sql]) => sql.includes('dg_asset_ledger'))[0];
    expect(importSql).not.toContain('deleted = 0');
    expect(ledgerSql).not.toContain('deleted = 0');
  });

  it('空关键字搜索不生成空的 WHERE 子句', async () => {
    const query = createFakeQuery([], {});
    const result = await searchLineageNodes({ nodeType: 'ledger', limit: 5 }, query);

    expect(result.list).toEqual([]);
    const sql = query.mock.calls[0][0];
    expect(sql).not.toContain('WHERE');
    expect(sql).toContain('FROM dg_asset_ledger');
  });

  it('支持数字 ID 搜索并应用全局 limit', async () => {
    const query = createFakeQuery([], detailRecords);
    const byId = await searchLineageNodes({ nodeType: 'asset', keyword: '7' }, query);
    expect(byId.list.map((item) => item.nodeId)).toEqual(['7']);

    const limited = await searchLineageNodes({ limit: 3 }, query);
    expect(limited.list).toHaveLength(3);
    expect(limited.list.map((item) => item.nodeType)).toEqual([
      'asset',
      'source',
      'metadata',
    ]);
  });
});
