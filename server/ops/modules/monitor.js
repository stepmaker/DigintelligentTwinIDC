/**
 * P2-4 平台自监控接口
 *
 *   GET  /self-monitor          四项指标 + 阈值 + 当前是否越线（不写库）
 *   GET  /self-monitor/alerts   自监控告警记录（活动/已恢复）
 *   POST /self-monitor/run      手动执行一轮自监控（写告警记录）
 */
const express = require('express');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { getOpsConfig } = require('../config');
const {
  computeSelfMetrics,
  evaluateThresholds,
  runSelfMonitorCycle,
  listSelfAlerts,
} = require('../engines/self-monitor');

function createMonitorRouter() {
  const router = express.Router();

  router.get(
    '/self-monitor',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { monitor } = getOpsConfig();
      const metrics = await computeSelfMetrics();
      const breaches = evaluateThresholds(metrics, monitor);
      success(
        res,
        {
          metrics,
          thresholds: monitor,
          breaches,
          status: breaches.length > 0 ? 'breach' : 'ok',
        },
        req,
      );
    }),
  );

  router.get(
    '/self-monitor/alerts',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const list = await listSelfAlerts({
        status: req.query.status,
        limit: req.query.limit,
      });
      success(res, { list, total: list.length }, req);
    }),
  );

  router.post(
    '/self-monitor/run',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const result = await runSelfMonitorCycle();
      success(res, result, req);
    }),
  );

  return router;
}

module.exports = { createMonitorRouter };
