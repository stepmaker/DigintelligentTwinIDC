/**
 * 治理模块 Router 汇总
 *
 * S5：数据清洗 / 质量校验 / 血缘查询
 */
const express = require('express');
const { checkDb } = require('./db');
const { success, fail, errorHandler, asyncHandler } = require('./middleware/errors');
const { authenticate } = require('./middleware/auth');
const { operationLogMiddleware } = require('./middleware/audit');
const { createStandardRouter } = require('./modules/standard');
const { createMetadataRouter } = require('./modules/metadata');
const { createImportRouter } = require('./modules/import');
const { createServiceRouter } = require('./modules/service');
const { createAuditRouter } = require('./modules/audit');
const { createModelingRouter } = require('./modules/modeling');
const { createCleanRouter, createCleanResultRouter } = require('./modules/clean');
const { createQualityJobRouter, createQualityResultRouter } = require('./modules/quality');
const { createLineageRouter } = require('./modules/lineage');
const { createMapRouter } = require('./modules/map');
const { createSystematizationRouters } = require('./modules/systematization');
const {
  createRoleRouter,
  createPermissionRouter,
  createMeRouter,
  createUserScopeRouter,
} = require('./modules/permission');

function createGovernanceRouter() {
  const router = express.Router();

  router.get(
    '/health',
    asyncHandler(async (req, res) => {
      try {
        await checkDb();
        success(res, { service: 'ok', db: 'ok' }, req);
      } catch (error) {
        fail(res, req, 'DG-5001', `数据库不可用: ${error.message}`, 503);
      }
    }),
  );

  router.use(authenticate);
  router.use(operationLogMiddleware());

  // S1 数据标准管理
  router.use('/standard', createStandardRouter());

  // S2 元数据采集与注册（/sources、/collect-tasks、/collect-logs、/metadata、/tags）
  router.use(createMetadataRouter());

  // S2 外部导入（/import-templates、/imports）
  router.use(createImportRouter());

  // S3 资产台账与导出（/ledger、/ledger/export）
  router.use(createServiceRouter());

  // S3 变更审计与操作日志（/changes、/changes/:id、/operation-logs）
  router.use(createAuditRouter());

  // S4 数据建模与字段映射（/entities、/relations、/mappings、/constants）
  router.use('/modeling', createModelingRouter());

  // S5 数据清洗
  router.use('/clean-jobs', createCleanRouter());
  router.use('/clean-results', createCleanResultRouter());

  // S5 数据质量：任务 + 结果
  router.use('/quality-jobs', createQualityJobRouter());
  router.use('/quality-results', createQualityResultRouter());

  // S5 数据血缘
  router.use('/lineage', createLineageRouter());

  // S6 数据地图与权限
  router.use('/map', createMapRouter());
  router.use('/roles', createRoleRouter());
  router.use('/permissions', createPermissionRouter());
  router.use('/me', createMeRouter());
  router.use('/user-scopes', createUserScopeRouter());

  // §4.2.1 治理体系化：资产目录 / 服务目录 / 分类分级 / 生命周期 / 质量责任人
  for (const [path, subRouter] of createSystematizationRouters()) {
    router.use(path, subRouter);
  }

  router.use((req, res) => {
    fail(res, req, 'DG-4040', '治理接口不存在', 404);
  });

  router.use(errorHandler);

  return router;
}

module.exports = { createGovernanceRouter };
