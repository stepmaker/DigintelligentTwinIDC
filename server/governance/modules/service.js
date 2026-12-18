/**
 * S3 资产台账与导出
 *
 * 覆盖：台账多条件分页查询（排序白名单）、CSV 流式导出（UTF-8 BOM）。
 * 台账数据来源于 S2 采集写入的 dg_asset。
 */
const express = require('express');
const { createHash } = require('node:crypto');
const { query } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { resolveScope, applyScope } = require('../engines/scope');

/** 排序白名单：前端字段 → 数据库列 */
const SORT_FIELDS = Object.freeze({
  id: 'id',
  entityType: 'entity_type',
  assetCode: 'asset_code',
  assetName: 'asset_name',
  datacenterCode: 'datacenter_code',
  cabinetCode: 'cabinet_code',
  qualityStatus: 'quality_status',
  lastSyncTime: 'last_sync_time',
  updateTime: 'update_time',
});

const MAX_EXPORT_ROWS = 50000;
const EXPORT_BATCH = 1000;
/** 支持字段级脱敏的台账列（数据库列名） */
const MASKABLE_FIELDS = Object.freeze([
  'asset_code',
  'asset_name',
  'serial_number',
  'management_ip',
  'owner',
]);
const CSV_HEADER = [
  '实体类型',
  'iTop类',
  '资产编码',
  '资产名称',
  '序列号',
  '管理IP',
  '数据中心编码',
  '机柜编码',
  '状态',
  '负责人',
  '质量状态',
  '最近同步时间',
].join(',');

const assetMapper = (row) => ({
  id: row.id,
  entityType: row.entity_type,
  externalId: row.external_id,
  itopClass: row.itop_class,
  assetCode: row.asset_code,
  assetName: row.asset_name,
  serialNumber: row.serial_number,
  managementIp: row.management_ip,
  datacenterCode: row.datacenter_code,
  cabinetCode: row.cabinet_code,
  uStart: row.u_start,
  uEnd: row.u_end,
  status: row.status,
  owner: row.owner,
  qualityStatus: row.quality_status,
  lastSyncTime: row.last_sync_time,
  createTime: row.create_time,
  updateTime: row.update_time,
});

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** 仅允许白名单字段排序，默认 id DESC */
function parseSort(params) {
  const column = SORT_FIELDS[params.sortField] || 'id';
  const order = String(params.sortOrder || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  return `${column} ${order}`;
}

/** 台账筛选条件，查询与导出共用，保证口径一致 */
function buildLedgerWhere(params, scope = null) {
  const where = ['deleted = 0'];
  const values = [];

  if (params.entityType) {
    where.push('entity_type = ?');
    values.push(params.entityType);
  }
  if (params.itopClass) {
    where.push('itop_class = ?');
    values.push(params.itopClass);
  }
  if (params.datacenterCode) {
    where.push('datacenter_code = ?');
    values.push(params.datacenterCode);
  }
  if (params.cabinetCode) {
    where.push('cabinet_code = ?');
    values.push(params.cabinetCode);
  }
  if (params.qualityStatus) {
    where.push('quality_status = ?');
    values.push(params.qualityStatus);
  }
  if (params.status) {
    where.push('status = ?');
    values.push(params.status);
  }
  // 标签过滤与地图口径一致：标签挂在元数据上，按 iTop 类关联
  if (params.tagId && /^\d+$/.test(String(params.tagId))) {
    where.push(
      `EXISTS (SELECT 1 FROM dg_metadata m
                 JOIN dg_tag_rel tr ON tr.metadata_id = m.id
                WHERE m.deleted = 0 AND tr.tag_id = ? AND m.itop_class = dg_asset.itop_class)`,
    );
    values.push(Number(params.tagId));
  }
  if (params.keyword) {
    where.push(
      '(asset_code LIKE ? OR asset_name LIKE ? OR external_id LIKE ? OR serial_number LIKE ? OR management_ip LIKE ?)',
    );
    const like = `%${params.keyword}%`;
    values.push(like, like, like, like, like);
  }

  applyScope(where, values, scope);

  return { clause: where.join(' AND '), values };
}

function csvCell(value) {
  if (value === undefined || value === null) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsvRow(row, rules = null) {
  return [
    row.entity_type,
    row.itop_class,
    maskCell(row.asset_code, 'asset_code', rules),
    maskCell(row.asset_name, 'asset_name', rules),
    maskCell(row.serial_number, 'serial_number', rules),
    maskCell(row.management_ip, 'management_ip', rules),
    row.datacenter_code,
    row.cabinet_code,
    row.status,
    maskCell(row.owner, 'owner', rules),
    row.quality_status,
    row.last_sync_time,
  ]
    .map(csvCell)
    .join(',');
}

/* ---------------------------------------------------------------------------
 * §8.8 分类分级：L3/L4 字段脱敏、L4 禁止导出、L3 导出审批
 * ------------------------------------------------------------------------- */

/** 读取分类分级规则；表未迁移时返回空规则，不影响既有台账能力 */
async function loadDataClassRules() {
  const entityLevels = new Map();
  const fieldRules = new Map();
  try {
    const rows = await query(
      `SELECT target_type, entity_code, field_code, data_level, mask_policy
         FROM dg_data_class WHERE deleted = 0 ORDER BY id`,
    );
    for (const row of rows) {
      const level = String(row.data_level || 'L2').toUpperCase();
      if (row.target_type === 'entity' && row.entity_code) {
        entityLevels.set(row.entity_code, level);
      }
      if (row.target_type === 'field' && row.field_code) {
        fieldRules.set(row.field_code, {
          level,
          maskPolicy: String(row.mask_policy || 'none').toLowerCase(),
        });
      }
    }
  } catch (error) {
    console.warn('[ledger] 分类分级规则读取失败，按未分级处理:', error.message);
  }
  return { entityLevels, fieldRules };
}

/** 字段脱敏：L3/L4 且策略不为 none 时生效；策略为 none 时按 mask 兜底 */
function maskValue(value, policy) {
  if (value === undefined || value === null || value === '') return value;
  const text = String(value);
  switch (policy) {
    case 'hash':
      return `H_${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
    case 'tokenize':
      return `T_${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;
    case 'encrypt':
      return '[ENCRYPTED]';
    default:
      if (text.length <= 4) return '***';
      return `${text.slice(0, 2)}${'*'.repeat(Math.max(1, text.length - 4))}${text.slice(-2)}`;
  }
}

function classifyField(rules, fieldCode) {
  if (!rules) return null;
  const rule = rules.fieldRules.get(fieldCode);
  if (!rule) return null;
  if (rule.level !== 'L3' && rule.level !== 'L4') return null;
  return rule;
}

function maskCell(value, fieldCode, rules) {
  const rule = classifyField(rules, fieldCode);
  if (!rule) return value;
  const policy = rule.maskPolicy === 'none' ? 'mask' : rule.maskPolicy;
  return maskValue(value, policy);
}

/** 台账列表脱敏（camelCase 输出） */
function maskAssetRow(mapperRow, rules) {
  const mapping = {
    assetCode: 'asset_code',
    assetName: 'asset_name',
    serialNumber: 'serial_number',
    managementIp: 'management_ip',
    owner: 'owner',
  };
  const output = { ...mapperRow };
  for (const [key, column] of Object.entries(mapping)) {
    output[key] = maskCell(mapperRow[key], column, rules);
  }
  return output;
}

/**
 * 导出策略：L4 命中即拒绝；L3 命中要求审批单号。
 * 仅统计导出实际涉及的实体类型与列，避免一刀切。
 */
function evaluateExportPolicy(rules, entityTypes, fieldCodes) {
  const l4Entities = entityTypes.filter((type) => rules.entityLevels.get(type) === 'L4');
  const l3Entities = entityTypes.filter((type) => rules.entityLevels.get(type) === 'L3');
  const l4Fields = fieldCodes.filter(
    (field) => rules.fieldRules.get(field)?.level === 'L4',
  );
  const l3Fields = fieldCodes.filter(
    (field) => rules.fieldRules.get(field)?.level === 'L3',
  );
  return {
    blocked: l4Entities.length > 0 || l4Fields.length > 0,
    approvalRequired: l3Entities.length > 0 || l3Fields.length > 0,
    l4Entities,
    l4Fields,
    l3Entities,
    l3Fields,
  };
}

function compactNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/**
 * 台账统计：按实体类型、iTop 类、机房、机柜、质量状态聚合
 * 用于数据地图卡片和台账层级钻取
 */
async function fetchLedgerStats(scope = null) {
  const where = ['deleted = 0'];
  const values = [];
  applyScope(where, values, scope);
  const clause = where.join(' AND ');

  const [totalRow, typeRows, classRows, dcRows, cabinetRows, qualityRows, statusRows] =
    await Promise.all([
      query(`SELECT COUNT(*) AS c FROM dg_asset WHERE ${clause}`, values),
      query(
        `SELECT entity_type AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} GROUP BY entity_type`,
        values,
      ),
      query(
        `SELECT itop_class AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} GROUP BY itop_class`,
        values,
      ),
      query(
        `SELECT datacenter_code AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} AND datacenter_code IS NOT NULL GROUP BY datacenter_code`,
        values,
      ),
      query(
        `SELECT cabinet_code AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} AND cabinet_code IS NOT NULL GROUP BY cabinet_code`,
        values,
      ),
      query(
        `SELECT quality_status AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} GROUP BY quality_status`,
        values,
      ),
      query(
        `SELECT status AS \`group\`, COUNT(*) AS c FROM dg_asset WHERE ${clause} AND status IS NOT NULL GROUP BY status`,
        values,
      ),
    ]);

  const toMap = (rows) => {
    const map = {};
    for (const row of rows) map[row.group] = Number(row.c);
    return map;
  };

  return {
    total: Number(totalRow[0]?.c || 0),
    byEntityType: toMap(typeRows),
    byItopClass: toMap(classRows),
    byDatacenter: toMap(dcRows),
    byCabinet: toMap(cabinetRows),
    byQuality: toMap(qualityRows),
    byStatus: toMap(statusRows),
  };
}

function createServiceRouter() {
  const router = express.Router();

  router.use(requirePerm('governance:read'));

  // 台账统计（地图卡片、钻取入口共用）
  router.get(
    '/ledger/stats',
    asyncHandler(async (req, res) => {
      const scope = await resolveScope(req.ctx);
      const stats = await fetchLedgerStats(scope);
      success(res, stats, req);
    }),
  );

  // 台账分页
  router.get(
    '/ledger',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const scope = await resolveScope(req.ctx);
      const { clause, values } = buildLedgerWhere(req.query, scope);
      const orderBy = parseSort(req.query);

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_asset WHERE ${clause}`,
        values,
      );
      const rows = await query(
        `SELECT * FROM dg_asset WHERE ${clause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
        [...values, pageSize, offset],
      );
      const rules = await loadDataClassRules();

      success(
        res,
        {
          list: rows.map((row) => maskAssetRow(assetMapper(row), rules)),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // CSV 导出：流式分批查询，文件名 台账_{yyyyMMddHHmm}.csv
  router.get(
    '/ledger/export',
    requirePerm('governance:export'),
    asyncHandler(async (req, res) => {
      const scope = await resolveScope(req.ctx);
      const { clause, values } = buildLedgerWhere(req.query, scope);
      const orderBy = parseSort(req.query);

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_asset WHERE ${clause}`,
        values,
      );
      const total = Number(countRows[0]?.total || 0);
      if (total > MAX_EXPORT_ROWS) {
        throw new AppError(
          'DG-4001',
          `导出数据 ${total} 行超过单次上限 ${MAX_EXPORT_ROWS} 行，请缩小筛选范围`,
          400,
          { total, maxRows: MAX_EXPORT_ROWS },
        );
      }

      // §8.8：L4 禁止导出；L3 需审批单号（approvalId 会随请求路径写入操作日志）
      const rules = await loadDataClassRules();
      const typeRows = await query(
        `SELECT DISTINCT entity_type FROM dg_asset WHERE ${clause}`,
        values,
      );
      const policy = evaluateExportPolicy(
        rules,
        typeRows.map((row) => row.entity_type).filter(Boolean),
        MASKABLE_FIELDS,
      );
      if (policy.blocked) {
        throw new AppError('DG-4031', 'L4 核心数据禁止导出', 403, policy);
      }
      const approvalId = String(req.query.approvalId || '').trim();
      if (policy.approvalRequired && !approvalId) {
        throw new AppError('DG-4032', 'L3 敏感数据导出需提供审批单号 approvalId', 403, policy);
      }
      if (approvalId.length > 64) {
        throw new AppError('DG-4001', 'approvalId 长度不能超过 64', 400);
      }
      if (approvalId) res.setHeader('X-DG-Export-Approval', approvalId);

      const filename = `台账_${compactNow()}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ledger_${compactNow()}.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );

      try {
        res.write('\uFEFF');
        res.write(`${CSV_HEADER}\r\n`);

        let offset = 0;
        while (offset < total) {
          const rows = await query(
            `SELECT * FROM dg_asset WHERE ${clause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
            [...values, EXPORT_BATCH, offset],
          );
          if (rows.length === 0) break;
          const chunk = rows.map((row) => toCsvRow(row, rules)).join('\r\n');
          if (!res.write(`${chunk}\r\n`)) {
            await new Promise((resolve) => res.once('drain', resolve));
          }
          offset += rows.length;
        }
        res.end();
      } catch (error) {
        // 已开始输出时无法再返回 JSON 错误，直接断开避免生成残缺文件
        if (res.headersSent) {
          res.end();
          return;
        }
        throw error;
      }
    }),
  );

  return router;
}

module.exports = {
  SORT_FIELDS,
  MAX_EXPORT_ROWS,
  MASKABLE_FIELDS,
  buildLedgerWhere,
  parseSort,
  csvCell,
  loadDataClassRules,
  maskValue,
  maskAssetRow,
  evaluateExportPolicy,
  fetchLedgerStats,
  createServiceRouter,
};
