/**
 * 设备运维接口（方案 6.1 + P2 备件关联）
 *
 *   GET    /device/snapshots        设备状态快照
 *   GET    /device/faults           设备故障台账
 *   GET    /device/spare-parts      备件台账
 *   POST   /device/spare-parts      新增备件
 *   PUT    /device/spare-parts/:id  更新备件
 *   DELETE /device/spare-parts/:id  删除备件
 *   GET    /device/faults/:id/spare-parts 故障使用备件
 *   POST   /device/faults/:id/spare-parts 登记故障备件并扣减库存
 *
 * 数据来源：ops_device_snapshot / ops_device_fault / ops_device_spare_part /
 *           ops_device_fault_spare，资产属性通过 ops_asset_ref 精确关联。
 */
const express = require('express');
const { query, withOpsTransaction } = require('../db');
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

const SPARE_CODE_RE = /^[A-Za-z0-9_-]{2,64}$/;

const snapshotMapper = (row) => ({
  assetId: row.asset_id,
  assetName: row.asset_name,
  domainCode: row.domain_code,
  datacenterCode: row.datacenter_code,
  cabinetCode: row.cabinet_code,
  powerStatus: row.power_status,
  cpuUsage: row.cpu_usage === null ? null : Number(row.cpu_usage),
  memoryUsage: row.memory_usage === null ? null : Number(row.memory_usage),
  diskUsage: row.disk_usage === null ? null : Number(row.disk_usage),
  powerSupply: row.power_supply,
  fanStatus: row.fan_status,
  temperature: row.temperature === null ? null : Number(row.temperature),
  firmware: row.firmware,
  model: row.model,
  vendor: row.vendor,
  collectTime: row.collect_time,
});

const spareMapper = (row) => ({
  id: row.id,
  spareNo: row.spare_no,
  spareName: row.spare_name,
  model: row.model,
  vendor: row.vendor,
  quantity: Number(row.quantity || 0),
  unit: row.unit,
  minQuantity: Number(row.min_quantity || 0),
  lowStock: Number(row.quantity || 0) <= Number(row.min_quantity || 0),
  location: row.location,
  status: row.status,
  remark: row.remark,
  updateTime: row.update_time,
});

const faultSpareMapper = (row) => ({
  id: row.id,
  faultId: row.fault_id,
  spareId: row.spare_id,
  spareNo: row.spare_no,
  spareName: row.spare_name,
  quantity: Number(row.quantity || 0),
  unit: row.unit,
  createTime: row.create_time,
  createBy: row.create_by,
});

const faultMapper = (row) => ({
  id: row.id,
  faultNo: row.fault_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  domainCode: row.domain_code,
  faultType: row.fault_type,
  level: row.level,
  description: row.description,
  discoverTime: row.discover_time,
  repairTime: row.repair_time,
  repairOperator: row.repair_operator,
  spareParts: row.spare_parts,
  ticketId: row.ticket_id,
  status: row.status,
  remark: row.remark,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function createDeviceRouter() {
  const router = express.Router();

  router.get(
    '/device/snapshots',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.domain) {
        where.push('r.domain_code = ?');
        params.push(req.query.domain);
      }
      if (req.query.datacenterId) {
        where.push('r.datacenter_code = ?');
        params.push(req.query.datacenterId);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(s.asset_name LIKE ? OR s.asset_id LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countRows = await query(
        `SELECT COUNT(*) AS total
           FROM ops_device_snapshot s
           LEFT JOIN ops_asset_ref r ON r.asset_id = s.asset_id AND r.deleted = 0
           ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT s.*, r.domain_code, r.datacenter_code, r.cabinet_code
           FROM ops_device_snapshot s
           LEFT JOIN ops_asset_ref r ON r.asset_id = s.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY s.collect_time DESC, s.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(snapshotMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/device/faults',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['f.deleted = 0'];
      const params = [];
      if (req.query.status) {
        where.push('f.status = ?');
        params.push(req.query.status);
      }
      if (req.query.level) {
        where.push('f.level = ?');
        params.push(req.query.level);
      }
      if (req.query.domain) {
        where.push('f.domain_code = ?');
        params.push(req.query.domain);
      }
      if (req.query.assetId) {
        where.push('f.asset_id = ?');
        params.push(req.query.assetId);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(f.fault_no LIKE ? OR f.asset_name LIKE ? OR f.description LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_device_fault f WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT f.* FROM ops_device_fault f WHERE ${clause}
          ORDER BY f.discover_time DESC, f.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(faultMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // ==================== 备件台账（P2 备件关联） ====================
  router.get(
    '/device/spare-parts',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['s.deleted = 0'];
      const params = [];
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('s.status = ?');
        params.push(Number(req.query.status) === 0 ? 0 : 1);
      }
      if (req.query.lowStock === '1' || req.query.lowStock === 'true') {
        where.push('s.quantity <= s.min_quantity');
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(s.spare_no LIKE ? OR s.spare_name LIKE ? OR s.model LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN s.quantity <= s.min_quantity THEN 1 ELSE 0 END) AS low_stock
           FROM ops_device_spare_part s
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT s.* FROM ops_device_spare_part s
          WHERE ${clause}
          ORDER BY (s.quantity <= s.min_quantity) DESC, s.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(spareMapper),
          total: Number(countRows[0]?.total || 0),
          lowStockCount: Number(countRows[0]?.low_stock || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/device/spare-parts',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const spareNo = String(body.spareNo || '').trim();
      const spareName = String(body.spareName || '').trim();
      ensure(SPARE_CODE_RE.test(spareNo), 'spareNo 需 2~64 位字母数字下划线中划线');
      ensure(spareName, 'spareName 必填');
      const quantity = body.quantity === undefined ? 0 : Number(body.quantity);
      const minQuantity = body.minQuantity === undefined ? 0 : Number(body.minQuantity);
      ensure(Number.isInteger(quantity) && quantity >= 0, 'quantity 需为非负整数');
      ensure(Number.isInteger(minQuantity) && minQuantity >= 0, 'minQuantity 需为非负整数');
      if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');

      const now = formatNow();
      let id;
      try {
        const result = await query(
          `INSERT INTO ops_device_spare_part
             (spare_no, spare_name, model, vendor, quantity, unit, min_quantity, location,
              status, remark, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            spareNo,
            spareName,
            body.model || null,
            body.vendor || null,
            quantity,
            body.unit || 'pcs',
            minQuantity,
            body.location || null,
            body.status === undefined ? 1 : Number(body.status),
            body.remark || null,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        id = result.insertId;
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
          throw new OpsError('OPS-4090', `备件编码已存在: ${spareNo}`, 409);
        }
        throw error;
      }
      const rows = await query('SELECT * FROM ops_device_spare_part WHERE id = ?', [id]);
      res.status(201).json({ success: true, data: spareMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.put(
    '/device/spare-parts/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_device_spare_part WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '备件不存在');
      const body = req.body || {};
      if (body.quantity !== undefined) {
        ensure(Number.isInteger(Number(body.quantity)) && Number(body.quantity) >= 0, 'quantity 需为非负整数');
      }
      if (body.minQuantity !== undefined) {
        ensure(Number.isInteger(Number(body.minQuantity)) && Number(body.minQuantity) >= 0, 'minQuantity 需为非负整数');
      }
      if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');
      if (body.spareNo !== undefined) ensure(SPARE_CODE_RE.test(String(body.spareNo).trim()), 'spareNo 格式非法');

      const { sets, params } = buildUpdateSets(body, {
        spareNo: 'spare_no',
        spareName: 'spare_name',
        model: 'model',
        vendor: 'vendor',
        quantity: 'quantity',
        unit: 'unit',
        minQuantity: 'min_quantity',
        location: 'location',
        status: 'status',
        remark: 'remark',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);
      await query(`UPDATE ops_device_spare_part SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query('SELECT * FROM ops_device_spare_part WHERE id = ?', [id]);
      success(res, spareMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/device/spare-parts/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_device_spare_part WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '备件不存在');
      await query(
        'UPDATE ops_device_spare_part SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  // 故障使用备件：登记关联并扣减库存（同一故障重复登记按差额调整）
  router.post(
    '/device/faults/:id/spare-parts',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const faultId = parseId(req.params.id);
      const body = req.body || {};
      const spareId = parseId(body.spareId);
      const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
      ensure(Number.isInteger(quantity) && quantity > 0, 'quantity 需为正整数');

      const result = await withOpsTransaction(async (conn) => {
        const [faults] = await conn.execute(
          'SELECT id FROM ops_device_fault WHERE id = ? AND deleted = 0',
          [faultId],
        );
        if (!faults.length) throw new OpsError('OPS-4040', '故障记录不存在', 404);
        const [spares] = await conn.execute(
          'SELECT id, spare_no, quantity FROM ops_device_spare_part WHERE id = ? AND deleted = 0 FOR UPDATE',
          [spareId],
        );
        if (!spares.length) throw new OpsError('OPS-4040', '备件不存在', 404);
        const [existing] = await conn.execute(
          'SELECT quantity FROM ops_device_fault_spare WHERE fault_id = ? AND spare_id = ?',
          [faultId, spareId],
        );
        const delta = quantity - Number(existing[0]?.quantity || 0);
        if (delta > Number(spares[0].quantity)) {
          throw new OpsError('OPS-4090', `备件库存不足，当前库存 ${spares[0].quantity}`, 409);
        }
        const now = formatNow();
        await conn.execute(
          `INSERT INTO ops_device_fault_spare
             (fault_id, spare_id, spare_no, quantity, create_time, create_by)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`,
          [faultId, spareId, spares[0].spare_no, quantity, now, req.ctx.operator],
        );
        if (delta !== 0) {
          await conn.execute(
            'UPDATE ops_device_spare_part SET quantity = quantity - ?, update_time = ?, update_by = ? WHERE id = ?',
            [delta, now, req.ctx.operator, spareId],
          );
        }
        return {
          faultId,
          spareId,
          spareNo: spares[0].spare_no,
          quantity,
          remaining: Number(spares[0].quantity) - delta,
        };
      });
      res.status(201).json({ success: true, data: result, traceId: req.traceId });
    }),
  );

  router.get(
    '/device/faults/:id/spare-parts',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const faultId = parseId(req.params.id);
      const faults = await query('SELECT id FROM ops_device_fault WHERE id = ? AND deleted = 0', [faultId]);
      ensure(faults.length > 0, '故障记录不存在');
      const rows = await query(
        `SELECT fs.*, s.spare_name, s.unit, s.model
           FROM ops_device_fault_spare fs
           LEFT JOIN ops_device_spare_part s ON s.id = fs.spare_id
          WHERE fs.fault_id = ?
          ORDER BY fs.id DESC`,
        [faultId],
      );
      success(res, rows.map(faultSpareMapper), req);
    }),
  );

  return router;
}

module.exports = { createDeviceRouter };
