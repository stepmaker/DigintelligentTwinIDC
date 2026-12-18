/**
 * S3 变更审计与操作日志查询
 *
 * 覆盖：变更记录分页/详情（before/after JSON）、操作日志分页。
 * 仅提供查询，写入由 middleware/audit.js 在业务事务或请求生命周期内完成。
 */
const express = require('express');
const { query } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');

function ensure(condition, message) {
  if (!condition) throw new AppError('DG-4001', message, 400);
}

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** 支持 YYYY-MM-DD 与完整时间；仅日期时补全开始/结束边界 */
function normalizeTime(value, isEnd) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return `${text} ${isEnd ? '23:59:59' : '00:00:00'}`;
  }
  return text;
}

function parseJson(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const changeMapper = (row) => ({
  id: row.id,
  bizType: row.biz_type,
  bizId: row.biz_id,
  changeType: row.change_type,
  before: parseJson(row.before_json),
  after: parseJson(row.after_json),
  operator: row.operator,
  operateTime: row.operate_time,
  remark: row.remark,
});

const operationLogMapper = (row) => ({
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
  costMs: row.cost_ms,
  requestId: row.request_id,
  createTime: row.create_time,
});

function buildChangeWhere(params) {
  const where = ['1 = 1'];
  const values = [];

  if (params.bizType) {
    where.push('biz_type = ?');
    values.push(params.bizType);
  }
  if (params.bizId !== undefined && params.bizId !== '') {
    ensure(/^\d+$/.test(String(params.bizId)), 'bizId 非法');
    where.push('biz_id = ?');
    values.push(Number(params.bizId));
  }
  if (params.changeType) {
    where.push('change_type = ?');
    values.push(params.changeType);
  }
  if (params.operator) {
    where.push('operator = ?');
    values.push(params.operator);
  }
  const startTime = normalizeTime(params.startTime, false);
  if (startTime) {
    where.push('operate_time >= ?');
    values.push(startTime);
  }
  const endTime = normalizeTime(params.endTime, true);
  if (endTime) {
    where.push('operate_time <= ?');
    values.push(endTime);
  }

  return { clause: where.join(' AND '), values };
}

function buildOperationLogWhere(params) {
  const where = ['1 = 1'];
  const values = [];

  if (params.operator) {
    where.push('operator = ?');
    values.push(params.operator);
  }
  if (params.roleCode) {
    where.push('role_code = ?');
    values.push(params.roleCode);
  }
  if (params.action) {
    where.push('action = ?');
    values.push(params.action);
  }
  if (params.resource) {
    where.push('resource = ?');
    values.push(params.resource);
  }
  if (params.result) {
    where.push('result = ?');
    values.push(params.result);
  }
  if (params.keyword) {
    where.push('(path LIKE ? OR resource LIKE ? OR operator LIKE ?)');
    const like = `%${params.keyword}%`;
    values.push(like, like, like);
  }
  const startTime = normalizeTime(params.startTime, false);
  if (startTime) {
    where.push('create_time >= ?');
    values.push(startTime);
  }
  const endTime = normalizeTime(params.endTime, true);
  if (endTime) {
    where.push('create_time <= ?');
    values.push(endTime);
  }

  return { clause: where.join(' AND '), values };
}

/** 把分组统计结果转成 {key: count} 映射 */
function toCountMap(rows) {
  const map = {};
  for (const row of rows) map[row.grp] = Number(row.c);
  return map;
}

/** 今日起始时间（YYYY-MM-DD 00:00:00） */
function todayStart() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 00:00:00`;
}

/** N 天前起始时间（含当天共 N 天） */
function daysAgoStart(days) {
  const now = new Date();
  now.setDate(now.getDate() - Math.max(0, days - 1));
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 00:00:00`;
}

function createAuditRouter() {
  const router = express.Router();

  router.use(requirePerm('governance:read'));

  // 变更审计统计（与列表共用过滤条件，保证口径一致）
  router.get(
    '/changes/stats',
    asyncHandler(async (req, res) => {
      const { clause, values } = buildChangeWhere(req.query);

      const [totalRows, bizRows, typeRows, operatorRows, todayRows, dayRows] =
        await Promise.all([
          query(`SELECT COUNT(*) AS c FROM dg_change_record WHERE ${clause}`, values),
          query(
            `SELECT biz_type AS grp, COUNT(*) AS c FROM dg_change_record WHERE ${clause} GROUP BY biz_type`,
            values,
          ),
          query(
            `SELECT change_type AS grp, COUNT(*) AS c FROM dg_change_record WHERE ${clause} GROUP BY change_type`,
            values,
          ),
          query(
            `SELECT operator AS grp, COUNT(*) AS c FROM dg_change_record WHERE ${clause} GROUP BY operator ORDER BY c DESC LIMIT 10`,
            values,
          ),
          query(
            `SELECT COUNT(*) AS c FROM dg_change_record WHERE ${clause} AND operate_time >= ?`,
            [...values, todayStart()],
          ),
          query(
            `SELECT DATE_FORMAT(operate_time, '%Y-%m-%d') AS grp, COUNT(*) AS c
               FROM dg_change_record
              WHERE ${clause} AND operate_time >= ?
              GROUP BY DATE_FORMAT(operate_time, '%Y-%m-%d')
              ORDER BY grp ASC`,
            [...values, daysAgoStart(7)],
          ),
        ]);

      success(
        res,
        {
          total: Number(totalRows[0]?.c || 0),
          today: Number(todayRows[0]?.c || 0),
          byBizType: toCountMap(bizRows),
          byChangeType: toCountMap(typeRows),
          byOperator: toCountMap(operatorRows),
          last7Days: dayRows.map((row) => ({ date: row.grp, count: Number(row.c) })),
        },
        req,
      );
    }),
  );

  // 操作日志统计
  router.get(
    '/operation-logs/stats',
    asyncHandler(async (req, res) => {
      const { clause, values } = buildOperationLogWhere(req.query);

      const [totalRows, resultRows, actionRows, resourceRows, operatorRows, todayRows, costRows] =
        await Promise.all([
          query(`SELECT COUNT(*) AS c FROM dg_operation_log WHERE ${clause}`, values),
          query(
            `SELECT result AS grp, COUNT(*) AS c FROM dg_operation_log WHERE ${clause} GROUP BY result`,
            values,
          ),
          query(
            `SELECT action AS grp, COUNT(*) AS c FROM dg_operation_log WHERE ${clause} GROUP BY action`,
            values,
          ),
          query(
            `SELECT resource AS grp, COUNT(*) AS c FROM dg_operation_log WHERE ${clause} GROUP BY resource`,
            values,
          ),
          query(
            `SELECT operator AS grp, COUNT(*) AS c FROM dg_operation_log WHERE ${clause} GROUP BY operator ORDER BY c DESC LIMIT 10`,
            values,
          ),
          query(
            `SELECT COUNT(*) AS c FROM dg_operation_log WHERE ${clause} AND create_time >= ?`,
            [...values, todayStart()],
          ),
          query(
            `SELECT AVG(cost_ms) AS avg_cost FROM dg_operation_log WHERE ${clause} AND cost_ms IS NOT NULL`,
            values,
          ),
        ]);

      const byResult = toCountMap(resultRows);
      const total = Number(totalRows[0]?.c || 0);
      const successCount = byResult.success || 0;

      success(
        res,
        {
          total,
          today: Number(todayRows[0]?.c || 0),
          successRate: total > 0 ? Number(((successCount / total) * 100).toFixed(2)) : 0,
          avgCostMs:
            costRows[0]?.avg_cost === null || costRows[0]?.avg_cost === undefined
              ? null
              : Number(Number(costRows[0].avg_cost).toFixed(2)),
          byResult,
          byAction: toCountMap(actionRows),
          byResource: toCountMap(resourceRows),
          byOperator: toCountMap(operatorRows),
        },
        req,
      );
    }),
  );

  // 变更审计分页
  router.get(
    '/changes',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const { clause, values } = buildChangeWhere(req.query);

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_change_record WHERE ${clause}`,
        values,
      );
      const rows = await query(
        `SELECT * FROM dg_change_record WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...values, pageSize, offset],
      );

      success(
        res,
        {
          list: rows.map(changeMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // 变更详情（含前后快照）
  router.get(
    '/changes/:id',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const rows = await query('SELECT * FROM dg_change_record WHERE id = ?', [
        Number(req.params.id),
      ]);
      if (rows.length === 0) {
        throw new AppError('DG-4003', '变更记录不存在', 404);
      }
      success(res, changeMapper(rows[0]), req);
    }),
  );

  // 操作日志分页
  router.get(
    '/operation-logs',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const { clause, values } = buildOperationLogWhere(req.query);

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_operation_log WHERE ${clause}`,
        values,
      );
      const rows = await query(
        `SELECT * FROM dg_operation_log WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...values, pageSize, offset],
      );

      success(
        res,
        {
          list: rows.map(operationLogMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  normalizeTime,
  parseJson,
  buildChangeWhere,
  buildOperationLogWhere,
  createAuditRouter,
};
