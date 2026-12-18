/** A5 血缘、C9 与一致性修复建议单元测试（不依赖 MySQL） */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const lineageEngine = require('../algo/engines/lineage.js');
const governanceLineage = require('../governance/engines/lineage.js');
const consistency = require('../algo/engines/consistency.js');

describe('A5 血缘节点类型与边构造', () => {
  it('节点类型扩展到 12 类且包含算法四类与技术组件', () => {
    expect(governanceLineage.NODE_TYPES).toHaveLength(12);
    for (const type of ['model', 'feature', 'dataset', 'release', 'component']) {
      expect(governanceLineage.NODE_TYPES).toContain(type);
    }
    expect(lineageEngine.ALGO_LINEAGE_TYPES).toEqual([
      'model',
      'feature',
      'dataset',
      'release',
      'asset',
    ]);
  });

  it('四类边方向正确：特征/数据集→模型，模型→发布/资产', () => {
    const edges = lineageEngine.buildAssetEdges({
      modelId: 7,
      featureIds: [11, 12],
      datasetId: 3,
      releaseIds: [21],
      assetIds: [31, 32],
    });
    expect(edges).toHaveLength(6);
    expect(edges.find((edge) => edge.upstreamType === 'feature')).toMatchObject({
      downstreamType: 'model',
      downstreamId: '7',
      jobType: 'algo-feature',
    });
    expect(edges.find((edge) => edge.upstreamType === 'dataset')).toMatchObject({
      upstreamId: '3',
      downstreamType: 'model',
    });
    expect(edges.find((edge) => edge.downstreamType === 'release')).toMatchObject({
      upstreamType: 'model',
      upstreamId: '7',
      downstreamId: '21',
    });
    expect(edges.filter((edge) => edge.downstreamType === 'asset')).toHaveLength(2);
  });

  it('重复输入去重，空上下文仅保留可生成的边', () => {
    const edges = lineageEngine.buildAssetEdges({
      modelId: 7,
      featureIds: [11, 11],
      datasetId: null,
      releaseIds: [],
      assetIds: [],
    });
    expect(edges).toHaveLength(1);
    expect(lineageEngine.buildAssetEdges({ modelId: 7 })).toHaveLength(0);
  });

  it('非法节点类型与非算法边组合直接拒绝', () => {
    expect(() => lineageEngine.buildEdge('bogus', 1, 'model', 1)).toThrow(/未知节点类型/);
    expect(() => lineageEngine.buildEdge('source', 1, 'metadata', 2)).toThrow(/不支持/);
  });
});

describe('A5 C9 血缘一致性', () => {
  it('非法类型与孤儿边计入证据，并按类型聚合', async () => {
    const queryFn = async (sql) => {
      if (String(sql).includes('NOT IN (SELECT CAST(id AS CHAR)')) {
        if (String(sql).includes('`ops_model`')) return [{ total: 2 }];
        if (String(sql).includes('`dg_asset`')) return [{ total: 1 }];
        return [{ total: 0 }];
      }
      return [{ total: 1 }];
    };
    const issues = await lineageEngine.countLineageIssues(queryFn);
    expect(issues.invalidTypeEdges).toBe(1);
    expect(issues.orphanEdges).toBe(3);
    expect(issues.totalIssues).toBe(4);
    expect(issues.byType).toEqual(
      expect.arrayContaining([
        { nodeType: 'model', unmappedEdges: 2 },
        { nodeType: 'asset', unmappedEdges: 1 },
      ]),
    );
  });

  it('C1–C10 全部实现，无 not_ready；失败项带修复建议', async () => {
    const clean = await consistency.runConsistencyCheck({
      queryFn: async () => [{ total: 0 }],
    });
    expect(clean.summary.total).toBe(10);
    expect(clean.summary.pass).toBe(10);
    expect(clean.summary.notReady).toBe(0);
    expect(clean.summary.ok).toBe(true);
    const c9 = clean.items.find((item) => item.code === 'C9');
    expect(c9.status).toBe('pass');
    expect(c9.suggestion).toBeNull();

    const dirty = await consistency.runConsistencyCheck({
      queryFn: async () => [{ total: 1 }],
    });
    expect(dirty.summary.fail).toBe(10);
    for (const item of dirty.items) {
      expect(item.status).toBe('fail');
      expect(typeof item.suggestion).toBe('string');
      expect(item.suggestion.length).toBeGreaterThan(0);
      expect(item.evidence).toBeTruthy();
    }
  });
});
