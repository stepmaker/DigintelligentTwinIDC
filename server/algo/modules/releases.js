/**
 * 发布、影子与能力目录（方案 5.4 / 10.5 A3-F1～F6）
 *
 *   POST   /releases                发起发布：shadow 可无审批；canary/active 必须 approved 且未过期
 *   POST   /releases/:id/promote     通道提升：shadow→canary/active、canary→active
 *   POST   /releases/:id/rollback    回滚（必填原因）；历史 active 不清除，仅置 rolled_back
 *   GET    /releases                发布看板（按算法 + 通道分组）
 *   GET    /releases/:id            发布明细（含影子对比趋势）
 *   POST   /shadow/compare          影子对比上报（调用方自洽）
 *   GET    /releases/:id/shadow     指定发布的影子对比列表
 *   GET    /catalog                 只读能力目录（published + 审批有效，15 秒缓存）
 *
 * 事务约束：
 *   - 同一 model_id 同时仅一条 active；active 切换在同一事务中关闭旧 active 再开启新 active；
 *   - 提升前置条件在事务外判定，避免长事务锁表；
 *   - 回滚不复用旧审批；影子对比只做数值自洽，不做业务审批。
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const {
  paging,
  formatNow,
  ensure,
  parseId,
  toJsonOrNull,
  normalizeKeyword,
  formatDateTime,
} = require('../../ops/common/utils');
const { getAlgoConfig } = require('../config');
const { RELEASE_CHANNELS, SHADOW_STATUS } = require('../constants');
const releaseEngine = require('../engines/release');
const { raiseRiskTicket } = require('../engines/risk-ticket');
const { withIdempotency } = require('./idempotency');
const { loadAssetRow } = require('./assets');
const { parseIncludeDemo } = require('./overview');

const RELEASE_NO_PATTERN = /^[A-Za-z0-9_.-]{4,64}$/;
const REASON_MAX = 512;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function buildReleaseNo() {
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `RL-${stamp}-${suffix}`;
}

function demoClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) <> 'demo_' AND LEFT(${column}, 5) <> 'demo-'`;
}

const releaseMapper = (row) => ({
  id: row.id,
  releaseNo: row.release_no,
  modelId: row.model_id,
  algoCode: row.model_code,
  modelName: row.model_name,
  modelVersion: row.model_version,
  currentVersion: row.current_version,
  riskLevel: row.risk_level === null ? null : Number(row.risk_level),
  lifecycleStatus: row.lifecycle_status,
  sceneCode: row.scene_code,
  channel: row.channel,
  grayRuleId: row.gray_rule_id,
  grayRatio: row.ratio === null ? null : Number(row.ratio),
  grayMode: row.mode || null,
  approvalId: row.approval_id,
  approvalExpireAt: row.approval_expire_at,
  approvalConclusion: row.approval_conclusion,
  approvalNo: row.approval_no,
  previousReleaseId: row.previous_release_id,
  previousReleaseNo: row.previous_release_no,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  operatorName: row.operator_name,
  reason: row.reason,
  createTime: row.create_time,
  createBy: row.create_by,
});

const compareMapper = (row) => ({
  id: row.id,
  releaseId: row.release_id,
  windowStart: row.window_start,
  windowEnd: row.window_end,
  prodCount: Number(row.prod_count),
  shadowCount: Number(row.shadow_count),
  diffCount: Number(row.diff_count),
  diffRate: row.diff_rate === null ? null : Number(row.diff_rate),
  decisionImpact: Boolean(Number(row.decision_impact)),
  status: row.status,
  detail: parseJson(row.detail_json),
  reportedBy: row.reported_by,
  createTime: row.create_time,
});

/* -------------------------------------------------------
 * 发布流程公共 helper
 * ------------------------------------------------------ */

async function ensureApproval(approvalId, modelId, modelVersion) {
  if (!approvalId) {
    return { ok: false, reason: '需要审批但未提供 approvalId' };
  }
  const approvalRows = await query(
    `SELECT ap.*, gr.result AS gate_result, gr.model_version AS gate_model_version
       FROM algo_approval ap
       LEFT JOIN algo_gate_run gr ON gr.id = ap.gate_run_id AND gr.deleted = 0
      WHERE ap.id = ? AND ap.deleted = 0`,
    [approvalId],
  );
  const approval = approvalRows[0];
  if (!approval) return { ok: false, reason: '审批记录不存在' };
  if (approval.conclusion !== 'approved') {
    return { ok: false, reason: `审批结论非 approved（当前 ${approval.conclusion}）` };
  }
  const parsed = new Date(String(approval.expire_at).replace(' ', 'T'));
  if (!Number.isNaN(parsed.getTime()) && parsed.getTime() < Date.now()) {
    return { ok: false, reason: '审批已过期，请重跑门禁并重新提交审批' };
  }
  if (approval.model_id !== modelId) {
    return { ok: false, reason: `审批不属于该模型（${approval.model_id} vs ${modelId}）` };
  }
  if (approval.model_version !== modelVersion) {
    return {
      ok: false,
      reason: `审批版本 ${approval.model_version} 与发布版本 ${modelVersion} 不一致`,
    };
  }
  if (approval.gate_result !== 'pass') {
    return { ok: false, reason: `审批绑定的门禁结果未通过（${approval.gate_result}）` };
  }
  return { ok: true, approval };
}

async function resolveGrayRule(sceneCode, datacenterCode = '*') {
  const rows = await query(
    `SELECT * FROM ops_gray_rule
      WHERE deleted = 0 AND scene_code = ? AND datacenter_code = ?
      ORDER BY (status = 'enabled') DESC, id DESC LIMIT 1`,
    [sceneCode, datacenterCode],
  );
  return rows[0] || null;
}

/** 同一 model_id 当前的 active 发布（用于 active 切换与唯一 active 判定） */
async function currentActiveRelease(modelId) {
  const rows = await query(
    `SELECT * FROM algo_release WHERE deleted = 0 AND model_id = ? AND channel = 'active' AND ended_at IS NULL
      ORDER BY id DESC LIMIT 1`,
    [modelId],
  );
  return rows[0] || null;
}

function buildCatalogRow(asset, approval) {
  return {
    algoCode: asset.algo_code,
    modelName: asset.model_name,
    modelId: asset.model_id,
    modelVersion: asset.model_version,
    sceneCode: asset.scene_code,
    riskLevel: Number(asset.risk_level),
    execMode: asset.exec_mode,
    kind: asset.kind,
    envBaseline: asset.env_baseline,
    runtimeType: asset.runtime_type,
    entrypoint: asset.entrypoint,
    approvalNo: approval?.approval_no || null,
    approvalExpireAt: approval?.expire_at || null,
    packageNo: asset.package_no || null,
    callUrl: `/api/algo/v1/runtime/${asset.algo_code}/predict`,
  };
}

/* -------------------------------------------------------
 * 发布接口
 * ------------------------------------------------------ */

function createReleasesRouter() {
  const router = express.Router();
  const config = getAlgoConfig();
  const catalogCache = new Map();

  router.get(
    '/releases',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['r.deleted = 0'];
      const params = [];
      if (req.query.algoCode) {
        where.push('m.model_code = ?');
        params.push(String(req.query.algoCode));
      }
      if (req.query.channel) {
        ensure(RELEASE_CHANNELS.includes(req.query.channel), 'channel 非法');
        where.push('r.channel = ?');
        params.push(req.query.channel);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(r.release_no LIKE ? OR m.model_code LIKE ? OR m.model_name LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ') + demoClause('m.model_code', includeDemo);
      const select = `SELECT r.*, m.model_code, m.model_name, m.version AS current_version,
                      m.scene_code,
                      a.risk_level, a.lifecycle_status,
                      g.ratio, g.mode,
                      ap.approval_no, ap.expire_at AS approval_expire_at, ap.conclusion AS approval_conclusion,
                      prev.release_no AS previous_release_no
                 FROM algo_release r
                 JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
                 LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
                 LEFT JOIN ops_gray_rule g ON g.id = r.gray_rule_id AND g.deleted = 0
                 LEFT JOIN algo_approval ap ON ap.id = r.approval_id AND ap.deleted = 0
                 LEFT JOIN algo_release prev ON prev.id = r.previous_release_id AND prev.deleted = 0`;
      const [countRows, rows] = await Promise.all([
        query(
          `SELECT COUNT(*) AS total FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
            WHERE ${clause}`,
          params,
        ),
        query(
          `${select} WHERE ${clause}
            ORDER BY r.started_at DESC, r.id DESC LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);
      success(
        res,
        {
          list: rows.map(releaseMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/releases/:id',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        `SELECT r.*, m.model_code, m.model_name, m.version AS current_version,
                m.scene_code,
                a.risk_level, a.lifecycle_status,
                g.ratio, g.mode,
                ap.approval_no, ap.expire_at AS approval_expire_at, ap.conclusion AS approval_conclusion,
                prev.release_no AS previous_release_no
           FROM algo_release r
           JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
           LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
           LEFT JOIN ops_gray_rule g ON g.id = r.gray_rule_id AND g.deleted = 0
           LEFT JOIN algo_approval ap ON ap.id = r.approval_id AND ap.deleted = 0
           LEFT JOIN algo_release prev ON prev.id = r.previous_release_id AND prev.deleted = 0
          WHERE r.id = ? AND r.deleted = 0`,
        [id],
      );
      ensure(rows[0], '发布记录不存在');
      const release = releaseMapper(rows[0]);
      const compares = await query(
        `SELECT * FROM algo_shadow_compare WHERE release_id = ? AND deleted = 0
          ORDER BY window_start DESC, id DESC LIMIT 100`,
        [id],
      );
      success(res, { ...release, shadowCompares: compares.map(compareMapper) }, req);
    }),
  );

  router.post(
    '/releases',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const algoCode = String(body.algoCode || '').trim();
      ensure(Boolean(algoCode), 'algoCode 必填');
      const channel = String(body.channel || 'shadow');
      ensure(releaseEngine.isValidChannel(channel), `channel 必须为 ${RELEASE_CHANNELS.join('/')}`);
      ensure(channel === 'shadow', '新增发布只能从 shadow 开始，canary/active 必须通过提升通道');

      const { data, replayed } = await withIdempotency(req, 'release', async () => {
        const asset = await loadAssetRow(algoCode);
        ensure(
          asset.lifecycle_status === 'approved' || asset.lifecycle_status === 'published',
          `算法当前生命周期 ${asset.lifecycle_status}，仅 approved / published 可发起发布`,
        );

        const grayRule = await resolveGrayRule(asset.scene_code);
        ensure(grayRule, `场景 ${asset.scene_code} 无灰度规则，请先在运维平台配置`);

        const active = await currentActiveRelease(asset.model_id);
        if (active) {
          // 已有 active 允许，但只能提升/回滚 active 自身（此处新建 shadow）
        }

        const now = formatNow();
        const result = await query(
          `INSERT INTO algo_release
             (release_no, model_id, model_version, package_no, channel, gray_rule_id,
              approval_id, previous_release_id, started_at, ended_at, operator_name,
              reason, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, NULL, ?, ?, NULL, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, 0)`,
          [
            buildReleaseNo(),
            asset.model_id,
            asset.version,
            channel,
            grayRule.id,
            null,
            now,
            req.ctx.operator,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        const detailRows = await query(
          `SELECT r.*, m.model_code, m.model_name, m.version AS current_version,
                  m.scene_code, a.risk_level, a.lifecycle_status, g.ratio, g.mode
             FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
             LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
             LEFT JOIN ops_gray_rule g ON g.id = r.gray_rule_id AND g.deleted = 0
            WHERE r.id = ?`,
          [result.insertId],
        );
        return releaseMapper(detailRows[0]);
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  router.post(
    '/releases/:id/promote',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const body = req.body || {};
      const targetChannel = String(body.channel || '');
      ensure(releaseEngine.isValidChannel(targetChannel), `channel 必须为 ${RELEASE_CHANNELS.join('/')}`);

      const { data, replayed } = await withIdempotency(req, `release-promote:${id}`, async () => {
        const rows = await query(
          `SELECT r.*, m.id AS mid, m.model_code, m.version AS current_version, m.scene_code,
                  a.risk_level, a.lifecycle_status, a.exec_mode
             FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
             LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
            WHERE r.id = ? AND r.deleted = 0`,
          [id],
        );
        ensure(rows[0], '发布记录不存在');
        const release = rows[0];
        ensure(release.ended_at === null, '该发布已结束，无法再提升');

        // 目标通道前置校验
        let approvalInfo = null;
        let currentShadowStatus = null;
        let latestCompare = null;
        if (releaseEngine.requiresApproval(targetChannel)) {
          const approvalId = body.approvalId || release.approval_id;
          const check = await ensureApproval(approvalId, release.model_id, release.model_version);
          if (!check.ok) {
            if (Number(release.risk_level) === 1) {
              await raiseRiskTicket({
                algoCode: release.model_code,
                modelVersion: release.model_version,
                riskLevel: Number(release.risk_level),
                category: 'unauthorized',
                reason: check.reason,
                operator: req.ctx.operator,
              });
            }
            throw new OpsError('OPS-4092', check.reason, 409);
          }
          approvalInfo = check.approval;
        }

        if (targetChannel === 'active') {
          // 一级风险归因
          if (Number(release.risk_level) === 1) {
            const explainRows = await query(
              `SELECT id FROM algo_explain
                WHERE model_id = ? AND model_version = ? AND deleted = 0
                ORDER BY explain_time DESC, id DESC LIMIT 1`,
              [release.model_id, release.model_version],
            );
            if (!explainRows[0]) {
              await raiseRiskTicket({
                algoCode: release.model_code,
                modelVersion: release.model_version,
                riskLevel: 1,
                category: 'explain',
                reason: '一级风险算法缺少可解释归因',
                operator: req.ctx.operator,
              });
              throw new OpsError('OPS-4092', '一级风险算法提升为全量前必须提交可解释归因留存', 409);
            }
          }
          // shadow drift 判定
          const compareRows = await query(
            `SELECT * FROM algo_shadow_compare
              WHERE release_id = ? AND deleted = 0
              ORDER BY window_start DESC, id DESC LIMIT 1`,
            [id],
          );
          latestCompare = compareRows[0];
          currentShadowStatus = latestCompare?.status || 'insufficient';
          if (latestCompare?.decision_impact || currentShadowStatus === 'drift') {
            if (Number(release.risk_level) === 1) {
              await raiseRiskTicket({
                algoCode: release.model_code,
                modelVersion: release.model_version,
                riskLevel: 1,
                category: 'drift',
                reason: '影子对比出现 drift 或 decision_impact=true',
                operator: req.ctx.operator,
              });
            }
            throw new OpsError('OPS-4093', '影子对比出现 drift 或 decision_impact=true，禁止提升为全量', 409);
          }
        }

        if (!releaseEngine.isChannelFlowValid(release.channel, targetChannel)) {
          throw new OpsError('OPS-4091', `不允许的通道流转：${release.channel} → ${targetChannel}`, 409);
        }

        // active 唯一切换（事务内）
        const now = formatNow();
        const nextApprovalId = approvalInfo ? approvalInfo.id : release.approval_id;
        let nextReleaseId = null;
        await withTransaction(async (conn) => {
          if (targetChannel === 'active') {
            const [activeRows] = await conn.execute(
              `SELECT id FROM algo_release
                WHERE model_id = ? AND channel = 'active' AND deleted = 0 AND ended_at IS NULL
                FOR UPDATE`,
              [release.model_id],
            );
            for (const active of activeRows) {
              await conn.execute(
                `UPDATE algo_release SET ended_at = ?, update_time = ?, update_by = ?
                  WHERE id = ?`,
                [now, now, req.ctx.operator, active.id],
              );
            }
          }

          if (release.channel === 'shadow' && targetChannel !== 'active') {
            // shadow → canary：开启新 canary，shadow 关闭
            await conn.execute(
              `UPDATE algo_release SET ended_at = ?, update_time = ?, update_by = ?
                WHERE id = ?`,
              [now, now, req.ctx.operator, id],
            );
            const [inserted] = await conn.execute(
              `INSERT INTO algo_release
                 (release_no, model_id, model_version, package_no, channel, gray_rule_id,
                  approval_id, previous_release_id, started_at, ended_at, operator_name,
                  reason, create_time, update_time, create_by, update_by, deleted)
               VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0)`,
              [
                buildReleaseNo(),
                release.model_id,
                release.model_version,
                targetChannel,
                release.gray_rule_id,
                nextApprovalId,
                id,
                now,
                req.ctx.operator,
                null,
                now,
                now,
                req.ctx.operator,
                req.ctx.operator,
              ],
            );
            nextReleaseId = inserted.insertId;
          } else {
            // canary → active：就地切换；shadow → active 允许直接切
            await conn.execute(
              `UPDATE algo_release
                  SET channel = ?, approval_id = ?, update_time = ?, update_by = ?
                WHERE id = ?`,
              [targetChannel, nextApprovalId, now, req.ctx.operator, id],
            );
            nextReleaseId = id;
          }

          // 算法生命周期：active → published（若尚未）
          if (targetChannel === 'active') {
            const [assetRows] = await conn.execute(
              `SELECT id, lifecycle_status FROM algo_asset WHERE model_id = ? AND deleted = 0 FOR UPDATE`,
              [release.model_id],
            );
            const asset = assetRows[0];
            if (asset && asset.lifecycle_status !== 'published') {
              await conn.execute(
                `UPDATE algo_asset SET lifecycle_status = 'published', update_time = ?, update_by = ?
                  WHERE id = ?`,
                [now, req.ctx.operator, asset.id],
              );
            }
          }
        });

        const detailRows = await query(
          `SELECT r.*, m.model_code, m.model_name, m.version AS current_version,
                  m.scene_code,
                  a.risk_level, a.lifecycle_status,
                  g.ratio, g.mode,
                  ap.approval_no, ap.expire_at AS approval_expire_at, ap.conclusion AS approval_conclusion
             FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
             LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
             LEFT JOIN ops_gray_rule g ON g.id = r.gray_rule_id AND g.deleted = 0
             LEFT JOIN algo_approval ap ON ap.id = r.approval_id AND ap.deleted = 0
            WHERE r.id = ?`,
          [nextReleaseId],
        );
        return {
          ...releaseMapper(detailRows[0]),
          previousChannel: release.channel,
          shadowStatus: currentShadowStatus,
        };
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  router.post(
    '/releases/:id/rollback',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const body = req.body || {};
      const reason = String(body.reason || '').trim();
      ensure(reason.length > 0 && reason.length <= REASON_MAX, 'reason 必填且不超过 512 字符');

      const { data, replayed } = await withIdempotency(req, `release-rollback:${id}`, async () => {
        const rows = await query(
          `SELECT r.*, m.model_code
             FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
            WHERE r.id = ? AND r.deleted = 0`,
          [id],
        );
        ensure(rows[0], '发布记录不存在');
        const release = rows[0];
        ensure(
          ['shadow', 'canary', 'active'].includes(release.channel),
          `当前通道 ${release.channel} 不是运行中通道`,
        );
        ensure(release.ended_at === null, '该发布已结束');

        const now = formatNow();
        await withTransaction(async (conn) => {
          await conn.execute(
            `UPDATE algo_release SET channel = 'rolled_back', ended_at = ?, reason = ?,
                     update_time = ?, update_by = ?
               WHERE id = ?`,
            [now, reason, now, req.ctx.operator, id],
          );
          // 若该发布是当前 active，自动将算法生命周期从 published 退回到 approved
          if (release.channel === 'active') {
            const [assetRows] = await conn.execute(
              `SELECT id, lifecycle_status FROM algo_asset WHERE model_id = ? AND deleted = 0 FOR UPDATE`,
              [release.model_id],
            );
            const asset = assetRows[0];
            if (asset && asset.lifecycle_status === 'published') {
              await conn.execute(
                `UPDATE algo_asset SET lifecycle_status = 'approved', update_time = ?, update_by = ?
                  WHERE id = ?`,
                [now, req.ctx.operator, asset.id],
              );
            }
          }
        });

        const updated = await query('SELECT * FROM algo_release WHERE id = ?', [id]);
        return { id, channel: 'rolled_back', previousChannel: release.channel, ...updated[0] };
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  /* ------------------------------ 影子对比 ------------------------------ */

  router.get(
    '/releases/:id/shadow',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const exists = await query('SELECT 1 FROM algo_release WHERE id = ? AND deleted = 0 LIMIT 1', [id]);
      ensure(exists[0], '发布记录不存在');
      const rows = await query(
        `SELECT * FROM algo_shadow_compare WHERE release_id = ? AND deleted = 0
          ORDER BY window_start DESC, id DESC`,
        [id],
      );
      success(res, { list: rows.map(compareMapper), total: rows.length }, req);
    }),
  );

  router.post(
    '/shadow/compare',
    requireOpsPerm('algo:execute'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const releaseId = parseId(body.releaseId);
      const windowStart = String(body.windowStart || '').trim();
      const windowEnd = String(body.windowEnd || '').trim();
      const prodCount = Number(body.prodCount);
      const shadowCount = Number(body.shadowCount);
      const diffCount = Number(body.diffCount);
      const decisionImpact = Boolean(body.decisionImpact);
      const minMinutes = config.release.shadowMinWindowMin;

      const { data, replayed } = await withIdempotency(req, `shadow-compare:${releaseId}:${windowStart}:${windowEnd}`, async () => {
        const releaseRows = await query(
          `SELECT r.*, m.model_code, a.lifecycle_status
             FROM algo_release r
             JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
             LEFT JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
            WHERE r.id = ? AND r.deleted = 0`,
          [releaseId],
        );
        ensure(releaseRows[0], '发布记录不存在');
        const release = releaseRows[0];
        ensure(
          ['shadow', 'canary', 'active'].includes(release.channel) && release.ended_at === null,
          `发布当前为 ${release.channel}（ended_at=${release.ended_at}），无法上报影子对比`,
        );

        const windowOk = releaseEngine.validateShadowWindow(windowStart, windowEnd, minMinutes);
        if (!windowOk.ok) throw new OpsError('OPS-4001', windowOk.error, 400);
        const countsOk = releaseEngine.validateShadowCounts({ prodCount, shadowCount, diffCount, diffRate: body.diffRate });
        if (!countsOk.ok) throw new OpsError('OPS-4001', countsOk.error, 400);

        const diffRate = countsOk.autoRate ?? body.diffRate ?? null;
        const status = releaseEngine.classifyShadowStatus(
          { prodCount, shadowCount, diffRate, decisionImpact },
          config.release.shadowDriftRate,
        );
        const now = formatNow();

        const inserted = await query(
          `INSERT INTO algo_shadow_compare
             (release_id, window_start, window_end, prod_count, shadow_count, diff_count, diff_rate,
              decision_impact, status, detail_json, reported_by,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON DUPLICATE KEY UPDATE
             prod_count = VALUES(prod_count),
             shadow_count = VALUES(shadow_count),
             diff_count = VALUES(diff_count),
             diff_rate = VALUES(diff_rate),
             decision_impact = VALUES(decision_impact),
             status = VALUES(status),
             detail_json = VALUES(detail_json),
             update_time = VALUES(update_time),
             update_by = VALUES(update_by)`,
          [
            releaseId,
            windowStart,
            windowEnd,
            prodCount,
            shadowCount,
            diffCount,
            diffRate,
            decisionImpact ? 1 : 0,
            status,
            toJsonOrNull(body.detail),
            req.ctx.operator,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );

        return {
          id: typeof inserted.insertId === 'number' ? inserted.insertId : inserted.insert_id ?? null,
          releaseId,
          windowStart,
          windowEnd,
          prodCount,
          shadowCount,
          diffCount,
          diffRate,
          decisionImpact,
          status,
        };
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  /* ------------------------------ 能力目录 ------------------------------ */

  router.get(
    '/catalog',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const cached = catalogCache.get(includeDemo ? 'demo' : 'default');
      const now = Date.now();
      if (cached && cached.expiresAt > now) {
        success(res, { list: cached.list, cached: true }, req);
        return;
      }

      const rows = await query(
        `SELECT a.*, m.model_code, m.model_name, m.version AS model_version, m.scene_code,
                ap.approval_no, ap.expire_at, ap.conclusion AS approval_conclusion,
                MAX(CASE WHEN g.channel = 'active' THEN g.channel END) AS active_channel
           FROM algo_asset a
           JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
           LEFT JOIN algo_approval ap ON ap.model_id = a.model_id AND ap.model_version = m.version AND ap.deleted = 0
             AND ap.conclusion = 'approved'
           LEFT JOIN algo_release g ON g.model_id = a.model_id AND g.deleted = 0 AND g.channel = 'active' AND g.ended_at IS NULL
          WHERE a.deleted = 0 AND a.lifecycle_status = 'published'
            ${demoClause('m.model_code', includeDemo)}
            AND ap.approval_no IS NOT NULL AND ap.expire_at >= NOW()
          GROUP BY a.id, m.model_code, m.model_name, m.version, m.scene_code,
                   ap.approval_no, ap.expire_at, ap.conclusion
          ORDER BY a.risk_level ASC, a.update_time DESC
          LIMIT ${config.catalog.maxIds}`,
      );

      const list = rows.map((row) => ({
        algoCode: row.model_code,
        modelName: row.model_name,
        modelId: row.model_id,
        modelVersion: row.model_version,
        sceneCode: row.scene_code,
        riskLevel: Number(row.risk_level),
        execMode: row.exec_mode,
        kind: row.kind,
        envBaseline: row.env_baseline,
        runtimeType: row.runtime_type,
        approvalNo: row.approval_no,
        approvalExpireAt: row.expire_at,
        callUrl: `/api/algo/v1/runtime/${row.model_code}/predict`,
      }));

      catalogCache.set(includeDemo ? 'demo' : 'default', {
        list,
        expiresAt: now + config.catalog.cacheSec * 1000,
      });

      success(res, { list, cached: false, total: list.length }, req);
    }),
  );

  return router;
}

module.exports = { createReleasesRouter, releaseMapper };
