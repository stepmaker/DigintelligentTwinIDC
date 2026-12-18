/**
 * 电源管理模块路由（一级模块，/api/power/v1）
 *
 * 与 /api/ops/v1 同级；复用 ops 的 DB、鉴权、审计与错误处理。
 */
const express = require('express');
const {
  success,
  fail,
  createErrorHandler,
  asyncHandler,
} = require('../ops/middleware/errors');
const { authenticateOps } = require('../ops/middleware/auth');
const { opsOperationLogMiddleware } = require('../ops/middleware/audit');
const { query, formatNow } = require('./common');
const { getPowerConfig } = require('./config');

const { router: overviewRouter } = require('./modules/overview');
const { router: circuitRouter } = require('./modules/circuit');
const { router: batteryRouter } = require('./modules/battery');
const { router: topologyRouter } = require('./modules/topology');
const { router: analysisRouter } = require('./modules/analysis');
const { router: controlRouter } = require('./modules/control');
const { router: auditRouter } = require('./modules/audit');

function createPowerRouter() {
  const router = express.Router();

  router.get(
    '/health',
    asyncHandler(async (req, res) => {
      let db = true;
      try {
        await query('SELECT 1');
      } catch {
        db = false;
      }
      const scheduler =
        String(process.env.OPS_ENABLE_SCHEDULER || 'true').toLowerCase() !==
        'false';
      const config = getPowerConfig();
      success(
        res,
        {
          status: db ? 'ok' : 'down',
          db,
          scheduler,
          collect: db,
          controlEnabled: config.controlEnabled,
          time: formatNow(),
        },
        req,
      );
    }),
  );

  router.use(authenticateOps);
  router.use(opsOperationLogMiddleware());

  router.use(overviewRouter);
  router.use(circuitRouter);
  router.use(batteryRouter);
  router.use(topologyRouter);
  router.use(analysisRouter);
  router.use(controlRouter);
  router.use(auditRouter);

  router.use((req, res) => {
    fail(res, req, 'PWR-4040', '接口不存在', 404);
  });
  // 电源域错误码统一 PWR- 前缀（复用 ops 中间件时自动改写 OPS- 码）
  router.use(createErrorHandler('PWR'));

  return router;
}

module.exports = { createPowerRouter };
