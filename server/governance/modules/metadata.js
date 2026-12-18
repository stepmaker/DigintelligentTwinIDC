/**
 * S2 元数据管理
 *
 * 覆盖：数据源 CRUD/连通性测试、采集任务 CRUD/启停/手动执行、采集日志、
 *      元数据注册与字段详情、标签 CRUD 与绑定/批量打标。
 * 写操作在同一事务内写入 dg_change_record。
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const { testConnection } = require('../itop/client');
const {
  SUPPORTED_CLASSES,
  runCollectTask,
} = require('../engines/collector');

const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const ENV_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const SOURCE_TYPES = ['itop', 'local'];
const STATUS_ENUM = [0, 1];
// §8.8 数据分类分级：L1 公开 / L2 内部 / L3 敏感 / L4 核心
const DATA_LEVELS = ['L1', 'L2', 'L3', 'L4'];
function normalizeDataLevel(value, fallback = 'L2') {
  if (value === undefined || value === null || value === '') return fallback;
  const level = String(value).trim().toUpperCase();
  ensure(DATA_LEVELS.includes(level), `dataLevel 仅支持 ${DATA_LEVELS.join('/')}`);
  return level;
}
const TAG_ID_LIMIT = 500;
const TAG_COLORS = new Set([
  'red',
  'orange',
  'gold',
  'green',
  'blue',
  'purple',
  'volcano',
]);
const TAG_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function validateTagColor(value) {
  if (value === undefined || value === null || value === '') return null;
  const color = String(value).trim();
  ensure(color.length <= 16, 'color 长度不能超过 16');
  ensure(
    TAG_COLORS.has(color) || TAG_COLOR_RE.test(color),
    'color 仅支持预设色或十六进制色值',
  );
  return color;
}

function ensure(condition, message, details) {
  if (!condition) throw new AppError('DG-4001', message, 400, details);
}

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function addMinutes(minutes) {
  const date = new Date(Date.now() + minutes * 60 * 1000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function parseId(value) {
  ensure(/^\d+$/.test(String(value)), 'id 非法');
  return Number(value);
}

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

async function listRows(req, table, mapper, buildFilters) {
  const { page, pageSize, offset } = paging(req);
  const where = ['deleted = 0'];
  const params = [];
  if (buildFilters) buildFilters(where, params);
  const clause = where.join(' AND ');

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM ${table} WHERE ${clause}`,
    params,
  );
  const rows = await query(
    `SELECT * FROM ${table} WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset],
  );
  return {
    list: rows.map(mapper),
    total: Number(countRows[0]?.total || 0),
    page,
    pageSize,
  };
}

async function findOne(table, id) {
  const rows = await query(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, [
    id,
  ]);
  return rows[0] || null;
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

const sourceMapper = (row) => ({
  id: row.id,
  sourceCode: row.source_code,
  sourceName: row.source_name,
  sourceType: row.source_type,
  baseUrl: row.base_url,
  authUser: row.auth_user,
  authSecretEnv: row.auth_secret_env,
  status: row.status,
  lastTestTime: row.last_test_time,
  lastTestResult: row.last_test_result,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const taskMapper = (row) => ({
  id: row.id,
  taskCode: row.task_code,
  taskName: row.task_name,
  sourceId: row.source_id,
  sourceName: row.source_name || null,
  targetClasses: row.target_classes,
  collectMode: row.collect_mode,
  intervalMin: row.interval_min,
  status: row.status,
  lastRunAt: row.last_run_at,
  nextRunAt: row.next_run_at,
  lastStatus: row.last_status,
  lastError: row.last_error,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const logMapper = (row) => ({
  id: row.id,
  taskId: row.task_id,
  taskName: row.task_name || null,
  batchId: row.batch_id,
  triggerType: row.trigger_type,
  runStatus: row.run_status,
  totalCount: row.total_count,
  successCount: row.success_count,
  failedCount: row.failed_count,
  costMs: row.cost_ms,
  errorMessage: row.error_message,
  startTime: row.start_time,
  endTime: row.end_time,
});

const metadataMapper = (row) => ({
  id: row.id,
  sourceId: row.source_id,
  sourceName: row.source_name || null,
  sourceCode: row.source_code || null,
  entityCode: row.entity_code,
  entityName: row.entity_name,
  itopClass: row.itop_class,
  owner: row.owner,
  dataLevel: row.data_level || 'L2',
  qualityScore: row.quality_score === null ? null : Number(row.quality_score),
  columnCount: row.column_count === undefined ? undefined : Number(row.column_count),
  lastSyncTime: row.last_sync_time,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const columnMapper = (row) => ({
  id: row.id,
  metadataId: row.metadata_id,
  colCode: row.col_code,
  colName: row.col_name,
  dataType: row.data_type,
  dataLevel: row.data_level || 'L2',
  length: row.length,
  nullable: row.nullable,
  isUnique: row.is_unique,
  isPk: row.is_pk,
  remark: row.remark,
});

const tagMapper = (row) => ({
  id: row.id,
  tagCode: row.tag_code,
  tagName: row.tag_name,
  tagGroup: row.tag_group,
  color: row.color,
  usageCount: row.usage_count === undefined ? undefined : Number(row.usage_count),
  createTime: row.create_time,
  updateTime: row.update_time,
});

function normalizeClasses(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const classes = list.map((item) => String(item).trim()).filter(Boolean);
  ensure(classes.length > 0, 'targetClasses 不能为空');
  for (const item of classes) {
    ensure(SUPPORTED_CLASSES.includes(item), `不支持的 iTop 类: ${item}`);
  }
  return [...new Set(classes)].join(',');
}

async function attachTags(rows) {
  if (rows.length === 0) return rows;
  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => '?').join(',');
  const rels = await query(
    `SELECT tr.metadata_id, t.id, t.tag_code, t.tag_name, t.tag_group, t.color
       FROM dg_tag_rel tr
       JOIN dg_tag t ON t.id = tr.tag_id
      WHERE tr.metadata_id IN (${placeholders}) AND t.deleted = 0
      ORDER BY t.id`,
    ids,
  );
  const map = new Map();
  for (const rel of rels) {
    const list = map.get(rel.metadata_id) || [];
    list.push({
      id: rel.id,
      tagCode: rel.tag_code,
      tagName: rel.tag_name,
      tagGroup: rel.tag_group,
      color: rel.color,
    });
    map.set(rel.metadata_id, list);
  }
  return rows.map((row) => ({ ...row, tags: map.get(row.id) || [] }));
}

async function loadMetadataTags(metadataId) {
  const rows = await query(
    `SELECT t.id, t.tag_code, t.tag_name, t.tag_group, t.color
       FROM dg_tag_rel tr
       JOIN dg_tag t ON t.id = tr.tag_id
      WHERE tr.metadata_id = ? AND t.deleted = 0
      ORDER BY t.id`,
    [metadataId],
  );
  return rows.map((row) => ({
    id: row.id,
    tagCode: row.tag_code,
    tagName: row.tag_name,
    tagGroup: row.tag_group,
    color: row.color,
  }));
}

function createMetadataRouter() {
  const router = express.Router();

  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');
  const execute = requirePerm('governance:execute');

  // ==================== 数据源 ====================
  router.get(
    '/sources',
    asyncHandler(async (req, res) => {
      const result = await listRows(
        req,
        'dg_metadata_source',
        sourceMapper,
        (where, params) => {
          if (req.query.sourceType) {
            where.push('source_type = ?');
            params.push(req.query.sourceType);
          }
          if (req.query.status !== undefined && req.query.status !== '') {
            where.push('status = ?');
            params.push(Number(req.query.status));
          }
          if (req.query.keyword) {
            where.push('(source_code LIKE ? OR source_name LIKE ?)');
            params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
          }
        },
      );
      success(res, result, req);
    }),
  );

  router.post(
    '/sources',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.sourceCode && CODE_RE.test(body.sourceCode), 'sourceCode 需为小写字母开头的编码');
      ensure(body.sourceName && String(body.sourceName).trim(), 'sourceName 不能为空');
      ensure(SOURCE_TYPES.includes(body.sourceType), 'sourceType 仅支持 itop/local');
      if (body.baseUrl) {
        ensure(
          /^https?:\/\/.+/.test(String(body.baseUrl)),
          'baseUrl 需为 http(s) 地址',
        );
      }
      if (body.authSecretEnv) {
        ensure(ENV_RE.test(String(body.authSecretEnv)), 'authSecretEnv 需为大写环境变量名');
      }
      const status = STATUS_ENUM.includes(body.status) ? body.status : 1;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_metadata_source
             (source_code, source_name, source_type, base_url, auth_user, auth_secret_env,
              status, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.sourceCode,
            String(body.sourceName).trim(),
            body.sourceType,
            body.baseUrl || null,
            body.authUser || null,
            body.authSecretEnv || null,
            status,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'metadata_source',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, status },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, sourceMapper(await findOne('dg_metadata_source', id)), req);
    }),
  );

  router.put(
    '/sources/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_metadata_source', id);
      ensure(current, '数据源不存在');
      const body = req.body || {};
      if (body.sourceCode !== undefined) {
        ensure(CODE_RE.test(body.sourceCode), 'sourceCode 需为小写字母开头的编码');
      }
      if (body.sourceName !== undefined) {
        ensure(String(body.sourceName).trim(), 'sourceName 不能为空');
      }
      if (body.sourceType !== undefined) {
        ensure(SOURCE_TYPES.includes(body.sourceType), 'sourceType 仅支持 itop/local');
      }
      if (body.baseUrl) {
        ensure(/^https?:\/\/.+/.test(String(body.baseUrl)), 'baseUrl 需为 http(s) 地址');
      }
      if (body.authSecretEnv) {
        ensure(ENV_RE.test(String(body.authSecretEnv)), 'authSecretEnv 需为大写环境变量名');
      }
      if (body.status !== undefined) {
        ensure(STATUS_ENUM.includes(body.status), 'status 仅支持 0/1');
      }
      const { sets, params } = buildUpdateSets(body, {
        sourceCode: 'source_code',
        sourceName: 'source_name',
        sourceType: 'source_type',
        baseUrl: 'base_url',
        authUser: 'auth_user',
        authSecretEnv: 'auth_secret_env',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_metadata_source SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'metadata_source',
          bizId: id,
          changeType: 'update',
          before: sourceMapper(current),
          after: { ...sourceMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });

      success(res, sourceMapper(await findOne('dg_metadata_source', id)), req);
    }),
  );

  router.delete(
    '/sources/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_metadata_source', id);
      ensure(current, '数据源不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_metadata_source SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'metadata_source',
          bizId: id,
          changeType: 'delete',
          before: sourceMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  router.post(
    '/sources/:id/test',
    execute,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const source = await findOne('dg_metadata_source', id);
      ensure(source, '数据源不存在');

      const result =
        source.source_type === 'local'
          ? { reachable: true, message: '本地数据源无需连通性测试', costMs: 0 }
          : await testConnection(source);

      const now = formatNow();
      await query(
        `UPDATE dg_metadata_source
           SET last_test_time = ?, last_test_result = ?, update_time = ?, update_by = ?
         WHERE id = ?`,
        [now, result.reachable ? 'success' : 'failed', now, req.ctx.operator, id],
      );

      if (!result.reachable) {
        throw new AppError('DG-5002', `数据源不可达: ${result.message}`, 502, result);
      }
      success(res, result, req);
    }),
  );

  // ==================== 采集任务 ====================
  router.get(
    '/collect-tasks',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['t.deleted = 0'];
      const params = [];
      if (req.query.sourceId) {
        where.push('t.source_id = ?');
        params.push(Number(req.query.sourceId));
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('t.status = ?');
        params.push(Number(req.query.status));
      }
      if (req.query.keyword) {
        where.push('(t.task_code LIKE ? OR t.task_name LIKE ?)');
        params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
      }
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_collect_task t WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT t.*, s.source_name
           FROM dg_collect_task t
           LEFT JOIN dg_metadata_source s ON s.id = t.source_id
          WHERE ${clause}
          ORDER BY t.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(taskMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/collect-tasks',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.taskCode && CODE_RE.test(body.taskCode), 'taskCode 需为小写字母开头的编码');
      ensure(body.taskName && String(body.taskName).trim(), 'taskName 不能为空');
      const sourceId = parseId(body.sourceId);
      const source = await findOne('dg_metadata_source', sourceId);
      ensure(source, '数据源不存在');
      const classes = normalizeClasses(body.targetClasses);
      const collectMode = body.collectMode === 'full' ? 'full' : 'incremental';
      const intervalMin = Math.min(
        1440,
        Math.max(1, Number.parseInt(body.intervalMin, 10) || 60),
      );
      const status = body.status === 1 ? 1 : 0;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_collect_task
             (task_code, task_name, source_id, target_classes, collect_mode, interval_min,
              status, next_run_at, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.taskCode,
            String(body.taskName).trim(),
            sourceId,
            classes,
            collectMode,
            intervalMin,
            status,
            status === 1 ? addMinutes(intervalMin) : null,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'collect_task',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, sourceId, targetClasses: classes, collectMode, intervalMin, status },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      const created = await query(
        `SELECT t.*, s.source_name
           FROM dg_collect_task t
           LEFT JOIN dg_metadata_source s ON s.id = t.source_id
          WHERE t.id = ?`,
        [id],
      );
      success(res, taskMapper(created[0]), req);
    }),
  );

  router.put(
    '/collect-tasks/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_collect_task', id);
      ensure(current, '采集任务不存在');
      const body = req.body || {};
      if (body.taskCode !== undefined) {
        ensure(CODE_RE.test(body.taskCode), 'taskCode 需为小写字母开头的编码');
      }
      if (body.taskName !== undefined) {
        ensure(String(body.taskName).trim(), 'taskName 不能为空');
      }
      if (body.sourceId !== undefined) {
        const source = await findOne('dg_metadata_source', parseId(body.sourceId));
        ensure(source, '数据源不存在');
      }
      const next = { ...body };
      if (body.targetClasses !== undefined) {
        next.targetClasses = normalizeClasses(body.targetClasses);
      }
      if (body.collectMode !== undefined) {
        ensure(['full', 'incremental'].includes(body.collectMode), 'collectMode 仅支持 full/incremental');
        next.collectMode = body.collectMode;
      }
      if (body.intervalMin !== undefined) {
        next.intervalMin = Math.min(
          1440,
          Math.max(1, Number.parseInt(body.intervalMin, 10) || 60),
        );
      }
      if (body.status !== undefined) {
        ensure(STATUS_ENUM.includes(body.status), 'status 仅支持 0/1');
      }

      const { sets, params } = buildUpdateSets(next, {
        taskCode: 'task_code',
        taskName: 'task_name',
        sourceId: 'source_id',
        targetClasses: 'target_classes',
        collectMode: 'collect_mode',
        intervalMin: 'interval_min',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_collect_task SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'collect_task',
          bizId: id,
          changeType: 'update',
          before: taskMapper(current),
          after: { ...taskMapper(current), ...next },
          operator: req.ctx.operator,
        });
      });

      const updated = await query(
        `SELECT t.*, s.source_name
           FROM dg_collect_task t
           LEFT JOIN dg_metadata_source s ON s.id = t.source_id
          WHERE t.id = ?`,
        [id],
      );
      success(res, taskMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/collect-tasks/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_collect_task', id);
      ensure(current, '采集任务不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_collect_task SET deleted = 1, status = 0, next_run_at = NULL, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'collect_task',
          bizId: id,
          changeType: 'delete',
          before: taskMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  router.post(
    '/collect-tasks/:id/toggle',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_collect_task', id);
      ensure(current, '采集任务不存在');
      ensure(
        req.body && STATUS_ENUM.includes(Number(req.body.status)),
        'status 仅支持 0/1',
      );
      const status = Number(req.body.status);
      const now = formatNow();
      const nextRunAt =
        status === 1 ? addMinutes(current.interval_min || 60) : null;

      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_collect_task SET status = ?, next_run_at = ?, update_time = ?, update_by = ? WHERE id = ?',
          [status, nextRunAt, now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'collect_task',
          bizId: id,
          changeType: status === 1 ? 'enable' : 'disable',
          before: { status: current.status },
          after: { status },
          operator: req.ctx.operator,
        });
      });

      const updated = await query(
        `SELECT t.*, s.source_name
           FROM dg_collect_task t
           LEFT JOIN dg_metadata_source s ON s.id = t.source_id
          WHERE t.id = ?`,
        [id],
      );
      success(res, taskMapper(updated[0]), req);
    }),
  );

  router.post(
    '/collect-tasks/:id/run',
    execute,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const result = await runCollectTask(id, {
        triggerType: 'manual',
        operator: req.ctx.operator,
      });
      success(res, result, req);
    }),
  );

  // ==================== 采集日志 ====================
  router.get(
    '/collect-logs',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['l.deleted = 0'];
      const params = [];
      if (req.query.taskId) {
        where.push('l.task_id = ?');
        params.push(Number(req.query.taskId));
      }
      if (req.query.runStatus) {
        where.push('l.run_status = ?');
        params.push(req.query.runStatus);
      }
      if (req.query.batchId) {
        where.push('l.batch_id = ?');
        params.push(req.query.batchId);
      }
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_collect_log l WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT l.*, t.task_name
           FROM dg_collect_log l
           LEFT JOIN dg_collect_task t ON t.id = l.task_id
          WHERE ${clause}
          ORDER BY l.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(logMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // ==================== 元数据注册 ====================
  router.get(
    '/metadata',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['m.deleted = 0'];
      const params = [];
      if (req.query.sourceId) {
        where.push('m.source_id = ?');
        params.push(Number(req.query.sourceId));
      }
      if (req.query.entityCode) {
        where.push('m.entity_code = ?');
        params.push(req.query.entityCode);
      }
      if (req.query.itopClass) {
        where.push('m.itop_class = ?');
        params.push(req.query.itopClass);
      }
      if (req.query.dataLevel) {
        where.push('m.data_level = ?');
        params.push(normalizeDataLevel(req.query.dataLevel));
      }
      if (req.query.keyword) {
        where.push('(m.entity_code LIKE ? OR m.entity_name LIKE ?)');
        params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
      }
      if (req.query.tagId) {
        where.push(
          'EXISTS (SELECT 1 FROM dg_tag_rel tr WHERE tr.metadata_id = m.id AND tr.tag_id = ?)',
        );
        params.push(Number(req.query.tagId));
      }
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_metadata m WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT m.*, s.source_name, s.source_code,
                (SELECT COUNT(*) FROM dg_metadata_col c
                  WHERE c.metadata_id = m.id AND c.deleted = 0) AS column_count
           FROM dg_metadata m
           LEFT JOIN dg_metadata_source s ON s.id = m.source_id
          WHERE ${clause}
          ORDER BY m.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      const list = await attachTags(rows.map(metadataMapper));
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

  router.post(
    '/metadata',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const sourceId = parseId(body.sourceId);
      const source = await findOne('dg_metadata_source', sourceId);
      ensure(source, '数据源不存在');
      ensure(body.entityCode && CODE_RE.test(body.entityCode), 'entityCode 需为小写字母开头的编码');
      ensure(body.entityName && String(body.entityName).trim(), 'entityName 不能为空');
      const dataLevel = normalizeDataLevel(body.dataLevel);
      const columns = Array.isArray(body.columns) ? body.columns : [];
      for (const column of columns) {
        ensure(
          column.colCode && CODE_RE.test(column.colCode),
          '字段编码需为小写字母开头的编码',
        );
        ensure(column.colName && String(column.colName).trim(), '字段名称不能为空');
        column.dataLevel = normalizeDataLevel(column.dataLevel);
      }
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_metadata
             (source_id, entity_code, entity_name, itop_class, owner, data_level, last_sync_time,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0)`,
          [
            sourceId,
            body.entityCode,
            String(body.entityName).trim(),
            body.itopClass || null,
            body.owner || null,
            dataLevel,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        const metadataId = result.insertId;
        for (const column of columns) {
          await conn.execute(
            `INSERT INTO dg_metadata_col
               (metadata_id, col_code, col_name, data_type, data_level, length, nullable, is_unique, is_pk,
                remark, create_time, update_time, create_by, update_by, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              metadataId,
              column.colCode,
              String(column.colName).trim(),
              column.dataType || 'string',
              column.dataLevel,
              column.length || null,
              column.nullable === 0 ? 0 : 1,
              column.isUnique ? 1 : 0,
              column.isPk ? 1 : 0,
              column.remark || null,
              now,
              now,
              req.ctx.operator,
              req.ctx.operator,
            ],
          );
        }
        await recordChange(conn, {
          bizType: 'metadata',
          bizId: metadataId,
          changeType: 'create',
          before: null,
          after: { ...body, sourceId },
          operator: req.ctx.operator,
        });
        return metadataId;
      });

      const rows = await query(
        `SELECT m.*, s.source_name, s.source_code
           FROM dg_metadata m
           LEFT JOIN dg_metadata_source s ON s.id = m.source_id
          WHERE m.id = ?`,
        [id],
      );
      success(res, metadataMapper(rows[0]), req);
    }),
  );

  router.get(
    '/metadata/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        `SELECT m.*, s.source_name, s.source_code
           FROM dg_metadata m
           LEFT JOIN dg_metadata_source s ON s.id = m.source_id
          WHERE m.id = ? AND m.deleted = 0`,
        [id],
      );
      ensure(rows[0], '元数据不存在');
      const columns = await query(
        'SELECT * FROM dg_metadata_col WHERE metadata_id = ? AND deleted = 0 ORDER BY id',
        [id],
      );
      success(
        res,
        {
          ...metadataMapper(rows[0]),
          columns: columns.map(columnMapper),
          tags: await loadMetadataTags(id),
        },
        req,
      );
    }),
  );

  router.put(
    '/metadata/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_metadata', id);
      ensure(current, '元数据不存在');
      const body = req.body || {};
      if (body.entityName !== undefined) {
        ensure(String(body.entityName).trim(), 'entityName 不能为空');
      }
      if (body.qualityScore !== undefined && body.qualityScore !== null) {
        const score = Number(body.qualityScore);
        ensure(
          Number.isFinite(score) && score >= 0 && score <= 100,
          'qualityScore 需在 0-100 之间',
        );
      }
      if (body.dataLevel !== undefined) {
        body.dataLevel = normalizeDataLevel(body.dataLevel);
      }
      const { sets, params } = buildUpdateSets(body, {
        entityName: 'entity_name',
        entityCode: 'entity_code',
        itopClass: 'itop_class',
        owner: 'owner',
        dataLevel: 'data_level',
        qualityScore: 'quality_score',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_metadata SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'metadata',
          bizId: id,
          changeType: 'update',
          before: metadataMapper(current),
          after: { ...metadataMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });

      const rows = await query(
        `SELECT m.*, s.source_name, s.source_code
           FROM dg_metadata m
           LEFT JOIN dg_metadata_source s ON s.id = m.source_id
          WHERE m.id = ?`,
        [id],
      );
      success(res, metadataMapper(rows[0]), req);
    }),
  );

  router.delete(
    '/metadata/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_metadata', id);
      ensure(current, '元数据不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_metadata SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await conn.execute('DELETE FROM dg_tag_rel WHERE metadata_id = ?', [id]);
        await recordChange(conn, {
          bizType: 'metadata',
          bizId: id,
          changeType: 'delete',
          before: metadataMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  // ==================== 标签 ====================
  router.get(
    '/tags',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['t.deleted = 0'];
      const params = [];
      if (req.query.tagGroup) {
        where.push('t.tag_group = ?');
        params.push(req.query.tagGroup);
      }
      if (req.query.keyword) {
        where.push('(t.tag_code LIKE ? OR t.tag_name LIKE ?)');
        params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
      }
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_tag t WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT t.*,
                (SELECT COUNT(*) FROM dg_tag_rel tr WHERE tr.tag_id = t.id) AS usage_count
           FROM dg_tag t
          WHERE ${clause}
          ORDER BY t.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(tagMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/tags',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.tagCode && CODE_RE.test(body.tagCode), 'tagCode 需为小写字母开头的编码');
      ensure(body.tagName && String(body.tagName).trim(), 'tagName 不能为空');
      const color = validateTagColor(body.color);
      const now = formatNow();
      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_tag
             (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.tagCode,
            String(body.tagName).trim(),
            body.tagGroup || null,
            color,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'tag',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, color },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });
      success(res, tagMapper(await findOne('dg_tag', id)), req);
    }),
  );

  router.put(
    '/tags/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_tag', id);
      ensure(current, '标签不存在');
      const body = req.body || {};
      if (body.tagCode !== undefined) {
        ensure(CODE_RE.test(body.tagCode), 'tagCode 需为小写字母开头的编码');
      }
      if (body.tagName !== undefined) {
        ensure(String(body.tagName).trim(), 'tagName 不能为空');
      }
      const normalized = { ...body };
      if (normalized.color !== undefined) {
        normalized.color = validateTagColor(normalized.color);
      }
      const { sets, params } = buildUpdateSets(normalized, {
        tagCode: 'tag_code',
        tagName: 'tag_name',
        tagGroup: 'tag_group',
        color: 'color',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_tag SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'tag',
          bizId: id,
          changeType: 'update',
          before: tagMapper(current),
          after: { ...tagMapper(current), ...normalized },
          operator: req.ctx.operator,
        });
      });

      success(res, tagMapper(await findOne('dg_tag', id)), req);
    }),
  );

  router.delete(
    '/tags/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_tag', id);
      ensure(current, '标签不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_tag SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await conn.execute('DELETE FROM dg_tag_rel WHERE tag_id = ?', [id]);
        await recordChange(conn, {
          bizType: 'tag',
          bizId: id,
          changeType: 'delete',
          before: tagMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  const bindTags = asyncHandler(async (req, res) => {
    const metadataId = parseId(req.params.id);
    const metadata = await findOne('dg_metadata', metadataId);
    ensure(metadata, '元数据不存在');
    const body = req.body || {};
    const rawIds = Array.isArray(body.tagIds)
      ? body.tagIds
      : body.tagId !== undefined
        ? [body.tagId]
        : [];
    const tagIds = [...new Set(rawIds.map((item) => parseId(item)))];
    ensure(tagIds.length > 0, 'tagIds 不能为空');
    ensure(tagIds.length <= TAG_ID_LIMIT, `单次最多绑定 ${TAG_ID_LIMIT} 个标签`);

    const placeholders = tagIds.map(() => '?').join(',');
    const found = await query(
      `SELECT id FROM dg_tag WHERE deleted = 0 AND id IN (${placeholders})`,
      tagIds,
    );
    ensure(found.length === tagIds.length, '存在无效标签');

    const now = formatNow();
    for (const tagId of tagIds) {
      await query(
        'INSERT IGNORE INTO dg_tag_rel (tag_id, metadata_id, create_time) VALUES (?, ?, ?)',
        [tagId, metadataId, now],
      );
    }
    success(res, { metadataId, tags: await loadMetadataTags(metadataId) }, req);
  });

  router.post('/metadata/:id/tags', write, bindTags);

  router.delete(
    '/metadata/:id/tags/:tagId',
    write,
    asyncHandler(async (req, res) => {
      const metadataId = parseId(req.params.id);
      const tagId = parseId(req.params.tagId);
      const metadata = await findOne('dg_metadata', metadataId);
      ensure(metadata, '元数据不存在');
      await query(
        'DELETE FROM dg_tag_rel WHERE metadata_id = ? AND tag_id = ?',
        [metadataId, tagId],
      );
      success(res, { metadataId, tags: await loadMetadataTags(metadataId) }, req);
    }),
  );

  router.post(
    '/tags/batch',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const tagId = parseId(body.tagId);
      const tag = await findOne('dg_tag', tagId);
      ensure(tag, '标签不存在');
      const rawIds = Array.isArray(body.metadataIds) ? body.metadataIds : [];
      const metadataIds = [...new Set(rawIds.map((item) => parseId(item)))];
      ensure(metadataIds.length > 0, 'metadataIds 不能为空');
      ensure(
        metadataIds.length <= TAG_ID_LIMIT,
        `单次最多绑定 ${TAG_ID_LIMIT} 条元数据`,
      );

      const placeholders = metadataIds.map(() => '?').join(',');
      const found = await query(
        `SELECT id FROM dg_metadata WHERE deleted = 0 AND id IN (${placeholders})`,
        metadataIds,
      );
      ensure(found.length === metadataIds.length, '存在无效元数据');

      const now = formatNow();
      for (const metadataId of metadataIds) {
        await query(
          'INSERT IGNORE INTO dg_tag_rel (tag_id, metadata_id, create_time) VALUES (?, ?, ?)',
          [tagId, metadataId, now],
        );
      }
      success(
        res,
        { tagId, bound: metadataIds.length, tag: tagMapper(tag) },
        req,
      );
    }),
  );

  router.post(
    '/tags/batch-unbind',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const tagId = parseId(body.tagId);
      const tag = await findOne('dg_tag', tagId);
      ensure(tag, '标签不存在');
      const rawIds = Array.isArray(body.metadataIds) ? body.metadataIds : [];
      const metadataIds = [...new Set(rawIds.map((item) => parseId(item)))];
      ensure(metadataIds.length > 0, 'metadataIds 不能为空');
      ensure(
        metadataIds.length <= TAG_ID_LIMIT,
        `单次最多解绑 ${TAG_ID_LIMIT} 条元数据`,
      );

      const placeholders = metadataIds.map(() => '?').join(',');
      const result = await query(
        `DELETE FROM dg_tag_rel WHERE tag_id = ? AND metadata_id IN (${placeholders})`,
        [tagId, ...metadataIds],
      );
      success(
        res,
        {
          tagId,
          unbound: Number(result.affectedRows || 0),
          tag: tagMapper(tag),
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createMetadataRouter };
