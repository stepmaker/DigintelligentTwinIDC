/**
 * 存储运维接口（方案 6.2）
 *
 *   GET  /storage/pools        存储池
 *   GET  /storage/disks        存储磁盘
 *   GET  /storage/io           存储 IO
 *   GET  /storage/disk-events  坏盘/重构事件（P2）
 *   POST /storage/disk-events  登记事件（P2）
 *   PUT  /storage/disk-events/:id 更新进度/状态（P2）
 *
 * 数据来源：ops_storage_pool / ops_storage_disk / ops_storage_io / ops_storage_disk_event
 * 资产属性通过 ops_asset_ref 关联。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  paging,
  normalizeKeyword,
  formatNow,
  ensure,
  parseId,
  buildUpdateSets,
} = require('../common/utils');

const { randomBytes } = require('node:crypto');

const DISK_EVENT_TYPES = ['bad_disk', 'rebuild_start', 'rebuild_done', 'predict_fail'];
const DISK_EVENT_STATUS = ['open', 'closed'];

const poolMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  poolId: row.pool_id,
  poolName: row.pool_name,
  totalGb: row.total_gb === null ? null : Number(row.total_gb),
  usedGb: row.used_gb === null ? null : Number(row.used_gb),
  usedRate: row.used_rate === null ? null : Number(row.used_rate),
  status: row.status,
  collectTime: row.collect_time,
});

const diskMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  slot: row.slot,
  diskType: row.disk_type,
  capacityGb: row.capacity_gb === null ? null : Number(row.capacity_gb),
  healthStatus: row.health_status,
  serialNumber: row.serial_number,
  collectTime: row.collect_time,
});

const ioMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  diskKey: row.disk_key,
  readIops: row.read_iops === null ? null : Number(row.read_iops),
  writeIops: row.write_iops === null ? null : Number(row.write_iops),
  readMbps: row.read_mbps === null ? null : Number(row.read_mbps),
  writeMbps: row.write_mbps === null ? null : Number(row.write_mbps),
  latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
  collectTime: row.collect_time,
});

const diskEventMapper = (row) => ({
  id: row.id,
  eventNo: row.event_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  slot: row.slot,
  diskKey: row.disk_key,
  eventType: row.event_type,
  severity: row.severity,
  progress: row.progress === null ? null : Number(row.progress),
  description: row.description,
  eventTime: row.event_time,
  status: row.status,
  updateTime: row.update_time,
});

function buildEventNo() {
  const stamp = formatNow().replace(/[-: ]/g, '').slice(0, 14);
  return `DE${stamp}${randomBytes(3).toString('hex').toUpperCase()}`;
}

function createStorageRouter() {
  const router = express.Router();

  // --- 存储池 ---------------------------------------------------------------
  router.get(
    '/storage/pools',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['p.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('p.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.status) {
        where.push('p.status = ?');
        params.push(req.query.status);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push(
          '(p.pool_name LIKE ? OR p.pool_id LIKE ? OR p.asset_id LIKE ?)',
        );
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_storage_pool p WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT p.*, r.asset_name
           FROM ops_storage_pool p
           LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY p.used_rate DESC, p.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(poolMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 存储磁盘 -------------------------------------------------------------
  router.get(
    '/storage/disks',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['d.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('d.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.healthStatus) {
        where.push('d.health_status = ?');
        params.push(req.query.healthStatus);
      }
      if (req.query.diskType) {
        where.push('d.disk_type = ?');
        params.push(req.query.diskType);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(d.slot LIKE ? OR d.serial_number LIKE ? OR d.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN d.health_status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                SUM(CASE WHEN d.health_status = 'warning' THEN 1 ELSE 0 END) AS warning_count
           FROM ops_storage_disk d
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT d.*, r.asset_name
           FROM ops_storage_disk d
           LEFT JOIN ops_asset_ref r ON r.asset_id = d.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(d.health_status, 'failed', 'warning', 'ok'), d.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(diskMapper),
          total: Number(countRows[0]?.total || 0),
          failedCount: Number(countRows[0]?.failed_count || 0),
          warningCount: Number(countRows[0]?.warning_count || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 存储 IO --------------------------------------------------------------
  router.get(
    '/storage/io',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.assetId) {
        where.push('i.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.from) {
        where.push('i.collect_time >= ?');
        params.push(req.query.from);
      }
      if (req.query.to) {
        where.push('i.collect_time <= ?');
        params.push(req.query.to);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(i.disk_key LIKE ? OR i.asset_id LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_storage_io i ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT i.*, r.asset_name
           FROM ops_storage_io i
           LEFT JOIN ops_asset_ref r ON r.asset_id = i.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY i.collect_time DESC, i.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(ioMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 坏盘/重构事件（P2） -------------------------------------------------
  router.get(
    '/storage/disk-events',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['e.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('e.asset_id = ?');
        params.push(String(req.query.assetId).trim());
      }
      if (req.query.eventType) {
        const eventType = String(req.query.eventType).trim();
        ensure(DISK_EVENT_TYPES.includes(eventType), 'eventType 非法');
        where.push('e.event_type = ?');
        params.push(eventType);
      }
      if (req.query.status) {
        const status = String(req.query.status).trim();
        ensure(DISK_EVENT_STATUS.includes(status), 'status 仅支持 open/closed');
        where.push('e.status = ?');
        params.push(status);
      }
      if (req.query.from) {
        where.push('e.event_time >= ?');
        params.push(String(req.query.from).trim());
      }
      if (req.query.to) {
        where.push('e.event_time <= ?');
        params.push(String(req.query.to).trim());
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(e.event_no LIKE ? OR e.asset_id LIKE ? OR e.slot LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const summary = await query(
        `SELECT
           SUM(CASE WHEN e.status = 'open' THEN 1 ELSE 0 END) AS open_count,
           SUM(CASE WHEN e.event_type = 'bad_disk' THEN 1 ELSE 0 END) AS bad_disk_count,
           SUM(CASE WHEN e.event_type LIKE 'rebuild%' AND e.status = 'open' THEN 1 ELSE 0 END) AS rebuild_count
         FROM ops_storage_disk_event e
        WHERE ${clause}`,
        params,
      );
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_storage_disk_event e WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT e.*, r.asset_name
           FROM ops_storage_disk_event e
           LEFT JOIN ops_asset_ref r ON r.asset_id = e.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY (e.status = 'open') DESC, e.event_time DESC, e.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(diskEventMapper),
          total: Number(countRows[0]?.total || 0),
          summary: {
            openCount: Number(summary[0]?.open_count || 0),
            badDiskCount: Number(summary[0]?.bad_disk_count || 0),
            rebuildCount: Number(summary[0]?.rebuild_count || 0),
          },
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/storage/disk-events',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const assetId = String(body.assetId || '').trim();
      ensure(assetId, 'assetId 必填');
      const eventType = String(body.eventType || '').trim();
      ensure(DISK_EVENT_TYPES.includes(eventType), 'eventType 仅支持 bad_disk/rebuild_start/rebuild_done/predict_fail');
      const status = body.status === undefined ? 'open' : String(body.status).trim();
      ensure(DISK_EVENT_STATUS.includes(status), 'status 仅支持 open/closed');
      let progress = null;
      if (body.progress !== undefined && body.progress !== null) {
        progress = Number(body.progress);
        ensure(Number.isFinite(progress) && progress >= 0 && progress <= 100, 'progress 取值 0~100');
      }
      const severity = body.severity === undefined ? 'warning' : String(body.severity).trim();
      ensure(['info', 'warning', 'major'].includes(severity), 'severity 仅支持 info/warning/major');
      const eventNo = body.eventNo ? String(body.eventNo).trim() : buildEventNo();
      ensure(/^[A-Za-z0-9_-]{2,64}$/.test(eventNo), 'eventNo 格式非法');
      const eventTime = body.eventTime ? String(body.eventTime).trim() : formatNow();
      const now = formatNow();
      let id;
      try {
        const result = await query(
          `INSERT INTO ops_storage_disk_event
             (event_no, asset_id, slot, disk_key, event_type, severity, progress, description,
              event_time, status, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            eventNo,
            assetId,
            body.slot || null,
            body.diskKey || null,
            eventType,
            severity,
            progress,
            body.description || null,
            eventTime,
            status,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        id = result.insertId;
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
          throw new OpsError('OPS-4090', `事件编号已存在: ${eventNo}`, 409);
        }
        throw error;
      }
      const rows = await query(
        `SELECT e.*, r.asset_name FROM ops_storage_disk_event e
           LEFT JOIN ops_asset_ref r ON r.asset_id = e.asset_id AND r.deleted = 0
          WHERE e.id = ?`,
        [id],
      );
      res.status(201).json({ success: true, data: diskEventMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.put(
    '/storage/disk-events/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_storage_disk_event WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '事件不存在');
      const body = req.body || {};
      if (body.status !== undefined) {
        ensure(DISK_EVENT_STATUS.includes(String(body.status).trim()), 'status 仅支持 open/closed');
      }
      if (body.progress !== undefined && body.progress !== null) {
        const progress = Number(body.progress);
        ensure(Number.isFinite(progress) && progress >= 0 && progress <= 100, 'progress 取值 0~100');
      }
      if (body.severity !== undefined) {
        ensure(['info', 'warning', 'major'].includes(String(body.severity).trim()), 'severity 非法');
      }
      const { sets, params } = buildUpdateSets(body, {
        slot: 'slot',
        diskKey: 'disk_key',
        severity: 'severity',
        progress: 'progress',
        description: 'description',
        status: 'status',
        eventTime: 'event_time',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);
      await query(`UPDATE ops_storage_disk_event SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query(
        `SELECT e.*, r.asset_name FROM ops_storage_disk_event e
           LEFT JOIN ops_asset_ref r ON r.asset_id = e.asset_id AND r.deleted = 0
          WHERE e.id = ?`,
        [id],
      );
      success(res, diskEventMapper(updated[0]), req);
    }),
  );

  return router;
}

module.exports = { createStorageRouter };
