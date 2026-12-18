/**
 * 技术治理一致性机检接口（方案 11）
 *
 *   GET /consistency/check
 *
 * 返回 T1–T10 逐项结果；未实现项为 not_ready，禁止返回通过。
 * 供页面「机检卡片」与离线自检脚本共同调用。
 */
const express = require('express');
const { getTechConfig } = require('../config');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { runConsistencyCheck } = require('../engines/consistency');
const { runDailyTasks } = require('../engines/daily-tasks');

const { consistency: policy } = getTechConfig();
const CACHE_TTL_MS = policy.cacheSec * 1000;
const cache = new Map();

function createConsistencyRouter() {
  const router = express.Router();

  router.get(
    '/consistency/check',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const cached = cache.get('default');
      const now = Date.now();
      if (cached && cached.expiresAt > now) {
        success(res, { ...cached.payload, cached: true }, req);
        return;
      }
      const payload = await runConsistencyCheck();
      cache.set('default', { payload, expiresAt: now + CACHE_TTL_MS });
      success(res, { ...payload, cached: false }, req);
    }),
  );

  // 每日任务手动触发（admin）：基线偏离 / 漏洞到期 / 例外过期，执行后清空机检缓存
  router.post(
    '/consistency/daily-run',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const role = String(req.ctx?.role || '');
      if (role !== 'admin') {
        throw new OpsError('OPS-4030', '仅 admin 角色可手动执行每日任务', 403);
      }
      const result = await runDailyTasks();
      cache.delete('default');
      success(res, result, req);
    }),
  );

  return router;
}

module.exports = { createConsistencyRouter, CACHE_TTL_MS };
