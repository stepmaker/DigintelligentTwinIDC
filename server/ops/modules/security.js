/**
 * 安全运维接口（方案 6.2 + P2 基线检查/安全工单/基线定义）
 *
 *   GET  /security/events           安全事件汇聚（只做汇聚，不做扫描）
 *   GET  /security/baselines        安全基线检查结果
 *   POST /security/baselines/:id/check    登记基线检查结果（P2）
 *   POST /security/baselines/:id/workorder 基线不通过生成安全工单（P2）
 *   GET  /security/workorders       安全工单列表（P2）
 *   PUT  /security/workorders/:id   更新工单状态/整改说明（P2）
 *   GET  /security/baseline-defs    基线定义列表（P2）
 *   POST /security/baseline-defs    新增基线定义（P2）
 *   PUT  /security/baseline-defs/:id 更新基线定义（P2）
 *   DELETE /security/baseline-defs/:id 删除基线定义（P2）
 *   POST /security/baseline-defs/:id/apply 按定义下发到资产（P2）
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

const EVENT_SOURCES = ['waf', 'ids', 'ips', 'bastion', 'firewall'];
const BASELINE_RESULTS = ['pass', 'fail', 'unknown'];
const WORKORDER_STATUS = ['open', 'processing', 'done', 'closed'];
const BASELINE_RISKS = ['info', 'warning', 'major', 'critical'];
const BASELINE_METHODS = ['manual', 'script', 'agent'];

const baselineDefMapper = (row) => ({
  id: row.id,
  defCode: row.def_code,
  defName: row.def_name,
  category: row.category,
  riskLevel: row.risk_level,
  checkMethod: row.check_method,
  standard: row.standard,
  description: row.description,
  status: Number(row.status),
  createTime: row.create_time,
  updateTime: row.update_time,
});

function validateBaselineDefBody(body, { requireCode }) {
  const defCode = String(body.defCode || '').trim();
  const defName = String(body.defName || '').trim();
  if (requireCode) {
    ensure(/^[A-Za-z0-9_.-]{2,64}$/.test(defCode), 'defCode 需 2~64 位字母数字下划线点中划线');
  }
  if (body.defName !== undefined || requireCode) {
    ensure(defName.length > 0 && defName.length <= 128, 'defName 必填且不超过 128 字符');
  }
  if (body.riskLevel !== undefined) {
    ensure(BASELINE_RISKS.includes(String(body.riskLevel).trim()), 'riskLevel 非法');
  }
  if (body.checkMethod !== undefined) {
    ensure(BASELINE_METHODS.includes(String(body.checkMethod).trim()), 'checkMethod 非法');
  }
  if (body.status !== undefined) {
    ensure([0, 1, '0', '1'].includes(body.status), 'status 仅支持 0/1');
  }
}

const workorderMapper = (row) => ({
  id: row.id,
  workorderNo: row.workorder_no,
  baselineId: row.baseline_id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  title: row.title,
  riskLevel: row.risk_level,
  assignee: row.assignee,
  dueTime: row.due_time,
  status: row.status,
  remediation: row.remediation,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function buildWorkorderNo() {
  const stamp = formatNow().replace(/[-: ]/g, '').slice(0, 14);
  return `SW${stamp}${randomBytes(3).toString('hex').toUpperCase()}`;
}

const eventMapper = (row) => ({
  id: row.id,
  externalId: row.external_id,
  sourceType: row.source_type,
  assetId: row.asset_id,
  assetName: row.asset_name,
  eventType: row.event_type,
  level: row.level,
  srcIp: row.src_ip,
  dstIp: row.dst_ip,
  description: row.description,
  eventTime: row.event_time,
  status: row.status,
});

const baselineMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  baselineCode: row.baseline_code,
  baselineName: row.baseline_name,
  checkResult: row.check_result,
  riskLevel: row.risk_level,
  detail: row.detail,
  checkTime: row.check_time,
});

function createSecurityRouter() {
  const router = express.Router();

  // --- 安全事件 -------------------------------------------------------------
  router.get(
    '/security/events',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['e.deleted = 0'];
      const params = [];
      if (req.query.sourceType) {
        where.push('e.source_type = ?');
        params.push(req.query.sourceType);
      }
      if (req.query.level) {
        where.push('e.level = ?');
        params.push(req.query.level);
      }
      if (req.query.status) {
        where.push('e.status = ?');
        params.push(req.query.status);
      }
      if (req.query.assetId) {
        where.push('e.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.from) {
        where.push('e.event_time >= ?');
        params.push(req.query.from);
      }
      if (req.query.to) {
        where.push('e.event_time <= ?');
        params.push(req.query.to);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push(
          '(e.src_ip LIKE ? OR e.dst_ip LIKE ? OR e.description LIKE ? OR e.external_id LIKE ?)',
        );
        params.push(keyword, keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN e.level = 'critical' THEN 1 ELSE 0 END) AS critical_count,
                SUM(CASE WHEN e.level = 'major' THEN 1 ELSE 0 END) AS major_count,
                SUM(CASE WHEN e.status = 'open' THEN 1 ELSE 0 END) AS open_count
           FROM ops_security_event e
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT e.*, r.asset_name
           FROM ops_security_event e
           LEFT JOIN ops_asset_ref r ON r.asset_id = e.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(e.level, 'critical', 'major', 'warning', 'info'),
                   e.event_time DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(eventMapper),
          total: Number(countRows[0]?.total || 0),
          criticalCount: Number(countRows[0]?.critical_count || 0),
          majorCount: Number(countRows[0]?.major_count || 0),
          openCount: Number(countRows[0]?.open_count || 0),
          sourceTypes: EVENT_SOURCES,
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 安全基线 -------------------------------------------------------------
  router.get(
    '/security/baselines',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['b.deleted = 0'];
      const params = [];
      if (req.query.checkResult) {
        where.push('b.check_result = ?');
        params.push(req.query.checkResult);
      }
      if (req.query.riskLevel) {
        where.push('b.risk_level = ?');
        params.push(req.query.riskLevel);
      }
      if (req.query.assetId) {
        where.push('b.asset_id = ?');
        params.push(req.query.assetId);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(b.baseline_code LIKE ? OR b.baseline_name LIKE ? OR b.asset_id LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN b.check_result = 'fail' THEN 1 ELSE 0 END) AS fail_count,
                SUM(CASE WHEN b.risk_level IN ('critical', 'major') THEN 1 ELSE 0 END) AS high_risk_count
           FROM ops_security_baseline b
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT b.*, r.asset_name
           FROM ops_security_baseline b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(b.check_result, 'fail', 'unknown', 'pass'), b.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(baselineMapper),
          total: Number(countRows[0]?.total || 0),
          failCount: Number(countRows[0]?.fail_count || 0),
          highRiskCount: Number(countRows[0]?.high_risk_count || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // ==================== 基线检查登记（P2） ====================
  router.post(
    '/security/baselines/:id/check',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_security_baseline WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '基线记录不存在');
      const body = req.body || {};
      const checkResult = String(body.checkResult || '').trim();
      ensure(BASELINE_RESULTS.includes(checkResult), 'checkResult 仅支持 pass/fail/unknown');
      let riskLevel = body.riskLevel === undefined ? null : String(body.riskLevel).trim() || null;
      if (riskLevel !== null) {
        ensure(
          ['info', 'warning', 'major', 'critical'].includes(riskLevel),
          'riskLevel 仅支持 info/warning/major/critical',
        );
      } else if (checkResult === 'fail') {
        riskLevel = 'major';
      } else if (checkResult === 'pass') {
        riskLevel = null;
      }
      const now = formatNow();
      await query(
        `UPDATE ops_security_baseline
            SET check_result = ?, risk_level = ?, detail = ?, check_time = ?, update_time = ?
          WHERE id = ? AND deleted = 0`,
        [checkResult, riskLevel, body.detail || null, now, now, id],
      );
      const updated = await query(
        `SELECT b.*, r.asset_name FROM ops_security_baseline b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
          WHERE b.id = ?`,
        [id],
      );
      success(res, baselineMapper(updated[0]), req);
    }),
  );

  // ==================== 安全工单（P2） ====================
  router.post(
    '/security/baselines/:id/workorder',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT * FROM ops_security_baseline WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '基线记录不存在');
      const baseline = rows[0];
      const existing = await query(
        `SELECT id FROM ops_security_workorder
          WHERE baseline_id = ? AND status IN ('open', 'processing') AND deleted = 0
          LIMIT 1`,
        [id],
      );
      if (existing.length > 0) {
        throw new OpsError('OPS-4090', `该基线已存在未关闭工单 #${existing[0].id}`, 409);
      }
      const body = req.body || {};
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_security_workorder
           (workorder_no, baseline_id, asset_id, title, risk_level, assignee, due_time,
            status, remediation, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?, ?, ?, 0)`,
        [
          buildWorkorderNo(),
          id,
          baseline.asset_id,
          body.title ||
            `安全基线整改：${baseline.baseline_name || baseline.baseline_code}（${baseline.asset_id}）`,
          body.riskLevel || baseline.risk_level || 'major',
          body.assignee || null,
          body.dueTime ? String(body.dueTime).trim() : null,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const created = await query(
        `SELECT w.*, r.asset_name FROM ops_security_workorder w
           LEFT JOIN ops_asset_ref r ON r.asset_id = w.asset_id AND r.deleted = 0
          WHERE w.id = ?`,
        [result.insertId],
      );
      res.status(201).json({
        success: true,
        data: workorderMapper(created[0]),
        traceId: req.traceId,
      });
    }),
  );

  router.get(
    '/security/workorders',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['w.deleted = 0'];
      const params = [];
      if (req.query.status) {
        const status = String(req.query.status).trim();
        ensure(WORKORDER_STATUS.includes(status), 'status 非法');
        where.push('w.status = ?');
        params.push(status);
      }
      if (req.query.riskLevel) {
        where.push('w.risk_level = ?');
        params.push(String(req.query.riskLevel).trim());
      }
      if (req.query.assetId) {
        where.push('w.asset_id = ?');
        params.push(String(req.query.assetId).trim());
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(w.workorder_no LIKE ? OR w.title LIKE ? OR w.assignee LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const summary = await query(
        `SELECT
           SUM(CASE WHEN w.status = 'open' THEN 1 ELSE 0 END) AS open_count,
           SUM(CASE WHEN w.status IN ('open', 'processing') AND w.due_time IS NOT NULL
                     AND w.due_time < ? THEN 1 ELSE 0 END) AS overdue_count
         FROM ops_security_workorder w
        WHERE ${clause}`,
        [formatNow(), ...params],
      );
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_security_workorder w WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT w.*, r.asset_name
           FROM ops_security_workorder w
           LEFT JOIN ops_asset_ref r ON r.asset_id = w.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY FIELD(w.status, 'open', 'processing', 'done', 'closed'), w.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(workorderMapper),
          total: Number(countRows[0]?.total || 0),
          summary: {
            openCount: Number(summary[0]?.open_count || 0),
            overdueCount: Number(summary[0]?.overdue_count || 0),
          },
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.put(
    '/security/workorders/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query('SELECT id FROM ops_security_workorder WHERE id = ? AND deleted = 0', [id]);
      ensure(rows.length > 0, '工单不存在');
      const body = req.body || {};
      if (body.status !== undefined) {
        ensure(WORKORDER_STATUS.includes(String(body.status).trim()), 'status 非法');
      }
      const { sets, params } = buildUpdateSets(body, {
        assignee: 'assignee',
        dueTime: 'due_time',
        status: 'status',
        remediation: 'remediation',
        title: 'title',
        riskLevel: 'risk_level',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);
      await query(`UPDATE ops_security_workorder SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query(
        `SELECT w.*, r.asset_name FROM ops_security_workorder w
           LEFT JOIN ops_asset_ref r ON r.asset_id = w.asset_id AND r.deleted = 0
          WHERE w.id = ?`,
        [id],
      );
      success(res, workorderMapper(updated[0]), req);
    }),
  );

  // ==================== 基线定义管理（P2 补齐） ====================
  router.get(
    '/security/baseline-defs',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['d.deleted = 0'];
      const params = [];
      if (req.query.category) {
        where.push('d.category = ?');
        params.push(String(req.query.category).trim());
      }
      if (req.query.riskLevel) {
        ensure(BASELINE_RISKS.includes(String(req.query.riskLevel).trim()), 'riskLevel 非法');
        where.push('d.risk_level = ?');
        params.push(String(req.query.riskLevel).trim());
      }
      if (req.query.status !== undefined && String(req.query.status).trim() !== '') {
        const status = String(req.query.status).trim();
        ensure(['0', '1'].includes(status), 'status 仅支持 0/1');
        where.push('d.status = ?');
        params.push(Number(status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(d.def_code LIKE ? OR d.def_name LIKE ? OR d.category LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN d.status = 1 THEN 1 ELSE 0 END) AS enabled_count,
                SUM(CASE WHEN d.status = 0 THEN 1 ELSE 0 END) AS disabled_count
           FROM ops_security_baseline_def d
          WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT d.* FROM ops_security_baseline_def d
          WHERE ${clause}
          ORDER BY FIELD(d.risk_level, 'critical', 'major', 'warning', 'info'), d.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(baselineDefMapper),
          total: Number(countRows[0]?.total || 0),
          enabledCount: Number(countRows[0]?.enabled_count || 0),
          disabledCount: Number(countRows[0]?.disabled_count || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/security/baseline-defs',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      validateBaselineDefBody(body, { requireCode: true });
      const defCode = String(body.defCode).trim();
      const exists = await query(
        'SELECT id FROM ops_security_baseline_def WHERE def_code = ? AND deleted = 0',
        [defCode],
      );
      if (exists.length > 0) {
        throw new OpsError('OPS-4090', `基线定义 ${defCode} 已存在`, 409);
      }
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_security_baseline_def
           (def_code, def_name, category, risk_level, check_method, standard, description,
            status, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          defCode,
          String(body.defName).trim(),
          body.category ? String(body.category).trim() : null,
          body.riskLevel ? String(body.riskLevel).trim() : 'warning',
          body.checkMethod ? String(body.checkMethod).trim() : 'manual',
          body.standard ? String(body.standard).trim() : null,
          body.description ? String(body.description).trim() : null,
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query('SELECT * FROM ops_security_baseline_def WHERE id = ?', [
        result.insertId,
      ]);
      res.status(201).json({
        success: true,
        data: baselineDefMapper(rows[0]),
        traceId: req.traceId,
      });
    }),
  );

  router.put(
    '/security/baseline-defs/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM ops_security_baseline_def WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows.length > 0, '基线定义不存在');
      const body = req.body || {};
      validateBaselineDefBody(body, { requireCode: false });
      const { sets, params } = buildUpdateSets(body, {
        defName: 'def_name',
        category: 'category',
        riskLevel: 'risk_level',
        checkMethod: 'check_method',
        standard: 'standard',
        description: 'description',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);
      await query(
        `UPDATE ops_security_baseline_def SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
        [...params, id],
      );
      const updated = await query('SELECT * FROM ops_security_baseline_def WHERE id = ?', [id]);
      success(res, baselineDefMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/security/baseline-defs/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT id FROM ops_security_baseline_def WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows.length > 0, '基线定义不存在');
      await query(
        'UPDATE ops_security_baseline_def SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  // 按基线定义下发到资产：写入/恢复 ops_security_baseline 记录，保留已有检查结果
  router.post(
    '/security/baseline-defs/:id/apply',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM ops_security_baseline_def WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows.length > 0, '基线定义不存在');
      const def = rows[0];
      if (Number(def.status) !== 1) {
        throw new OpsError('OPS-4090', '基线定义已停用，无法下发', 409);
      }
      const body = req.body || {};
      ensure(Array.isArray(body.assetIds) && body.assetIds.length > 0, 'assetIds 需为非空数组');
      ensure(body.assetIds.length <= 200, '单次下发资产不超过 200 个');
      const assetIds = [
        ...new Set(
          body.assetIds
            .map((item) => String(item || '').trim())
            .filter((item) => item.length > 0),
        ),
      ];
      ensure(assetIds.length > 0, 'assetIds 需包含有效资产 ID');
      const now = formatNow();
      await withOpsTransaction(async (conn) => {
        for (const assetId of assetIds) {
          await conn.execute(
            `INSERT INTO ops_security_baseline
               (asset_id, baseline_code, baseline_name, check_result, risk_level, detail,
                check_time, create_time, update_time, deleted)
             VALUES (?, ?, ?, 'unknown', ?, ?, NULL, ?, ?, 0)
             ON DUPLICATE KEY UPDATE
               baseline_name = VALUES(baseline_name),
               risk_level = VALUES(risk_level),
               update_time = VALUES(update_time),
               deleted = 0`,
            [
              assetId,
              def.def_code,
              def.def_name,
              def.risk_level,
              def.description || null,
              now,
              now,
            ],
          );
        }
      });
      success(res, { applied: assetIds.length, assetIds }, req);
    }),
  );

  return router;
}

module.exports = { createSecurityRouter };
