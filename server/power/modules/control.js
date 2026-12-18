/**
 * 电源控制申请、审批与执行
 *
 * 安全默认：dry-run；未开启 POWER_CONTROL_ENABLED 时禁止真实下发。
 */
const express = require('express');
const { OpsError, success, asyncHandler } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { ensure, paging } = require('../../ops/common/utils');
const {
  query,
  formatNow,
  dateTimeText,
  POWER_READ,
  POWER_EXECUTE,
} = require('../common');
const { getPowerConfig } = require('../config');
const { runImpact, isImpactBlocked } = require('../engines/power-topology');

const router = express.Router();

const ACTIONS = ['on', 'off', 'reset'];
const RISK_LEVELS = ['info', 'warning', 'major', 'critical'];

function operatorOf(req) {
  return req.ctx?.operator || req.headers['x-dg-user'] || 'system';
}

function mapControl(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    assetId: row.asset_id,
    assetName: row.asset_name || null,
    targetType: row.target_type,
    targetKey: row.target_key,
    action: row.action,
    reason: row.reason,
    riskLevel: row.risk_level,
    approvalStatus: row.approval_status,
    applicant: row.applicant,
    approver: row.approver,
    approveTime: dateTimeText(row.approve_time),
    executeStatus: row.execute_status,
    dryRun: Number(row.dry_run) === 1,
    beforeState: row.before_state,
    afterState: row.after_state,
    resultMessage: row.result_message,
    executeTime: dateTimeText(row.execute_time),
    createTime: dateTimeText(row.create_time),
  };
}

async function fetchControl(id) {
  const rows = await query(
    `SELECT c.*, a.asset_name
       FROM ops_power_control c
       LEFT JOIN ops_asset_ref a ON a.asset_id = c.asset_id AND a.deleted = 0
      WHERE c.id = ? AND c.deleted = 0`,
    [id],
  );
  ensure(rows.length > 0, '控制申请不存在', { id });
  return rows[0];
}

async function writeAudit(req, action, requestId, result = 'success', errorCode = null) {
  try {
    await query(
      `INSERT INTO ops_oper_log
         (operator, role_code, action, resource, method, path, result, error_code,
          ip, request_id, create_time)
       VALUES (?, ?, ?, 'power_control', ?, ?, ?, ?, ?, ?, ?)`,
      [
        operatorOf(req),
        req.ctx?.role || req.headers['x-dg-role'] || null,
        action,
        req.method,
        req.originalUrl,
        result,
        errorCode,
        req.ip || null,
        requestId,
        formatNow(),
      ],
    );
  } catch (error) {
    console.error('[power] 控制审计写入失败', error);
  }
}

async function ensureAssetExists(assetId) {
  const rows = await query(
    `SELECT 1 AS hit FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0
     UNION
     SELECT 1 AS hit FROM ops_donghuan_power WHERE asset_id = ? AND deleted = 0
     LIMIT 1`,
    [assetId, assetId],
  );
  ensure(rows.length > 0, '目标资产不存在');
}

router.get(
  '/control',
  requireOpsPerm(POWER_READ),
  asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const clauses = ['c.deleted = 0'];
    const params = [];
    if (req.query.assetId) {
      clauses.push('c.asset_id = ?');
      params.push(String(req.query.assetId));
    }
    if (req.query.approvalStatus) {
      clauses.push('c.approval_status = ?');
      params.push(String(req.query.approvalStatus));
    }
    if (req.query.executeStatus) {
      clauses.push('c.execute_status = ?');
      params.push(String(req.query.executeStatus));
    }
    const where = clauses.join(' AND ');

    const [rows, countRows] = await Promise.all([
      query(
        `SELECT c.*, a.asset_name
           FROM ops_power_control c
           LEFT JOIN ops_asset_ref a ON a.asset_id = c.asset_id AND a.deleted = 0
          WHERE ${where}
          ORDER BY c.create_time DESC, c.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      ),
      query(`SELECT COUNT(*) AS total FROM ops_power_control c WHERE ${where}`, params),
    ]);

    success(
      res,
      {
        list: rows.map(mapControl),
        total: Number(countRows[0]?.total || 0),
        page,
        pageSize,
      },
      req,
    );
  }),
);

router.post(
  '/control/apply',
  requireOpsPerm(POWER_EXECUTE),
  asyncHandler(async (req, res) => {
    const {
      requestId,
      assetId,
      targetType = 'outlet',
      targetKey,
      action,
      reason,
      riskLevel = 'major',
    } = req.body || {};

    ensure(
      /^[A-Za-z0-9_-]{8,64}$/.test(String(requestId || '')),
      'requestId 需为 8~64 位字母、数字、下划线或中划线',
    );
    ensure(String(assetId || '').trim().length > 0, 'assetId 不能为空');
    ensure(String(targetKey || '').trim().length > 0, 'targetKey 不能为空');
    ensure(ACTIONS.includes(String(action)), `action 取值 ${ACTIONS.join('/')}`);
    ensure(
      String(reason || '').trim().length >= 5,
      'reason 至少 5 个字符',
    );
    ensure(RISK_LEVELS.includes(String(riskLevel)), 'riskLevel 非法');

    const existing = await query(
      `SELECT c.*, a.asset_name
         FROM ops_power_control c
         LEFT JOIN ops_asset_ref a ON a.asset_id = c.asset_id AND a.deleted = 0
        WHERE c.request_id = ? AND c.deleted = 0`,
      [String(requestId)],
    );
    if (existing.length > 0) {
      success(res, mapControl(existing[0]), req);
      return;
    }

    await ensureAssetExists(String(assetId));
    const now = formatNow();
    const operator = operatorOf(req);

    await query(
      `INSERT INTO ops_power_control
         (request_id, asset_id, target_type, target_key, action, reason, risk_level,
          approval_status, applicant, execute_status, dry_run,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'pending', 1, ?, ?, ?, ?, 0)`,
      [
        String(requestId),
        String(assetId),
        String(targetType),
        String(targetKey),
        String(action),
        String(reason),
        String(riskLevel),
        operator,
        now,
        now,
        operator,
        operator,
      ],
    );

    const rows = await query(
      `SELECT c.*, a.asset_name
         FROM ops_power_control c
         LEFT JOIN ops_asset_ref a ON a.asset_id = c.asset_id AND a.deleted = 0
        WHERE c.request_id = ? AND c.deleted = 0`,
      [String(requestId)],
    );
    await writeAudit(req, 'power.control.apply', String(requestId));
    success(res, mapControl(rows[0]), req);
  }),
);

router.post(
  '/control/:id/approve',
  requireOpsPerm(POWER_EXECUTE),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    ensure(
      typeof req.body?.approved === 'boolean',
      'approved 需为布尔值',
    );
    const record = await fetchControl(Number(req.params.id));
    ensure(record.approval_status === 'pending', '该申请已审批');
    const operator = operatorOf(req);
    ensure(operator !== record.applicant, '申请人与审批人不得相同');
    const now = formatNow();

    await query(
      `UPDATE ops_power_control
          SET approval_status = ?, approver = ?, approve_time = ?,
              update_time = ?, update_by = ?
        WHERE id = ? AND deleted = 0`,
      [
        req.body.approved ? 'approved' : 'rejected',
        operator,
        now,
        now,
        operator,
        Number(req.params.id),
      ],
    );

    await writeAudit(
      req,
      'power.control.approve',
      record.request_id,
      req.body.approved ? 'success' : 'rejected',
    );
    const updated = await fetchControl(Number(req.params.id));
    success(res, mapControl(updated), req);
  }),
);

router.post(
  '/control/:id/execute',
  requireOpsPerm(POWER_EXECUTE),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    const record = await fetchControl(Number(req.params.id));
    // 幂等（方案 8.3-2）：已成功执行直接返回上次结果，不重复执行
    if (record.execute_status === 'success') {
      await writeAudit(
        req,
        'power.control.execute.idempotent',
        record.request_id,
      );
      success(res, mapControl(record), req);
      return;
    }
    // 未审批执行：OPS-4030 并审计留痕（方案 P2-A3）
    if (record.approval_status !== 'approved') {
      await writeAudit(
        req,
        'power.control.execute',
        record.request_id,
        'fail',
        'PWR-4030',
      );
      throw new OpsError('PWR-4030', '申请未审批通过，禁止执行', 403);
    }
    ensure(
      ['pending', 'failed', 'rolled_back'].includes(record.execute_status),
      '当前状态不允许执行',
    );
    const config = getPowerConfig();
    const dryRun = req.body?.dryRun !== false;
    if (!dryRun && !config.controlEnabled) {
      throw new OpsError('PWR-4030', '电源控制未启用（POWER_CONTROL_ENABLED=false）', 403);
    }
    if (!dryRun && config.controlEnabled) {
      throw new OpsError(
        'PWR-5010',
        '电源控制执行通道未配置，当前仅支持 dry-run',
        501,
      );
    }

    // 影响面预检（方案 8.3-7）：受影响设备数超阈值时禁止直接执行
    const impact = await runImpact(record.asset_id);
    if (isImpactBlocked(impact.affectedAssets, config.controlImpactLimit)) {
      await writeAudit(
        req,
        'power.control.execute',
        record.request_id,
        'fail',
        'PWR-4030',
      );
      throw new OpsError(
        'PWR-4030',
        `影响面 ${impact.affectedAssets} 台设备超过阈值 ${config.controlImpactLimit}，禁止直接执行`,
        403,
      );
    }

    const now = formatNow();
    const operator = operatorOf(req);
    await query(
      `UPDATE ops_power_control
          SET execute_status = 'success', dry_run = 1,
              before_state = 'unchanged', after_state = 'unchanged',
              result_message = ?, execute_time = ?,
              update_time = ?, update_by = ?
        WHERE id = ? AND deleted = 0`,
      [
        `dry-run：未下发真实指令；影响资产 ${impact.affectedAssets} 台、机柜 ${impact.affectedCabinets} 个`,
        now,
        now,
        operator,
        Number(req.params.id),
      ],
    );

    await writeAudit(req, 'power.control.execute', record.request_id);
    const updated = await fetchControl(Number(req.params.id));
    success(res, mapControl(updated), req);
  }),
);

router.post(
  '/control/:id/rollback',
  requireOpsPerm(POWER_EXECUTE),
  asyncHandler(async (req, res) => {
    ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
    const reason = String(req.body?.reason || '').trim();
    ensure(reason.length >= 2, '回退原因至少 2 个字符');
    const record = await fetchControl(Number(req.params.id));
    ensure(record.execute_status === 'success', '仅已成功执行的控制可回退');

    const now = formatNow();
    const operator = operatorOf(req);
    await query(
      `UPDATE ops_power_control
          SET execute_status = 'rolled_back', after_state = before_state,
              result_message = ?, execute_time = ?,
              update_time = ?, update_by = ?
        WHERE id = ? AND deleted = 0`,
      [`已回退：${reason}`, now, now, operator, Number(req.params.id)],
    );

    await writeAudit(req, 'power.control.rollback', record.request_id);
    const updated = await fetchControl(Number(req.params.id));
    success(res, mapControl(updated), req);
  }),
);

module.exports = { router };
