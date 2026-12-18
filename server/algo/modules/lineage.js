/**
 * 算法血缘接口（方案 10.7 A5-F1 / A5-F2）
 *
 *   GET  /assets/:algoCode/lineage         资产上下游（特征/数据集 → 模型 → 发布/资产）
 *   POST /assets/:algoCode/lineage/report  重新上报血缘（幂等）
 *   GET  /lineage/node-types               节点类型白名单（12 类，供自检脚本核对）
 */
const express = require('express');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { NODE_TYPES } = require('../../governance/engines/lineage');
const {
  getAssetLineage,
  reportAssetLineage,
} = require('../engines/lineage');

function wrapLineageError(error) {
  if (error?.code === 'ALGO_ASSET_NOT_FOUND') {
    return new OpsError('OPS-4042', error.message, 404);
  }
  return error;
}

function createLineageRouter() {
  const router = express.Router();

  router.get(
    '/lineage/node-types',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      success(res, { types: NODE_TYPES, total: NODE_TYPES.length }, req);
    }),
  );

  router.get(
    '/assets/:algoCode/lineage',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      try {
        const payload = await getAssetLineage(req.params.algoCode);
        success(res, payload, req);
      } catch (error) {
        throw wrapLineageError(error);
      }
    }),
  );

  router.post(
    '/assets/:algoCode/lineage/report',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      try {
        const payload = await reportAssetLineage(req.params.algoCode, {
          operator: req.ctx.operator,
        });
        success(res, payload, req);
      } catch (error) {
        throw wrapLineageError(error);
      }
    }),
  );

  return router;
}

module.exports = { createLineageRouter };
