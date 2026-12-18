/**
 * 3D-DataCenter 生产环境轻量服务
 *
 * 职责：
 *   1. 启动前执行治理库迁移（可用 DG_SKIP_MIGRATION=1 跳过）
 *   2. 组装 API 应用（iTop 代理 + 存量 mock 路由 + 治理路由）
 *   3. 托管 dist/ 静态资源（前端生产构建产物）
 *   4. 提供 /healthz 健康检查接口
 *
 * 用法：node scripts/mock-server.js（环境变量 PORT 可覆盖监听端口，默认 8000）
 */
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { createApp } = require('../server/create-app');
const { runMigrations } = require('../server/governance/migrate');
const { getConfig } = require('../server/governance/config');
const { startScheduler } = require('../server/governance/scheduler');
const { checkDb, closePool } = require('../server/governance/db');
const { createLogger } = require('../server/logger');

const logger = createLogger({ module: 'mock-server' });

const PORT = Number(process.env.PORT || 8000);
const DIST_DIR = path.join(__dirname, '..', 'dist');
const OPS_ENTRY = path.join(__dirname, '..', 'server', 'ops', 'migrate.js');

/**
 * 智慧运维模块为渐进式接入：
 * server/ops 存在时执行运维库迁移与调度；不存在时跳过，不影响治理模块启动。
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
  const { getOpsConfig } = require('../server/ops/config');
  const opsConfig = getOpsConfig();
  if (opsConfig.migration.skip) {
    logger.warn('已跳过运维库迁移（OPS_SKIP_MIGRATION=1）');
  } else {
    const { runOpsMigrations } = require('../server/ops/migrate');
    await runOpsMigrations();
  }
  if (opsConfig.scheduler.enabled) {
    const { startOpsScheduler } = require('../server/ops/engines/scheduler');
    startOpsScheduler({
      intervalMs: opsConfig.scheduler.intervalMs,
      logger: createLogger({ module: 'ops-scheduler' }),
    });
  }
}

async function main() {
  const config = getConfig();
  if (config.migration.skip) {
    logger.warn('已跳过数据库迁移（DG_SKIP_MIGRATION=1）');
  } else {
    await runMigrations();
  }

  await bootstrapOps();

  if (config.scheduler.enabled) {
    startScheduler({
      intervalMs: config.scheduler.intervalMs,
      logger: createLogger({ module: 'scheduler' }),
    });
  }

  const app = createApp();

  // ---------- 就绪检查：数据库可用才接流量（供 LB/编排 readinessProbe 使用）----------
  app.get('/readyz', async (_req, res) => {
    const checks = { governance: 'ok', ops: 'ok' };
    let ready = true;
    try {
      await checkDb();
    } catch (error) {
      ready = false;
      checks.governance = `down: ${error.message}`;
    }
    if (fs.existsSync(OPS_ENTRY) && String(process.env.OPS_ENABLED || 'true').toLowerCase() !== 'false') {
      try {
        const { checkOpsDb } = require('../server/ops/db');
        await checkOpsDb();
      } catch (error) {
        ready = false;
        checks.ops = `down: ${error.message}`;
      }
    } else {
      checks.ops = 'disabled';
    }
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks,
      uptime: process.uptime(),
    });
  });

  // ---------- 静态资源 + SPA 回退 ----------
  app.use(
    express.static(DIST_DIR, {
      maxAge: '7d',
      index: 'index.html',
      setHeaders: (res, filePath) => {
        // HTML 不缓存，保证更新构建后立即可见
        if (filePath.endsWith('.html'))
          res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    const file = path.join(DIST_DIR, req.path);
    if (fs.existsSync(file) && fs.statSync(file).isFile())
      return res.sendFile(file);
    return res.sendFile(path.join(DIST_DIR, 'index.html'));
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info(`3D-DataCenter 已启动: http://localhost:${PORT}`);
    logger.info(`存活检查: http://localhost:${PORT}/healthz`);
    logger.info(`就绪检查: http://localhost:${PORT}/readyz`);
    logger.info(`平台自检: http://localhost:${PORT}/api/_diagnose`);
    logger.info(`治理健康检查: http://localhost:${PORT}/api/governance/v1/health`);
    logger.info(`运维健康检查: http://localhost:${PORT}/api/ops/v1/health`);
  });

  installShutdownHandlers(server);
}

/**
 * P1-5 优雅停机：先停止调度并释放锁，再停止接收新请求、关闭连接池。
 * 供容器滚动更新与双副本切换使用；超时强制退出，避免僵尸进程。
 */
function installShutdownHandlers(server) {
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`收到 ${signal}，开始优雅停机`);
    const force = setTimeout(() => {
      logger.error('优雅停机超时，强制退出');
      process.exit(1);
    }, 20000);
    if (typeof force.unref === 'function') force.unref();

    try {
      const { stopScheduler } = require('../server/governance/scheduler');
      stopScheduler();
    } catch (error) {
      logger.warn(`停止治理调度失败: ${error.message}`);
    }
    if (fs.existsSync(OPS_ENTRY)) {
      try {
        const { stopOpsScheduler } = require('../server/ops/engines/scheduler');
        stopOpsScheduler();
      } catch (error) {
        logger.warn(`停止运维调度失败: ${error.message}`);
      }
    }

    await new Promise((resolve) => server.close(resolve));
    try {
      if (fs.existsSync(OPS_ENTRY)) {
        const { closeOpsPool } = require('../server/ops/db');
        await closeOpsPool();
      }
    } catch (error) {
      logger.warn(`关闭运维连接池失败: ${error.message}`);
    }
    await closePool().catch(() => {});
    clearTimeout(force);
    logger.info('已安全退出');
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  logger.exception('启动失败', error);
  process.exit(1);
});
