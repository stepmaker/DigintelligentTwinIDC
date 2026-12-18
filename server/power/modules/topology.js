/**
 * 供电拓扑、容量与影响推演接口
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { ensure } = require('../../ops/common/utils');
const { POWER_READ, POWER_WRITE } = require('../common');
const {
  buildTopology,
  runImpact,
  addEdge,
  topologyCompleteness,
  ensureNodeExists,
} = require('../engines/power-topology');
const { listCapacity } = require('../engines/power-capacity');
const { analyzeRca } = require('../engines/power-rca');
const { listCapacityPlan } = require('../engines/power-plan');

const router = express.Router();

router.get(
  '/topology',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const data = await buildTopology({ rootId: req.query.rootId });
    success(res, data, req);
  }),
);

router.get(
  '/rca',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const nodeId = String(req.query.nodeId || '').trim();
    ensure(nodeId.length > 0, 'nodeId 不能为空');
    const data = await analyzeRca(nodeId);
    success(res, data, req);
  }),
);

router.get(
  '/capacity/plan',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const horizonDays = Number(req.query.horizonDays || 180);
    ensure(
      Number.isFinite(horizonDays) && horizonDays >= 1 && horizonDays <= 3650,
      'horizonDays 取值 1~3650',
    );
    const data = await listCapacityPlan({
      horizonDays,
      assetId: req.query.assetId
        ? String(req.query.assetId).trim()
        : undefined,
    });
    success(res, data, req);
  }),
);

router.get(
  '/capacity',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const data = await listCapacity({ nodeId: req.query.nodeId });
    success(res, data, req);
  }),
);

router.post(
  '/impact',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    ensure(
      String(req.body.nodeId || '').trim().length > 0,
      'nodeId 不能为空',
    );
    const data = await runImpact(String(req.body.nodeId));
    success(res, data, req);
  }),
);

router.get(
  '/topology/completeness',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const data = await topologyCompleteness();
    success(res, data, req);
  }),
);

router.post(
  '/topology/edges',
  requireOpsPerm(POWER_WRITE),
  asyncHandler(async (req, res) => {
    const srcId = String(req.body?.srcId || '').trim();
    const dstId = String(req.body?.dstId || '').trim();
    ensure(srcId.length > 0, 'srcId 不能为空');
    ensure(dstId.length > 0, 'dstId 不能为空');
    ensure(srcId !== dstId, 'srcId 与 dstId 不能相同');
    ensure(srcId.length <= 128 && dstId.length <= 128, '节点编码长度不能超过 128');
    ensure(await ensureNodeExists(srcId), '上游节点不存在', { srcId });
    ensure(await ensureNodeExists(dstId), '下游节点不存在', { dstId });

    const edge = await addEdge({
      srcId,
      dstId,
      srcType: String(req.body?.srcType || 'asset'),
      dstType: String(req.body?.dstType || 'asset'),
      relType: 'power_feed',
      operator: req.ctx?.operator || 'system',
    });
    success(res, edge, req);
  }),
);

module.exports = { router };
