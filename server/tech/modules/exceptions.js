/**
 * T3 风险接受与例外（方案 §10.4）
 *
 *   GET   /exceptions              例外列表（筛选：scopeType / status / 关键字；到期自动标 expired）
 *   POST  /exceptions              申请例外（expire_at 必填；默认待审批 approved_at=NULL）
 *   POST  /exceptions/:no/approve  审批通过（仅 admin，写入 approver / approved_at）
 *   POST  /exceptions/:no/revoke   撤销例外（status=revoked，立即失效）
 *
 * 生效口径（供基线纳管与机检查询）：
 *   status='active' AND approved_at IS NOT NULL AND expire_at > NOW()
 * 未审批 / 已过期 / 已撤销 均不生效，不能用来豁免硬阻断。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, normalizeKeyword, ensure } = require('../../ops/common/utils');

const SCOPE_TYPES = ['asset', 'version', 'baseline', 'vulnerability', 'license'];
const EXCEPTION_NO_PATTERN = /^EXC-\d{8}-\d{4}$/;
const EXCEPTION_STATUS = ['active', 'expired', 'revoked'];

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function generateExceptionNo() {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `EXC-${ymd}-${rand}`;
}

function mapException(row) {
  const expireAt = row.expire_at ? new Date(row.expire_at) : null;
  const expired = expireAt ? expireAt.getTime() < Date.now() : false;
  const effectiveStatus = row.status === 'active' && expired ? 'expired' : row.status;
  return {
    id: Number(row.id),
    exceptionNo: row.exception_no,
    scopeType: row.scope_type,
    scopeRef: row.scope_ref,
    reason: row.reason,
    riskLevel: Number(row.risk_level),
    approver: row.approver,
    approvedAt: row.approved_at,
    expireAt: row.expire_at,
    status: row.status,
    effectiveStatus,
    active: row.status === 'active' && row.approved_at !== null && !expired,
    createBy: row.create_by,
    createTime: row.create_time,
    updateBy: row.update_by,
    updateTime: row.update_time,
  };
}

async function loadException(exceptionNo, queryFn = query) {
  ensure(EXCEPTION_NO_PATTERN.test(String(exceptionNo || '')), 'exceptionNo 格式非法');
  const rows = await queryFn(
    'SELECT * FROM tech_exception WHERE exception_no = ? AND deleted = 0 LIMIT 1',
    [exceptionNo],
  );
  if (!rows[0]) throw new OpsError('OPS-4040', `例外不存在：${exceptionNo}`, 404);
  return rows[0];
}

/** 是否存在生效例外覆盖指定 scope（不判 expired 交给 SQL 的 expire_at 比较） */
async function hasActiveException(queryFn, scopeType, scopeRef) {
  if (!hasValue(scopeRef)) return false;
  const rows = await queryFn(
    `SELECT id FROM tech_exception
      WHERE scope_type = ? AND scope_ref = ? AND status = 'active'
        AND approved_at IS NOT NULL AND expire_at > NOW() AND deleted = 0
      LIMIT 1`,
    [scopeType, String(scopeRef)],
  );
  return Boolean(rows[0]);
}

/**
 * 查是否存在生效例外覆盖某阻断上下文。
 * 覆盖优先级：具体项（cve/license）> 版本 > 资产 > 基线环境。
 */
async function findCoveringException(queryFn, context = {}) {
  const checks = [];
  if (hasValue(context.cveId)) checks.push(['vulnerability', context.cveId]);
  if (hasValue(context.licenseCode)) checks.push(['license', context.licenseCode]);
  if (hasValue(context.version)) checks.push(['version', `${context.assetId}:${context.version}`]);
  if (hasValue(context.assetId)) checks.push(['asset', String(context.assetId)]);
  if (hasValue(context.baseline)) checks.push(['baseline', context.baseline]);
  for (const [scopeType, scopeRef] of checks) {
    // eslint-disable-next-line no-await-in-loop
    if (await hasActiveException(queryFn, scopeType, scopeRef)) {
      return { scopeType, scopeRef };
    }
  }
  return null;
}

function createExceptionsRouter() {
  const router = express.Router();

  router.get(
    '/exceptions',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['deleted = 0'];
      const params = [];
      if (hasValue(req.query.scopeType)) {
        ensure(SCOPE_TYPES.includes(String(req.query.scopeType)), 'scopeType 取值非法');
        where.push('scope_type = ?');
        params.push(String(req.query.scopeType));
      }
      if (hasValue(req.query.status)) {
        ensure(EXCEPTION_STATUS.includes(String(req.query.status)), 'status 取值非法');
        where.push('status = ?');
        params.push(String(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(exception_no LIKE ? OR scope_ref LIKE ? OR reason LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT * FROM tech_exception ${whereSql} ORDER BY create_time DESC, id DESC LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(`SELECT COUNT(*) AS total FROM tech_exception ${whereSql}`, params),
      ]);
      success(
        res,
        {
          list: rows.map(mapException),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          scopeTypes: SCOPE_TYPES,
          statuses: EXCEPTION_STATUS,
        },
        req,
      );
    }),
  );

  router.post(
    '/exceptions',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(SCOPE_TYPES.includes(String(body.scopeType)), `scopeType 取值非法，允许：${SCOPE_TYPES.join('/')}`);
      ensure(hasValue(body.scopeRef), 'scopeRef 不能为空');
      ensure(hasValue(body.reason), 'reason 不能为空');
      ensure(hasValue(body.expireAt), 'expireAt 不能为空（例外必须设置到期时间）');
      const expireDate = new Date(body.expireAt);
      ensure(!Number.isNaN(expireDate.getTime()), 'expireAt 不是合法日期时间');
      ensure(expireDate.getTime() > Date.now(), 'expireAt 不能早于当前时间');
      const rl = Number(body.riskLevel ?? 3);
      ensure([1, 2, 3].includes(rl), 'riskLevel 必须为 1/2/3');

      const operator = req.ctx?.operator || 'system';
      const exceptionNo = generateExceptionNo();
      const now = formatNow();
      await query(
        `INSERT INTO tech_exception
           (exception_no, scope_type, scope_ref, reason, risk_level, approver, approved_at,
            expire_at, status, create_by, create_time, update_by, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'active', ?, ?, ?, ?, 0)`,
        [
          exceptionNo,
          String(body.scopeType),
          String(body.scopeRef).trim().slice(0, 128),
          String(body.reason).trim().slice(0, 512),
          rl,
          hasValue(body.approver) ? String(body.approver).trim().slice(0, 64) : null,
          formatNow(expireDate),
          operator,
          now,
          operator,
          now,
        ],
      );
      const row = await loadException(exceptionNo);
      success(
        res,
        {
          exception: mapException(row),
          note: '例外已提交，待管理员审批后生效',
        },
        req,
      );
    }),
  );

  router.post(
    '/exceptions/:no/approve',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const role = String(req.ctx?.role || '');
      if (role !== 'admin') {
        throw new OpsError('OPS-4030', '仅 admin 角色可审批例外', 403);
      }
      const row = await loadException(req.params.no);
      if (row.status !== 'active') {
        throw new OpsError('OPS-4090', `例外当前状态 ${row.status}，无法审批`, 409);
      }
      if (row.approved_at !== null) {
        throw new OpsError('OPS-4090', '例外已审批，请勿重复操作', 409);
      }
      const operator = req.ctx?.operator || 'admin';
      const now = formatNow();
      await query(
        `UPDATE tech_exception SET approver = ?, approved_at = ?, update_by = ?, update_time = ? WHERE id = ?`,
        [operator, now, operator, now, row.id],
      );
      const updated = await loadException(row.exception_no);
      success(res, { exception: mapException(updated), note: '例外已审批生效' }, req);
    }),
  );

  router.post(
    '/exceptions/:no/revoke',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadException(req.params.no);
      if (row.status === 'revoked') {
        throw new OpsError('OPS-4090', '例外已撤销，请勿重复操作', 409);
      }
      const operator = req.ctx?.operator || 'system';
      await query(
        `UPDATE tech_exception SET status = 'revoked', update_by = ?, update_time = ? WHERE id = ?`,
        [operator, formatNow(), row.id],
      );
      const updated = await loadException(row.exception_no);
      success(res, { exception: mapException(updated), note: '例外已撤销，立即失效' }, req);
    }),
  );

  return router;
}

module.exports = {
  createExceptionsRouter,
  mapException,
  loadException,
  hasActiveException,
  findCoveringException,
  SCOPE_TYPES,
  EXCEPTION_NO_PATTERN,
  generateExceptionNo,
};
