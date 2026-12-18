/**
 * T4 技术变更单（方案 §10.5）
 *
 *   GET  /changes              变更列表（环境 / 审批 / 执行 / 关键字）
 *   POST /changes              创建变更：影响面（dg_lineage）+ 回滚预案校验 + 风险分级
 *   POST /changes/:no/approve  审批并创建 iTop 工单，回写单号（未配置时降级标记）
 *   POST /changes/:no/execute  事务内更新资产版本与基线，失败回滚
 *
 * 规则：
 *   - 生产环境变更、以及核心资产（criticality=1）的高风险变更必须填写回滚预案；
 *   - 未审批通过的变更禁止执行；
 *   - 执行失败整体回滚，不产生半更新状态。
 */
const express = require('express');
const { query, withTransaction, getGovernanceSchema } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, ensure } = require('../../ops/common/utils');
const {
  ENVIRONMENTS,
  CHANGE_TYPES,
  CHANGE_APPROVAL_STATUS,
  CHANGE_EXECUTE_STATUS,
  assertChangeApproveTransition,
  assertChangeExecuteTransition,
} = require('../engines/state-machine');
const { createTicket, configured: itopConfigured } = require('../engines/ticket');

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function sanitizeSchema(value) {
  return String(value || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '') || 'itop_dg';
}

function generateChangeNo(now = new Date()) {
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `CHG-${ymd}-${rand}`;
}

function mapChange(row) {
  let impact = row.impact_json;
  if (typeof impact === 'string') {
    try { impact = JSON.parse(impact); } catch { impact = null; }
  }
  return {
    id: Number(row.id),
    changeNo: row.change_no,
    assetId: Number(row.asset_id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    criticality: row.criticality === undefined ? null : Number(row.criticality),
    environment: row.environment,
    changeType: row.change_type,
    fromVersion: row.from_version,
    toVersion: row.to_version,
    riskLevel: Number(row.risk_level),
    impact,
    rollbackPlan: row.rollback_plan,
    approvalStatus: row.approval_status,
    itopTicketId: row.itop_ticket_id,
    executeStatus: row.execute_status,
    executedAt: row.executed_at,
    executedBy: row.executed_by,
    reason: row.reason,
    createBy: row.create_by,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

/**
 * 变更创建校验（纯函数，便于单测）。
 * @param {object} input 请求体
 * @param {object} asset tech_asset 行（需含 criticality / asset_code）
 */
function validateChangeInput(input = {}, asset = {}) {
  const environment = String(input.environment || '');
  ensure(ENVIRONMENTS.includes(environment), `environment 取值非法，允许：${ENVIRONMENTS.join('/')}`);
  const changeType = String(input.changeType || '');
  ensure(CHANGE_TYPES.includes(changeType), `changeType 取值非法，允许：${CHANGE_TYPES.join('/')}`);
  ensure(hasValue(input.toVersion), 'toVersion 不能为空');
  const riskLevel = Number(input.riskLevel ?? 3);
  ensure([1, 2, 3].includes(riskLevel), 'riskLevel 必须为 1/2/3');
  const toVersion = String(input.toVersion).trim().slice(0, 64);
  const fromVersion = hasValue(input.fromVersion) ? String(input.fromVersion).trim().slice(0, 64) : null;
  const rollbackPlan = hasValue(input.rollbackPlan) ? String(input.rollbackPlan).trim() : '';
  const isCore = Number(asset.criticality) === 1;
  const highRisk = riskLevel <= 2;
  const requiresRollback = environment === 'prod' || (isCore && highRisk);
  if (requiresRollback && rollbackPlan.length === 0) {
    throw new OpsError(
      'OPS-4001',
      environment === 'prod'
        ? '生产环境变更必须填写回滚预案'
        : `核心资产 ${asset.asset_code || asset.assetCode || ''} 的高风险变更必须填写回滚预案`,
      400,
    );
  }
  return {
    environment,
    changeType,
    toVersion,
    fromVersion,
    riskLevel,
    rollbackPlan: rollbackPlan.slice(0, 4000),
    reason: hasValue(input.reason) ? String(input.reason).trim().slice(0, 512) : null,
  };
}

/** 影响面：统计 tech-dependency 边中与资产版本相关的上下游边数 */
async function loadImpact(assetId, queryFn = query) {
  const table = `\`${sanitizeSchema(getGovernanceSchema())}\`.dg_lineage`;
  const versionSub = `SELECT CAST(v.id AS CHAR) COLLATE utf8mb4_unicode_ci FROM tech_asset_version v WHERE v.asset_id = ?`;
  const rows = await queryFn(
    `SELECT
        COUNT(*) AS total_edges,
        SUM(CASE WHEN l.upstream_type = 'component'
                  AND l.upstream_id IN (${versionSub}) THEN 1 ELSE 0 END) AS upstream_edges,
        SUM(CASE WHEN l.downstream_type = 'component'
                  AND l.downstream_id IN (${versionSub}) THEN 1 ELSE 0 END) AS downstream_edges
       FROM ${table} l
      WHERE l.job_type = 'tech-dependency'
        AND (
          (l.upstream_type = 'component' AND l.upstream_id IN (${versionSub}))
          OR (l.downstream_type = 'component' AND l.downstream_id IN (${versionSub}))
        )`,
    [assetId, assetId, assetId, assetId],
  );
  const row = rows[0] || {};
  return {
    totalEdges: Number(row.total_edges || 0),
    upstreamEdges: Number(row.upstream_edges || 0),
    downstreamEdges: Number(row.downstream_edges || 0),
  };
}

async function loadChange(changeNo, queryFn = query) {
  const rows = await queryFn(
    `SELECT c.*, a.asset_code AS asset_code, a.asset_name AS asset_name, a.criticality AS criticality
       FROM tech_change c
       LEFT JOIN tech_asset a ON a.id = c.asset_id
      WHERE c.change_no = ? AND c.deleted = 0
      LIMIT 1`,
    [changeNo],
  );
  return rows[0] || null;
}

/**
 * 审批变更并创建 iTop 工单（依赖可注入）。
 * @returns {Promise<{change:object, itop:{success:boolean, reason?:string}}>}
 */
async function approveChange(changeNo, operator, deps = {}) {
  const queryFn = deps.query || query;
  const ticketFn = deps.createTicket || createTicket;
  const row = await loadChange(changeNo, queryFn);
  if (!row) throw new OpsError('OPS-4040', `变更单不存在：${changeNo}`, 404);
  assertChangeApproveTransition(row.approval_status, 'approved');

  let ticketId = row.itop_ticket_id;
  let ticketMeta = { success: true, configured: itopConfigured() };
  if (!hasValue(ticketId)) {
    const ticket = await ticketFn({
      title: `技术变更 ${changeNo}：${row.asset_code || row.asset_id} ${row.from_version || '-'} → ${row.to_version}`,
      description: `环境 ${row.environment}，风险等级 ${row.risk_level}；回滚预案：${String(row.rollback_plan || '').slice(0, 200)}`,
      externalRef: changeNo,
    });
    if (ticket.success) {
      ticketId = ticket.ticketId;
      ticketMeta = { success: true, configured: true, ticketId };
    } else if (ticket.reason === 'not_configured') {
      // 未配置 iTop 时回写本地降级单号，保证「已执行生产变更均关联工单号」（T7）仍可校验
      ticketId = `LOCAL-${changeNo}`;
      ticketMeta = { success: false, configured: false, reason: 'not_configured', degraded: true, ticketId };
    } else {
      // 已配置但调用失败：不回写单号，由 T7 暴露并提示修复 iTop
      ticketMeta = { success: false, configured: Boolean(ticket.configured), reason: ticket.reason, message: ticket.message };
    }
  }

  const now = formatNow();
  await queryFn(
    `UPDATE tech_change
        SET approval_status = 'approved', itop_ticket_id = ?, update_by = ?, update_time = ?
      WHERE id = ?`,
    [ticketId || null, operator, now, row.id],
  );
  const updated = await loadChange(changeNo, queryFn);
  return { change: mapChange(updated), itop: ticketMeta };
}

/**
 * 执行变更：事务内更新资产当前版本与基线，失败整体回滚。
 */
async function executeChange(changeNo, operator, deps = {}) {
  const queryFn = deps.query || query;
  const tx = deps.withTransaction || withTransaction;
  const row = await loadChange(changeNo, queryFn);
  if (!row) throw new OpsError('OPS-4040', `变更单不存在：${changeNo}`, 404);
  if (row.approval_status !== 'approved') {
    throw new OpsError('OPS-4090', `变更 ${changeNo} 未审批通过，禁止执行`, 409);
  }
  assertChangeExecuteTransition(row.execute_status, 'success');

  const versionRows = await queryFn(
    'SELECT id FROM tech_asset_version WHERE asset_id = ? AND version = ? LIMIT 1',
    [row.asset_id, row.to_version],
  );
  if (!versionRows[0]) {
    throw new OpsError('OPS-4001', `资产 ${row.asset_id} 不存在目标版本 ${row.to_version}`, 400);
  }

  const now = formatNow();
  await tx(async (conn) => {
    await conn.execute(
      `UPDATE tech_asset
          SET current_version = ?, update_by = ?, update_time = ?
        WHERE id = ? AND deleted = 0`,
      [row.to_version, operator, now, row.asset_id],
    );
    await conn.execute(
      `INSERT INTO tech_baseline
         (environment, asset_id, baseline_version, enforced, effective_from, change_no,
          create_by, create_time, update_by, update_time)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         baseline_version = VALUES(baseline_version),
         effective_from = VALUES(effective_from),
         change_no = VALUES(change_no),
         update_by = VALUES(update_by),
         update_time = VALUES(update_time)`,
      [row.environment, row.asset_id, row.to_version, now, changeNo, operator, now, operator, now],
    );
    await conn.execute(
      `UPDATE tech_asset_version
          SET status = 'baseline', update_by = ?, update_time = ?
        WHERE asset_id = ? AND version = ?`,
      [operator, now, row.asset_id, row.to_version],
    );
    await conn.execute(
      `UPDATE tech_change
          SET execute_status = 'success', executed_at = ?, executed_by = ?,
              update_by = ?, update_time = ?
        WHERE id = ?`,
      [now, operator, operator, now, row.id],
    );
  });

  const updated = await loadChange(changeNo, queryFn);
  return { change: mapChange(updated) };
}

function createChangesRouter() {
  const router = express.Router();

  router.get(
    '/changes',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['c.deleted = 0'];
      const params = [];
      if (hasValue(req.query.environment)) {
        ensure(ENVIRONMENTS.includes(String(req.query.environment)), 'environment 取值非法');
        where.push('c.environment = ?');
        params.push(String(req.query.environment));
      }
      if (hasValue(req.query.approvalStatus)) {
        ensure(
          CHANGE_APPROVAL_STATUS.includes(String(req.query.approvalStatus)),
          `approvalStatus 取值非法，允许：${CHANGE_APPROVAL_STATUS.join('/')}`,
        );
        where.push('c.approval_status = ?');
        params.push(String(req.query.approvalStatus));
      }
      if (hasValue(req.query.executeStatus)) {
        ensure(
          CHANGE_EXECUTE_STATUS.includes(String(req.query.executeStatus)),
          `executeStatus 取值非法，允许：${CHANGE_EXECUTE_STATUS.join('/')}`,
        );
        where.push('c.execute_status = ?');
        params.push(String(req.query.executeStatus));
      }
      if (hasValue(req.query.keyword)) {
        where.push('(c.change_no LIKE ? OR a.asset_code LIKE ? OR a.asset_name LIKE ?)');
        const like = `%${String(req.query.keyword).trim()}%`;
        params.push(like, like, like);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT c.*, a.asset_code AS asset_code, a.asset_name AS asset_name, a.criticality AS criticality
             FROM tech_change c
             LEFT JOIN tech_asset a ON a.id = c.asset_id
             ${whereSql}
            ORDER BY c.create_time DESC, c.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(
          `SELECT COUNT(*) AS total FROM tech_change c LEFT JOIN tech_asset a ON a.id = c.asset_id ${whereSql}`,
          params,
        ),
      ]);
      success(
        res,
        {
          list: rows.map(mapChange),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          environments: ENVIRONMENTS,
          approvalStatuses: CHANGE_APPROVAL_STATUS,
          executeStatuses: CHANGE_EXECUTE_STATUS,
          itopConfigured: itopConfigured(),
        },
        req,
      );
    }),
  );

  router.post(
    '/changes',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(hasValue(body.assetId), 'assetId 不能为空');
      const assetId = Number(body.assetId);
      const assetRows = await query(
        'SELECT id, asset_code, asset_name, criticality, current_version FROM tech_asset WHERE id = ? AND deleted = 0 LIMIT 1',
        [assetId],
      );
      if (!assetRows[0]) throw new OpsError('OPS-4040', `资产不存在：${assetId}`, 404);
      const asset = assetRows[0];

      const payload = validateChangeInput(body, { ...asset, assetCode: asset.asset_code });

      // 目标版本必须已登记
      const versionRows = await query(
        'SELECT id FROM tech_asset_version WHERE asset_id = ? AND version = ? LIMIT 1',
        [assetId, payload.toVersion],
      );
      if (!versionRows[0]) {
        throw new OpsError('OPS-4001', `资产 ${assetId} 不存在版本 ${payload.toVersion}，请先登记版本`, 400);
      }

      const impact = await loadImpact(assetId);
      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      const changeNo = generateChangeNo();

      await query(
        `INSERT INTO tech_change
           (change_no, asset_id, environment, change_type, from_version, to_version, risk_level,
            impact_json, rollback_plan, approval_status, execute_status, reason,
            create_by, create_time, update_by, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?, ?, ?, ?, ?, 0)`,
        [
          changeNo,
          assetId,
          payload.environment,
          payload.changeType,
          payload.fromVersion || asset.current_version || null,
          payload.toVersion,
          payload.riskLevel,
          JSON.stringify(impact),
          payload.rollbackPlan,
          payload.reason,
          operator,
          now,
          operator,
          now,
        ],
      );
      const row = await loadChange(changeNo);
      success(
        res,
        {
          change: mapChange(row),
          impact,
          note: '变更已创建，待审批',
        },
        req,
      );
    }),
  );

  router.post(
    '/changes/:no/approve',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const changeNo = String(req.params.no);
      const operator = req.ctx?.operator || 'system';
      const result = await approveChange(changeNo, operator);
      success(
        res,
        {
          change: result.change,
          itop: result.itop,
          note: result.itop.success
            ? `审批通过，iTop 工单 ${result.itop.ticketId || ''}`.trim()
            : `审批通过；iTop ${result.itop.reason === 'not_configured' ? '未配置，工单降级' : '建单失败'}`,
        },
        req,
      );
    }),
  );

  router.post(
    '/changes/:no/execute',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const changeNo = String(req.params.no);
      const operator = req.ctx?.operator || 'system';
      const result = await executeChange(changeNo, operator);
      success(
        res,
        {
          change: result.change,
          note: '执行成功：资产版本与基线已更新',
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createChangesRouter,
  validateChangeInput,
  buildChangeNo: generateChangeNo,
  loadImpact,
  approveChange,
  executeChange,
  mapChange,
};
