/**
 * 技术准入申报（T2）
 *
 *   POST   /admissions                     申报 + 自动预检（三类结论：pass/blocked/insufficient）
 *   GET    /admissions                     列表（筛选：conclusion、时间、申报人）
 *   GET    /admissions/:no                 详情（预检、评分、审批记录、工单）
 *   POST   /admissions/:no/submit          结果为 pass 时锁定为 pending 待审批
 *   POST   /admissions/:no/review          审批通过/驳回；驳回必填理由；通过后自动生成资产草稿
 *
 * 状态机：conclusion 仅允许 pending→approved/rejected；
 * 约束：
 *   - 申报人 ≠ 审批人（同 operator 返回 403）；
 *   - blocked/insufficient 禁止提交审批（TECH-4090）；
 *   - 评分 6 维权重和 = 100，< 70 分页面禁用"通过"；
 *   - iTop 未配置时降级，不阻断主流程，记录 reason=not_configured。
 */
const express = require('express');
const { query, withTransaction, getGovernanceSchema } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const {
  paging,
  formatNow,
  normalizeKeyword,
  ensure,
} = require('../../ops/common/utils');
const { evaluate, loadEnabledRules } = require('../engines/gate');
const { createTicket, configured: itopConfigured } = require('../engines/ticket');

const APPLY_NO_PATTERN = /^ADM-\d{10}-\d{4}$/;
const ASSET_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,64}$/;
const VERSION_PATTERN = /^\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/;

const SCORE_DIMENSIONS = Object.freeze([
  { code: 'security',   name: '安全成熟度',   weight: 20 },
  { code: 'license',    name: '许可证合规',   weight: 15 },
  { code: 'xinchuang',  name: '信创适配',     weight: 15 },
  { code: 'ops',        name: '运维可观测',   weight: 20 },
  { code: 'compliance', name: '合规完备度',   weight: 15 },
  { code: 'performance',name: '性能可接受',   weight: 15 },
]);

function generateApplyNo() {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  return `ADM-${ymd}-${rand}`;
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function validateAssetIdentifier(body = {}) {
  ensure(hasValue(body.assetName), 'assetName 不能为空');
  const payload = {
    assetName: String(body.assetName).trim().slice(0, 128),
    category: String(body.category || 'software').trim(),
    providerType: String(body.providerType || 'open_source').trim(),
  };
  if (hasValue(body.assetCode)) {
    ensure(ASSET_CODE_PATTERN.test(String(body.assetCode).trim()), 'assetCode 格式非法');
    payload.assetCode = String(body.assetCode).trim();
  }
  if (hasValue(body.version)) {
    ensure(VERSION_PATTERN.test(String(body.version).trim()), 'version 格式非法');
    payload.version = String(body.version).trim();
  }
  if (hasValue(body.licenseCode)) payload.licenseCode = String(body.licenseCode).trim().slice(0, 64);
  if (hasValue(body.subType)) payload.subType = String(body.subType).trim().slice(0, 32);
  if (hasValue(body.purpose)) payload.purpose = String(body.purpose).trim().slice(0, 512);
  if (hasValue(body.alternatives)) payload.alternatives = String(body.alternatives).trim().slice(0, 512);
  return payload;
}

function validateAssessment(body = {}) {
  const sbomPresent = body.sbomPresent === undefined ? null : (body.sbomPresent ? 1 : 0);
  const signatureStatus = String(body.signatureStatus || 'unsigned').trim();
  const eolDays = body.eolDays === undefined || body.eolDays === null || body.eolDays === ''
    ? null
    : Number(body.eolDays);
  if (eolDays !== null && (!Number.isFinite(eolDays) || eolDays < 0)) {
    throw new OpsError('OPS-4001', 'eolDays 必须为非负整数或空', 400);
  }
  const licenseCodes = Array.isArray(body.licenseCodes)
    ? body.licenseCodes.map((item) => String(item).trim()).filter(Boolean)
    : (hasValue(body.licenseCodes) ? String(body.licenseCodes).split(/[,\s]+/).map((item) => item.trim()).filter(Boolean) : []);
  const vs = body.vulnerabilitySummary || {};
  const vulnerabilitySummary = {
    criticalOpen: Number(vs.criticalOpen || 0),
    highOpen: Number(vs.highOpen || 0),
    totalOpen: Number(vs.totalOpen || 0),
  };
  const xinchuangFlag = body.xinchuangFlag === undefined ? null : (body.xinchuangFlag ? 1 : 0);
  return {
    sbomPresent,
    signatureStatus,
    eolDays,
    licenseCodes,
    vulnerabilitySummary,
    xinchuangFlag,
  };
}

function validateScores(body = {}) {
  // scores: [{ code, score, note? }] 6 项全有，score 0-100
  const scores = Array.isArray(body.scores) ? body.scores : [];
  const byCode = new Map();
  for (const item of scores) {
    const code = String(item.code).trim();
    const num = Number(item.score);
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      throw new OpsError('OPS-4001', `维度 ${code} 分数必须为 0-100`, 400);
    }
    byCode.set(code, { score: num, note: hasValue(item.note) ? String(item.note).trim().slice(0, 255) : null });
  }
  const result = [];
  let total = 0;
  for (const dim of SCORE_DIMENSIONS) {
    const v = byCode.get(dim.code);
    if (!v) throw new OpsError('OPS-4001', `缺少维度 ${dim.code}（${dim.name}）评分`, 400);
    const weighted = Number(((v.score * dim.weight) / 100).toFixed(2));
    total += weighted;
    result.push({
      dimension: dim.code,
      dimensionName: dim.name,
      weight: dim.weight,
      score: v.score,
      weighted,
      note: v.note,
    });
  }
  return { scores: result, totalScore: Number(total.toFixed(2)) };
}

function createAdmissionMapper() {
  return (row) => ({
    id: Number(row.id),
    applyNo: row.apply_no,
    assetId: row.asset_id === null ? null : Number(row.asset_id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    category: row.category,
    subType: row.sub_type,
    providerType: row.provider_type,
    licenseCode: row.license_code,
    version: row.version,
    purpose: row.purpose,
    alternatives: row.alternatives,
    autoCheck: parseJson(row.auto_check_json),
    autoCheckResult: row.auto_check_result,
    manualScores: parseJson(row.manual_scores_json),
    totalScore: row.total_score === null ? null : Number(row.total_score),
    conclusion: row.conclusion,
    reviewers: parseJson(row.reviewers_json),
    itopTicketId: row.itop_ticket_id,
    appliedBy: row.applied_by,
    appliedAt: row.applied_at,
    reviewedAt: row.reviewed_at,
    expireAt: row.expire_at,
  });
}

const mapper = createAdmissionMapper();

async function loadAdmission(applyNo) {
  const rows = await query(
    'SELECT * FROM tech_admission WHERE apply_no = ? AND deleted = 0 LIMIT 1',
    [applyNo],
  );
  if (!rows[0]) throw new OpsError('OPS-4040', `准入申请不存在：${applyNo}`, 404);
  return rows[0];
}

async function createAssetFromAdmission(applyRow) {
  // 去掉 schema 前缀：ops/db.js 默认连接 itop_ops，tech_asset 表就在此 schema
  let assetCode = applyRow.asset_code;
  let assetRows;
  if (assetCode) {
    assetRows = await query(
      `SELECT id FROM tech_asset WHERE asset_code = ? AND deleted = 0 LIMIT 1`,
      [assetCode],
    );
  }
  if (assetRows && assetRows[0]) {
    return Number(assetRows[0].id);
  }
  if (!assetCode) {
    assetCode = `ADM-${applyRow.apply_no.slice(4)}-ASSET`;
  }
  const now = formatNow();
  await query(
    `INSERT INTO tech_asset
       (asset_code, asset_name, category, sub_type, provider_type, license_code,
        current_version, criticality, lifecycle_status, xinchuang_flag, risk_level,
        owner, department, description,
        deleted, create_by, create_time, update_by, update_time)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 2, 'draft', 0, 3, ?, ?, '由准入单 ${applyRow.apply_no} 自动生成', 0, ?, ?, ?, ?)`,
    [
      assetCode,
      applyRow.asset_name,
      applyRow.category,
      applyRow.sub_type,
      applyRow.provider_type,
      applyRow.license_code,
      applyRow.applied_by,
      applyRow.department || null,
      applyRow.applied_by,
      now,
      applyRow.applied_by,
      now,
    ],
  );
  const inserted = await query(
    `SELECT id FROM tech_asset WHERE asset_code = ? LIMIT 1`,
    [assetCode],
  );
  return Number(inserted[0].id);
}

function createAdmissionRouter() {
  const router = express.Router();

  // -------- 列表 --------
  router.get(
    '/admissions',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['deleted = 0'];
      const params = [];
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(apply_no LIKE ? OR asset_name LIKE ? OR applied_by LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      if (hasValue(req.query.conclusion)) {
        where.push('conclusion = ?');
        params.push(String(req.query.conclusion));
      }
      if (hasValue(req.query.appliedBy)) {
        where.push('applied_by = ?');
        params.push(String(req.query.appliedBy));
      }
      if (hasValue(req.query.autoCheckResult)) {
        where.push('auto_check_result = ?');
        params.push(String(req.query.autoCheckResult));
      }
      if (hasValue(req.query.startDate)) {
        where.push('applied_at >= ?');
        params.push(String(req.query.startDate));
      }
      if (hasValue(req.query.endDate)) {
        where.push('applied_at <= ?');
        params.push(String(req.query.endDate));
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT * FROM tech_admission ${whereSql}
             ORDER BY applied_at DESC, id DESC
             LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(
          `SELECT COUNT(*) AS total FROM tech_admission ${whereSql}`,
          params,
        ),
      ]);
      success(
        res,
        {
          list: rows.map(mapper),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          dimensions: SCORE_DIMENSIONS,
        },
        req,
      );
    }),
  );

  // -------- 详情 --------
  router.get(
    '/admissions/:no',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadAdmission(req.params.no);
      let audits = [];
      try {
        audits = await query(
          `SELECT id, operator, action, result, error_code, create_time
             FROM ops_oper_log
            WHERE path LIKE ?
            ORDER BY id DESC
            LIMIT 30`,
          [`%/admissions/${row.apply_no}%`],
        );
      } catch { audits = []; }
      success(
        res,
        {
          admission: mapper(row),
          scoreDimensions: SCORE_DIMENSIONS,
          ruleCount: (row.auto_check_json && Array.isArray(row.auto_check_json.items))
            ? row.auto_check_json.items.length
            : null,
          audits: audits.map((a) => ({
            id: Number(a.id),
            operator: a.operator,
            action: a.action,
            result: a.result,
            errorCode: a.error_code,
            createTime: a.create_time,
          })),
        },
        req,
      );
    }),
  );

  // -------- 申报 + 预检 --------
  router.post(
    '/admissions',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const asset = validateAssetIdentifier(req.body || {});
      const assessment = validateAssessment(req.body || {});
      const operator = req.ctx?.operator || 'system';
      const applyNo = generateApplyNo();
      const evaluation = await evaluate({ ...asset, ...assessment });
      const now = formatNow();

      const result = await query(
        `INSERT INTO tech_admission
           (apply_no, asset_id, asset_code, asset_name, category, sub_type, provider_type, license_code,
            version, purpose, alternatives,
            auto_check_json, auto_check_result,
            manual_scores_json, total_score, conclusion,
            reviewers_json, itop_ticket_id,
            applied_by, applied_at, reviewed_at, expire_at,
            deleted)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, ?, ?, NULL, NULL, 0)`,
        [
          applyNo,
          asset.assetCode ?? null,
          asset.assetName,
          asset.category,
          asset.subType ?? null,
          asset.providerType,
          asset.licenseCode ?? null,
          asset.version ?? null,
          asset.purpose ?? null,
          asset.alternatives ?? null,
          JSON.stringify(evaluation),
          evaluation.result,
          'pending',
          operator,
          now,
        ],
      );
      const rows = await loadAdmission(applyNo);
      success(
        res,
        {
          admission: mapper(rows),
          evaluation,
          itopConfigured: itopConfigured(),
          nextAction:
            evaluation.result === 'pass'
              ? '填评分后提交审批'
              : evaluation.result === 'insufficient'
                ? '补全必填证据后重新申报'
                : '修复规则项后重新申报',
        },
        req,
      );
    }),
  );

  // -------- 提交审批（pass 后锁定） --------
  router.post(
    '/admissions/:no/submit',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAdmission(req.params.no);
      if (row.auto_check_result !== 'pass') {
        throw new OpsError(
          'OPS-4090',
          `预检结论 ${row.auto_check_result}，禁止提交审批（blocked/insufficient 需整改后重申报）`,
          409,
        );
      }
      const scores = validateScores(req.body || {});
      if (scores.totalScore < 70) {
        throw new OpsError('OPS-4090', `加权总分 ${scores.totalScore} < 70，禁止通过审批`, 409);
      }
      const now = formatNow();
      await query(
        `UPDATE tech_admission
            SET manual_scores_json = ?, total_score = ?, conclusion = 'pending',
                update_by = ?, update_time = ?
          WHERE id = ?`,
        [JSON.stringify(scores), scores.totalScore, req.ctx?.operator || 'system', now, row.id],
      );
      const updated = await loadAdmission(row.apply_no);
      success(
        res,
        {
          admission: mapper(updated),
          note: '审批记录将在通过/驳回时写入',
        },
        req,
      );
    }),
  );

  // -------- 审批通过/驳回 --------
  router.post(
    '/admissions/:no/review',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAdmission(req.params.no);
      const operator = req.ctx?.operator || 'system';
      const reviewerRole = req.ctx?.role || 'unknown';

      if (String(row.applied_by) === String(operator)) {
        throw new OpsError('OPS-4030', `禁止审批自己提交的单（${row.apply_no}）`, 403);
      }
      if (row.conclusion !== 'pending') {
        throw new OpsError('OPS-4090', `当前结论 ${row.conclusion} 非 pending，无法再次审批`, 409);
      }
      const decision = String(req.body?.decision || '').trim();
      const valid = ['approved', 'rejected'].includes(decision);
      if (!valid) throw new OpsError('OPS-4001', 'decision 必须为 approved/rejected', 400);
      const reason = hasValue(req.body?.reason)
        ? String(req.body.reason).trim().slice(0, 512)
        : null;
      if (decision === 'rejected') {
        if (!reason) throw new OpsError('OPS-4001', '驳回必须填写 reason', 400);
      }

      let itopTicketId = row.itop_ticket_id;
      let itopMeta = null;
      let assetId = row.asset_id;
      const reviewers = parseJson(row.reviewers_json) || [];
      reviewers.push({
        operator,
        role: reviewerRole,
        decision,
        reason,
        at: formatNow(),
        itopTicketId: null,
        itopNotConfigured: false,
      });

      if (decision === 'approved') {
        // 1. 创建资产草稿（若 asset_code 未登记则插入）
        assetId = await createAssetFromAdmission(row);

        // 2. 触发 iTop 工单
        const ticketRes = await createTicket({
          title: `准入通过 ${row.apply_no}：${row.asset_name} v${row.version || '-'}`,
          description: reason || `自动审批通过；预检 ${row.auto_check_result}；总分 ${row.total_score}`,
          caller: row.applied_by,
          externalRef: row.apply_no,
        });
        if (ticketRes.success) {
          itopTicketId = ticketRes.ticketId;
          reviewers[reviewers.length - 1].itopTicketId = itopTicketId;
        } else {
          itopMeta = ticketRes.reason;
          reviewers[reviewers.length - 1].itopNotConfigured = true;
          reviewers[reviewers.length - 1].itopReason = ticketRes.reason;
        }
      }

      const expire = decision === 'approved'
        ? null
        : null;

      await query(
        `UPDATE tech_admission
            SET conclusion = ?, asset_id = ?, reviewers_json = ?, itop_ticket_id = ?,
                reviewed_at = ?, expire_at = ?,
                update_by = ?, update_time = ?
          WHERE id = ?`,
        [
          decision,
          assetId,
          JSON.stringify(reviewers),
          itopTicketId,
          formatNow(),
          expire,
          operator,
          formatNow(),
          row.id,
        ],
      );
      const updated = await loadAdmission(row.apply_no);

      success(
        res,
        {
          admission: mapper(updated),
          assetId,
          itopTicketId,
          itopStatus: itopMeta,
          generatedDraft: decision === 'approved',
          note: decision === 'approved'
            ? `已生成资产草稿（asset_id=${assetId}）；iTop ${itopMeta || '已创建'}`
            : '驳回已留痕',
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createAdmissionRouter,
  SCORE_DIMENSIONS,
  evaluate,
  loadEnabledRules,
};
