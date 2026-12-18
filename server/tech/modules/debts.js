/**
 * T4 技术债务台账（方案 §10.5）
 *
 *   GET  /debts              债务列表（状态 / 级别 / 逾期 / 关键字）
 *   POST /debts              登记债务（整改计划与责任人可追踪）
 *   POST /debts/:no/status   更新状态（open → in_progress → done / accepted）
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, ensure } = require('../../ops/common/utils');

const DEBT_LEVELS = ['high', 'medium', 'low'];
const DEBT_STATUS = ['open', 'in_progress', 'done', 'accepted'];

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function generateDebtNo(now = new Date()) {
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `DEBT-${ymd}-${rand}`;
}

function mapDebt(row) {
  return {
    id: Number(row.id),
    debtNo: row.debt_no,
    assetId: Number(row.asset_id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    level: row.level,
    description: row.description,
    remediation: row.remediation,
    owner: row.owner,
    dueDate: row.due_date,
    status: row.status,
    overdue: Boolean(row.due_date) && String(row.due_date) < formatNow().slice(0, 10)
      && !['done', 'accepted'].includes(row.status),
    acceptedBy: row.accepted_by,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function createDebtsRouter() {
  const router = express.Router();

  router.get(
    '/debts',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['d.deleted = 0'];
      const params = [];
      if (hasValue(req.query.status)) {
        ensure(DEBT_STATUS.includes(String(req.query.status)), `status 取值非法，允许：${DEBT_STATUS.join('/')}`);
        where.push('d.status = ?');
        params.push(String(req.query.status));
      }
      if (hasValue(req.query.level)) {
        ensure(DEBT_LEVELS.includes(String(req.query.level)), `level 取值非法，允许：${DEBT_LEVELS.join('/')}`);
        where.push('d.level = ?');
        params.push(String(req.query.level));
      }
      if (hasValue(req.query.assetId)) {
        where.push('d.asset_id = ?');
        params.push(String(req.query.assetId));
      }
      if (String(req.query.overdue) === '1') {
        where.push("d.due_date IS NOT NULL AND d.due_date < CURDATE() AND d.status NOT IN ('done','accepted')");
      }
      if (hasValue(req.query.keyword)) {
        where.push('(d.debt_no LIKE ? OR d.description LIKE ? OR a.asset_code LIKE ?)');
        const like = `%${String(req.query.keyword).trim()}%`;
        params.push(like, like, like);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count, summaryRows] = await Promise.all([
        query(
          `SELECT d.*, a.asset_code AS asset_code, a.asset_name AS asset_name
             FROM tech_debt d
             LEFT JOIN tech_asset a ON a.id = d.asset_id
             ${whereSql}
            ORDER BY FIELD(d.level, 'high','medium','low'), d.due_date IS NULL, d.due_date ASC, d.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(
          `SELECT COUNT(*) AS total FROM tech_debt d LEFT JOIN tech_asset a ON a.id = d.asset_id ${whereSql}`,
          params,
        ),
        query(
          `SELECT status, COUNT(*) AS total,
                  SUM(CASE WHEN due_date IS NOT NULL AND due_date < CURDATE()
                            AND status NOT IN ('done','accepted') THEN 1 ELSE 0 END) AS overdue
             FROM tech_debt
            WHERE deleted = 0
            GROUP BY status`,
        ),
      ]);
      const summary = { total: 0, overdue: 0, byStatus: {} };
      for (const row of summaryRows) {
        const total = Number(row.total || 0);
        summary.total += total;
        summary.byStatus[row.status] = total;
        summary.overdue += Number(row.overdue || 0);
      }
      success(
        res,
        {
          list: rows.map(mapDebt),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          summary,
          levels: DEBT_LEVELS,
          statuses: DEBT_STATUS,
        },
        req,
      );
    }),
  );

  router.post(
    '/debts',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(hasValue(body.assetId), 'assetId 不能为空');
      ensure(hasValue(body.description), 'description 不能为空');
      ensure(DEBT_LEVELS.includes(String(body.level ?? 'medium')), `level 取值非法，允许：${DEBT_LEVELS.join('/')}`);
      const assetId = Number(body.assetId);
      const assetRows = await query('SELECT id FROM tech_asset WHERE id = ? AND deleted = 0 LIMIT 1', [assetId]);
      if (!assetRows[0]) throw new OpsError('OPS-4040', `资产不存在：${assetId}`, 404);

      const now = formatNow();
      const debtNo = generateDebtNo();
      await query(
        `INSERT INTO tech_debt
           (debt_no, asset_id, level, description, remediation, owner, due_date, status,
            create_time, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, 0)`,
        [
          debtNo,
          assetId,
          String(body.level ?? 'medium'),
          String(body.description).trim().slice(0, 512),
          hasValue(body.remediation) ? String(body.remediation).trim().slice(0, 512) : null,
          hasValue(body.owner) ? String(body.owner).trim().slice(0, 64) : null,
          hasValue(body.dueDate) ? String(body.dueDate).slice(0, 10) : null,
          now,
          now,
        ],
      );
      const rows = await query(
        `SELECT d.*, a.asset_code AS asset_code, a.asset_name AS asset_name
           FROM tech_debt d LEFT JOIN tech_asset a ON a.id = d.asset_id
          WHERE d.debt_no = ? LIMIT 1`,
        [debtNo],
      );
      success(res, { debt: mapDebt(rows[0]), note: '技术债务已登记' }, req);
    }),
  );

  router.post(
    '/debts/:no/status',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const debtNo = String(req.params.no);
      const body = req.body || {};
      ensure(DEBT_STATUS.includes(String(body.status)), `status 取值非法，允许：${DEBT_STATUS.join('/')}`);
      const rows = await query(
        'SELECT id, status FROM tech_debt WHERE debt_no = ? AND deleted = 0 LIMIT 1',
        [debtNo],
      );
      if (!rows[0]) throw new OpsError('OPS-4040', `技术债务不存在：${debtNo}`, 404);
      const operator = req.ctx?.operator || 'system';
      const status = String(body.status);
      await query(
        `UPDATE tech_debt
            SET status = ?, accepted_by = ?, update_time = ?
          WHERE id = ?`,
        [status, status === 'accepted' ? operator : null, formatNow(), rows[0].id],
      );
      const updated = await query(
        `SELECT d.*, a.asset_code AS asset_code, a.asset_name AS asset_name
           FROM tech_debt d LEFT JOIN tech_asset a ON a.id = d.asset_id
          WHERE d.id = ? LIMIT 1`,
        [rows[0].id],
      );
      success(res, { debt: mapDebt(updated[0]) }, req);
    }),
  );

  return router;
}

module.exports = {
  createDebtsRouter,
  mapDebt,
  generateDebtNo,
  DEBT_LEVELS,
  DEBT_STATUS,
};
