/**
 * 开发环境 API 入口
 *
 * 监听 8008，对应 config/proxy.ts 中 `/api/` 的代理目标。
 * 使用方式：npm run dev:api（另开终端 npm start 启动前端）。
 */
const { createApp } = require('./create-app');
const { runMigrations } = require('./governance/migrate');
const { getConfig, describeConfig } = require('./governance/config');
const { startScheduler } = require('./governance/scheduler');
const { createLogger } = require('./logger');
const fs = require('node:fs');
const path = require('node:path');

const logger = createLogger({ module: 'dev-api' });

const PORT = Number(process.env.PORT || 8008);
const OPS_ENTRY = path.join(__dirname, 'ops', 'migrate.js');

/**
 * 智慧运维模块为渐进式接入：server/ops 存在时执行运维库迁移与调度，
 * 与 scripts/mock-server.js 的 bootstrapOps 保持一致，保证 dev 环境也会积累指标。
 */
async function bootstrapOps() {
  if (String(process.env.OPS_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('OPS_ENABLED=false，跳过智慧运维迁移与调度');
    return;
  }
  if (!fs.existsSync(OPS_ENTRY)) {
    logger.warn('未检测到 server/ops，跳过智慧运维迁移与调度');
    return;
  }
  const { getOpsConfig } = require('./ops/config');
  const opsConfig = getOpsConfig();
  if (opsConfig.migration.skip) {
    logger.warn('已跳过运维库迁移（OPS_SKIP_MIGRATION=1）');
  } else {
    const { runOpsMigrations } = require('./ops/migrate');
    await runOpsMigrations();
  }
  if (opsConfig.scheduler.enabled) {
    const { startOpsScheduler } = require('./ops/engines/scheduler');
    startOpsScheduler({
      intervalMs: opsConfig.scheduler.intervalMs,
      logger: createLogger({ module: 'ops-scheduler' }),
    });
  }
}

async function main() {
  const config = getConfig();
  logger.info('配置', describeConfig(config));

  if (!config.migration.skip) {
    await runMigrations();
  } else {
    logger.warn('已跳过数据库迁移（DG_SKIP_MIGRATION=1）');
  }

  await bootstrapOps();

  if (config.scheduler.enabled) {
    startScheduler({
      intervalMs: config.scheduler.intervalMs,
      logger: createLogger({ module: 'scheduler' }),
    });
  }

  const app = createApp();
  app.listen(PORT, '0.0.0.0', () => {
    logger.info(`已启动: http://localhost:${PORT}`);
    logger.info(`治理健康检查: http://localhost:${PORT}/api/governance/v1/health`);
    logger.info(`平台自检: http://localhost:${PORT}/api/_diagnose`);
  });
}

main().catch((error) => {
  logger.exception('启动失败', error);
  process.exit(1);
});
