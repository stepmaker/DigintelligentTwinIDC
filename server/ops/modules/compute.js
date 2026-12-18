/**
 * 算力运维接口（方案 6.2）
 *
 *   GET  /compute/nodes     算力节点（裸金属/虚机宿主机/容器宿主机）
 *   GET  /compute/vms       虚机与容器
 *   GET  /compute/quotas    算力配额
 *   POST /compute/quotas    配额登记/更新（P2）
 *   PUT  /compute/quotas/:id 配额调整（P2）
 *   DELETE /compute/quotas/:id 配额删除（P2）
 *   GET  /compute/overview  算力视图汇总（P2）
 *   GET  /compute/quota-requests 配额申请列表（P2）
 *   POST /compute/quota-requests 发起配额申请（P2）
 *   POST /compute/quota-requests/:id/review 审批配额申请（P2）
 *
 * P2 重点：超配检测、配额管理、配额审批
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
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

const nodeMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  nodeType: row.node_type,
  cpuCores: row.cpu_cores,
  cpuUsage: row.cpu_usage === null ? null : Number(row.cpu_usage),
  memoryTotalGb: row.memory_total_gb === null ? null : Number(row.memory_total_gb),
  memoryUsage: row.memory_usage === null ? null : Number(row.memory_usage),
  diskTotalGb: row.disk_total_gb === null ? null : Number(row.disk_total_gb),
  diskUsage: row.disk_usage === null ? null : Number(row.disk_usage),
  gpuCount: row.gpu_count,
  status: row.status,
  collectTime: row.collect_time,
});

const vmMapper = (row) => ({
  id: row.id,
  vmUuid: row.vm_uuid,
  vmName: row.vm_name,
  hostAssetId: row.host_asset_id,
  hostAssetName: row.host_asset_name,
  vmType: row.vm_type,
  cpuCores: row.cpu_cores,
  memoryGb: row.memory_gb === null ? null : Number(row.memory_gb),
  cpuUsage: row.cpu_usage === null ? null : Number(row.cpu_usage),
  status: row.status,
  collectTime: row.collect_time,
});

const quotaMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  quotaCode: row.quota_code,
  quotaValue: row.quota_value === null ? null : Number(row.quota_value),
  usedValue: row.used_value === null ? null : Number(row.used_value),
  unit: row.unit,
  usageRate:
    row.quota_value && row.quota_value > 0 && row.used_value !== null
      ? Number(((row.used_value / row.quota_value) * 100).toFixed(2))
      : null,
  collectTime: row.collect_time,
});

const QUOTA_REQUEST_STATUS = ['pending', 'approved', 'rejected', 'cancelled'];

const quotaRequestMapper = (row) => ({
  id: row.id,
  requestNo: row.request_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  quotaCode: row.quota_code,
  currentValue: row.current_value === null ? null : Number(row.current_value),
  requestedValue: row.requested_value === null ? null : Number(row.requested_value),
  unit: row.unit,
  reason: row.reason,
  applicant: row.applicant,
  status: row.status,
  approver: row.approver,
  approveTime: row.approve_time,
  approveComment: row.approve_comment,
  applyTime: row.apply_time,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function buildQuotaRequestNo() {
  const stamp = formatNow().replace(/[-: ]/g, '').slice(0, 14);
  return `CQ${stamp}${randomBytes(3).toString('hex').toUpperCase()}`;
}

function createComputeRouter() {
  const router = express.Router();

  // --- 算力节点 -------------------------------------------------------------
  router.get(
    '/compute/nodes',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.nodeType) {
        where.push('n.node_type = ?');
        params.push(req.query.nodeType);
      }
      if (req.query.status) {
        where.push('n.status = ?');
        params.push(req.query.status);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(n.asset_name LIKE ? OR n.asset_id LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

      // 超配检测：聚合节点上所有虚机 vCPU 与物理 vCPU 的比值
      const overprovisionRows = await query(
        `SELECT n.asset_id, n.cpu_cores,
                SUM(v.cpu_cores) AS vm_cpu_total
           FROM ops_compute_node n
           LEFT JOIN ops_compute_vm v ON v.host_asset_id = n.asset_id AND v.deleted = 0
          GROUP BY n.asset_id, n.cpu_cores`,
        [],
      );
      const overProvisionMap = {};
      for (const row of overprovisionRows) {
        if (row.cpu_cores > 0 && row.vm_cpu_total > row.cpu_cores) {
          overProvisionMap[row.asset_id] = {
            ratio: Number((row.vm_cpu_total / row.cpu_cores).toFixed(2)),
            vmCpuTotal: Number(row.vm_cpu_total),
            physicalCores: Number(row.cpu_cores),
          };
        }
      }

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_compute_node n ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT n.*, r.asset_name
           FROM ops_compute_node n
           LEFT JOIN ops_asset_ref r ON r.asset_id = n.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY n.cpu_usage DESC, n.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            ...nodeMapper(row),
            overProvision: overProvisionMap[row.asset_id] || null,
          })),
          total: Number(countRows[0]?.total || 0),
          overProvisionCount: Object.keys(overProvisionMap).length,
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 虚机与容器 -----------------------------------------------------------
  router.get(
    '/compute/vms',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['v.deleted = 0'];
      const params = [];
      if (req.query.vmType) {
        where.push('v.vm_type = ?');
        params.push(req.query.vmType);
      }
      if (req.query.status) {
        where.push('v.status = ?');
        params.push(req.query.status);
      }
      if (req.query.hostAssetId) {
        where.push('v.host_asset_id = ?');
        params.push(req.query.hostAssetId);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(v.vm_name LIKE ? OR v.vm_uuid LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_compute_vm v WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT v.*, n.asset_name AS host_asset_name
           FROM ops_compute_vm v
           LEFT JOIN ops_compute_node n ON n.asset_id = v.host_asset_id
          WHERE ${clause}
          ORDER BY v.host_asset_id, v.status, v.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(vmMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 算力配额 -------------------------------------------------------------
  router.get(
    '/compute/quotas',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['q.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('q.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.quotaCode) {
        where.push('q.quota_code = ?');
        params.push(req.query.quotaCode);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_compute_quota q WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT q.*, r.asset_name
           FROM ops_compute_quota q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY q.asset_id, q.quota_code
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(quotaMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // ==================== 配额管理（P2） ====================
  router.post(
    '/compute/quotas',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const assetId = String(body.assetId || '').trim();
      const quotaCode = String(body.quotaCode || '').trim();
      ensure(assetId, 'assetId 必填');
      ensure(/^[A-Za-z0-9_-]{2,64}$/.test(quotaCode), 'quotaCode 需 2~64 位字母数字下划线中划线');
      let quotaValue = null;
      let usedValue = null;
      if (body.quotaValue !== undefined && body.quotaValue !== null) {
        quotaValue = Number(body.quotaValue);
        ensure(Number.isFinite(quotaValue) && quotaValue >= 0, 'quotaValue 需为非负数');
      }
      if (body.usedValue !== undefined && body.usedValue !== null) {
        usedValue = Number(body.usedValue);
        ensure(Number.isFinite(usedValue) && usedValue >= 0, 'usedValue 需为非负数');
      }
      const now = formatNow();
      await query(
        `INSERT INTO ops_compute_quota
           (asset_id, quota_code, quota_value, used_value, unit, collect_time,
            create_time, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON DUPLICATE KEY UPDATE
           quota_value = VALUES(quota_value),
           used_value = VALUES(used_value),
           unit = VALUES(unit),
           collect_time = VALUES(collect_time),
           update_time = VALUES(update_time),
           deleted = 0`,
        [
          assetId,
          quotaCode,
          quotaValue,
          usedValue,
          body.unit || null,
          body.collectTime ? String(body.collectTime).trim() : now,
          now,
          now,
        ],
      );
      const rows = await query(
        `SELECT q.*, r.asset_name FROM ops_compute_quota q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE q.asset_id = ? AND q.quota_code = ?`,
        [assetId, quotaCode],
      );
      res.status(201).json({ success: true, data: quotaMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.put(
    '/compute/quotas/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_compute_quota WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '配额记录不存在');
      const body = req.body || {};
      for (const field of ['quotaValue', 'usedValue']) {
        if (body[field] !== undefined && body[field] !== null) {
          const value = Number(body[field]);
          ensure(Number.isFinite(value) && value >= 0, `${field} 需为非负数`);
        }
      }
      const { sets, params } = buildUpdateSets(body, {
        quotaValue: 'quota_value',
        usedValue: 'used_value',
        unit: 'unit',
        collectTime: 'collect_time',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?');
      params.push(formatNow());
      await query(`UPDATE ops_compute_quota SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query(
        `SELECT q.*, r.asset_name FROM ops_compute_quota q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE q.id = ?`,
        [id],
      );
      success(res, quotaMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/compute/quotas/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_compute_quota WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '配额记录不存在');
      await query('UPDATE ops_compute_quota SET deleted = 1, update_time = ? WHERE id = ?', [
        formatNow(),
        id,
      ]);
      success(res, { id }, req);
    }),
  );

  // ==================== 算力视图（P2） ====================
  router.get(
    '/compute/overview',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const nodeRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(n.cpu_cores) AS cores,
                SUM(n.gpu_count) AS gpus,
                SUM(n.memory_total_gb) AS memory_total_gb,
                SUM(n.disk_total_gb) AS disk_total_gb,
                AVG(n.cpu_usage) AS avg_cpu,
                AVG(n.memory_usage) AS avg_memory,
                AVG(n.disk_usage) AS avg_disk,
                SUM(CASE WHEN n.cpu_usage >= 85 OR n.memory_usage >= 85 THEN 1 ELSE 0 END) AS high_load
           FROM ops_compute_node n`,
      );
      const vmRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN v.status = 'running' THEN 1 ELSE 0 END) AS running
           FROM ops_compute_vm v
          WHERE v.deleted = 0`,
      );
      const vmTypeRows = await query(
        `SELECT v.vm_type, COUNT(*) AS cnt FROM ops_compute_vm v
          WHERE v.deleted = 0 GROUP BY v.vm_type`,
      );
      const quotaRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN q.quota_value IS NOT NULL AND q.used_value IS NOT NULL
                          AND q.used_value > q.quota_value THEN 1 ELSE 0 END) AS over_quota
           FROM ops_compute_quota q
          WHERE q.deleted = 0`,
      );
      const topUsage = await query(
        `SELECT q.*, r.asset_name
           FROM ops_compute_quota q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE q.deleted = 0 AND q.quota_value IS NOT NULL AND q.quota_value > 0
            AND q.used_value IS NOT NULL
          ORDER BY q.used_value / q.quota_value DESC
          LIMIT 5`,
      );
      const round2 = (value) => (value === null || value === undefined ? null : Math.round(Number(value) * 100) / 100);
      success(
        res,
        {
          nodes: {
            total: Number(nodeRows[0]?.total || 0),
            cores: Number(nodeRows[0]?.cores || 0),
            gpus: Number(nodeRows[0]?.gpus || 0),
            memoryTotalGb: round2(nodeRows[0]?.memory_total_gb),
            diskTotalGb: round2(nodeRows[0]?.disk_total_gb),
            avgCpuUsage: round2(nodeRows[0]?.avg_cpu),
            avgMemoryUsage: round2(nodeRows[0]?.avg_memory),
            avgDiskUsage: round2(nodeRows[0]?.avg_disk),
            highLoadCount: Number(nodeRows[0]?.high_load || 0),
          },
          vms: {
            total: Number(vmRows[0]?.total || 0),
            running: Number(vmRows[0]?.running || 0),
            byType: vmTypeRows.map((row) => ({ vmType: row.vm_type, count: Number(row.cnt) })),
          },
          quotas: {
            total: Number(quotaRows[0]?.total || 0),
            overQuotaCount: Number(quotaRows[0]?.over_quota || 0),
            topUsage: topUsage.map(quotaMapper),
          },
        },
        req,
      );
    }),
  );

  // ==================== 配额审批流（P2 补齐） ====================
  router.get(
    '/compute/quota-requests',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['q.deleted = 0'];
      const params = [];
      if (req.query.status) {
        const status = String(req.query.status).trim();
        ensure(QUOTA_REQUEST_STATUS.includes(status), 'status 非法');
        where.push('q.status = ?');
        params.push(status);
      }
      if (req.query.assetId) {
        where.push('q.asset_id = ?');
        params.push(String(req.query.assetId).trim());
      }
      if (req.query.quotaCode) {
        where.push('q.quota_code = ?');
        params.push(String(req.query.quotaCode).trim());
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(q.request_no LIKE ? OR q.asset_id LIKE ? OR q.quota_code LIKE ? OR q.applicant LIKE ?)');
        params.push(keyword, keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN q.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN q.status = 'approved' THEN 1 ELSE 0 END) AS approved_count,
                SUM(CASE WHEN q.status = 'rejected' THEN 1 ELSE 0 END) AS rejected_count
           FROM ops_compute_quota_request q
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT q.*, r.asset_name
           FROM ops_compute_quota_request q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(q.status, 'pending', 'approved', 'rejected', 'cancelled'), q.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(quotaRequestMapper),
          total: Number(countRows[0]?.total || 0),
          summary: {
            pendingCount: Number(countRows[0]?.pending_count || 0),
            approvedCount: Number(countRows[0]?.approved_count || 0),
            rejectedCount: Number(countRows[0]?.rejected_count || 0),
          },
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/compute/quota-requests',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const assetId = String(body.assetId || '').trim();
      const quotaCode = String(body.quotaCode || '').trim();
      ensure(assetId, 'assetId 必填');
      ensure(/^[A-Za-z0-9_-]{2,64}$/.test(quotaCode), 'quotaCode 需 2~64 位字母数字下划线中划线');
      ensure(
        body.requestedValue !== undefined && body.requestedValue !== null,
        'requestedValue 必填',
      );
      const requestedValue = Number(body.requestedValue);
      ensure(Number.isFinite(requestedValue) && requestedValue >= 0, 'requestedValue 需为非负数');

      const pending = await query(
        `SELECT id FROM ops_compute_quota_request
          WHERE asset_id = ? AND quota_code = ? AND status = 'pending' AND deleted = 0
          LIMIT 1`,
        [assetId, quotaCode],
      );
      if (pending.length > 0) {
        throw new OpsError('OPS-4090', `该配额已存在待审批申请 #${pending[0].id}`, 409);
      }

      const currentRows = await query(
        'SELECT quota_value, unit FROM ops_compute_quota WHERE asset_id = ? AND quota_code = ? AND deleted = 0',
        [assetId, quotaCode],
      );
      const currentValue =
        currentRows.length > 0 && currentRows[0].quota_value !== null
          ? Number(currentRows[0].quota_value)
          : null;
      const unit =
        body.unit !== undefined && body.unit !== null && String(body.unit).trim() !== ''
          ? String(body.unit).trim()
          : currentRows[0]?.unit || null;
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_compute_quota_request
           (request_no, asset_id, quota_code, current_value, requested_value, unit, reason,
            applicant, status, apply_time, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, 0)`,
        [
          buildQuotaRequestNo(),
          assetId,
          quotaCode,
          currentValue,
          requestedValue,
          unit,
          body.reason ? String(body.reason).trim() : null,
          body.applicant ? String(body.applicant).trim() : req.ctx.operator,
          now,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query(
        `SELECT q.*, r.asset_name FROM ops_compute_quota_request q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE q.id = ?`,
        [result.insertId],
      );
      res.status(201).json({
        success: true,
        data: quotaRequestMapper(rows[0]),
        traceId: req.traceId,
      });
    }),
  );

  router.post(
    '/compute/quota-requests/:id/review',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const body = req.body || {};
      const action = String(body.action || '').trim();
      ensure(['approve', 'reject'].includes(action), 'action 仅支持 approve/reject');
      const comment = body.comment ? String(body.comment).trim() : null;
      if (comment !== null) ensure(comment.length <= 512, 'comment 不超过 512 字符');

      await withOpsTransaction(async (conn) => {
        const [rows] = await conn.execute(
          'SELECT * FROM ops_compute_quota_request WHERE id = ? AND deleted = 0 FOR UPDATE',
          [id],
        );
        ensure(rows.length > 0, '申请单不存在');
        const request = rows[0];
        if (request.status !== 'pending') {
          throw new OpsError('OPS-4090', `申请单状态为 ${request.status}，不可审批`, 409);
        }
        const now = formatNow();
        const status = action === 'approve' ? 'approved' : 'rejected';
        await conn.execute(
          `UPDATE ops_compute_quota_request
              SET status = ?, approver = ?, approve_time = ?, approve_comment = ?,
                  update_time = ?, update_by = ?
            WHERE id = ? AND deleted = 0`,
          [status, req.ctx.operator, now, comment, now, req.ctx.operator, id],
        );
        if (action === 'approve') {
          await conn.execute(
            `INSERT INTO ops_compute_quota
               (asset_id, quota_code, quota_value, used_value, unit, collect_time,
                create_time, update_time, deleted)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 0)
             ON DUPLICATE KEY UPDATE
               quota_value = VALUES(quota_value),
               unit = VALUES(unit),
               collect_time = VALUES(collect_time),
               update_time = VALUES(update_time),
               deleted = 0`,
            [
              request.asset_id,
              request.quota_code,
              request.requested_value,
              request.unit,
              now,
              now,
              now,
            ],
          );
        }
      });

      const rows = await query(
        `SELECT q.*, r.asset_name FROM ops_compute_quota_request q
           LEFT JOIN ops_asset_ref r ON r.asset_id = q.asset_id AND r.deleted = 0
          WHERE q.id = ?`,
        [id],
      );
      success(res, quotaRequestMapper(rows[0]), req);
    }),
  );

  return router;
}

module.exports = { createComputeRouter };
