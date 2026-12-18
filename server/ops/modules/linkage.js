/**
 * 联动 API（方案 0.9）：iTop 工单
 *
 *   - GET  /linkage/tickets         工单关联列表（按告警/工单号过滤）
 *   - POST /linkage/tickets         为告警创建 iTop 工单（幂等）
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, ensure, parseId, normalizeKeyword, formatNow } = require('../common/utils');
const { createTicketForAlert } = require('../linkage/itop');

const TWIN_CACHE_TTL_MS = 15000;
const TWIN_CACHE_MAX_ENTRIES = 100;
const TWIN_MAX_IDS = 2000;
const TWIN_QUERY_CHUNK = 500;
const LEVEL_RANK = { critical: 4, major: 3, warning: 2, info: 1 };
const LEVEL_STATUS = { critical: 'critical', major: 'warning', warning: 'warning', info: 'normal' };

const twinCache = new Map();
const twinInflight = new Map();

function normalizeTwinIds(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const ids = String(raw)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const unique = [...new Set(ids)];
  ensure(unique.length > 0, 'ids 不能为空');
  ensure(unique.length <= TWIN_MAX_IDS, `ids 数量超过上限 ${TWIN_MAX_IDS}`);
  return unique;
}

/** 按最高级别映射：critical→critical，major/warning→warning，info/无告警→normal */
function buildTwinStatus(ids, alerts, assetIds, resolved = null) {
  const byAsset = new Map();
  for (const alert of alerts) {
    const rank = LEVEL_RANK[alert.level] || 0;
    const current = byAsset.get(alert.asset_id);
    if (!current) {
      byAsset.set(alert.asset_id, { top: alert, count: 1, rank });
    } else {
      current.count += 1;
      if (rank > current.rank) {
        current.top = alert;
        current.rank = rank;
      }
    }
  }

  const targets = ids || assetIds;
  const list = [];
  const summary = { total: 0, normal: 0, warning: 0, critical: 0 };
  for (const assetId of targets) {
    const opsAssetId = resolved ? resolved.get(assetId) : assetId;
    const hit = opsAssetId ? byAsset.get(opsAssetId) : null;
    const status = hit ? LEVEL_STATUS[hit.top.level] || 'warning' : 'normal';
    list.push({
      assetId,
      status,
      alertId: hit ? hit.top.id : null,
      alertCount: hit ? hit.count : 0,
    });
    summary.total += 1;
    summary[status] += 1;
  }
  return { list, summary };
}

/**
 * 设备标识解析：仅按 asset_id / asset_code 精确匹配，禁止名称模糊匹配。
 * @returns {Map<string,string>} 请求标识 → ops_asset_ref.asset_id
 */
async function resolveTwinAssets(ids) {
  const map = new Map();
  if (!ids || ids.length === 0) return map;
  for (let index = 0; index < ids.length; index += TWIN_QUERY_CHUNK) {
    const chunk = ids.slice(index, index + TWIN_QUERY_CHUNK);
    const marks = chunk.map(() => '?').join(', ');
    const rows = await query(
      `SELECT asset_id, asset_code FROM ops_asset_ref
        WHERE deleted = 0 AND (asset_id IN (${marks}) OR asset_code IN (${marks}))`,
      [...chunk, ...chunk],
    );
    for (const row of rows) {
      for (const id of chunk) {
        if (id === row.asset_id || id === row.asset_code) {
          map.set(id, row.asset_id);
        }
      }
    }
  }
  return map;
}

async function loadTwinAlerts(ids, datacenterId, domain) {
  const where = ['a.deleted = 0', 'a.status IN (0, 1)'];
  const params = [];
  if (datacenterId) {
    where.push('r.datacenter_code = ?');
    params.push(datacenterId);
  }
  if (domain) {
    where.push('r.domain_code = ?');
    params.push(domain);
  }
  const select = `SELECT a.asset_id, a.id, a.level
       FROM ops_alert a
       LEFT JOIN ops_asset_ref r ON r.asset_id = a.asset_id AND r.deleted = 0
      WHERE ${where.join(' AND ')}`;
  if (!ids) return query(select, params);

  const rows = [];
  for (let index = 0; index < ids.length; index += TWIN_QUERY_CHUNK) {
    const chunk = ids.slice(index, index + TWIN_QUERY_CHUNK);
    const chunkRows = await query(
      `${select} AND a.asset_id IN (${chunk.map(() => '?').join(', ')})`,
      [...params, ...chunk],
    );
    rows.push(...chunkRows);
  }
  return rows;
}

async function loadTwinAssetIds(datacenterId, domain) {
  const where = ['deleted = 0'];
  const params = [];
  if (datacenterId) {
    where.push('datacenter_code = ?');
    params.push(datacenterId);
  }
  if (domain) {
    where.push('domain_code = ?');
    params.push(domain);
  }
  const rows = await query(
    `SELECT asset_id FROM ops_asset_ref WHERE ${where.join(' AND ')} ORDER BY asset_id`,
    params,
  );
  return rows.map((row) => row.asset_id);
}

/** 15s 内存缓存 + 并发合并，避免多前端同时触发重复聚合 */
async function getTwinStatus({ ids, datacenterId, domain }) {
  const key = `${ids ? ids.join(',') : '*'}|${datacenterId || ''}|${domain || ''}`;
  const cached = twinCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.payload, cached: true };
  }
  if (twinInflight.has(key)) return twinInflight.get(key);

  const task = (async () => {
    const resolved = ids ? await resolveTwinAssets(ids) : null;
    const opsAssetIds = ids ? [...new Set(resolved.values())] : null;
    const alerts = await loadTwinAlerts(opsAssetIds, datacenterId, domain);
    const assetIds = ids ? [] : await loadTwinAssetIds(datacenterId, domain);
    const { list, summary } = buildTwinStatus(ids, alerts, assetIds, resolved);
    const payload = {
      list,
      summary,
      generatedAt: formatNow(),
      cacheTtlSec: TWIN_CACHE_TTL_MS / 1000,
      cached: false,
    };
    if (twinCache.size >= TWIN_CACHE_MAX_ENTRIES) {
      twinCache.delete(twinCache.keys().next().value);
    }
    twinCache.set(key, { expiresAt: Date.now() + TWIN_CACHE_TTL_MS, payload });
    return payload;
  })();
  twinInflight.set(key, task);
  try {
    return await task;
  } finally {
    twinInflight.delete(key);
  }
}

const relMapper = (row) => ({
  id: row.id,
  alertId: row.alert_id,
  alertNo: row.alert_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  level: row.level,
  alertStatus: row.alert_status,
  ticketId: row.ticket_id,
  ticketClass: row.ticket_class,
  syncStatus: row.sync_status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function createLinkageRouter() {
  const router = express.Router();

  router.get(
    '/linkage/tickets',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['1 = 1'];
      const params = [];
      if (req.query.alertId) {
        where.push('t.alert_id = ?');
        params.push(parseId(req.query.alertId));
      }
      const keyword = normalizeKeyword(req.query.keyword || req.query.ticketId);
      if (keyword) {
        where.push('(t.ticket_id LIKE ? OR a.alert_no LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total
           FROM ops_itop_ticket_rel t
           LEFT JOIN ops_alert a ON a.id = t.alert_id
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT t.*, a.alert_no, a.asset_id, a.asset_name, a.level, a.status AS alert_status
           FROM ops_itop_ticket_rel t
           LEFT JOIN ops_alert a ON a.id = t.alert_id
          WHERE ${clause}
          ORDER BY t.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(relMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/linkage/tickets',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.alertId !== undefined && body.alertId !== null, 'alertId 必填');
      const result = await createTicketForAlert(parseId(body.alertId), {
        operator: req.ctx.operator,
      });
      res.status(result.duplicated ? 200 : 201).json({
        success: true,
        data: result,
        traceId: req.traceId,
      });
    }),
  );

  // 3D 场景设备状态：聚合活跃告警，15s 缓存
  router.get(
    '/twin/status',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const ids = normalizeTwinIds(req.query.ids);
      const datacenterId = req.query.datacenterId
        ? String(req.query.datacenterId).slice(0, 64)
        : '';
      const domain = req.query.domain ? String(req.query.domain).slice(0, 32) : '';
      const payload = await getTwinStatus({ ids, datacenterId, domain });
      success(res, payload, req);
    }),
  );

  return router;
}

module.exports = {
  createLinkageRouter,
  buildTwinStatus,
  normalizeTwinIds,
  TWIN_CACHE_TTL_MS,
};
