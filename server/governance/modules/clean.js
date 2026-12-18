/**
 * S5 数据清洗模块
 *
 * 由 index.js 挂 /clean-jobs 前缀，内部路由均为相对路径：
 *   GET/POST/PUT/DELETE           任务 CRUD
 *   GET/POST/PUT/DELETE /:id/rules 任务内清洗规则
 *   POST /:id/run                 执行清洗（execute 权限）
 *   POST /:id/dry-run             试运行（只读）
 *   GET /constants/rules          规则类型字典
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const { runCleanJob, validateRule, countChangedFields, RULE_TYPES } = require('../engines/cleaner');
const { normalizeEntityCode } = require('../engines/assets');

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
  return {
    id: row.id,
    jobCode: row.job_code,
    jobName: row.job_name,
    entityCode: row.entity_code,
    status: row.status,
    intervalMin: row.interval_min,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    lastStatus: row.last_status,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function ruleMapper(row) {
  return {
    id: row.id,
    jobId: row.job_id,
    ruleType: row.rule_type,
    targetField: row.target_field,
    paramsJson: row.params_json
      ? typeof row.params_json === 'string'
        ? JSON.parse(row.params_json)
        : row.params_json
      : null,
    sortNo: row.sort_no,
    status: row.status,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function resultMapper(row) {
  let changes = [];
  if (row.changes_json) {
    try {
      const parsed = typeof row.changes_json === 'string' ? JSON.parse(row.changes_json) : row.changes_json;
      changes = Array.isArray(parsed) ? parsed : [];
    } catch {
      changes = [];
    }
  }
  const total = Number(row.total_count || 0);
  const changed = Number(row.changed_count || 0);
  return {
    id: row.id,
    resultId: row.id,
    jobId: row.job_id,
    batchId: row.batch_id,
    entityCode: row.entity_code,
    total,
    matchedCount: total,
    changed,
    changeCount: countChangedFields(changes),
    changes,
    message: '完成',
    costMs: Number(row.cost_ms || 0),
    dryRun: false,
    status: 'success',
    operator: row.operator,
    startTime: row.start_time,
    endTime: row.end_time,
    createTime: row.create_time,
  };
}

function canonicalEntityCode(value) {
  try {
    return normalizeEntityCode(value);
  } catch (error) {
    ensure(false, error.message);
    return null;
  }
}

function snakeify(body) {
  if (!body || typeof body !== 'object') return body;
  const map = {
    jobCode: 'job_code',
    jobName: 'job_name',
    entityCode: 'entity_code',
    intervalMin: 'interval_min',
    ruleType: 'rule_type',
    targetField: 'target_field',
    paramsJson: 'params_json',
    sortNo: 'sort_no',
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

function createCleanRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');
  const execute = requirePerm('governance:execute');

  // 规则类型选项（必须在 /:id 之前，否则 constants 会被当成 id）
  router.get(
    '/constants/rules',
    asyncHandler(async (req, res) => {
      success(
        res,
        {
          ruleTypes: RULE_TYPES,
          ruleExamples: {
            trim: { description: '去除首尾空格', params: {} },
            upper: { description: '转为大写', params: {} },
            lower: { description: '转为小写', params: {} },
            ip_normalize: { description: 'IP 去前导零', params: {} },
            default_value: { description: '空值补默认', params: { value: '未知' } },
            regex_replace: {
              description: '正则替换',
              params: { pattern: '\\s+', replacement: '_', flags: 'g' },
            },
            enum_map: {
              description: '字典映射',
              params: { mapping: { active: '在用', inactive: '停用' } },
            },
          },
        },
        req,
      );
    }),
  );

  // ==================== 清洗任务 ====================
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
      const countRows = await query(`SELECT COUNT(*) AS total FROM dg_clean_job WHERE ${clause}`, params);
      const rows = await query(
        `SELECT * FROM dg_clean_job WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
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
      const row = await findOne('dg_clean_job', Number(req.params.id));
      ensure(row, '清洗任务不存在', 404);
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

      const status = [0, 1].includes(body.status) ? body.status : 0;
      const intervalMin = Number(body.interval_min || 0) || 0;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_clean_job
             (job_code, job_name, entity_code, status, interval_min,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [body.job_code, body.job_name, body.entity_code, status, intervalMin, now, now, req.ctx.operator, req.ctx.operator],
        );
        await recordChange(conn, {
          bizType: 'clean_job',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, status, intervalMin },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, jobMapper(await findOne('dg_clean_job', id)), req);
    }),
  );

  router.put(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_clean_job', id);
      ensure(current, '清洗任务不存在');

      const body = snakeify(req.body || {});
      if (body.job_code !== undefined) ensure(CODE_RE.test(String(body.job_code)), 'jobCode 非法');
      if (body.job_name !== undefined) ensure(String(body.job_name).length <= 64, 'jobName 非法');
      if (body.entity_code !== undefined) {
        ensure(CODE_RE.test(String(body.entity_code)), 'entityCode 非法');
        body.entity_code = canonicalEntityCode(body.entity_code);
      }
      if (body.interval_min !== undefined) body.interval_min = Number(body.interval_min || 0);

      const mapping = {
        job_code: 'job_code',
        job_name: 'job_name',
        entity_code: 'entity_code',
        status: 'status',
        interval_min: 'interval_min',
      };
      const now = formatNow();
      await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(`UPDATE dg_clean_job SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        }
        await recordChange(conn, {
          bizType: 'clean_job',
          bizId: id,
          changeType: 'update',
          before: jobMapper(current),
          after: jobMapper(await findOne('dg_clean_job', id)),
          operator: req.ctx.operator,
        });
      });

      success(res, jobMapper(await findOne('dg_clean_job', id)), req);
    }),
  );

  router.delete(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_clean_job', id);
      ensure(current, '清洗任务不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_clean_job SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, id],
        );
        await conn.execute(
          'UPDATE dg_clean_rule SET deleted = 1, update_time = ?, update_by = ? WHERE job_id = ?',
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'clean_job',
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

  // ==================== 清洗规则 ====================
  router.get(
    '/:id/rules',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const jobId = Number(req.params.id);
      const job = await findOne('dg_clean_job', jobId);
      ensure(job, '清洗任务不存在');
      const rows = await query(
        'SELECT * FROM dg_clean_rule WHERE job_id = ? AND deleted = 0 ORDER BY sort_no ASC, id ASC',
        [jobId],
      );
      success(res, rows.map(ruleMapper), req);
    }),
  );

  router.post(
    '/:id/rules',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const jobId = Number(req.params.id);
      const job = await findOne('dg_clean_job', jobId);
      ensure(job, '清洗任务不存在');

      const body = snakeify(req.body || {});
      const issues = validateRule(body, job.entity_code);
      ensure(issues.length === 0, '规则校验未通过', { issues });

      const paramsJson = body.params_json ? JSON.stringify(body.params_json) : null;
      const sortNo = Number(body.sort_no || 0) || 0;
      const status = [0, 1].includes(body.status) ? body.status : 1;
      const now = formatNow();

      const ruleId = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_clean_rule
             (job_id, rule_type, target_field, params_json, sort_no, status,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            jobId,
            body.rule_type,
            body.target_field,
            paramsJson,
            sortNo,
            status,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'clean_rule',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: {
            jobId,
            ruleType: body.rule_type,
            targetField: body.target_field,
            paramsJson: body.params_json,
            sortNo,
            status,
          },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, ruleMapper(await findOne('dg_clean_rule', ruleId)), req);
    }),
  );

  router.put(
    '/:jobId/rules/:ruleId',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.jobId)), 'jobId 非法');
      ensure(/^\d+$/.test(String(req.params.ruleId)), 'ruleId 非法');
      const jobId = Number(req.params.jobId);
      const ruleId = Number(req.params.ruleId);
      const current = await findOne('dg_clean_rule', ruleId);
      ensure(current && current.job_id === jobId, '清洗规则不存在');
      const job = await findOne('dg_clean_job', jobId);
      ensure(job, '清洗任务不存在');

      const body = snakeify(req.body || {});
      const currentParams =
        typeof current.params_json === 'string' ? JSON.parse(current.params_json) : current.params_json;
      const merged = {
        rule_type: body.rule_type ?? current.rule_type,
        target_field: body.target_field ?? current.target_field,
        params_json: body.params_json ?? currentParams,
      };
      const issues = validateRule(merged, job.entity_code);
      ensure(issues.length === 0, '规则校验未通过', { issues });

      if (body.params_json !== undefined) {
        body.params_json = body.params_json ? JSON.stringify(body.params_json) : null;
      }
      const mapping = {
        rule_type: 'rule_type',
        target_field: 'target_field',
        params_json: 'params_json',
        sort_no: 'sort_no',
        status: 'status',
      };
      const now = formatNow();
      await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(`UPDATE dg_clean_rule SET ${sets.join(', ')} WHERE id = ?`, [...params, ruleId]);
        }
        await recordChange(conn, {
          bizType: 'clean_rule',
          bizId: ruleId,
          changeType: 'update',
          before: ruleMapper(current),
          after: ruleMapper(await findOne('dg_clean_rule', ruleId)),
          operator: req.ctx.operator,
        });
      });

      success(res, ruleMapper(await findOne('dg_clean_rule', ruleId)), req);
    }),
  );

  router.delete(
    '/:jobId/rules/:ruleId',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.jobId)), 'jobId 非法');
      ensure(/^\d+$/.test(String(req.params.ruleId)), 'ruleId 非法');
      const jobId = Number(req.params.jobId);
      const ruleId = Number(req.params.ruleId);
      const current = await findOne('dg_clean_rule', ruleId);
      ensure(current && current.job_id === jobId, '清洗规则不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_clean_rule SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, ruleId],
        );
        await recordChange(conn, {
          bizType: 'clean_rule',
          bizId: ruleId,
          changeType: 'delete',
          before: ruleMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id: ruleId }, req);
    }),
  );

  // ==================== 执行 ====================
  router.post(
    '/:id/run',
    execute,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const job = await findOne('dg_clean_job', id);
      ensure(job, '清洗任务不存在');

      const result = await runCleanJob(id, { dryRun: false, operator: req.ctx.operator });
      success(res, result, req);
    }),
  );

  router.post(
    '/:id/dry-run',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const job = await findOne('dg_clean_job', id);
      ensure(job, '清洗任务不存在');

      const result = await runCleanJob(id, { dryRun: true });
      success(res, result, req);
    }),
  );

  return router;
}

function createCleanResultRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['1 = 1'];
      const params = [];
      if (req.query.jobId !== undefined && req.query.jobId !== '') {
        ensure(/^\d+$/.test(String(req.query.jobId)), 'jobId 非法');
        where.push('r.job_id = ?');
        params.push(Number(req.query.jobId));
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_clean_result r WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT r.*, j.job_code, j.job_name
           FROM dg_clean_result r
           LEFT JOIN dg_clean_job j ON j.id = r.job_id
          WHERE ${clause}
          ORDER BY r.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            ...resultMapper(row),
            jobCode: row.job_code,
            jobName: row.job_name,
          })),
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
      const rows = await query(
        `SELECT r.*, j.job_code, j.job_name
           FROM dg_clean_result r
           LEFT JOIN dg_clean_job j ON j.id = r.job_id
          WHERE r.id = ?`,
        [Number(req.params.id)],
      );
      if (rows.length === 0) throw new AppError('DG-4004', '清洗结果不存在', 404);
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
  createCleanRouter,
  createCleanResultRouter,
  jobMapper,
  ruleMapper,
  resultMapper,
};
