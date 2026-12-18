/**
 * 算法治理模块 Router 汇总
 *
 * 挂载点：/api/algo/v1（由 server/create-app.js 在检测到本目录时挂载）
 * 阶段：A0 路由骨架 / 鉴权 / 审计 / 总览 / 一致性机检
 *
 * 约定：
 *   - 数据库与 ops_* 同库，连接池、错误结构、审计中间件全部复用运维模块；
 *   - 错误码前缀 ALG-（见 server/ops/middleware/auth.js 的域前缀映射）；
 *   - ALGO_ENABLED=false 时不挂载，作为一键回退手段。
 */
const express = require('express');
const { checkAlgoDb, query } = require('./db');
const { getAlgoConfig, describeAlgoConfig } = require('./config');
const { success, fail, createErrorHandler, asyncHandler } = require('../ops/middleware/errors');
const { authenticateOps } = require('../ops/middleware/auth');
const { opsOperationLogMiddleware } = require('../ops/middleware/audit');
const { createOverviewRouter } = require('./modules/overview');
const { createConsistencyRouter } = require('./modules/consistency');
const { createAssetsRouter } = require('./modules/assets');
const { createPackagesRouter } = require('./modules/packages');
const { createGateRouter } = require('./modules/gate');
const { createApprovalsRouter } = require('./modules/approvals');
const { createReleasesRouter } = require('./modules/releases');
const { createExplainsRouter } = require('./modules/explains');
const { createEvaluateRouter } = require('./modules/evaluate');
const { createAuditRouter } = require('./modules/audit');
const { createLineageRouter } = require('./modules/lineage');
const { createLogger } = require('../logger');

const logger = createLogger({ module: 'algo' });

/** 健康检查中暴露的迁移脚本清单（用于确认 A0 数据脚本已执行） */
const MIGRATION_SCRIPTS = [
  '019_algo_governance',
  '020_algo_seed_gate',
  '021_algo_seed_asset_from_ops',
  '022_algo_seed_gate_rules',
  '024_algo_query_index',
  '025_algo_lineage_backfill',
];

let configLogged = false;

async function loadMigrationStatus() {
  const placeholders = MIGRATION_SCRIPTS.map(() => '?').join(', ');
  const rows = await query(
    `SELECT version, status, applied_time FROM ops_schema_version WHERE version IN (${placeholders})`,
    MIGRATION_SCRIPTS,
  );
  const status = {};
  for (const version of MIGRATION_SCRIPTS) status[version] = 'missing';
  for (const row of rows) status[row.version] = row.status;
  return status;
}

function createAlgoRouter() {
  const router = express.Router();
  const config = getAlgoConfig();

  if (!configLogged) {
    configLogged = true;
    logger.info('算法治理模块配置加载完成', describeAlgoConfig(config));
  }

  // 健康检查不鉴权：数据库不可用时仍返回可诊断结构
  const healthHandler = asyncHandler(async (req, res) => {
    const result = { service: 'ok', module: 'algo', schema: config.db.database };
    try {
      await checkAlgoDb();
      result.db = 'ok';
      result.migrations = await loadMigrationStatus();
    } catch (error) {
      res.status(503).json({
        success: false,
        errorCode: 'ALG-5001',
        errorMessage: `数据库不可用: ${error.message}`,
        traceId: req.traceId,
        data: { ...result, db: 'down' },
      });
      return;
    }
    success(res, result, req);
  });

  router.get('/health', healthHandler);
  router.get('/healthz', healthHandler);

  // 以下全部接口需要身份与权限
  router.use(authenticateOps);
  router.use(opsOperationLogMiddleware());

  // 治理总览（资产/审批/门禁/漂移/发布/一致性）
  router.use(createOverviewRouter());

  // 一致性机检 C1–C10
  router.use(createConsistencyRouter());

  // 算法资产台账（A1）
  router.use(createAssetsRouter());

  // 算法包与运行时契约（A1）
  router.use(createPackagesRouter());

  // 准入门禁：规则维护 / 门禁执行 / 明细导出（A2）
  router.use(createGateRouter());

  // 准入审批：提交与双人复核（A2）
  router.use(createApprovalsRouter());

  // 发布、影子与能力目录（A3）
  router.use(createReleasesRouter());

  // 可解释归因留存（A3）
  router.use(createExplainsRouter());

  // 评估漂移聚合（A4）
  router.use(createEvaluateRouter());

  // 审计检索与流式导出（A4）
  router.use(createAuditRouter());

  // 算法血缘上报与查询（A5）
  router.use(createLineageRouter());

  // 兜底 404
  router.use((req, res) => {
    fail(res, req, 'ALG-4040', '算法治理接口不存在', 404);
  });

  router.use(createErrorHandler('ALG'));

  return router;
}

module.exports = { createAlgoRouter };
