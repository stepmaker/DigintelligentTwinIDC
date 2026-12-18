/**
 * S5 数据质量模块
 *
 * 由 index.js 挂 /quality-jobs 前缀，内部路由均为相对路径：
 *   GET/POST/PUT/DELETE        任务 CRUD
 *   POST /:id/run              执行质量任务（execute）
 *
 * 另外挂 /quality-results 前缀：
 *   GET /                      结果分页查询
 *   GET /:id                   单条结果
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const { runQualityJob } = require('../engines/quality');
const {
  normalizeEntityCode,
  isRuleCompatibleWithEntity,
} = require('../engines/assets');

const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;

function ensure(condition, message, details) {
  if (!condition) throw new AppError('DG-4001', message, 400, details);
}

function formatNow() {
  const now = new Date();
  const pad = (v) => String(v).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

async function findOne(table, id) {
  const rows = await query(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, [id]);
  return rows[0] || null;
}

function jobMapper(row) {
  let ruleIds = row.rule_ids;
  if (typeof ruleIds === 'string') {
    try {
      ruleIds = JSON.parse(ruleIds);
    } catch {
      ruleIds = [];
    }
  }
  return {
    id: row.id,
    jobCode: row.job_code,
    jobName: row.job_name,
    entityCode: row.entity_code,
    ruleIds: Array.isArray(ruleIds) ? ruleIds : [],
    status: row.status,
    intervalMin: row.interval_min,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastScore: row.last_score === null || row.last_score === undefined ? null : Number(row.last_score),
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function resultMapper(row) {
  let issues = [];
  if (row.issues_json) {
    try {
      issues = typeof row.issues_json === 'string' ? JSON.parse(row.issues_json) : row.issues_json;
    } catch {
      issues = [];
    }
  }
  let ruleResults = [];
  if (row.rule_results_json) {
    try {
      const parsed = typeof row.rule_results_json === 'string'
        ? JSON.parse(row.rule_results_json)
        : row.rule_results_json;
      ruleResults = Array.isArray(parsed) ? parsed : [];
    } catch {
      ruleResults = [];
    }
  }
  return {
    id: row.id,
    jobId: row.job_id,
    batchId: row.batch_id,
    entityCode: row.entity_code,
    totalCount: row.total_count,
    passCount: row.pass_count,
    failCount: row.fail_count,
    score: Number(row.score),
    issueCount: Array.isArray(issues) ? issues.length : 0,
    issues: Array.isArray(issues) ? issues : [],
    ruleResults,
    startTime: row.start_time,
    endTime: row.end_time,
    createTime: row.create_time,
  };
}

function snakeify(body) {
  if (!body || typeof body !== 'object') return body;
  const map = {
    jobCode: 'job_code',
    jobName: 'job_name',
    entityCode: 'entity_code',
    ruleIds: 'rule_ids',
    intervalMin: 'interval_min',
  };
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    out[map[key] || key] = value;
  }
  return out;
}

function buildUpdateSets(body, mapping) {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(mapping)) {
    if (body[key] !== undefined) {
      sets.push(`${column} = ?`);
      params.push(body[key]);
    }
  }
  return { sets, params };
}

function canonicalEntityCode(value) {
  try {
    return normalizeEntityCode(value);
  } catch (error) {
    ensure(false, error.message);
    return null;
  }
}

async function validateRuleIds(ruleIds, entityCode) {
  if (!Array.isArray(ruleIds) || ruleIds.length === 0) return ['ruleIds 不能为空'];
  const placeholders = ruleIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT id, rule_code, target_entity FROM dg_business_rule
      WHERE id IN (${placeholders}) AND deleted = 0 AND status = 1`,
    ruleIds,
  );
  const existing = new Set(rows.map((row) => Number(row.id)));
  const missing = ruleIds.filter((id) => !existing.has(Number(id)));
  if (missing.length > 0) {
    return [`ruleIds 中存在无效或已停用的规则: ${missing.join(',')}`];
  }
  const incompatible = rows.filter(
    (rule) => !isRuleCompatibleWithEntity(rule.target_entity, entityCode),
  );
  if (incompatible.length > 0) {
    return [
      `规则与任务实体 ${entityCode} 不兼容: ${incompatible
        .map((rule) => `${rule.rule_code || rule.id}(${rule.target_entity})`)
        .join(',')}`,
    ];
  }
  return [];
}

function createQualityJobRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');
  const execute = requirePerm('governance:execute');

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.entityCode) {
        where.push('entity_code = ?');
        params.push(req.query.entityCode);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      if (req.query.keyword) {
        where.push('(job_code LIKE ? OR job_name LIKE ?)');
        const like = `%${req.query.keyword}%`;
        params.push(like, like);
      }
      const clause = where.join(' AND ');
      const countRows = await query(`SELECT COUNT(*) AS total FROM dg_quality_job WHERE ${clause}`, params);
      const rows = await query(
        `SELECT * FROM dg_quality_job WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(jobMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const row = await findOne('dg_quality_job', Number(req.params.id));
      ensure(row, '质量任务不存在', 404);
      success(res, jobMapper(row), req);
    }),
  );

  router.post(
    '/',
    write,
    asyncHandler(async (req, res) => {
      const body = snakeify(req.body || {});
      ensure(CODE_RE.test(String(body.job_code || '')), 'jobCode 需为小写字母开头的编码');
      ensure(body.job_name && String(body.job_name).length <= 64, 'jobName 非法');
      ensure(CODE_RE.test(String(body.entity_code || '')), 'entityCode 非法');
      body.entity_code = canonicalEntityCode(body.entity_code);
      const ruleIds = Array.isArray(body.rule_ids) ? body.rule_ids : [];
      const issues = await validateRuleIds(ruleIds, body.entity_code);
      ensure(issues.length === 0, issues[0], { issues });

      const status = [0, 1].includes(body.status) ? body.status : 0;
      const intervalMin = Number(body.interval_min || 0) || 0;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_quality_job
             (job_code, job_name, entity_code, rule_ids, status, interval_min,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.job_code,
            body.job_name,
            body.entity_code,
            JSON.stringify(ruleIds),
            status,
            intervalMin,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'quality_job',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, status, intervalMin, ruleIds },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, jobMapper(await findOne('dg_quality_job', id)), req);
    }),
  );

  router.put(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_quality_job', id);
      ensure(current, '质量任务不存在');

      const body = snakeify(req.body || {});
      if (body.job_code !== undefined) ensure(CODE_RE.test(String(body.job_code)), 'jobCode 非法');
      if (body.job_name !== undefined) ensure(String(body.job_name).length <= 64, 'jobName 非法');
      if (body.entity_code !== undefined) {
        ensure(CODE_RE.test(String(body.entity_code)), 'entityCode 非法');
        body.entity_code = canonicalEntityCode(body.entity_code);
      }
      if (body.rule_ids !== undefined || body.entity_code !== undefined) {
        const ruleIds = body.rule_ids !== undefined
          ? (Array.isArray(body.rule_ids) ? body.rule_ids : [])
          : jobMapper(current).ruleIds;
        const issues = await validateRuleIds(ruleIds, body.entity_code ?? current.entity_code);
        ensure(issues.length === 0, issues[0], { issues });
        if (body.rule_ids !== undefined) body.rule_ids = JSON.stringify(ruleIds);
      }
      if (body.interval_min !== undefined) body.interval_min = Number(body.interval_min || 0);

      const mapping = {
        job_code: 'job_code',
        job_name: 'job_name',
        entity_code: 'entity_code',
        rule_ids: 'rule_ids',
        status: 'status',
        interval_min: 'interval_min',
      };
      const now = formatNow();

      await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(`UPDATE dg_quality_job SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        }
        await recordChange(conn, {
          bizType: 'quality_job',
          bizId: id,
          changeType: 'update',
          before: jobMapper(current),
          after: jobMapper(await findOne('dg_quality_job', id)),
          operator: req.ctx.operator,
        });
      });

      success(res, jobMapper(await findOne('dg_quality_job', id)), req);
    }),
  );

  router.delete(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_quality_job', id);
      ensure(current, '质量任务不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_quality_job SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'quality_job',
          bizId: id,
          changeType: 'delete',
          before: jobMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id }, req);
    }),
  );

  router.post(
    '/:id/run',
    execute,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const job = await findOne('dg_quality_job', id);
      ensure(job, '质量任务不存在');

      const result = await runQualityJob(id);
      success(res, result, req);
    }),
  );

  return router;
}

function createQualityResultRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['1 = 1'];
      const params = [];
      if (req.query.jobId) {
        where.push('r.job_id = ?');
        params.push(Number(req.query.jobId));
      }
      if (req.query.entityCode) {
        where.push('r.entity_code = ?');
        params.push(req.query.entityCode);
      }
      if (req.query.startTime) {
        where.push('r.start_time >= ?');
        params.push(req.query.startTime);
      }
      if (req.query.endTime) {
        where.push('r.start_time <= ?');
        params.push(req.query.endTime);
      }
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_quality_result r WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT r.*, j.job_code, j.job_name
           FROM dg_quality_result r
           LEFT JOIN dg_quality_job j ON j.id = r.job_id
          WHERE ${clause}
          ORDER BY r.start_time DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );

      const list = rows.map((row) => ({
        ...resultMapper(row),
        jobCode: row.job_code,
        jobName: row.job_name,
      }));

      success(
        res,
        {
          list,
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const rows = await query(
        `SELECT r.*, j.job_code, j.job_name
           FROM dg_quality_result r
           LEFT JOIN dg_quality_job j ON j.id = r.job_id
          WHERE r.id = ?`,
        [id],
      );
      ensure(rows.length > 0, '质量结果不存在', 404);
      const row = rows[0];
      success(
        res,
        {
          ...resultMapper(row),
          jobCode: row.job_code,
          jobName: row.job_name,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createQualityJobRouter,
  createQualityResultRouter,
  jobMapper,
  resultMapper,
};
