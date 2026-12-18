/**
 * S4 数据建模与映射
 *
 * 覆盖：实体模型 / 关系模型 / 字段映射 CRUD + 版本快照
 *      + POST /mappings/validate 映射校验
 * 所有写操作在同一事务内写入 dg_change_record。
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const {
  DEFAULT_MAPPINGS,
  ITOP_FIELDS_BY_CLASS,
  LOCAL_FIELDS,
  RELATION_TYPES,
  TRANSFORMS,
  TYPE_COMPATIBILITY,
  validateMapping,
  validateMappings,
} = require('../engines/mapper');

const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const NAME_RE = /^.{1,64}$/;

function ensure(condition, message, details) {
  if (!condition) throw new AppError('DG-4001', message, 400, details);
}

function snakeify(body) {
  if (!body || typeof body !== 'object') return body;
  const map = {
    entityCode: 'entity_code',
    entityName: 'entity_name',
    itopClass: 'itop_class',
    parentEntity: 'parent_entity',
    childEntity: 'child_entity',
    relationCode: 'relation_code',
    relationName: 'relation_name',
    relationType: 'relation_type',
    localField: 'local_field',
    itopField: 'itop_field',
    dataType: 'data_type',
    required: 'required',
    transform: 'transform',
    version: 'version',
    status: 'status',
  };
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    const target = map[key] || key;
    out[target] = value;
  }
  return out;
}

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10));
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
  const rows = await query(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`, [id]);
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

function entityMapper(row) {
  return {
    id: row.id,
    entityCode: row.entity_code,
    entityName: row.entity_name,
    itopClass: row.itop_class,
    description: row.description,
    status: row.status,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function relationMapper(row) {
  return {
    id: row.id,
    relationCode: row.relation_code,
    relationName: row.relation_name,
    parentEntity: row.parent_entity,
    childEntity: row.child_entity,
    relationType: row.relation_type,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function mappingMapper(row) {
  return {
    id: row.id,
    entityCode: row.entity_code,
    localField: row.local_field,
    itopClass: row.itop_class,
    itopField: row.itop_field,
    dataType: row.data_type,
    required: row.required,
    transform: row.transform,
    version: row.version,
    status: row.status,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

async function validateEntityReferences(parentEntity, childEntity) {
  if (parentEntity) {
    const rows = await query(
      'SELECT entity_code FROM dg_entity_model WHERE entity_code = ? AND deleted = 0',
      [parentEntity],
    );
    ensure(rows.length > 0, `父实体 ${parentEntity} 不存在`);
  }
  if (childEntity) {
    const rows = await query(
      'SELECT entity_code FROM dg_entity_model WHERE entity_code = ? AND deleted = 0',
      [childEntity],
    );
    ensure(rows.length > 0, `子实体 ${childEntity} 不存在`);
  }
}

/** iTop 类 → 治理实体编码（与 collector.js CLASS_META 保持同一口径） */
const ITOP_CLASS_ENTITY = Object.freeze({
  Rack: 'cabinet',
  Server: 'server',
  NetworkDevice: 'network_device',
});

function getDefaultMappings(itopClass) {
  const rows = DEFAULT_MAPPINGS[itopClass];
  if (!rows) return null;
  return rows.map((row) => ({
    entityCode: ITOP_CLASS_ENTITY[itopClass] || itopClass.toLowerCase(),
    localField: row.local_field,
    itopClass,
    itopField: row.itop_field,
    dataType: row.data_type,
    required: row.required,
    transform: row.transform || 'none',
  }));
}

function createModelingRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));
  const write = requirePerm('governance:write');

  // ==================== 实体模型 ====================
  router.get(
    '/entities',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_entity_model', entityMapper, (where, params) => {
        if (req.query.entityCode) {
          where.push('entity_code = ?');
          params.push(req.query.entityCode);
        }
        if (req.query.status !== undefined && req.query.status !== '') {
          where.push('status = ?');
          params.push(Number(req.query.status));
        }
        if (req.query.itopClass) {
          where.push('itop_class = ?');
          params.push(req.query.itopClass);
        }
        if (req.query.keyword) {
          where.push('(entity_code LIKE ? OR entity_name LIKE ?)');
          const like = `%${req.query.keyword}%`;
          params.push(like, like);
        }
      });
      success(res, result, req);
    }),
  );

  router.get(
    '/entities/:id',
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const row = await findOne('dg_entity_model', Number(req.params.id));
      ensure(row, '实体不存在', 404);
      success(res, entityMapper(row), req);
    }),
  );

  router.post(
    '/entities',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(CODE_RE.test(String(body.entityCode || '')), 'entityCode 需为小写字母开头的编码');
      ensure(NAME_RE.test(String(body.entityName || '')), 'entityName 不能为空且不超过 64 字');

      const status = [0, 1].includes(body.status) ? body.status : 1;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_entity_model
             (entity_code, entity_name, itop_class, description, status,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.entityCode,
            body.entityName,
            body.itopClass || null,
            body.description || null,
            status,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'entity_model',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, status },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, entityMapper(await findOne('dg_entity_model', id)), req);
    }),
  );

  router.put(
    '/entities/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_entity_model', id);
      ensure(current, '实体不存在');

      const body = req.body || {};
      if (body.entityCode !== undefined) {
        ensure(CODE_RE.test(String(body.entityCode)), 'entityCode 非法');
      }
      if (body.entityName !== undefined) {
        ensure(NAME_RE.test(String(body.entityName)), 'entityName 非法');
      }

      const mapping = {
        entityCode: 'entity_code',
        entityName: 'entity_name',
        itopClass: 'itop_class',
        description: 'description',
        status: 'status',
      };

      const now = formatNow();
      const idOut = await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(
            `UPDATE dg_entity_model SET ${sets.join(', ')} WHERE id = ?`,
            [...params, id],
          );
        }
        await recordChange(conn, {
          bizType: 'entity_model',
          bizId: id,
          changeType: 'update',
          before: entityMapper(current),
          after: entityMapper(await findOne('dg_entity_model', id)),
          operator: req.ctx.operator,
        });
        return id;
      });

      success(res, entityMapper(await findOne('dg_entity_model', idOut)), req);
    }),
  );

  router.delete(
    '/entities/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_entity_model', id);
      ensure(current, '实体不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_entity_model SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'entity_model',
          bizId: id,
          changeType: 'delete',
          before: entityMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id }, req);
    }),
  );

  // ==================== 关系模型 ====================
  router.get(
    '/relations',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_relation_model', relationMapper, (where, params) => {
        if (req.query.parentEntity) {
          where.push('parent_entity = ?');
          params.push(req.query.parentEntity);
        }
        if (req.query.childEntity) {
          where.push('child_entity = ?');
          params.push(req.query.childEntity);
        }
        if (req.query.relationType) {
          where.push('relation_type = ?');
          params.push(req.query.relationType);
        }
        if (req.query.keyword) {
          where.push('(relation_code LIKE ? OR relation_name LIKE ?)');
          const like = `%${req.query.keyword}%`;
          params.push(like, like);
        }
      });
      success(res, result, req);
    }),
  );

  router.post(
    '/relations',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(CODE_RE.test(String(body.relationCode || '')), 'relationCode 需为小写字母开头的编码');
      ensure(NAME_RE.test(String(body.relationName || '')), 'relationName 不能为空且不超过 64 字');
      ensure(CODE_RE.test(String(body.parentEntity || '')), 'parentEntity 非法');
      ensure(CODE_RE.test(String(body.childEntity || '')), 'childEntity 非法');
      ensure(
        !body.relationType || RELATION_TYPES.includes(body.relationType),
        `relationType 需为 ${RELATION_TYPES.join('|')}`,
      );

      await validateEntityReferences(body.parentEntity, body.childEntity);

      const relationType = body.relationType || 'contains';
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_relation_model
             (relation_code, relation_name, parent_entity, child_entity, relation_type,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.relationCode,
            body.relationName,
            body.parentEntity,
            body.childEntity,
            relationType,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'relation_model',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, relationType },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, relationMapper(await findOne('dg_relation_model', id)), req);
    }),
  );

  router.put(
    '/relations/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_relation_model', id);
      ensure(current, '关系不存在');

      const body = req.body || {};
      if (body.relationCode !== undefined) {
        ensure(CODE_RE.test(String(body.relationCode)), 'relationCode 非法');
      }
      if (body.parentEntity !== undefined || body.childEntity !== undefined) {
        await validateEntityReferences(
          body.parentEntity || current.parent_entity,
          body.childEntity || current.child_entity,
        );
      }
      if (body.relationType !== undefined && !RELATION_TYPES.includes(body.relationType)) {
        throw new AppError('DG-4001', `relationType 需为 ${RELATION_TYPES.join('|')}`);
      }

      const mapping = {
        relationCode: 'relation_code',
        relationName: 'relation_name',
        parentEntity: 'parent_entity',
        childEntity: 'child_entity',
        relationType: 'relation_type',
      };

      const now = formatNow();
      await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(
            `UPDATE dg_relation_model SET ${sets.join(', ')} WHERE id = ?`,
            [...params, id],
          );
        }
        await recordChange(conn, {
          bizType: 'relation_model',
          bizId: id,
          changeType: 'update',
          before: relationMapper(current),
          after: relationMapper(await findOne('dg_relation_model', id)),
          operator: req.ctx.operator,
        });
      });

      success(res, relationMapper(await findOne('dg_relation_model', id)), req);
    }),
  );

  router.delete(
    '/relations/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_relation_model', id);
      ensure(current, '关系不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_relation_model SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'relation_model',
          bizId: id,
          changeType: 'delete',
          before: relationMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id }, req);
    }),
  );

  // ==================== 字段映射 ====================
  router.get(
    '/mappings',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_model_mapping', mappingMapper, (where, params) => {
        if (req.query.entityCode) {
          where.push('entity_code = ?');
          params.push(req.query.entityCode);
        }
        if (req.query.itopClass) {
          where.push('itop_class = ?');
          params.push(req.query.itopClass);
        }
        if (req.query.localField) {
          where.push('local_field = ?');
          params.push(req.query.localField);
        }
        if (req.query.status !== undefined && req.query.status !== '') {
          where.push('status = ?');
          params.push(Number(req.query.status));
        }
        if (req.query.activeVersion === '1') {
          where.push('version = (SELECT COALESCE(MAX(m.version), 1) FROM dg_model_mapping m WHERE m.entity_code = dg_model_mapping.entity_code AND m.deleted = 0)');
        }
      });
      success(res, result, req);
    }),
  );

  router.get(
    '/mappings/defaults/:itopClass',
    asyncHandler(async (req, res) => {
      const rows = getDefaultMappings(req.params.itopClass);
      if (!rows) throw new AppError('DG-4003', `未内置 ${req.params.itopClass} 的默认映射`, 404);
      success(res, rows, req);
    }),
  );

  // 映射校验接口（验收门禁）
  router.post(
    '/mappings/validate',
    asyncHandler(async (req, res) => {
      const body = snakeify(req.body || {});

      // 批量校验：{mappings: [{entity_code, local_field, ...}]}
      if (Array.isArray(body.mappings)) {
        const list = body.mappings.map(snakeify);
        const result = validateMappings(list);
        success(res, result, req);
        return;
      }

      // 单条
      const issues = validateMapping(body);
      success(
        res,
        {
          valid: issues.length === 0,
          total: 1,
          issues,
        },
        req,
      );
    }),
  );

  router.post(
    '/mappings',
    write,
    asyncHandler(async (req, res) => {
      const body = snakeify(req.body || {});
      const entries = Array.isArray(body.mappings) ? body.mappings : [body];
      const normalized = entries.map(snakeify);
      ensure(normalized.length > 0, '至少一条映射');

      // 先整体校验
      const validation = validateMappings(normalized);
      if (!validation.valid) {
        throw new AppError('DG-4001', '映射存在非法条目', 400, validation);
      }

      // 必须先有 entity_model，且映射的 iTop 类必须与实体声明一致
      const entityCode = normalized[0].entity_code;
      ensure(
        normalized.every((entry) => entry.entity_code === entityCode),
        '同一批次映射只能属于同一实体',
      );
      const rows = await query(
        'SELECT id, entity_code, itop_class FROM dg_entity_model WHERE entity_code = ? AND deleted = 0',
        [entityCode],
      );
      ensure(rows.length > 0, `实体 ${entityCode} 不存在，请先建模`);
      if (rows[0].itop_class) {
        ensure(
          normalized.every((entry) => entry.itop_class === rows[0].itop_class),
          `实体 ${entityCode} 绑定的 iTop 类为 ${rows[0].itop_class}，映射的 iTop 类必须一致`,
        );
      }

      // 同一批次的本地字段不可重复，避免映射歧义（后者覆盖前者）
      const localFields = normalized.map((entry) => entry.local_field);
      ensure(
        new Set(localFields).size === localFields.length,
        '同一批次中 local_field 不可重复',
      );

      // iTop 字段必须在所属类的白名单内
      const allowedItopFields = ITOP_FIELDS_BY_CLASS[normalized[0].itop_class];
      if (allowedItopFields) {
        const invalid = normalized.filter(
          (entry) => !allowedItopFields.includes(entry.itop_field),
        );
        ensure(
          invalid.length === 0,
          `iTop 字段不在 ${normalized[0].itop_class} 白名单内：${invalid
            .map((entry) => entry.itop_field)
            .join(', ')}`,
        );
      }

      const now = formatNow();
      const insertedIds = [];

      await withTransaction(async (conn) => {
        // 计算当前 entity_code 最大 version；没有时为 1
        const versions = await conn.execute(
          `SELECT COALESCE(MAX(version), 0) AS max_version
             FROM dg_model_mapping
            WHERE entity_code = ? AND deleted = 0`,
          [normalized[0].entity_code],
        );
        const version = Number(versions[0][0].max_version || 0) + 1;

        for (const entry of normalized) {
          const [result] = await conn.execute(
            `INSERT INTO dg_model_mapping
               (entity_code, local_field, itop_class, itop_field,
                data_type, required, transform, version, status,
                create_time, update_time, create_by, update_by, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0)`,
            [
              entry.entity_code,
              entry.local_field,
              entry.itop_class,
              entry.itop_field,
              entry.data_type,
              entry.required ? 1 : 0,
              entry.transform || 'none',
              version,
              now,
              now,
              req.ctx.operator,
              req.ctx.operator,
            ],
          );
          insertedIds.push(result.insertId);
        }

        await recordChange(conn, {
          bizType: 'model_mapping',
          bizId: rows[0].id,
          changeType: version === 1 ? 'create' : 'update',
          before: null,
          after: {
            entityCode: normalized[0].entity_code,
            version,
            count: normalized.length,
            mappings: normalized,
          },
          operator: req.ctx.operator,
        });
      });

      const list = [];
      for (const id of insertedIds) {
        const row = await findOne('dg_model_mapping', id);
        if (row) list.push(mappingMapper(row));
      }
      success(res, { list, count: list.length }, req);
    }),
  );

  router.put(
    '/mappings/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_model_mapping', id);
      ensure(current, '映射不存在');

      const body = req.body || {};
      const proposed = { ...mappingMapper(current), ...body };
      const issues = validateMapping(proposed);
      if (issues.length > 0) {
        throw new AppError('DG-4001', '映射校验未通过', 400, { issues });
      }

      const mapping = {
        localField: 'local_field',
        itopField: 'itop_field',
        dataType: 'data_type',
        required: 'required',
        transform: 'transform',
        status: 'status',
      };

      const now = formatNow();
      const updated = await withTransaction(async (conn) => {
        const { sets, params } = buildUpdateSets(body, mapping);
        if (sets.length > 0) {
          sets.push('update_time = ?', 'update_by = ?');
          params.push(now, req.ctx.operator);
          await conn.execute(
            `UPDATE dg_model_mapping SET ${sets.join(', ')} WHERE id = ?`,
            [...params, id],
          );
        }
        await recordChange(conn, {
          bizType: 'model_mapping',
          bizId: id,
          changeType: 'update',
          before: mappingMapper(current),
          after: mappingMapper(await findOne('dg_model_mapping', id)),
          operator: req.ctx.operator,
        });
        return mappingMapper(await findOne('dg_model_mapping', id));
      });

      success(res, updated, req);
    }),
  );

  router.delete(
    '/mappings/:id',
    write,
    asyncHandler(async (req, res) => {
      ensure(/^\d+$/.test(String(req.params.id)), 'id 非法');
      const id = Number(req.params.id);
      const current = await findOne('dg_model_mapping', id);
      ensure(current, '映射不存在');

      const now = formatNow();
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_model_mapping SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [now, req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'model_mapping',
          bizId: id,
          changeType: 'delete',
          before: mappingMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id }, req);
    }),
  );

  // 枚举与常量接口，前端建模页选择框使用
  router.get(
    '/constants',
    asyncHandler(async (req, res) => {
      success(
        res,
        {
          relationTypes: RELATION_TYPES,
          transforms: TRANSFORMS,
          dataTypes: Object.keys(TYPE_COMPATIBILITY),
          localFields: Object.entries(LOCAL_FIELDS).map(([key, type]) => ({ key, type })),
          itopFieldsByClass: ITOP_FIELDS_BY_CLASS,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createModelingRouter,
  entityMapper,
  relationMapper,
  mappingMapper,
};
