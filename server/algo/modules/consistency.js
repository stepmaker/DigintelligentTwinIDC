/**
 * 算法治理一致性机检接口（方案 9.6）
 *
 *   GET /consistency/check
 *
 * 返回 C1–C10 逐项结果；未实现项为 not_ready，禁止返回通过。
 * 供页面「一致性」卡片与离线自检脚本（verify-deploy.ps1）共同调用。
 */
const express = require('express');
const { getAlgoConfig } = require('../config');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { runConsistencyCheck } = require('../engines/consistency');
const { parseIncludeDemo } = require('./overview');

const { consistency: policy } = getAlgoConfig();
const CACHE_TTL_MS = policy.cacheSec * 1000;
const cache = new Map();

function createConsistencyRouter() {
  const router = express.Router();

  router.get(
    '/consistency/check',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const cacheKey = includeDemo ? 'demo' : 'default';
      const cached = cache.get(cacheKey);
      const now = Date.now();
      if (cached && cached.expiresAt > now) {
        success(res, { ...cached.payload, cached: true }, req);
        return;
      }
      const payload = await runConsistencyCheck({ includeDemo });
      cache.set(cacheKey, { payload, expiresAt: now + CACHE_TTL_MS });
      success(res, { ...payload, cached: false }, req);
    }),
  );

  return router;
}

module.exports = { createConsistencyRouter };
