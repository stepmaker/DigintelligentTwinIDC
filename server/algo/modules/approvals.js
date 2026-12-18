/**
 * 准入审批与双人复核（方案 10.4 A2-F5～F8）
 *
 *   GET  /approvals                 审批列表（待办/全部、风险、关键字）
 *   GET  /approvals/:id             审批详情（含门禁明细与复核进度）
 *   POST /approvals                 提交审批：仅接受 pass 且未过期的门禁
 *   POST /approvals/:id/review      复核：双人通过后 approved；禁止自审/重复复核
 *
 * 约束：
 *   - 审批有效期 = 门禁执行时间 + ALGO_GATE_EXPIRE_HOURS，超期必须重跑门禁；
 *   - 一级风险复核通过时必须携带 iTop 变更单号；
 *   - 审批结论 approved 后算法生命周期 gated → approved，拒绝则回流 developing；
 *   - 提交与复核均支持 Idempotency-Key。
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, ensure, parseId, normalizeKeyword } = require('../../ops/common/utils');
const { getAlgoConfig } = require('../config');
const { canTransition } = require('../engines/state-machine');
const gateEngine = require('../engines/gate');
const { loadGateRunDetail } = require('./gate');
const { parseIncludeDemo } = require('./overview');
const { withIdempotency } = require('./idempotency');

const APPROVAL_NO_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function buildApprovalNo() {
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `AP-${stamp}-${suffix}`;
}

function demoByModelClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND ${column} NOT IN (
             SELECT id FROM ops_model
              WHERE LEFT(model_code, 5) IN ('demo_', 'demo-')
           )`;
}

function isExpiredPending(conclusion, expireAt, now = new Date()) {
  if (conclusion !== 'pending') return false;
  const parsed = gateEngine.parseDateTime(expireAt);
  return !parsed || parsed.getTime() < now.getTime();
}

const APPROVAL_SELECT = `SELECT ap.*, m.model_code, m.model_name, m.version AS current_version,
        gr.gate_run_no, gr.result AS gate_result, gr.executed_at,
        gr.checks_json, gr.blocked_reasons
   FROM algo_approval ap
   JOIN ops_model m ON m.id = ap.model_id AND m.deleted = 0
   JOIN algo_gate_run gr ON gr.id = ap.gate_run_id AND gr.deleted = 0`;

function approvalMapper(row, minReviewers, now = new Date()) {
  const reviewers = parseJson(row.reviewers_json) || [];
  const required = gateEngine.requiredApprovals(row.risk_level, minReviewers);
  return {
    id: row.id,
    approvalNo: row.approval_no,
    gateRunId: row.gate_run_id,
    gateRunNo: row.gate_run_no,
    gateResult: row.gate_result,
    algoCode: row.model_code,
    modelName: row.model_name,
    modelVersion: row.model_version,
    currentVersion: row.current_version,
    riskLevel: Number(row.risk_level),
    itopChangeId: row.itop_change_id,
    conclusion: row.conclusion,
    reason: row.reason,
    reviewers,
    progress: gateEngine.buildReviewProgress(reviewers, required),
    required,
    expireAt: row.expire_at,
    expired: isExpiredPending(row.conclusion, row.expire_at, now),
    executedAt: row.executed_at,
    blockedReasonText: row.blocked_reasons,
    createTime: row.create_time,
    createBy: row.create_by,
  };
}

function createApprovalsRouter() {
  const router = express.Router();
  const config = getAlgoConfig();
  const minReviewers = config.approval.minReviewers;

  router.get(
    '/approvals',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const where = ['ap.deleted = 0'];
      const params = [];
      if (req.query.conclusion) {
        ensure(
          ['pending', 'approved', 'rejected', 'expired'].includes(req.query.conclusion),
          'conclusion 非法',
        );
        where.push('ap.conclusion = ?');
        params.push(req.query.conclusion);
      }
      if (req.query.riskLevel) {
        const riskLevel = Number(req.query.riskLevel);
        ensure([1, 2, 3].includes(riskLevel), 'riskLevel 必须为 1/2/3');
        where.push('ap.risk_level = ?');
        params.push(riskLevel);
      }
      if (req.query.algoCode) {
        where.push('m.model_code = ?');
        params.push(String(req.query.algoCode));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(ap.approval_no LIKE ? OR m.model_code LIKE ? OR m.model_name LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ') + demoByModelClause('ap.model_id', includeDemo);

      const [countRows, rows] = await Promise.all([
        query(
          `SELECT COUNT(*) AS total
             FROM algo_approval ap
             JOIN ops_model m ON m.id = ap.model_id AND m.deleted = 0
            WHERE ${clause}`,
          params,
        ),
        query(
          `${APPROVAL_SELECT} WHERE ${clause}
            ORDER BY (ap.conclusion = 'pending') DESC, ap.create_time DESC, ap.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);

      const now = new Date();
      success(
        res,
        {
          list: rows.map((row) => approvalMapper(row, minReviewers, now)),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/approvals/:id',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(`${APPROVAL_SELECT} WHERE ap.id = ? AND ap.deleted = 0`, [id]);
      ensure(rows[0], '审批记录不存在');
      const approval = approvalMapper(rows[0], minReviewers);
      const gateRun = await loadGateRunDetail(rows[0].gate_run_id);
      success(res, { approval, gateRun }, req);
    }),
  );

  router.post(
    '/approvals',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const gateRunId = parseId(body.gateRunId);
      const reason = body.reason === undefined || body.reason === null
        ? null
        : String(body.reason).trim();
      ensure(reason === null || reason.length <= 512, 'reason 不超过 512 字符');
      let itopChangeId = body.itopChangeId ? String(body.itopChangeId).trim() : null;
      if (itopChangeId) {
        ensure(APPROVAL_NO_PATTERN.test(itopChangeId), 'itopChangeId 格式非法');
      }

      const { data, replayed } = await withIdempotency(req, 'approval', async () => {
        const gateRows = await query(
          `SELECT gr.*, m.model_code, m.version AS current_version
             FROM algo_gate_run gr
             JOIN ops_model m ON m.id = gr.model_id AND m.deleted = 0
            WHERE gr.id = ? AND gr.deleted = 0`,
          [gateRunId],
        );
        ensure(gateRows[0], '门禁记录不存在');
        const gateRun = gateRows[0];
        ensure(gateRun.result === 'pass', '门禁结果未通过，禁止提交审批');

        const expireHours = config.gate.expireHours;
        if (gateEngine.isGateExpired(gateRun.executed_at, expireHours)) {
          throw new OpsError('OPS-4095', '门禁结果已过期，请重跑门禁后再提交审批', 409);
        }

        const assetRows = await query(
          'SELECT * FROM algo_asset WHERE model_id = ? AND deleted = 0',
          [gateRun.model_id],
        );
        ensure(assetRows[0], '算法资产不存在');
        const asset = assetRows[0];
        ensure(
          asset.lifecycle_status === 'gated',
          `算法当前生命周期为 ${asset.lifecycle_status}，仅「已过门禁」状态可提交审批`,
        );

        const duplicated = await query(
          `SELECT id, approval_no, conclusion
             FROM algo_approval
            WHERE gate_run_id = ? AND deleted = 0
              AND conclusion IN ('pending', 'approved')
            LIMIT 1`,
          [gateRunId],
        );
        if (duplicated[0]) {
          throw new OpsError(
            'OPS-4098',
            `该门禁结果已存在有效审批单：${duplicated[0].approval_no}`,
            409,
          );
        }

        const expireAt = gateEngine.gateExpireAt(gateRun.executed_at, expireHours);
        const now = formatNow();
        const result = await query(
          `INSERT INTO algo_approval
             (approval_no, gate_run_id, model_id, model_version, risk_level,
              reviewers_json, itop_change_id, conclusion, expire_at, reason,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 'pending', ?, ?, ?, ?, ?, ?, 0)`,
          [
            buildApprovalNo(),
            gateRunId,
            gateRun.model_id,
            gateRun.model_version,
            Number(asset.risk_level),
            itopChangeId,
            expireAt,
            reason,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        return { id: result.insertId, gateRunId, expireAt, conclusion: 'pending' };
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  router.post(
    '/approvals/:id/review',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const body = req.body || {};
      const rawConclusion = String(body.conclusion || '');
      const conclusion = rawConclusion === 'approved'
        ? 'approve'
        : rawConclusion === 'rejected'
          ? 'reject'
          : rawConclusion;
      ensure(['approve', 'reject'].includes(conclusion), 'conclusion 必须为 approve 或 reject');
      const comment = body.comment === undefined || body.comment === null
        ? null
        : String(body.comment).trim();
      ensure(comment === null || comment.length <= 512, 'comment 不超过 512 字符');
      const itopChangeId = body.itopChangeId ? String(body.itopChangeId).trim() : null;
      if (itopChangeId) {
        ensure(APPROVAL_NO_PATTERN.test(itopChangeId), 'itopChangeId 格式非法');
      }
      if (conclusion === 'reject') {
        ensure(comment, '拒绝审批必须填写复核意见');
      }

      const { data, replayed } = await withIdempotency(
        req,
        `approval-review:${id}`,
        async () => {
          return withTransaction(async (conn) => {
            const [approvalRows] = await conn.execute(
              'SELECT * FROM algo_approval WHERE id = ? AND deleted = 0 FOR UPDATE',
              [id],
            );
            ensure(approvalRows[0], '审批记录不存在');
            const approval = approvalRows[0];
            ensure(
              approval.conclusion === 'pending',
              `审批已结束（${approval.conclusion}），不允许继续复核`,
            );

            const now = formatNow();
            if (isExpiredPending(approval.conclusion, approval.expire_at)) {
              await conn.execute(
                `UPDATE algo_approval SET conclusion = 'expired', update_time = ?, update_by = ?
                  WHERE id = ?`,
                [now, req.ctx.operator, id],
              );
              throw new OpsError('OPS-4095', '门禁结果已过期，请重跑门禁后再提交审批', 409);
            }

            const reviewers = parseJson(approval.reviewers_json) || [];
            const validation = gateEngine.validateReview({
              reviewers,
              operator: req.ctx.operator,
              submittedBy: approval.create_by,
              conclusion,
              riskLevel: Number(approval.risk_level),
              itopChangeId: itopChangeId || approval.itop_change_id,
            });
            if (validation) {
              const status = validation.errorCode === 'OPS-4001'
                ? 400
                : validation.errorCode === 'OPS-4010'
                  ? 401
                  : 409;
              throw new OpsError(validation.errorCode, validation.message, status);
            }

            const nextReviewers = [
              ...reviewers,
              {
                user: req.ctx.operator,
                role: req.ctx.role,
                conclusion,
                at: now,
                comment,
              },
            ];
            const required = gateEngine.requiredApprovals(
              approval.risk_level,
              minReviewers,
            );
            const nextConclusion = gateEngine.nextApprovalConclusion(
              nextReviewers,
              required,
            );

            await conn.execute(
              `UPDATE algo_approval
                  SET reviewers_json = ?, conclusion = ?, itop_change_id = ?,
                      update_time = ?, update_by = ?
                WHERE id = ?`,
              [
                JSON.stringify(nextReviewers),
                nextConclusion,
                itopChangeId || approval.itop_change_id,
                now,
                req.ctx.operator,
                id,
              ],
            );

            const [assetRows] = await conn.execute(
              'SELECT * FROM algo_asset WHERE model_id = ? AND deleted = 0 FOR UPDATE',
              [approval.model_id],
            );
            const asset = assetRows[0] || null;
            const targetLifecycle = nextConclusion === 'approved'
              ? 'approved'
              : nextConclusion === 'rejected'
                ? 'developing'
                : null;
            const moveLifecycle = Boolean(
              asset && targetLifecycle && canTransition(asset.lifecycle_status, targetLifecycle),
            );
            if (moveLifecycle) {
              await conn.execute(
                `UPDATE algo_asset SET lifecycle_status = ?, update_time = ?, update_by = ?
                  WHERE id = ? AND deleted = 0`,
                [targetLifecycle, now, req.ctx.operator, asset.id],
              );
            }

            return {
              id,
              conclusion: nextConclusion,
              reviewers: nextReviewers,
              progress: gateEngine.buildReviewProgress(nextReviewers, required),
              lifecycleStatus: moveLifecycle ? targetLifecycle : (asset?.lifecycle_status || null),
            };
          });
        },
      );

      success(res, { ...data, replayed }, req);
    }),
  );

  return router;
}

module.exports = {
  createApprovalsRouter,
  approvalMapper,
  isExpiredPending,
  buildApprovalNo,
};
