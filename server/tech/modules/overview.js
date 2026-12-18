/**
 * 技术治理总览（方案 6.7 / 8）
 *
 *   GET /overview
 *
 * 只读聚合治理域统计，15 秒内存缓存 + 并发合并；
 * 所有计数来自真实 tech_* 表，空库返回 0 并由前端展示“暂无数据”，不使用默认值伪造达标。
 */
const express = require('express');
const { query } = require('../db');
const { getTechConfig } = require('../config');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { runConsistencyCheck } = require('../engines/consistency');

const { overview: overviewConfig } = getTechConfig();
const CACHE_TTL_MS = overviewConfig.cacheSec * 1000;
const cache = new Map();
const inflightMap = new Map();

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

async function loadOverview({ windowDays }) {
  const [assetRows, vulnRows, debtRows, xcRows, scanRows, admissionRows, changeRows, exceptionRows, licenseRows, consistency] =
    await Promise.all([
      query(
        `SELECT category, criticality, lifecycle_status, COUNT(*) AS total
           FROM tech_asset
          WHERE deleted = 0
          GROUP BY category, criticality, lifecycle_status`,
      ),
      query(
        `SELECT severity, status, COUNT(*) AS total
           FROM tech_vulnerability
          WHERE deleted = 0
          GROUP BY severity, status`,
      ),
      query(
        `SELECT status, COUNT(*) AS total,
                SUM(CASE WHEN due_date IS NOT NULL AND due_date < CURDATE()
                           AND status NOT IN ('done', 'accepted')
                         THEN 1 ELSE 0 END) AS overdue
           FROM tech_debt
          WHERE deleted = 0
          GROUP BY status`,
      ),
      query(
        `SELECT status, COUNT(*) AS total,
                SUM(CASE WHEN evidence_checksum IS NULL THEN 1 ELSE 0 END) AS evidence_missing
           FROM tech_xinchuang
          WHERE deleted = 0
          GROUP BY status`,
      ),
      query(
        `SELECT COUNT(*) AS total, MAX(scan_time) AS latest_scan_time
           FROM tech_scan
          WHERE deleted = 0`,
      ),
      query(
        `SELECT COUNT(*) AS total
           FROM tech_admission
          WHERE deleted = 0 AND conclusion = 'pending'`,
      ),
      query(
        `SELECT COUNT(*) AS total
           FROM tech_change
          WHERE deleted = 0 AND approval_status = 'pending'`,
      ),
      query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN expire_at >= NOW()
                          AND expire_at <= DATE_ADD(NOW(), INTERVAL 7 DAY)
                         THEN 1 ELSE 0 END) AS expiring
           FROM tech_exception
          WHERE deleted = 0 AND status = 'active'`,
      ),
      query(
        `SELECT COUNT(*) AS total
           FROM tech_license_rule
          WHERE policy = 'deny'`,
      ),
      runConsistencyCheck(),
    ]);

  const assets = {
    total: 0,
    byCategory: {},
    byCriticality: { high: 0, medium: 0, low: 0 },
    byStatus: {},
  };
  for (const row of assetRows) {
    const total = toNumber(row.total);
    assets.total += total;
    assets.byCategory[row.category] = (assets.byCategory[row.category] || 0) + total;
    assets.byStatus[row.lifecycle_status] =
      (assets.byStatus[row.lifecycle_status] || 0) + total;
    const criticality = Number(row.criticality);
    if (criticality === 1) assets.byCriticality.high += total;
    else if (criticality === 2) assets.byCriticality.medium += total;
    else if (criticality === 3) assets.byCriticality.low += total;
  }
  assets.available = assets.total > 0;

  const vulnerabilities = {
    total: 0,
    open: 0,
    highOpen: 0,
    bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
  };
  for (const row of vulnRows) {
    const total = toNumber(row.total);
    vulnerabilities.total += total;
    if (row.severity in vulnerabilities.bySeverity) {
      vulnerabilities.bySeverity[row.severity] = total;
    }
    if (row.status !== 'closed' && row.status !== 'fixed') {
      vulnerabilities.open += total;
      if (row.severity === 'critical' || row.severity === 'high') {
        vulnerabilities.highOpen += total;
      }
    }
  }
  vulnerabilities.available = vulnerabilities.total > 0;

  const debts = { total: 0, overdue: 0, byStatus: {} };
  for (const row of debtRows) {
    const total = toNumber(row.total);
    debts.total += total;
    debts.byStatus[row.status] = total;
    debts.overdue += toNumber(row.overdue);
  }
  debts.available = debts.total > 0;

  const xinchuang = {
    total: 0,
    evidenceMissing: 0,
    byStatus: {},
  };
  for (const row of xcRows) {
    const total = toNumber(row.total);
    xinchuang.total += total;
    xinchuang.byStatus[row.status] = total;
    xinchuang.evidenceMissing += toNumber(row.evidence_missing);
  }
  xinchuang.available = xinchuang.total > 0;

  const scans = {
    total: toNumber(scanRows[0]?.total),
    latestScanTime: scanRows[0]?.latest_scan_time || null,
  };
  scans.available = scans.total > 0;

  return {
    windowDays,
    assets,
    risks: {
      vulnerabilities,
      licenseDenyRules: toNumber(licenseRows[0]?.total),
    },
    debts,
    xinchuang,
    scans,
    todos: {
      pendingAdmissions: toNumber(admissionRows[0]?.total),
      pendingChanges: toNumber(changeRows[0]?.total),
      activeExceptions: toNumber(exceptionRows[0]?.total),
      expiringExceptions: toNumber(exceptionRows[0]?.expiring),
    },
    consistency: consistency.summary,
  };
}

async function getOverview(options = {}) {
  const windowDays = options.windowDays || overviewConfig.windowDays;
  const cacheKey = `default:${windowDays}`;
  const now = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { ...cached.payload, cached: true };
  }
  let inflight = inflightMap.get(cacheKey);
  if (!inflight) {
    inflight = loadOverview({ windowDays })
      .then((payload) => {
        cache.set(cacheKey, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
        return payload;
      })
      .finally(() => {
        inflightMap.delete(cacheKey);
      });
    inflightMap.set(cacheKey, inflight);
  }
  const payload = await inflight;
  return { ...payload, cached: false };
}

function createOverviewRouter() {
  const router = express.Router();

  router.get(
    '/overview',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const payload = await getOverview({});
      success(
        res,
        {
          ...payload,
          generatedAt: new Date().toISOString(),
          cacheTtlSec: CACHE_TTL_MS / 1000,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createOverviewRouter, getOverview, CACHE_TTL_MS };
