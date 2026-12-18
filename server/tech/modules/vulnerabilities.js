/**
 * T3 漏洞与处置（方案 §10.4）
 *
 *   GET    /vulnerabilities          列表（筛选：severity / status / assetId / cveId / 关键字）
 *   GET    /vulnerabilities/:id      详情
 *   POST   /vulnerabilities/:id/handle  状态流转：open→mitigating→fixed→closed / accepted
 *
 * 硬约束：流转到 closed 必须同时提供 evidence 与 ticket_id，否则 TECH-4093（证据不足）。
 * 状态机口径与 state-machine.js 共用，页面字典与机检保持一致。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, normalizeKeyword, parseId, ensure } = require('../../ops/common/utils');
const { assertVulnTransition, VULN_STATUS, SEVERITIES } = require('../engines/state-machine');

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function mapVuln(row) {
  return {
    id: Number(row.id),
    scanId: Number(row.scan_id),
    scanNo: row.scan_no,
    assetId: row.asset_id === null ? null : Number(row.asset_id),
    assetCode: row.asset_code,
    cveId: row.cve_id,
    severity: row.severity,
    component: row.component,
    componentVersion: row.component_version,
    fixedVersion: row.fixed_version,
    status: row.status,
    dueDate: row.due_date,
    ticketId: row.ticket_id,
    handledBy: row.handled_by,
    handledAt: row.handled_at,
    evidence: row.evidence,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

/**
 * 校验漏洞处置请求并生成待写入字段（纯函数，便于单测覆盖 TECH-4093）。
 * 闭环（closed）必须 evidence + ticketId 齐全；accepted 必须 ticketId 留痕。
 */
function validateVulnHandle(row, body = {}, operator = 'system') {
  const target = String(body.status || '').trim();
  ensure(VULN_STATUS.includes(target), 'status 取值非法');
  assertVulnTransition(row.status, target);
  const evidence = hasValue(body.evidence) ? String(body.evidence).trim().slice(0, 512) : null;
  const ticketId = hasValue(body.ticketId) ? String(body.ticketId).trim().slice(0, 64) : null;
  const dueDate = hasValue(body.dueDate) ? String(body.dueDate).slice(0, 10) : null;
  if (target === 'closed' && (!evidence || !ticketId)) {
    throw new OpsError(
      'OPS-4093',
      '漏洞关闭必须提供处置证据（evidence）与工单号（ticketId）',
      400,
      { need: ['evidence', 'ticketId'] },
    );
  }
  if (target === 'accepted' && !ticketId) {
    throw new OpsError(
      'OPS-4093',
      '漏洞接受（accepted）必须关联工单号（ticketId），确保风险接受留痕',
      400,
      { need: ['ticketId'] },
    );
  }
  const now = formatNow();
  return {
    target,
    evidence,
    ticketId,
    dueDate,
    handledBy: target === 'open' ? null : operator,
    handledAt: target === 'open' ? null : now,
    now,
  };
}

async function loadVuln(id, queryFn = query) {
  const vulnId = parseId(id);
  const rows = await queryFn(
    `SELECT v.*, s.scan_no AS scan_no, a.asset_code AS asset_code
       FROM tech_vulnerability v
       LEFT JOIN tech_scan s ON s.id = v.scan_id
       LEFT JOIN tech_asset a ON a.id = v.asset_id
      WHERE v.id = ? AND v.deleted = 0
      LIMIT 1`,
    [vulnId],
  );
  if (!rows[0]) throw new OpsError('OPS-4040', `漏洞不存在：${id}`, 404);
  return rows[0];
}

function createVulnerabilitiesRouter() {
  const router = express.Router();

  router.get(
    '/vulnerabilities',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['v.deleted = 0'];
      const params = [];
      if (hasValue(req.query.severity)) {
        const sev = String(req.query.severity);
        ensure(SEVERITIES.includes(sev), 'severity 取值非法');
        where.push('v.severity = ?');
        params.push(sev);
      }
      if (hasValue(req.query.status)) {
        const st = String(req.query.status);
        ensure(VULN_STATUS.includes(st), 'status 取值非法');
        where.push('v.status = ?');
        params.push(st);
      }
      if (hasValue(req.query.assetId)) {
        where.push('v.asset_id = ?');
        params.push(String(req.query.assetId));
      }
      if (hasValue(req.query.cveId)) {
        where.push('v.cve_id = ?');
        params.push(String(req.query.cveId));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(v.cve_id LIKE ? OR v.component LIKE ? OR s.scan_no LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT v.*, s.scan_no AS scan_no, a.asset_code AS asset_code
             FROM tech_vulnerability v
             LEFT JOIN tech_scan s ON s.id = v.scan_id
             LEFT JOIN tech_asset a ON a.id = v.asset_id
             ${whereSql}
             ORDER BY FIELD(v.severity,'critical','high','medium','low'), v.update_time DESC
             LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(
          `SELECT COUNT(*) AS total
             FROM tech_vulnerability v
             LEFT JOIN tech_scan s ON s.id = v.scan_id
             ${whereSql}`,
          params,
        ),
      ]);
      success(
        res,
        {
          list: rows.map(mapVuln),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          severities: SEVERITIES,
          statuses: VULN_STATUS,
        },
        req,
      );
    }),
  );

  router.get(
    '/vulnerabilities/:id',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadVuln(req.params.id);
      success(res, { vulnerability: mapVuln(row) }, req);
    }),
  );

  router.post(
    '/vulnerabilities/:id/handle',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadVuln(req.params.id);
      const operator = req.ctx?.operator || 'system';
      const fields = validateVulnHandle(row, req.body || {}, operator);

      await query(
        `UPDATE tech_vulnerability
            SET status = ?, evidence = ?, ticket_id = ?, due_date = ?,
                handled_by = ?, handled_at = ?, update_time = ?
          WHERE id = ?`,
        [
          fields.target,
          fields.evidence,
          fields.ticketId,
          fields.dueDate,
          fields.handledBy,
          fields.handledAt,
          fields.now,
          row.id,
        ],
      );
      const updated = await loadVuln(row.id);
      success(
        res,
        {
          vulnerability: mapVuln(updated),
          note: fields.target === 'closed' ? '漏洞已闭环' : `漏洞状态已更新为 ${fields.target}`,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createVulnerabilitiesRouter,
  mapVuln,
  loadVuln,
  validateVulnHandle,
};
