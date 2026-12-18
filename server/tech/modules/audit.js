/**
 * 技术治理审计与回溯（方案 6.8 / 8）
 *
 *   GET /audit/events   多条件检索（对象/人/时间/结果/关键字），字段白名单
 *   GET /audit/export   流式 CSV（UTF-8 BOM，需 tech:export）
 *
 * 约束：
 *   - 只读 ops_oper_log，不写入任何副本；
 *   - 默认仅返回 resource LIKE 'tech%' 的技术治理事件；
 *   - CSV 转义、时间归一化复用算法治理纯函数，避免两套实现漂移。
 */
const express = require('express');
const { once } = require('node:events');
const { query } = require('../db');
const { getTechConfig } = require('../config');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow } = require('../../ops/common/utils');
const {
  AUDIT_SELECT_COLUMNS,
  BOM,
  CSV_LINE_END,
  mapAuditRow,
  auditCsvHeader,
  auditCsvLine,
  normalizeDateTime,
  endDateExclusive,
} = require('../../algo/engines/audit');

const RESULT_VALUES = ['success', 'fail'];
const TEXT_MAX_LENGTH = 128;
const EXPORT_BATCH_SIZE = 500;

function ensureText(value, field, maxLength = TEXT_MAX_LENGTH) {
  const text = String(value || '').trim();
  if (text.length > maxLength) {
    throw new OpsError('OPS-4001', `${field} 长度不能超过 ${maxLength}`, 400);
  }
  return text;
}

/** 构建查询条件：未指定 resource 时默认限定技术治理域 */
function buildAuditWhere(source = {}) {
  const where = ["resource LIKE 'tech%'"];
  const params = [];

  const operator = ensureText(source.operator, 'operator');
  if (operator) {
    where.push('operator = ?');
    params.push(operator);
  }
  const resource = ensureText(source.resource, 'resource');
  if (resource) {
    where.push('resource = ?');
    params.push(resource);
  }
  const action = ensureText(source.action, 'action');
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  const result = ensureText(source.result, 'result', 16);
  if (result) {
    if (!RESULT_VALUES.includes(result)) {
      throw new OpsError('OPS-4001', `result 必须为 ${RESULT_VALUES.join('/')}`, 400);
    }
    where.push('result = ?');
    params.push(result);
  }
  const keyword = ensureText(source.keyword, 'keyword');
  if (keyword) {
    where.push('path LIKE ?');
    params.push(`%${keyword}%`);
  }
  const requestId = ensureText(source.requestId, 'requestId', 64);
  if (requestId) {
    where.push('request_id = ?');
    params.push(requestId);
  }

  const startInput = normalizeDateTime(source.startTime);
  if (source.startTime && !startInput) {
    throw new OpsError('OPS-4001', 'startTime 必须为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss', 400);
  }
  if (startInput) {
    where.push('create_time >= ?');
    params.push(startInput.length === 10 ? `${startInput} 00:00:00` : startInput);
  }

  const endInput = normalizeDateTime(source.endTime);
  if (source.endTime && !endInput) {
    throw new OpsError('OPS-4001', 'endTime 必须为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss', 400);
  }
  if (endInput) {
    const exclusive = endDateExclusive(endInput);
    if (exclusive) {
      where.push('create_time < ?');
      params.push(exclusive);
    } else {
      where.push('create_time <= ?');
      params.push(endInput);
    }
  }

  return {
    whereSql: `WHERE ${where.join(' AND ')}`,
    params,
    filters: {
      operator: operator || null,
      resource: resource || null,
      action: action || null,
      result: result || null,
      keyword: keyword || null,
      requestId: requestId || null,
      startTime: startInput,
      endTime: endInput,
    },
  };
}

function createAuditRouter() {
  const router = express.Router();
  const config = getTechConfig();
  const maxExportRows = config.export?.maxRows || 20000;

  router.get(
    '/audit/events',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const { whereSql, params, filters } = buildAuditWhere(req.query || {});
      const [countRows, rows] = await Promise.all([
        query(`SELECT COUNT(*) AS total FROM ops_oper_log ${whereSql}`, params),
        query(
          `SELECT ${AUDIT_SELECT_COLUMNS} FROM ops_oper_log
             ${whereSql}
            ORDER BY create_time DESC, id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);
      success(
        res,
        {
          sourceTable: 'ops_oper_log',
          computedAt: formatNow(),
          filters,
          list: rows.map(mapAuditRow),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/audit/export',
    requireOpsPerm('tech:export'),
    asyncHandler(async (req, res) => {
      const { whereSql, params } = buildAuditWhere(req.query || {});
      const stamp = formatNow().slice(0, 10).replace(/-/g, '');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="tech-audit-${stamp}.csv"`,
      );
      res.setHeader('X-Audit-Export-Max-Rows', String(maxExportRows));

      res.write(BOM);
      res.write(`${auditCsvHeader()}${CSV_LINE_END}`);

      let lastId = null;
      let written = 0;
      try {
        while (written < maxExportRows) {
          const batchLimit = Math.min(EXPORT_BATCH_SIZE, maxExportRows - written);
          const clause = lastId === null
            ? whereSql
            : `${whereSql} AND id < ?`;
          const queryParams = lastId === null ? [...params] : [...params, lastId];
          const rows = await query(
            `SELECT ${AUDIT_SELECT_COLUMNS} FROM ops_oper_log
               ${clause}
              ORDER BY id DESC
              LIMIT ?`,
            [...queryParams, batchLimit],
          );
          if (rows.length === 0) break;
          const chunk = rows.map((row) => auditCsvLine(mapAuditRow(row))).join(CSV_LINE_END);
          if (!res.write(`${chunk}${CSV_LINE_END}`)) {
            await once(res, 'drain');
          }
          lastId = rows[rows.length - 1].id;
          written += rows.length;
          if (rows.length < batchLimit) break;
        }
        res.end();
      } catch (error) {
        res.destroy(error);
        throw error;
      }
    }),
  );

  return router;
}

module.exports = { createAuditRouter, buildAuditWhere };
