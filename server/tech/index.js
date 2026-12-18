/**
 * 技术治理模块 Router 汇总
 *
 * 挂载点：/api/tech/v1（由 server/create-app.js 在检测到本目录时挂载）
 * 阶段：T0 路由骨架 / 鉴权 / 审计 / 总览 / 一致性机检 / 审计检索
 *
 * 约定：
 *   - 数据库与 ops_* 同库，连接池、错误结构、审计中间件全部复用运维模块；
 *   - 错误码前缀 TECH-（见 server/ops/middleware/auth.js 的域前缀映射）；
 *   - TECH_ENABLED=false 时不挂载，作为一键回退手段。
 */
const express = require('express');
const { checkTechDb, query, getGovernanceSchema } = require('./db');
const { getTechConfig, describeTechConfig } = require('./config');
const { success, fail, createErrorHandler, asyncHandler } = require('../ops/middleware/errors');
const { authenticateOps } = require('../ops/middleware/auth');
const { opsOperationLogMiddleware } = require('../ops/middleware/audit');
const { createOverviewRouter } = require('./modules/overview');
const { createConsistencyRouter } = require('./modules/consistency');
const { createAuditRouter } = require('./modules/audit');
const { createAdmissionRouter } = require('./modules/admission');
const { createAssetsRouter } = require('./modules/assets');
const { createGateRulesRouter } = require('./modules/gate');
const { createScansRouter } = require('./modules/scans');
const { createVulnerabilitiesRouter } = require('./modules/vulnerabilities');
const { createLicensesRouter } = require('./modules/licenses');
const { createExceptionsRouter } = require('./modules/exceptions');
const { createBaselinesRouter } = require('./modules/baselines');
const { createChangesRouter } = require('./modules/changes');
const { createXinchuangRouter } = require('./modules/xinchuang');
const { createDebtsRouter } = require('./modules/debts');
const { createExportRouter } = require('./modules/export');
const { startTechDailyScheduler } = require('./engines/daily-tasks');
const { createLogger } = require('../logger');

const logger = createLogger({ module: 'tech' });

/** 健康检查中暴露的迁移脚本清单（用于确认 T0–T2 数据脚本已执行） */
const MIGRATION_SCRIPTS = [
  '026_tech_governance',
  '027_tech_gate_rules',
  '028_tech_license_rules',
  '029_tech_seed_assets',
  '030_tech_index',
];

/** 期望的 tech_* 表数量（方案 3.2） */
const EXPECTED_TABLE_COUNT = 13;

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

async function loadTableStatus() {
  const rows = await query(
    `SELECT COUNT(*) AS total
       FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name LIKE 'tech\\_%'`,
  );
  const total = Number(rows[0]?.total || 0);
  return { expected: EXPECTED_TABLE_COUNT, actual: total, ok: total >= EXPECTED_TABLE_COUNT };
}

/** 权限种子状态（dg_sys_permission 位于治理库，跨库只读统计） */
async function loadPermissionStatus() {
  const schema = String(getGovernanceSchema()).replace(/[^0-9A-Za-z_$]/g, '');
  try {
    const rows = await query(
      `SELECT COUNT(*) AS total FROM \`${schema}\`.dg_sys_permission WHERE perm_code LIKE 'tech:%'`,
    );
    const registered = Number(rows[0]?.total || 0);
    return { schema, registered, expected: 4, ok: registered >= 4 };
  } catch (error) {
    return { schema, registered: 0, expected: 4, ok: false, error: error.message };
  }
}

function createTechRouter() {
  const router = express.Router();
  const config = getTechConfig();

  if (!configLogged) {
    configLogged = true;
    logger.info('技术治理模块配置加载完成', describeTechConfig(config));
  }

  // 健康检查不鉴权：数据库不可用时仍返回可诊断结构
  const healthHandler = asyncHandler(async (req, res) => {
    const result = { service: 'ok', module: 'tech', schema: config.db.database };
    try {
      await checkTechDb();
      result.db = 'ok';
      result.migrations = await loadMigrationStatus();
      result.tables = await loadTableStatus();
      result.permissions = await loadPermissionStatus();
    } catch (error) {
      res.status(503).json({
        success: false,
        errorCode: 'TECH-5001',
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
  // 写操作审计：resource 统一带 tech- 前缀，便于 T10 机检与审计检索
  router.use(opsOperationLogMiddleware({ resourcePrefix: 'tech-' }));

  // 治理总览（T0 返回真实计数，空库为 0）
  router.use(createOverviewRouter());

  // 一致性机检 T1–T10（T0 固定 not_ready）
  router.use(createConsistencyRouter());

  // 审计检索与流式导出
  router.use(createAuditRouter());

  // T1 技术资产台账：资产 / 版本与制品 / 依赖拓扑 / CSV 导入
  router.use(createAssetsRouter());

  // T2 门禁规则 + 准入申报
  router.use(createGateRulesRouter());
  router.use(createAdmissionRouter());

  // T3 供应链：扫描导入 / 漏洞处置 / 许可证策略 / 例外 / 基线纳管硬阻断
  router.use(createScansRouter());
  router.use(createVulnerabilitiesRouter());
  router.use(createLicensesRouter());
  router.use(createExceptionsRouter());
  router.use(createBaselinesRouter());

  // T4 变更、信创、债务与导出
  router.use(createChangesRouter());
  router.use(createXinchuangRouter());
  router.use(createDebtsRouter());
  router.use(createExportRouter());

  // 每日任务（基线偏离 / 漏洞到期 / 例外过期），跨实例租约锁保证单实例执行
  if (process.env.NODE_ENV !== 'test' && process.env.TECH_DAILY_SCHEDULER !== 'off') {
    startTechDailyScheduler({ logger, runOnStart: true });
  }

  // 兜底 404
  router.use((req, res) => {
    fail(res, req, 'TECH-4040', '技术治理接口不存在', 404);
  });

  router.use(createErrorHandler('TECH'));

  return router;
}

module.exports = { createTechRouter, MIGRATION_SCRIPTS, EXPECTED_TABLE_COUNT };
