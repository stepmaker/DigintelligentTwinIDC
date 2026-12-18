/**
 * Express 应用装配（只负责 API，不包含静态资源托管与端口监听）
 *
 * 装配顺序（不可随意调整）：
 *   1. 请求体解析
 *   2. traceId
 *   3. iTop REST 反向代理        /api/itop
 *   4. 存量 mock 路由            /api/**
 *   5. 治理模块路由              /api/governance/v1/**
 *   6. 智慧运维模块路由（可选）  /api/ops/v1/**
 *   7. 存活检查                  /healthz
 *   8. API 404
 *   9. 统一错误处理
 *
 * 静态资源与 SPA 回退由 scripts/mock-server.js 负责。
 */
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createLogger } = require('./logger');

const logger = createLogger({ module: 'app' });

const DEFAULT_MOCK_BUNDLE = path.join(
  __dirname,
  '..',
  'mock-dist',
  'mock-bundle.cjs',
);

const METHOD_RE = /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+(.+)$/i;

/**
 * 智慧运维模块为渐进式接入：server/ops/index.js 存在时才挂载路由。
 * 未落地时保持现有行为，避免本地开发与离线交付被阻断。
 */
function tryCreateOpsRouter() {
  if (String(process.env.OPS_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('OPS_ENABLED=false，跳过智慧运维路由挂载（/api/ops/v1）');
    return null;
  }
  const entry = path.join(__dirname, 'ops', 'index.js');
  if (!fs.existsSync(entry)) {
    logger.warn(
      '未检测到 server/ops/index.js，跳过智慧运维路由挂载（/api/ops/v1）',
    );
    return null;
  }
  const { createOpsRouter } = require('./ops');
  return createOpsRouter();
}

/**
 * 电源管理为一级模块，接口域 /api/power/v1，与 /api/ops/v1 同级。
 * 复用 ops 的 DB、鉴权、审计与引擎；POWER_ENABLED=false 时不挂载。
 */
function tryCreatePowerRouter() {
  if (String(process.env.POWER_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('POWER_ENABLED=false，跳过电源管理路由挂载（/api/power/v1）');
    return null;
  }
  const entry = path.join(__dirname, 'power', 'index.js');
  if (!fs.existsSync(entry)) {
    logger.warn(
      '未检测到 server/power/index.js，跳过电源管理路由挂载（/api/power/v1）',
    );
    return null;
  }
  const { createPowerRouter } = require('./power');
  return createPowerRouter();
}

/**
 * 算法治理为一级治理域，接口域 /api/algo/v1，与 /api/ops/v1 同级。
 * 复用 ops 的 DB、鉴权与审计；ALGO_ENABLED=false 时不挂载。
 */
function tryCreateAlgoRouter() {
  if (String(process.env.ALGO_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('ALGO_ENABLED=false，跳过算法治理路由挂载（/api/algo/v1）');
    return null;
  }
  const entry = path.join(__dirname, 'algo', 'index.js');
  if (!fs.existsSync(entry)) {
    logger.warn(
      '未检测到 server/algo/index.js，跳过算法治理路由挂载（/api/algo/v1）',
    );
    return null;
  }
  const { createAlgoRouter } = require('./algo');
  return createAlgoRouter();
}

/**
 * 技术治理为一级治理域，接口域 /api/tech/v1，与 /api/algo/v1 同级。
 * 复用 ops 的 DB、鉴权与审计；TECH_ENABLED=false 时不挂载。
 */
function tryCreateTechRouter() {
  if (String(process.env.TECH_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('TECH_ENABLED=false，跳过技术治理路由挂载（/api/tech/v1）');
    return null;
  }
  const entry = path.join(__dirname, 'tech', 'index.js');
  if (!fs.existsSync(entry)) {
    logger.warn(
      '未检测到 server/tech/index.js，跳过技术治理路由挂载（/api/tech/v1）',
    );
    return null;
  }
  const { createTechRouter } = require('./tech');
  return createTechRouter();
}

/**
 * AI Agent 模块（P1 阶段 1：摘要 + 查询 + 实训最小闭环）
 * 接口域 /api/agent/v1。AGENT_ENABLED=false 时不挂载。
 */
function tryCreateAgentRouter() {
  if (String(process.env.AGENT_ENABLED || 'true').toLowerCase() === 'false') {
    logger.warn('AGENT_ENABLED=false，跳过 AI Agent 路由挂载（/api/agent/v1）');
    return null;
  }
  const entry = path.join(__dirname, 'agent', 'index.js');
  if (!fs.existsSync(entry)) {
    logger.warn(
      '未检测到 server/agent/index.js，跳过 AI Agent 路由挂载（/api/agent/v1）',
    );
    return null;
  }
  try {
    const { createAgentRouter, createUserAgentRouter } = require('./agent');
    const main = createAgentRouter();
    const user = createUserAgentRouter();
    // 合并：主 router 已有 P1-P4 运维 API，user router 挂在 /chat /models /skills /prompts 下
    // Express Router 可嵌套挂载
    const { Router } = require('express');
    const combined = Router();
    combined.use('/', main);
    combined.use('/', user);
    return combined;
  } catch (err) {
    logger.exception('AI Agent 路由初始化失败', err);
    return null;
  }
}

function registerItopProxy(app) {
  // 生产环境没有 Umi dev proxy，这里把 /api/itop 转发到 iTop 的 /webservices/rest.php
  const itopBaseUrl = (process.env.ITOP_BASE_URL || 'http://localhost:8080').replace(
    /\/+$/,
    '',
  );
  // 凭据只在服务端注入，浏览器侧无需（也不应）持有 API Key
  const itopApiUser = process.env.ITOP_API_USER || '';
  const itopApiKey = process.env.ITOP_API_KEY || '';

  app.all('/api/itop', async (req, res) => {
    const queryIndex = req.originalUrl.indexOf('?');
    const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
    const targetUrl = `${itopBaseUrl}/webservices/rest.php${query}`;

    try {
      const init = { method: req.method, headers: {} };
      // 全链路追踪：把入口 traceId 透传给 iTop，便于跨系统串联
      init.headers['x-trace-id'] = req.traceId;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        // 前端固定用表单编码提交 auth_user / auth_pwd / json_data
        const params = new URLSearchParams();
        Object.entries(req.body || {}).forEach(([key, value]) => {
          if (value !== undefined && value !== null)
            params.append(key, String(value));
        });
        // 以服务端环境变量为准，覆盖浏览器传入的空凭据
        if (itopApiUser) params.set('auth_user', itopApiUser);
        if (itopApiKey) params.set('auth_pwd', itopApiKey);
        init.body = params.toString();
        init.headers['content-type'] = 'application/x-www-form-urlencoded';
      }

      const upstream = await fetch(targetUrl, init);
      const text = await upstream.text();
      res
        .status(upstream.status)
        .set(
          'content-type',
          upstream.headers.get('content-type') || 'application/json',
        )
        .send(text);
    } catch (error) {
      logger.exception('iTop proxy failed', error, {
        targetUrl,
        traceId: req.traceId,
      });
      res.status(502).json({
        success: false,
        errorCode: 'SYS-5020',
        errorMessage: `iTop 服务不可达: ${error.message}`,
        traceId: req.traceId,
      });
    }
  });
}

function registerMockRoutes(app, registry) {
  let routeCount = 0;
  for (const [file, routes] of registry) {
    if (!routes || typeof routes !== 'object') continue;
    for (const [key, value] of Object.entries(routes)) {
      const match = key.trim().match(METHOD_RE);
      if (match) {
        const method = match[1].toLowerCase();
        const routePath = match[2].trim();
        app[method](
          routePath,
          typeof value === 'function'
            ? wrap(value)
            : (_req, res) => res.json(value),
        );
        routeCount += 1;
      } else if (key.startsWith('/')) {
        app.all(
          key,
          typeof value === 'function'
            ? wrap(value)
            : (_req, res) => res.json(value),
        );
        routeCount += 1;
      }
      // 其余键为嵌套数据（mockjs 模板等），跳过
    }
  }
  return { moduleCount: registry.length, routeCount };
}

function wrap(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function loadMockRegistry(bundlePath) {
  try {
    const bundle = require(bundlePath);
    return (bundle && bundle.default) || [];
  } catch (error) {
    logger.exception('无法加载 mock 路由包 mock-dist/mock-bundle.cjs', error);
    logger.warn('请先在构建期执行 node scripts/bundle-mock.mjs');
    return [];
  }
}

// ---------------------------------------------------------------------------
// 路由自描述（P2-1）：GET /api/_routes
// ---------------------------------------------------------------------------

/** Express 4 嵌套 router 的正则尾巴：\/?(?=\/|$) */
const NESTED_ROUTER_SUFFIX = '\\/?(?=\\/|$)';

function joinPath(base = '', sub = '') {
  if (!sub || sub === '/') return base || '/';
  const left = base.endsWith('/') ? base.slice(0, -1) : base;
  const right = sub.startsWith('/') ? sub : `/${sub}`;
  return `${left}${right}`.replace(/\/{2,}/g, '/');
}

/** 从 Express layer 的 regexp 反解出挂载路径（如 /collect） */
function mountPathOf(layer) {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let source = layer.regexp.source;
  if (source.startsWith('^')) source = source.slice(1);
  if (source.endsWith(NESTED_ROUTER_SUFFIX)) {
    source = source.slice(0, -NESTED_ROUTER_SUFFIX.length);
  }
  source = source.replace(/\\(.)/g, '$1');
  if (!source.startsWith('/')) return '';
  return source.replace(/\/+$/, '');
}

/** 递归收集 router 上的路由（含嵌套子路由） */
function collectRoutes(router, prefix = '') {
  const routes = [];
  for (const layer of router.stack || []) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods)
        .filter((method) => method !== '_all')
        .map((method) => method.toUpperCase())
        .sort();
      const paths = Array.isArray(layer.route.path)
        ? layer.route.path
        : [layer.route.path];
      for (const routePath of paths) {
        routes.push({
          method: methods.join('|') || 'ALL',
          path: joinPath(prefix, routePath),
        });
      }
      continue;
    }
    if (
      layer.name === 'router' &&
      layer.handle &&
      Array.isArray(layer.handle.stack)
    ) {
      routes.push(
        ...collectRoutes(layer.handle, joinPath(prefix, mountPathOf(layer))),
      );
    }
  }
  return routes;
}

function buildRouteCatalog(modules, mockStats) {
  const catalog = modules
    .filter((item) => item.router)
    .map((item) => {
      const routes = collectRoutes(item.router, item.basePath).sort((a, b) =>
        a.path === b.path
          ? a.method.localeCompare(b.method)
          : a.path.localeCompare(b.path),
      );
      return {
        module: item.module,
        basePath: item.basePath,
        routeCount: routes.length,
        routes,
      };
    });
  if (mockStats) {
    catalog.push({
      module: 'mock',
      basePath: '/api',
      routeCount: mockStats.routeCount,
      moduleCount: mockStats.moduleCount,
      routes: [],
      note: '存量 mock 路由（mock-dist），不逐条展开',
    });
  }
  return {
    service: '3d-datacenter',
    version: process.env.APP_VERSION || 'dev',
    generatedAt: new Date().toISOString(),
    totalRoutes: catalog.reduce((sum, item) => sum + item.routeCount, 0),
    modules: catalog,
  };
}

function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.use((req, res, next) => {
    const incoming =
      req.headers['x-trace-id'] || req.headers['x-request-id'] || '';
    req.traceId = String(incoming).trim() || randomUUID();
    // 回写响应头，前端与网关可按同一 traceId 串联日志
    res.setHeader('X-Trace-Id', req.traceId);
    next();
  });

  registerItopProxy(app);

  let mockStats = null;
  if (!options.skipMock) {
    const registry = loadMockRegistry(
      options.mockBundlePath || DEFAULT_MOCK_BUNDLE,
    );
    mockStats = registerMockRoutes(app, registry);
    logger.info(
      `已注册 ${mockStats.moduleCount} 个 mock 模块、${mockStats.routeCount} 条 API 路由`,
    );
  }

  // 治理模块（S0 仅健康检查，后续阶段在模块内扩展）
  const { createGovernanceRouter } = require('./governance');
  const governanceRouter = createGovernanceRouter();
  app.use('/api/governance/v1', governanceRouter);

  // 智慧运维模块（server/ops 落地后自动挂载，未落地时不影响现有服务）
  const opsRouter = tryCreateOpsRouter();
  if (opsRouter) app.use('/api/ops/v1', opsRouter);

  // 电源管理一级模块（独立接口域，复用 ops 公共引擎）
  const powerRouter = tryCreatePowerRouter();
  if (powerRouter) app.use('/api/power/v1', powerRouter);

  // 算法治理一级模块（独立接口域，复用 ops 鉴权与审计）
  const algoRouter = tryCreateAlgoRouter();
  if (algoRouter) app.use('/api/algo/v1', algoRouter);

  // 技术治理一级模块（独立接口域，复用 ops 鉴权与审计）
  const techRouter = tryCreateTechRouter();
  if (techRouter) app.use('/api/tech/v1', techRouter);

  // AI Agent 模块（P1 接入层 + 4 技能 + LLM 网关）
  const agentRouter = tryCreateAgentRouter();
  if (agentRouter) app.use('/api/agent/v1', agentRouter);

  // 路由自描述：前后端契约显性化（P2-1）
  const routeModules = [
    { module: 'governance', basePath: '/api/governance/v1', router: governanceRouter },
    { module: 'ops', basePath: '/api/ops/v1', router: opsRouter },
    { module: 'power', basePath: '/api/power/v1', router: powerRouter },
    { module: 'algo', basePath: '/api/algo/v1', router: algoRouter },
    { module: 'tech', basePath: '/api/tech/v1', router: techRouter },
  ];
  app.get('/api/_routes', (req, res) => {
    res.json({
      success: true,
      data: buildRouteCatalog(routeModules, mockStats),
      traceId: req.traceId,
    });
  });

  // 一键健康诊断（P3-3）
  const { createDiagnoseHandler } = require('./diagnose');
  app.get('/api/_diagnose', createDiagnoseHandler());

  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      service: '3d-datacenter',
      uptime: process.uptime(),
    });
  });

  app.use('/api', (req, res) => {
    res.status(404).json({
      success: false,
      errorCode: 'SYS-4040',
      errorMessage: 'API not found',
      traceId: req.traceId,
    });
  });

  app.use((err, req, res, _next) => {
    logger.exception('未捕获的 API 异常', err, { traceId: req.traceId });
    res.status(500).json({
      success: false,
      errorCode: 'SYS-5000',
      errorMessage: err.message || '服务端异常',
      traceId: req.traceId,
    });
  });

  return app;
}

module.exports = { createApp };
