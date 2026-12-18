/**
 * S5 血缘查询模块
 *
 * 由 index.js 挂 /lineage 前缀，内部相对路径：
 *   GET /                     血缘查询
 *   GET /nodes                血缘节点搜索
 *   GET /batches              按批次追溯
 *   GET /constants            节点类型字典
 *
 * nodeType 白名单：source / metadata / asset / import / clean / quality / ledger
 * direction: up / down / both
 * depth: 1~5
 */
const express = require('express');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordOperation } = require('../middleware/audit');
const {
  queryLineage,
  queryBatchLineage,
  searchLineageNodes,
  NODE_TYPES,
} = require('../engines/lineage');

function createLineageRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/nodes',
    asyncHandler(async (req, res) => {
      const keyword = String(req.query.keyword || '').trim();
      const nodeType = String(req.query.nodeType || '').trim();
      const rawLimit = req.query.limit;
      const limit = rawLimit === undefined || rawLimit === null || rawLimit === '' ? 20 : Number(rawLimit);

      if (nodeType && !NODE_TYPES.includes(nodeType)) {
        throw new AppError('DG-4001', `nodeType 需为 ${NODE_TYPES.join('|')}`);
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new AppError('DG-4001', 'limit 需为 1~50 的整数');
      }

      const startedAt = Date.now();
      const result = await searchLineageNodes({ keyword, nodeType, limit });
      await recordOperation({
        operator: req.ctx?.operator || 'unknown',
        role: req.ctx?.role || null,
        action: 'search',
        resource: 'lineage',
        method: req.method,
        path: String(req.originalUrl || req.path).slice(0, 512),
        result: 'success',
        ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || null,
        costMs: Date.now() - startedAt,
        requestId: req.traceId || null,
      });
      success(res, result, req);
    }),
  );

  router.get(
    '/batches',
    asyncHandler(async (req, res) => {
      const batchId = String(req.query.batchId || '').trim();
      const rawLimit = req.query.limit;
      const limit = rawLimit === undefined || rawLimit === null || rawLimit === '' ? 500 : Number(rawLimit);

      if (!batchId) throw new AppError('DG-4001', 'batchId 必填');
      if (batchId.length > 64) throw new AppError('DG-4001', 'batchId 长度不能超过 64');
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) {
        throw new AppError('DG-4001', 'limit 需为 1~2000 的整数');
      }

      const result = await queryBatchLineage({ batchId, limit });
      success(res, result, req);
    }),
  );

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const nodeType = String(req.query.nodeType || '');
      const nodeId = String(req.query.nodeId || '');
      const direction = String(req.query.direction || 'up');
      const rawDepth = req.query.depth;
      const depth = rawDepth === undefined || rawDepth === null || rawDepth === '' ? undefined : Number(rawDepth);

      if (!nodeType || !NODE_TYPES.includes(nodeType)) {
        throw new AppError('DG-4001', `nodeType 需为 ${NODE_TYPES.join('|')}`);
      }
      if (!nodeId) {
        throw new AppError('DG-4001', 'nodeId 必填');
      }
      if (!['up', 'down', 'both'].includes(direction)) {
        throw new AppError('DG-4001', 'direction 需为 up|down|both');
      }
      if (depth !== undefined && (!Number.isInteger(depth) || depth < 1 || depth > 5)) {
        throw new AppError('DG-4001', 'depth 需为 1~5 的整数');
      }

      const result = await queryLineage({ nodeType, nodeId, direction, depth });
      success(res, result, req);
    }),
  );

  router.get(
    '/constants',
    asyncHandler(async (req, res) => {
      success(
        res,
        {
          nodeTypes: NODE_TYPES,
          directions: [
            { value: 'up', label: '上游追溯' },
            { value: 'down', label: '下游影响' },
            { value: 'both', label: '双向血缘' },
          ],
          depths: [1, 2, 3, 4, 5],
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createLineageRouter,
};
