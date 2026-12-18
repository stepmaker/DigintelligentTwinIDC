/**
 * S1 数据标准管理
 *
 * 覆盖：数据字典 / 字典项 / 编码规范 / 值域标准 / 业务规则 + 规则试算。
 * 所有写操作在同一事务内写入 dg_change_record。
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const {
  evaluateRule,
  validateRuleConfig,
  RULE_TYPES,
} = require('../engines/rules');

const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

function ensure(condition, message, details) {
  if (!condition) throw new AppError('DG-4001', message, 400, details);
}

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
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

const dictMapper = (row) => ({
  id: row.id,
  domainCode: row.domain_code,
  dictCode: row.dict_code,
  dictName: row.dict_name,
  status: row.status,
  remark: row.remark,
  createTime: row.create_time,
  updateTime: row.update_time,
  createBy: row.create_by,
  updateBy: row.update_by,
});

const itemMapper = (row) => ({
  id: row.id,
  dictId: row.dict_id,
  itemValue: row.item_value,
  itemLabel: row.item_label,
  sortNo: row.sort_no,
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const codeSpecMapper = (row) => ({
  id: row.id,
  specCode: row.spec_code,
  specName: row.spec_name,
  targetEntity: row.target_entity,
  targetField: row.target_field,
  regex: row.regex,
  prefix: row.prefix,
  minLen: row.min_len,
  maxLen: row.max_len,
  example: row.example,
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const valueRangeMapper = (row) => ({
  id: row.id,
  rangeCode: row.range_code,
  rangeName: row.range_name,
  targetEntity: row.target_entity,
  targetField: row.target_field,
  rangeType: row.range_type,
  enumValues: row.enum_values,
  minValue: row.min_value === null ? null : Number(row.min_value),
  maxValue: row.max_value === null ? null : Number(row.max_value),
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const ruleMapper = (row) => ({
  id: row.id,
  ruleCode: row.rule_code,
  ruleName: row.rule_name,
  ruleType: row.rule_type,
  targetEntity: row.target_entity,
  ruleConfig: row.rule_config,
  weight: Number(row.weight),
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function createStandardRouter() {
  const router = express.Router();

  router.use(requirePerm('governance:read'));

  const write = requirePerm('governance:write');

  // ==================== 数据字典 ====================
  router.get(
    '/dicts',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_data_dict', dictMapper, (where, params) => {
        if (req.query.domainCode) {
          where.push('domain_code = ?');
          params.push(req.query.domainCode);
        }
        if (req.query.status !== undefined && req.query.status !== '') {
          where.push('status = ?');
          params.push(Number(req.query.status));
        }
        if (req.query.keyword) {
          where.push('(dict_code LIKE ? OR dict_name LIKE ?)');
          params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
        }
      });
      success(res, result, req);
    }),
  );

  // 按 (domainCode, dictCode) 解析字典及其启用项，供其他模块/前端直接消费
  router.get(
    '/dicts/resolve',
    asyncHandler(async (req, res) => {
      const { domainCode, dictCode } = req.query;
      ensure(domainCode && dictCode, '需要 domainCode 与 dictCode');
      const rows = await query(
        'SELECT * FROM dg_data_dict WHERE domain_code = ? AND dict_code = ? AND deleted = 0',
        [domainCode, dictCode],
      );
      ensure(rows.length > 0, '字典不存在');
      const items = await query(
        'SELECT * FROM dg_dict_item WHERE dict_id = ? AND status = 1 AND deleted = 0 ORDER BY sort_no ASC, id ASC',
        [rows[0].id],
      );
      success(
        res,
        { ...dictMapper(rows[0]), items: items.map(itemMapper) },
        req,
      );
    }),
  );

  router.post(
    '/dicts',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.domainCode && CODE_RE.test(body.domainCode), 'domainCode 需为小写字母开头的编码');
      ensure(body.dictCode && CODE_RE.test(body.dictCode), 'dictCode 需为小写字母开头的编码');
      ensure(body.dictName && String(body.dictName).trim(), 'dictName 不能为空');
      const status = body.status === 0 ? 0 : 1;
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_data_dict
             (domain_code, dict_code, dict_name, status, remark, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.domainCode,
            body.dictCode,
            String(body.dictName).trim(),
            status,
            body.remark || null,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'dict',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { ...body, status },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, dictMapper(await findOne('dg_data_dict', id)), req);
    }),
  );

  router.put(
    '/dicts/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_data_dict', id);
      ensure(current, '字典不存在');
      const body = req.body || {};
      if (body.dictCode !== undefined) {
        ensure(CODE_RE.test(body.dictCode), 'dictCode 需为小写字母开头的编码');
      }
      if (body.dictName !== undefined) {
        ensure(String(body.dictName).trim(), 'dictName 不能为空');
      }
      const { sets, params } = buildUpdateSets(body, {
        domainCode: 'domain_code',
        dictCode: 'dict_code',
        dictName: 'dict_name',
        status: 'status',
        remark: 'remark',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_data_dict SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'dict',
          bizId: id,
          changeType: 'update',
          before: dictMapper(current),
          after: { ...dictMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });

      success(res, dictMapper(await findOne('dg_data_dict', id)), req);
    }),
  );

  router.delete(
    '/dicts/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_data_dict', id);
      ensure(current, '字典不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_data_dict SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'dict',
          bizId: id,
          changeType: 'delete',
          before: dictMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  // ==================== 字典项 ====================
  router.get(
    '/dicts/:id/items',
    asyncHandler(async (req, res) => {
      const dictId = parseId(req.params.id);
      const dict = await findOne('dg_data_dict', dictId);
      ensure(dict, '字典不存在');
      const result = await listRows(req, 'dg_dict_item', itemMapper, (where, params) => {
        where.push('dict_id = ?');
        params.push(dictId);
        if (req.query.keyword) {
          where.push('(item_value LIKE ? OR item_label LIKE ?)');
          params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
        }
      });
      success(res, result, req);
    }),
  );

  router.post(
    '/dicts/:id/items',
    write,
    asyncHandler(async (req, res) => {
      const dictId = parseId(req.params.id);
      const dict = await findOne('dg_data_dict', dictId);
      ensure(dict, '字典不存在');
      const body = req.body || {};
      ensure(body.itemValue && String(body.itemValue).trim(), 'itemValue 不能为空');
      ensure(body.itemLabel && String(body.itemLabel).trim(), 'itemLabel 不能为空');
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_dict_item
             (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            dictId,
            String(body.itemValue).trim(),
            String(body.itemLabel).trim(),
            Number(body.sortNo) || 0,
            body.status === 0 ? 0 : 1,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'dict_item',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { dictId, ...body },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, itemMapper(await findOne('dg_dict_item', id)), req);
    }),
  );

  router.put(
    '/dict-items/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_dict_item', id);
      ensure(current, '字典项不存在');
      const body = req.body || {};
      const { sets, params } = buildUpdateSets(body, {
        itemValue: 'item_value',
        itemLabel: 'item_label',
        sortNo: 'sort_no',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_dict_item SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'dict_item',
          bizId: id,
          changeType: 'update',
          before: itemMapper(current),
          after: { ...itemMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });
      success(res, itemMapper(await findOne('dg_dict_item', id)), req);
    }),
  );

  router.delete(
    '/dict-items/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_dict_item', id);
      ensure(current, '字典项不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_dict_item SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'dict_item',
          bizId: id,
          changeType: 'delete',
          before: itemMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  // ==================== 编码规范 ====================
  router.get(
    '/code-specs',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_code_spec', codeSpecMapper, (where, params) => {
        if (req.query.targetEntity) {
          where.push('target_entity = ?');
          params.push(req.query.targetEntity);
        }
        if (req.query.status !== undefined && req.query.status !== '') {
          where.push('status = ?');
          params.push(Number(req.query.status));
        }
        if (req.query.keyword) {
          where.push('(spec_code LIKE ? OR spec_name LIKE ? OR target_field LIKE ?)');
          params.push(
            `%${req.query.keyword}%`,
            `%${req.query.keyword}%`,
            `%${req.query.keyword}%`,
          );
        }
      });
      success(res, result, req);
    }),
  );

  router.post(
    '/code-specs',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.specCode && CODE_RE.test(body.specCode), 'specCode 需为小写字母开头的编码');
      ensure(body.specName && String(body.specName).trim(), 'specName 不能为空');
      ensure(body.targetEntity && String(body.targetEntity).trim(), 'targetEntity 不能为空');
      ensure(body.targetField && FIELD_RE.test(body.targetField), 'targetField 非法');
      ensure(body.regex, 'regex 不能为空');
      try {
        new RegExp(body.regex);
      } catch {
        throw new AppError('DG-4001', 'regex 不是合法正则');
      }
      if (body.minLen !== undefined && body.maxLen !== undefined) {
        ensure(Number(body.minLen) <= Number(body.maxLen), 'minLen 不能大于 maxLen');
      }
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_code_spec
             (spec_code, spec_name, target_entity, target_field, regex, prefix, min_len, max_len, example,
              status, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.specCode,
            String(body.specName).trim(),
            body.targetEntity,
            body.targetField,
            body.regex,
            body.prefix || null,
            body.minLen ?? null,
            body.maxLen ?? null,
            body.example || null,
            body.status === 0 ? 0 : 1,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'code_spec',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: body,
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, codeSpecMapper(await findOne('dg_code_spec', id)), req);
    }),
  );

  router.put(
    '/code-specs/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_code_spec', id);
      ensure(current, '编码规范不存在');
      const body = req.body || {};
      if (body.regex !== undefined) {
        try {
          new RegExp(body.regex);
        } catch {
          throw new AppError('DG-4001', 'regex 不是合法正则');
        }
      }
      const { sets, params } = buildUpdateSets(body, {
        specName: 'spec_name',
        targetEntity: 'target_entity',
        targetField: 'target_field',
        regex: 'regex',
        prefix: 'prefix',
        minLen: 'min_len',
        maxLen: 'max_len',
        example: 'example',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_code_spec SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'code_spec',
          bizId: id,
          changeType: 'update',
          before: codeSpecMapper(current),
          after: { ...codeSpecMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });
      success(res, codeSpecMapper(await findOne('dg_code_spec', id)), req);
    }),
  );

  router.delete(
    '/code-specs/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_code_spec', id);
      ensure(current, '编码规范不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_code_spec SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'code_spec',
          bizId: id,
          changeType: 'delete',
          before: codeSpecMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  router.post(
    '/code-specs/validate',
    requirePerm('governance:execute'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      let pattern = body.regex;
      if (body.specCode) {
        const rows = await query(
          'SELECT * FROM dg_code_spec WHERE spec_code = ? AND deleted = 0',
          [body.specCode],
        );
        ensure(rows.length > 0, '编码规范不存在');
        pattern = rows[0].regex;
      }
      ensure(pattern, '需要 specCode 或 regex');
      let expression;
      try {
        expression = new RegExp(String(pattern));
      } catch {
        throw new AppError('DG-4001', '正则表达式非法');
      }
      const values = Array.isArray(body.values)
        ? body.values
        : body.value !== undefined
          ? [body.value]
          : [];
      ensure(values.length > 0, '需要 value 或 values');
      success(
        res,
        {
          pattern,
          results: values.map((value) => ({
            value,
            valid: expression.test(String(value)),
          })),
        },
        req,
      );
    }),
  );

  // ==================== 值域标准 ====================
  router.get(
    '/value-ranges',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_value_range', valueRangeMapper, (where, params) => {
        if (req.query.targetEntity) {
          where.push('target_entity = ?');
          params.push(req.query.targetEntity);
        }
        if (req.query.rangeType) {
          where.push('range_type = ?');
          params.push(req.query.rangeType);
        }
        if (req.query.keyword) {
          where.push('(range_code LIKE ? OR range_name LIKE ?)');
          params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
        }
      });
      success(res, result, req);
    }),
  );

  router.post(
    '/value-ranges',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.rangeCode && CODE_RE.test(body.rangeCode), 'rangeCode 需为小写字母开头的编码');
      ensure(body.rangeName && String(body.rangeName).trim(), 'rangeName 不能为空');
      ensure(body.targetEntity && String(body.targetEntity).trim(), 'targetEntity 不能为空');
      ensure(body.targetField && FIELD_RE.test(body.targetField), 'targetField 非法');
      ensure(
        ['enum', 'number', 'date'].includes(body.rangeType),
        'rangeType 仅支持 enum/number/date',
      );
      if (body.rangeType === 'enum') {
        ensure(
          Array.isArray(body.enumValues) && body.enumValues.length > 0,
          'enum 类型需要非空 enumValues 数组',
        );
      }
      if (body.rangeType === 'number') {
        ensure(
          body.minValue !== undefined || body.maxValue !== undefined,
          'number 类型至少需要 minValue 或 maxValue',
        );
      }
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_value_range
             (range_code, range_name, target_entity, target_field, range_type, enum_values,
              min_value, max_value, status, create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.rangeCode,
            String(body.rangeName).trim(),
            body.targetEntity,
            body.targetField,
            body.rangeType,
            body.enumValues ? JSON.stringify(body.enumValues) : null,
            body.minValue ?? null,
            body.maxValue ?? null,
            body.status === 0 ? 0 : 1,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'value_range',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: body,
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, valueRangeMapper(await findOne('dg_value_range', id)), req);
    }),
  );

  router.put(
    '/value-ranges/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_value_range', id);
      ensure(current, '值域标准不存在');
      const body = req.body || {};
      if (body.enumValues !== undefined) {
        ensure(Array.isArray(body.enumValues), 'enumValues 必须是数组');
        body.enumValues = JSON.stringify(body.enumValues);
      }
      const { sets, params } = buildUpdateSets(body, {
        rangeName: 'range_name',
        targetEntity: 'target_entity',
        targetField: 'target_field',
        rangeType: 'range_type',
        enumValues: 'enum_values',
        minValue: 'min_value',
        maxValue: 'max_value',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_value_range SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'value_range',
          bizId: id,
          changeType: 'update',
          before: valueRangeMapper(current),
          after: { ...valueRangeMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });
      success(res, valueRangeMapper(await findOne('dg_value_range', id)), req);
    }),
  );

  router.delete(
    '/value-ranges/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_value_range', id);
      ensure(current, '值域标准不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_value_range SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'value_range',
          bizId: id,
          changeType: 'delete',
          before: valueRangeMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  // ==================== 业务规则 ====================
  router.get(
    '/rules',
    asyncHandler(async (req, res) => {
      const result = await listRows(req, 'dg_business_rule', ruleMapper, (where, params) => {
        if (req.query.ruleType) {
          where.push('rule_type = ?');
          params.push(req.query.ruleType);
        }
        if (req.query.targetEntity) {
          where.push('target_entity = ?');
          params.push(req.query.targetEntity);
        }
        if (req.query.keyword) {
          where.push('(rule_code LIKE ? OR rule_name LIKE ?)');
          params.push(`%${req.query.keyword}%`, `%${req.query.keyword}%`);
        }
      });
      success(res, result, req);
    }),
  );

  router.post(
    '/rules',
    write,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(body.ruleCode && CODE_RE.test(body.ruleCode), 'ruleCode 需为小写字母开头的编码');
      ensure(body.ruleName && String(body.ruleName).trim(), 'ruleName 不能为空');
      ensure(RULE_TYPES.includes(body.ruleType), `ruleType 仅支持 ${RULE_TYPES.join('/')}`);
      ensure(body.targetEntity && String(body.targetEntity).trim(), 'targetEntity 不能为空');
      const configErrors = validateRuleConfig(body.ruleType, body.ruleConfig);
      ensure(configErrors.length === 0, 'ruleConfig 校验失败', configErrors);
      const now = formatNow();

      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO dg_business_rule
             (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            body.ruleCode,
            String(body.ruleName).trim(),
            body.ruleType,
            body.targetEntity,
            JSON.stringify(body.ruleConfig),
            body.weight ?? 1,
            body.status === 0 ? 0 : 1,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        await recordChange(conn, {
          bizType: 'business_rule',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: body,
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(res, ruleMapper(await findOne('dg_business_rule', id)), req);
    }),
  );

  router.put(
    '/rules/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_business_rule', id);
      ensure(current, '业务规则不存在');
      const body = req.body || {};
      const ruleType = body.ruleType ?? current.rule_type;
      if (body.ruleType !== undefined || body.ruleConfig !== undefined) {
        const config = body.ruleConfig ?? current.rule_config;
        const configErrors = validateRuleConfig(ruleType, config);
        ensure(configErrors.length === 0, 'ruleConfig 校验失败', configErrors);
      }
      if (body.ruleConfig !== undefined) {
        body.ruleConfig = JSON.stringify(body.ruleConfig);
      }
      const { sets, params } = buildUpdateSets(body, {
        ruleName: 'rule_name',
        ruleType: 'rule_type',
        targetEntity: 'target_entity',
        ruleConfig: 'rule_config',
        weight: 'weight',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新的字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator, id);

      await withTransaction(async (conn) => {
        await conn.execute(
          `UPDATE dg_business_rule SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`,
          params,
        );
        await recordChange(conn, {
          bizType: 'business_rule',
          bizId: id,
          changeType: 'update',
          before: ruleMapper(current),
          after: { ...ruleMapper(current), ...body },
          operator: req.ctx.operator,
        });
      });
      success(res, ruleMapper(await findOne('dg_business_rule', id)), req);
    }),
  );

  router.delete(
    '/rules/:id',
    write,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_business_rule', id);
      ensure(current, '业务规则不存在');
      await withTransaction(async (conn) => {
        await conn.execute(
          'UPDATE dg_business_rule SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
          [formatNow(), req.ctx.operator, id],
        );
        await recordChange(conn, {
          bizType: 'business_rule',
          bizId: id,
          changeType: 'delete',
          before: ruleMapper(current),
          after: null,
          operator: req.ctx.operator,
        });
      });
      success(res, { id }, req);
    }),
  );

  router.post(
    '/rules/:id/test',
    requirePerm('governance:execute'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findOne('dg_business_rule', id);
      ensure(current, '业务规则不存在');
      const records = req.body?.records;
      ensure(Array.isArray(records) && records.length > 0, 'records 必须是非空数组');
      ensure(records.length <= 1000, '单次试算最多 1000 条');

      let result;
      try {
        result = evaluateRule(current, records);
      } catch (error) {
        throw new AppError('DG-4003', error.message);
      }
      result.ruleCode = current.rule_code;
      result.ruleName = current.rule_name;
      success(res, result, req);
    }),
  );

  return router;
}

module.exports = { createStandardRouter };
