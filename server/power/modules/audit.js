/**
 * 电源操作审计接口
 *
 * 电源控制申请/审批/执行都会写 ops_oper_log（resource='power_control'），
 * 同时 /api/power/v1 下的所有写请求由 ops 审计中间件记录。本接口只读聚合。
 */
const express = require('express');
const { success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, normalizeKeyword } = require('../../ops/common/utils');
const { query, dateTimeText, POWER_READ } = require('../common');

const router = express.Router();

const POWER_PATH_LIKE = '/api/power/v1/%';

function mapLog(row) {
  return {
    id: row.id,
    operator: row.operator,
    roleCode: row.role_code,
    action: row.action,
    resource: row.resource,
    method: row.method,
    path: row.path,
    result: row.result,
    errorCode: row.error_code,
    ip: row.ip,
    costMs: row.cost_ms === null ? null : Number(row.cost_ms),
    requestId: row.request_id,
    createTime: dateTimeText(row.create_time),
  };
}

router.get(
  '/audit',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const clauses = [
      "(resource = 'power_control' OR path LIKE ?)",
    ];
    const params = [POWER_PATH_LIKE];

    if (req.query.operator) {
      clauses.push('operator = ?');
      params.push(String(req.query.operator));
    }
    if (req.query.action) {
      clauses.push('action = ?');
      params.push(String(req.query.action));
    }
    if (req.query.result) {
      clauses.push('result = ?');
      params.push(String(req.query.result));
    }
    if (req.query.from) {
      clauses.push('create_time >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      clauses.push('create_time <= ?');
      params.push(String(req.query.to));
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      clauses.push('(path LIKE ? OR action LIKE ? OR request_id LIKE ?)');
      params.push(keyword, keyword, keyword);
    }
    const where = clauses.join(' AND ');

    const [rows, countRows] = await Promise.all([
      query(
        `SELECT * FROM ops_oper_log
          WHERE ${where}
          ORDER BY create_time DESC, id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(`SELECT COUNT(*) AS total FROM ops_oper_log WHERE ${where}`, params),
    ]);

    success(
      res,
      {
        list: rows.map(mapLog),
        total: Number(countRows[0]?.total || 0),
        page,
        pageSize,
      },
      req,
    );
  }),
);

module.exports = { router };
