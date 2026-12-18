/**
 * §4.2.1 数据治理体系化补齐
 *
 * 覆盖四类缺口：
 *   - 资产化与服务供给：dg_data_asset、dg_service_catalog、dg_service_sla、dg_service_metric
 *   - 安全分类分级：dg_data_class
 *   - 生命周期完整性：dg_lifecycle_archive（退役资产保留审计索引）
 *   - 质量六性：dg_quality_owner、dg_quality_remediation（责任人与月度整改闭环）
 *
 * 写操作与 dg_change_record 审计同事务，与既有治理模块口径一致。
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');

function ensure(condition, message, details) {
  if (!condition) throw new AppError('DG-4001', message, 400, details);
}

function formatNow(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function parseId(value) {
  ensure(/^\d+$/.test(String(value)), 'id 非法');
  return Number(value);
}

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function normalizeValue(spec, value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return spec.type === 'json' ? null : null;
  switch (spec.type) {
    case 'int': {
      const parsed = Number.parseInt(value, 10);
      return Number.isNaN(parsed) ? null : parsed;
    }
    case 'number': {
      const parsed = Number(value);
      return Number.isNaN(parsed) ? null : parsed;
    }
    case 'bool':
      return value ? 1 : 0;
    case 'json':
      return typeof value === 'string' ? value : JSON.stringify(value);
    default:
      return value;
  }
}

function buildMapper(fieldSpecs, extra) {
  return (row) => {
    const out = { id: row.id };
    for (const [bodyKey, spec] of Object.entries(fieldSpecs)) {
      out[bodyKey] = row[spec.column];
    }
    out.createTime = row.create_time;
    out.updateTime = row.update_time;
    out.createBy = row.create_by;
    out.updateBy = row.update_by;
    return extra ? { ...out, ...extra(row) } : out;
  };
}

function createCrudRouter(options) {
  const {
    table,
    bizType,
    fields,
    mapper,
    filters = {},
    keywordFields = [],
    uniqueChecks = [],
    defaults = {},
    prepare,
    orderBy = 'id DESC',
  } = options;
  const router = express.Router();
  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');

  const mapperOf = mapper || buildMapper(fields);

  function collectBody(body) {
    const values = {};
    for (const [key, spec] of Object.entries(fields)) {
      if (body[key] === undefined) continue;
      values[key] = normalizeValue(spec, body[key]);
    }
    return values;
  }

  async function ensureUnique(body, id = null) {
    for (const check of uniqueChecks) {
      const keys = check.bodyKeys || [check.bodyKey];
      const columns = check.columns || [check.column];
      const values = keys.map((key) => body[key]);
      if (values.some((value) => value === undefined || value === null || value === '')) continue;
      const where = columns.map((column) => `${column} = ?`).join(' AND ');
      const params = [...values];
      let sql = `SELECT id FROM ${table} WHERE ${where} AND deleted = 0`;
      if (id) {
        sql += ' AND id <> ?';
        params.push(id);
      }
      const rows = await query(sql, params);
      ensure(rows.length === 0, check.label || '编码已存在');
    }
  }

  async function findOne(id) {
    const rows = await query(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, [id]);
    return rows[0] || null;
  }

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      for (const [queryKey, column] of Object.entries(filters)) {
        const value = req.query[queryKey];
        if (value !== undefined && value !== '') {
          where.push(`${column} = ?`);
          params.push(value);
        }
      }
      if (req.query.startTime) {
        where.push('create_time >= ?');
        params.push(req.query.startTime);
      }
      if (req.query.endTime) {
        where.push('create_time <= ?');
        params.push(req.query.endTime);
      }
      if (req.query.keyword && keywordFields.length > 0) {
        where.push(`(${keywordFields.map((column) => `${column} LIKE ?`).join(' OR ')})`);
        const like = `%${req.query.keyword}%`;
        for (let i = 0; i < keywordFields.length; i += 1) params.push(like);
      }
      const clause = where.join(' AND ');
      const countRows = await query(`SELECT COUNT(*) AS total FROM ${table} WHERE ${clause}`, params);
      const rows = await query(
        `SELECT * FROM ${table} WHERE ${clause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        { list: rows.map(mapperOf), total: Number(countRows[0]?.total || 0), page, pageSize },
        req,
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const row = await findOne(parseId(req.params.id));
      ensure(row, '记录不存在', 404);
      success(res, mapperOf(row), req);
    }),
  );

  router.post(
    '/',
    write,
    asyncHandler(async (req, res) => {
      let body = collectBody(req.body || {});
      for (const [key, value] of Object.entries(defaults)) {
        if (body[key] === undefined) body[key] = value;
      }
      if (prepare) body = prepare(body, 'create', req) || body;
      for (const [key, spec] of Object.entries(fields)) {
        if (spec.required) {
          ensure(
            body[key] !== undefined && body[key] !== null && String(body[key]).trim() !== '',
            `${key} 不能为空`,
          );
        }
      }
      await ensureUnique(body);

      const now = formatNow();
      const id = await withTransaction(async (conn) => {
        const columns = [];
        const placeholders = [];
        const params = [];
        for (const [key, value] of Object.entries(body)) {
          if (value === undefined) continue;
          columns.push(fields[key].column);
          placeholders.push('?');
          params.push(value);
        }
        columns.push('create_time', 'update_time', 'create_by', 'update_by', 'deleted');
        placeholders.push('?', '?', '?', '?', '?');
        params.push(now, now, req.ctx.operator, req.ctx.operator, 0);
        const [result] = await conn.execute(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`,
          params,
        );
        await recordChange(conn, {
          bizType,
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: body,
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, mapperOf(await findOne(id)), req);
    }),
  );

  router.put(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne(id);
      ensure(current, '记录不存在');

      let body = collectBody(req.body || {});
      if (prepare) body = prepare(body, 'update', req) || body;
      await ensureUnique(body, id);

      const now = formatNow();
      await withTransaction(async (conn) => {
        const sets = [];
        const params = [];
        for (const [key, value] of Object.entries(body)) {
          if (value === undefined) continue;
          sets.push(`${fields[key].column} = ?`);
          params.push(value);
        }
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        }
        await recordChange(conn, {
          bizType,
          bizId: id,
          changeType: 'update',
          before: mapperOf(current),
          after: body,
          operator: req.ctx.operator,
        });
      });

      success(res, mapperOf(await findOne(id)), req);
    }),
  );

  router.delete(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne(id);
      ensure(current, '记录不存在');
      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE ${table} SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?`,
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType,
          bizId: id,
          changeType: 'delete',
          before: mapperOf(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  return router;
}

// ==================== 资源定义 ====================

const DATA_ASSET_FIELDS = {
  assetCode: { column: 'asset_code', required: true },
  assetName: { column: 'asset_name', required: true },
  entityCode: { column: 'entity_code' },
  dataDomain: { column: 'data_domain' },
  owner: { column: 'owner', required: true },
  ownerDept: { column: 'owner_dept' },
  sourceSystem: { column: 'source_system' },
  dataLevel: { column: 'data_level' },
  shareType: { column: 'share_type' },
  valueMethod: { column: 'value_method' },
  valueAmount: { column: 'value_amount', type: 'number' },
  valueUnit: { column: 'value_unit' },
  updateFrequency: { column: 'update_frequency' },
  volumeRows: { column: 'volume_rows', type: 'int' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

const SERVICE_FIELDS = {
  serviceCode: { column: 'service_code', required: true },
  serviceName: { column: 'service_name', required: true },
  serviceType: { column: 'service_type' },
  assetId: { column: 'asset_id', type: 'int' },
  assetCode: { column: 'asset_code' },
  provider: { column: 'provider', required: true },
  consumerScope: { column: 'consumer_scope' },
  description: { column: 'description' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

const SLA_FIELDS = {
  serviceId: { column: 'service_id', type: 'int', required: true },
  availabilityTarget: { column: 'availability_target', type: 'number' },
  responseMs: { column: 'response_ms', type: 'int' },
  errorRateTarget: { column: 'error_rate_target', type: 'number' },
  supportWindow: { column: 'support_window' },
  throttleQps: { column: 'throttle_qps', type: 'int' },
  throttleBurst: { column: 'throttle_burst', type: 'int' },
  degradeStrategy: { column: 'degrade_strategy' },
  degradeThreshold: { column: 'degrade_threshold' },
  drLevel: { column: 'dr_level' },
  drStrategy: { column: 'dr_strategy' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

const DATA_CLASS_FIELDS = {
  classCode: { column: 'class_code', required: true },
  targetType: { column: 'target_type' },
  entityCode: { column: 'entity_code' },
  fieldCode: { column: 'field_code' },
  dataLevel: { column: 'data_level' },
  category: { column: 'category' },
  sensitiveFlag: { column: 'sensitive_flag', type: 'bool' },
  maskPolicy: { column: 'mask_policy' },
  monitorEnabled: { column: 'monitor_enabled', type: 'bool' },
  riskLevel: { column: 'risk_level' },
  remark: { column: 'remark' },
};

const LIFECYCLE_FIELDS = {
  archiveNo: { column: 'archive_no', required: true },
  entityType: { column: 'entity_type', required: true },
  assetId: { column: 'asset_id', type: 'int' },
  assetCode: { column: 'asset_code' },
  assetName: { column: 'asset_name' },
  stage: { column: 'stage', required: true },
  action: { column: 'action', required: true },
  auditIndex: { column: 'audit_index' },
  snapshot: { column: 'snapshot_json', type: 'json' },
  archiveReason: { column: 'archive_reason' },
  operator: { column: 'operator' },
  operateTime: { column: 'operate_time' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

const QUALITY_OWNER_FIELDS = {
  entityCode: { column: 'entity_code', required: true },
  dimension: { column: 'dimension', required: true },
  owner: { column: 'owner', required: true },
  backupOwner: { column: 'backup_owner' },
  cycle: { column: 'cycle' },
  targetScore: { column: 'target_score', type: 'number' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

const REMEDIATION_FIELDS = {
  ownerId: { column: 'owner_id', type: 'int' },
  entityCode: { column: 'entity_code', required: true },
  dimension: { column: 'dimension', required: true },
  period: { column: 'period', required: true },
  issueCount: { column: 'issue_count', type: 'int' },
  fixedCount: { column: 'fixed_count', type: 'int' },
  remainingCount: { column: 'remaining_count', type: 'int' },
  scoreBefore: { column: 'score_before', type: 'number' },
  scoreAfter: { column: 'score_after', type: 'number' },
  actionPlan: { column: 'action_plan' },
  assignee: { column: 'assignee' },
  dueDate: { column: 'due_date' },
  finishTime: { column: 'finish_time' },
  status: { column: 'status', type: 'int' },
  remark: { column: 'remark' },
};

// ==================== 服务调用度量（按 service_id + stat_date upsert） ====================

const METRIC_FIELDS = {
  serviceId: { column: 'service_id', type: 'int', required: true },
  statDate: { column: 'stat_date', required: true },
  callCount: { column: 'call_count', type: 'int' },
  successCount: { column: 'success_count', type: 'int' },
  failCount: { column: 'fail_count', type: 'int' },
  avgLatencyMs: { column: 'avg_latency_ms', type: 'int' },
  p95LatencyMs: { column: 'p95_latency_ms', type: 'int' },
  throttledCount: { column: 'throttled_count', type: 'int' },
  degradeCount: { column: 'degrade_count', type: 'int' },
};

const metricMapper = (row) => ({
  id: row.id,
  serviceId: row.service_id,
  statDate: row.stat_date,
  callCount: Number(row.call_count || 0),
  successCount: Number(row.success_count || 0),
  failCount: Number(row.fail_count || 0),
  avgLatencyMs: row.avg_latency_ms,
  p95LatencyMs: row.p95_latency_ms,
  throttledCount: Number(row.throttled_count || 0),
  degradeCount: Number(row.degrade_count || 0),
  createTime: row.create_time,
});

function createServiceMetricRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['1 = 1'];
      const params = [];
      if (req.query.serviceId) {
        where.push('m.service_id = ?');
        params.push(Number(req.query.serviceId));
      }
      if (req.query.startDate) {
        where.push('m.stat_date >= ?');
        params.push(req.query.startDate);
      }
      if (req.query.endDate) {
        where.push('m.stat_date <= ?');
        params.push(req.query.endDate);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_service_metric m WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT m.*, s.service_code, s.service_name
           FROM dg_service_metric m
           LEFT JOIN dg_service_catalog s ON s.id = m.service_id
          WHERE ${clause}
          ORDER BY m.stat_date DESC, m.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            ...metricMapper(row),
            serviceCode: row.service_code,
            serviceName: row.service_name,
          })),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/',
    write,
    asyncHandler(async (req, res) => {
      const body = {};
      for (const [key, spec] of Object.entries(METRIC_FIELDS)) {
        if (req.body?.[key] !== undefined) body[key] = normalizeValue(spec, req.body[key]);
      }
      ensure(body.serviceId, 'serviceId 不能为空');
      ensure(body.statDate, 'statDate 不能为空');
      const now = formatNow();
      await query(
        `INSERT INTO dg_service_metric
           (service_id, stat_date, call_count, success_count, fail_count,
            avg_latency_ms, p95_latency_ms, throttled_count, degrade_count, create_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           call_count = VALUES(call_count), success_count = VALUES(success_count),
           fail_count = VALUES(fail_count), avg_latency_ms = VALUES(avg_latency_ms),
           p95_latency_ms = VALUES(p95_latency_ms), throttled_count = VALUES(throttled_count),
           degrade_count = VALUES(degrade_count)`,
        [
          body.serviceId,
          body.statDate,
          body.callCount ?? 0,
          body.successCount ?? 0,
          body.failCount ?? 0,
          body.avgLatencyMs ?? null,
          body.p95LatencyMs ?? null,
          body.throttledCount ?? 0,
          body.degradeCount ?? 0,
          now,
        ],
      );
      const rows = await query(
        'SELECT * FROM dg_service_metric WHERE service_id = ? AND stat_date = ?',
        [body.serviceId, body.statDate],
      );
      success(res, metricMapper(rows[0]), req);
    }),
  );

  return router;
}

// ==================== 治理体系概览（治理首页） ====================

function createOverviewRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const [
        assetTotal,
        assetByLevel,
        serviceTotal,
        serviceOnline,
        slaCount,
        classTotal,
        classByLevel,
        sensitiveCount,
        lifecycleTotal,
        retiredCount,
        ownerTotal,
        ownerByDimension,
        remediationTotal,
        remediationOpen,
      ] = await Promise.all([
        query('SELECT COUNT(*) AS c FROM dg_data_asset WHERE deleted = 0'),
        query(
          'SELECT data_level AS `group`, COUNT(*) AS c FROM dg_data_asset WHERE deleted = 0 GROUP BY data_level',
        ),
        query('SELECT COUNT(*) AS c FROM dg_service_catalog WHERE deleted = 0'),
        query('SELECT COUNT(*) AS c FROM dg_service_catalog WHERE deleted = 0 AND status = 1'),
        query('SELECT COUNT(*) AS c FROM dg_service_sla WHERE deleted = 0'),
        query('SELECT COUNT(*) AS c FROM dg_data_class WHERE deleted = 0'),
        query(
          'SELECT data_level AS `group`, COUNT(*) AS c FROM dg_data_class WHERE deleted = 0 GROUP BY data_level',
        ),
        query(
          'SELECT COUNT(*) AS c FROM dg_data_class WHERE deleted = 0 AND sensitive_flag = 1',
        ),
        query('SELECT COUNT(*) AS c FROM dg_lifecycle_archive WHERE deleted = 0'),
        query(
          "SELECT COUNT(*) AS c FROM dg_lifecycle_archive WHERE deleted = 0 AND stage IN ('retire','archive')",
        ),
        query('SELECT COUNT(*) AS c FROM dg_quality_owner WHERE deleted = 0 AND status = 1'),
        query(
          'SELECT dimension AS `group`, COUNT(*) AS c FROM dg_quality_owner WHERE deleted = 0 GROUP BY dimension',
        ),
        query('SELECT COUNT(*) AS c FROM dg_quality_remediation WHERE deleted = 0'),
        query(
          'SELECT COUNT(*) AS c FROM dg_quality_remediation WHERE deleted = 0 AND status <> 2',
        ),
      ]);

      const toMap = (rows) => {
        const map = {};
        for (const row of rows) map[row.group || 'unknown'] = Number(row.c);
        return map;
      };

      success(
        res,
        {
          dataAsset: {
            total: Number(assetTotal[0]?.c || 0),
            byLevel: toMap(assetByLevel),
          },
          service: {
            total: Number(serviceTotal[0]?.c || 0),
            online: Number(serviceOnline[0]?.c || 0),
            withSla: Number(slaCount[0]?.c || 0),
          },
          dataClass: {
            total: Number(classTotal[0]?.c || 0),
            byLevel: toMap(classByLevel),
            sensitive: Number(sensitiveCount[0]?.c || 0),
          },
          lifecycle: {
            total: Number(lifecycleTotal[0]?.c || 0),
            retired: Number(retiredCount[0]?.c || 0),
          },
          qualityOwner: {
            total: Number(ownerTotal[0]?.c || 0),
            byDimension: toMap(ownerByDimension),
          },
          remediation: {
            total: Number(remediationTotal[0]?.c || 0),
            open: Number(remediationOpen[0]?.c || 0),
          },
        },
        req,
      );
    }),
  );

  return router;
}

/**
 * 返回待挂载的 [路径, Router] 列表。
 */
function createSystematizationRouters() {
  const dataAssetRouter = createCrudRouter({
    table: 'dg_data_asset',
    bizType: 'data_asset',
    fields: DATA_ASSET_FIELDS,
    filters: {
      dataLevel: 'data_level',
      entityCode: 'entity_code',
      owner: 'owner',
      shareType: 'share_type',
      status: 'status',
    },
    keywordFields: ['asset_code', 'asset_name', 'owner', 'source_system'],
    uniqueChecks: [{ bodyKey: 'assetCode', column: 'asset_code', label: '数据资产编码已存在' }],
    defaults: { dataLevel: 'L2', shareType: 'internal', status: 1 },
  });

  const serviceRouter = createCrudRouter({
    table: 'dg_service_catalog',
    bizType: 'service_catalog',
    fields: SERVICE_FIELDS,
    filters: { serviceType: 'service_type', assetId: 'asset_id', status: 'status' },
    keywordFields: ['service_code', 'service_name', 'provider', 'asset_code'],
    uniqueChecks: [{ bodyKey: 'serviceCode', column: 'service_code', label: '服务编码已存在' }],
    defaults: { serviceType: 'api', status: 1 },
  });

  const slaRouter = createCrudRouter({
    table: 'dg_service_sla',
    bizType: 'service_sla',
    fields: SLA_FIELDS,
    filters: { serviceId: 'service_id', status: 'status' },
    uniqueChecks: [
      { bodyKey: 'serviceId', column: 'service_id', label: '该数据服务已存在 SLA 配置' },
    ],
    defaults: { status: 1 },
  });

  const classRouter = createCrudRouter({
    table: 'dg_data_class',
    bizType: 'data_class',
    fields: DATA_CLASS_FIELDS,
    filters: {
      dataLevel: 'data_level',
      targetType: 'target_type',
      entityCode: 'entity_code',
      maskPolicy: 'mask_policy',
    },
    keywordFields: ['class_code', 'entity_code', 'field_code'],
    uniqueChecks: [{ bodyKey: 'classCode', column: 'class_code', label: '分级条目编码已存在' }],
    defaults: { targetType: 'field', dataLevel: 'L2', maskPolicy: 'none', sensitiveFlag: 0, monitorEnabled: 1 },
  });

  const lifecycleRouter = createCrudRouter({
    table: 'dg_lifecycle_archive',
    bizType: 'lifecycle_archive',
    fields: LIFECYCLE_FIELDS,
    filters: {
      stage: 'stage',
      entityType: 'entity_type',
      assetCode: 'asset_code',
      status: 'status',
    },
    keywordFields: ['archive_no', 'asset_code', 'asset_name', 'audit_index'],
    uniqueChecks: [{ bodyKey: 'archiveNo', column: 'archive_no', label: '归档单号已存在' }],
    defaults: { status: 1 },
    prepare: (body, mode, req) => {
      if (mode === 'create') {
        if (body.operator === undefined || body.operator === null || body.operator === '') {
          body.operator = req.ctx.operator;
        }
        if (body.operateTime === undefined) {
          body.operateTime = formatNow();
        }
      }
      return body;
    },
  });

  const qualityOwnerRouter = createCrudRouter({
    table: 'dg_quality_owner',
    bizType: 'quality_owner',
    fields: QUALITY_OWNER_FIELDS,
    filters: { entityCode: 'entity_code', dimension: 'dimension', owner: 'owner', status: 'status' },
    keywordFields: ['entity_code', 'owner', 'backup_owner'],
    uniqueChecks: [
      {
        bodyKeys: ['entityCode', 'dimension'],
        columns: ['entity_code', 'dimension'],
        label: '该实体+质量维度已存在责任人',
      },
    ],
    defaults: { cycle: 'monthly', targetScore: 95, status: 1 },
  });

  const remediationRouter = createCrudRouter({
    table: 'dg_quality_remediation',
    bizType: 'quality_remediation',
    fields: REMEDIATION_FIELDS,
    filters: {
      ownerId: 'owner_id',
      entityCode: 'entity_code',
      dimension: 'dimension',
      period: 'period',
      status: 'status',
    },
    defaults: { status: 0, issueCount: 0, fixedCount: 0 },
    prepare: (body) => {
      if (
        body.remainingCount === undefined &&
        (body.issueCount !== undefined || body.fixedCount !== undefined)
      ) {
        const issue = Number(body.issueCount || 0);
        const fixed = Number(body.fixedCount || 0);
        body.remainingCount = Math.max(0, issue - fixed);
      }
      return body;
    },
  });

  return [
    ['/data-assets', dataAssetRouter],
    ['/service-catalog', serviceRouter],
    ['/service-slas', slaRouter],
    ['/service-metrics', createServiceMetricRouter()],
    ['/data-classes', classRouter],
    ['/lifecycle-archives', lifecycleRouter],
    ['/quality-owners', qualityOwnerRouter],
    ['/quality-remediations', remediationRouter],
    ['/systematization', createOverviewRouter()],
  ];
}

module.exports = {
  createSystematizationRouters,
  createCrudRouter,
  createServiceMetricRouter,
  createOverviewRouter,
};
