/**
 * 技术资产台账（方案 8 / T1）
 *
 *   GET    /assets                        分页检索（关键字/分类/状态/关键度）
 *   POST   /assets                        登记资产（编码唯一，冲突 409）
 *   POST   /assets/import                 CSV 批量导入（逐行返回失败原因）
 *   GET    /assets/import/template        CSV 模板下载
 *   GET    /assets/:code                  详情聚合（资产/版本/制品/依赖摘要/审计）
 *   PUT    /assets/:code                  编辑（字段白名单）
 *   POST   /assets/:code/status           生命周期流转（非法流转 409）
 *   GET    /assets/:code/versions         版本与制品（时间倒序）
 *   POST   /assets/:code/versions         登记版本（不可变，重复 409）
 *   POST   /versions/:id/verify           版本校验留痕
 *   GET    /assets/:code/dependencies     依赖拓扑（上下游 + 层级）
 *   POST   /assets/:code/dependencies/report  上报依赖边（幂等写 dg_lineage）
 *
 * 约束：
 *   - tech_asset 为唯一权威台账，设备/数据资产只引用不复制；
 *   - 映射 dg_asset_id / ops_device_id 必须存在且 deleted=0；
 *   - 写操作由 ops_oper_log 中间件留痕，resource 由路径首段派生为 tech-assets。
 */
const express = require('express');
const { query, withTransaction, getGovernanceSchema } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const {
  paging,
  formatNow,
  ensure,
  normalizeKeyword,
} = require('../../ops/common/utils');
const {
  ASSET_CATEGORIES,
  PROVIDER_TYPES,
  VERSION_STATUS,
  ARTIFACT_TYPES,
  SIGNATURE_STATUS,
  assertEnum,
  assertTransition,
  assertLifecycleTransition,
} = require('../engines/state-machine');
const { getTechConfig } = require('../config');
const {
  getDependencyGraph,
  reportDependencies,
} = require('../engines/dependency');

const ASSET_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,64}$/;
const VERSION_PATTERN = /^\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const IMAGE_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const FIELD_LABELS = {
  assetCode: '资产编码',
  assetName: '资产名称',
  category: '资产分类',
  subType: '子类型',
  providerType: '提供者类型',
  licenseCode: '许可证',
  currentVersion: '当前版本',
  criticality: '关键度',
  xinchuangFlag: '信创标记',
  riskLevel: '风险等级',
  owner: '责任人',
  department: '归属部门',
  dgAssetId: '数据资产映射',
  opsDeviceId: '设备映射',
  description: '描述',
  version: '版本号',
};

const MAX_LENGTH = {
  assetName: 128,
  subType: 32,
  licenseCode: 64,
  currentVersion: 64,
  owner: 64,
  department: 64,
  description: 512,
  notes: 512,
};

/** CSV 导入模板列（顺序即模板列顺序） */
const ASSET_IMPORT_COLUMNS = Object.freeze([
  'asset_code',
  'asset_name',
  'category',
  'sub_type',
  'provider_type',
  'license_code',
  'current_version',
  'criticality',
  'xinchuang_flag',
  'risk_level',
  'owner',
  'department',
  'dg_asset_id',
  'ops_device_id',
  'description',
]);

const VERSION_TRANSITIONS = Object.freeze({
  draft: ['verified', 'deprecated'],
  verified: ['deprecated'],
  deprecated: [],
});

/* ----------------------------- 通用校验 ----------------------------- */

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function trimOrNull(value, max, label) {
  if (!hasValue(value)) return null;
  const text = String(value).trim();
  if (max && text.length > max) {
    throw new OpsError('OPS-4001', `${label}长度不能超过 ${max}`, 400);
  }
  return text;
}

function toEnum(value, allowed, label) {
  assertEnum(String(value), allowed, label);
  return String(value);
}

function toLevel(value, label, defaultValue) {
  if (!hasValue(value)) {
    if (defaultValue === undefined) throw new OpsError('OPS-4001', `${label}不能为空`, 400);
    return defaultValue;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3) {
    throw new OpsError('OPS-4001', `${label}必须为 1/2/3`, 400);
  }
  return parsed;
}

function toFlag(value) {
  if (!hasValue(value)) return 0;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return 1;
  if (['0', 'false', 'no', 'off'].includes(text)) return 0;
  throw new OpsError('OPS-4001', `${FIELD_LABELS.xinchuangFlag}必须为 0/1`, 400);
}

function normalizeVersionNumber(value) {
  const text = String(value || '').trim();
  if (!text) throw new OpsError('OPS-4001', '版本号不能为空', 400);
  if (text.length > MAX_LENGTH.currentVersion) {
    throw new OpsError('OPS-4001', `版本号长度不能超过 ${MAX_LENGTH.currentVersion}`, 400);
  }
  if (text.toLowerCase() === 'latest') {
    throw new OpsError('OPS-4001', '版本号禁止使用 latest，请填写语义化版本', 400);
  }
  if (!VERSION_PATTERN.test(text)) {
    throw new OpsError('OPS-4001', `版本号格式非法：${text}（示例 1.0.0）`, 400);
  }
  return text;
}

function normalizeSha256(value, label) {
  const text = String(value || '').trim().toLowerCase();
  if (!SHA256_PATTERN.test(text)) {
    throw new OpsError('OPS-4001', `${label}必须为 64 位十六进制 sha256`, 400);
  }
  return text;
}

function normalizeDigest(value) {
  if (!hasValue(value)) return null;
  const text = String(value).trim().toLowerCase();
  if (!IMAGE_DIGEST_PATTERN.test(text)) {
    throw new OpsError('OPS-4001', '镜像 digest 必须形如 sha256:<64位十六进制>', 400);
  }
  return text;
}

function normalizeDate(value, label) {
  if (!hasValue(value)) return null;
  const text = String(value).trim();
  if (!DATE_PATTERN.test(text)) {
    throw new OpsError('OPS-4001', `${label}必须为 YYYY-MM-DD`, 400);
  }
  return text;
}

/** 校验登记/编辑入参；partial=true 时只校验出现的字段 */
function validateAssetPayload(body = {}, options = {}) {
  const partial = Boolean(options.partial);
  const result = {};
  if (!partial) {
    for (const key of ['assetCode', 'assetName', 'category', 'providerType', 'criticality', 'owner']) {
      if (!hasValue(body[key])) {
        throw new OpsError('OPS-4001', `${FIELD_LABELS[key]}不能为空`, 400);
      }
    }
    const assetCode = String(body.assetCode).trim();
    if (!ASSET_CODE_PATTERN.test(assetCode)) {
      throw new OpsError('OPS-4001', `资产编码需为 2-64 位字母/数字/._-：${assetCode}`, 400);
    }
    result.assetCode = assetCode;
    result.assetName = trimOrNull(body.assetName, MAX_LENGTH.assetName, FIELD_LABELS.assetName);
    result.category = toEnum(body.category, ASSET_CATEGORIES, FIELD_LABELS.category);
    result.providerType = toEnum(body.providerType, PROVIDER_TYPES, FIELD_LABELS.providerType);
    result.criticality = toLevel(body.criticality, FIELD_LABELS.criticality);
    result.owner = trimOrNull(body.owner, MAX_LENGTH.owner, FIELD_LABELS.owner);
  } else {
    if (body.assetName !== undefined) {
      ensure(hasValue(body.assetName), '资产名称不能为空');
      result.assetName = trimOrNull(body.assetName, MAX_LENGTH.assetName, FIELD_LABELS.assetName);
    }
    if (body.category !== undefined) {
      result.category = toEnum(body.category, ASSET_CATEGORIES, FIELD_LABELS.category);
    }
    if (body.providerType !== undefined) {
      result.providerType = toEnum(body.providerType, PROVIDER_TYPES, FIELD_LABELS.providerType);
    }
    if (body.criticality !== undefined) {
      result.criticality = toLevel(body.criticality, FIELD_LABELS.criticality);
    }
    if (body.owner !== undefined) {
      ensure(hasValue(body.owner), '责任人不能为空');
      result.owner = trimOrNull(body.owner, MAX_LENGTH.owner, FIELD_LABELS.owner);
    }
  }

  const stringFields = [
    ['subType', MAX_LENGTH.subType],
    ['licenseCode', MAX_LENGTH.licenseCode],
    ['department', MAX_LENGTH.department],
    ['description', MAX_LENGTH.description],
  ];
  for (const [key, max] of stringFields) {
    if (body[key] !== undefined) result[key] = trimOrNull(body[key], max, FIELD_LABELS[key]);
  }
  if (body.currentVersion !== undefined) {
    result.currentVersion = hasValue(body.currentVersion)
      ? normalizeVersionNumber(body.currentVersion)
      : null;
  }
  if (body.xinchuangFlag !== undefined) result.xinchuangFlag = toFlag(body.xinchuangFlag);
  if (body.riskLevel !== undefined) {
    result.riskLevel = toLevel(body.riskLevel, FIELD_LABELS.riskLevel, 3);
  }

  for (const key of ['dgAssetId', 'opsDeviceId']) {
    if (body[key] === undefined) continue;
    if (!hasValue(body[key])) {
      result[key] = null;
      continue;
    }
    const parsed = Number(body[key]);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new OpsError('OPS-4001', `${FIELD_LABELS[key]}必须为正整数`, 400);
    }
    result[key] = parsed;
  }
  return result;
}

function validateArtifactPayload(body = {}) {
  const artifactType = toEnum(body.artifactType, ARTIFACT_TYPES, '制品类型');
  const uri = trimOrNull(body.uri, 512, '制品地址');
  if (!uri) throw new OpsError('OPS-4001', '制品地址不能为空', 400);
  if (/^https?:\/\//i.test(uri)) {
    throw new OpsError('OPS-4001', `制品地址必须为内网存储引用，禁止公网地址：${uri}`, 400);
  }
  const sha256 = normalizeSha256(body.sha256, '制品摘要');
  const sizeBytes = hasValue(body.sizeBytes) ? Number(body.sizeBytes) : null;
  if (sizeBytes !== null && (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0)) {
    throw new OpsError('OPS-4001', '制品大小必须为非负整数', 400);
  }
  return {
    artifactType,
    uri,
    sha256,
    sizeBytes,
    sbomChecksum: hasValue(body.sbomChecksum)
      ? normalizeSha256(body.sbomChecksum, 'SBOM 校验和')
      : null,
    signatureStatus: body.signatureStatus
      ? toEnum(body.signatureStatus, SIGNATURE_STATUS, '签名状态')
      : 'unsigned',
  };
}

function validateVersionPayload(body = {}) {
  const version = normalizeVersionNumber(body.version);
  const releaseDate = normalizeDate(body.releaseDate, '发布日期');
  const eolDate = normalizeDate(body.eolDate, '停止维护日期');
  if (releaseDate && eolDate && eolDate < releaseDate) {
    throw new OpsError('OPS-4001', '停止维护日期不得早于发布日期', 400);
  }
  const artifacts = body.artifacts === undefined ? [] : body.artifacts;
  if (!Array.isArray(artifacts)) {
    throw new OpsError('OPS-4001', 'artifacts 必须为数组', 400);
  }
  if (artifacts.length > 20) {
    throw new OpsError('OPS-4001', '单次登记制品不能超过 20 个', 400);
  }
  return {
    version,
    releaseDate,
    eolDate,
    imageDigest: normalizeDigest(body.imageDigest),
    artifactChecksum: hasValue(body.artifactChecksum)
      ? normalizeSha256(body.artifactChecksum, '主制品摘要')
      : null,
    notes: trimOrNull(body.notes, MAX_LENGTH.notes, '备注'),
    artifacts: artifacts.map((item) => validateArtifactPayload(item)),
  };
}

/** CSV：去除 BOM + RFC4180 解析 */
function parseCsv(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const cleaned = rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ''));
  if (cleaned.length === 0) return { headers: [], records: [] };
  const headers = cleaned[0].map((item) => String(item).trim());
  const records = cleaned.slice(1).map((cells, index) => {
    const values = {};
    headers.forEach((header, columnIndex) => {
      values[header] = cells[columnIndex] === undefined ? '' : String(cells[columnIndex]).trim();
    });
    return { rowNo: index + 2, values };
  });
  return { headers, records };
}

function escapeCsv(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildImportTemplateCsv() {
  const example = [
    'DEMO-TECH-TPL-001',
    '模板示例组件',
    'platform',
    'mq',
    'open_source',
    'Apache-2.0',
    '1.0.0',
    '2',
    '0',
    '2',
    'engineer',
    '平台架构部',
    '',
    '',
    '仅示例行，导入前请删除',
  ];
  const lines = [ASSET_IMPORT_COLUMNS.join(','), example.map(escapeCsv).join(',')];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * CSV 行校验（纯函数）。
 * @param {Array} records parseCsv 的 records
 * @param {object} context {existingCodes:Set, dgAssetIds:Set, opsDeviceIds:Set}
 */
function validateImportRecords(records, context = {}) {
  const errors = [];
  const rows = [];
  const seen = new Map();
  for (const record of records) {
    const values = record.values || {};
    const rowErrors = [];
    const addError = (field, errorCode, message) => {
      rowErrors.push({ rowNo: record.rowNo, field, errorCode, message });
    };
    const get = (code) => String(values[code] ?? '').trim();

    let parsed = {};
    try {
      parsed = validateAssetPayload({
        assetCode: get('asset_code'),
        assetName: get('asset_name'),
        category: get('category'),
        subType: get('sub_type'),
        providerType: get('provider_type'),
        licenseCode: get('license_code'),
        currentVersion: get('current_version'),
        criticality: get('criticality'),
        xinchuangFlag: get('xinchuang_flag'),
        riskLevel: get('risk_level'),
        owner: get('owner'),
        department: get('department'),
        dgAssetId: get('dg_asset_id'),
        opsDeviceId: get('ops_device_id'),
        description: get('description'),
      });
    } catch (error) {
      addError('row', 'IMP_FIELD', error.message);
    }

    if (parsed.assetCode) {
      if (seen.has(parsed.assetCode)) {
        addError(
          'asset_code',
          'IMP_DUPLICATE_IN_FILE',
          `文件内资产编码重复：${parsed.assetCode}（首次出现第 ${seen.get(parsed.assetCode)} 行）`,
        );
      } else {
        seen.set(parsed.assetCode, record.rowNo);
      }
      if (context.existingCodes?.has(parsed.assetCode)) {
        addError('asset_code', 'IMP_DUPLICATE_KEY', `资产编码已存在：${parsed.assetCode}`);
      }
    }
    if (parsed.dgAssetId && context.dgAssetIds && !context.dgAssetIds.has(parsed.dgAssetId)) {
      addError('dg_asset_id', 'IMP_MAPPING', `数据资产不存在或已删除：${parsed.dgAssetId}`);
    }
    if (parsed.opsDeviceId && context.opsDeviceIds && !context.opsDeviceIds.has(parsed.opsDeviceId)) {
      addError('ops_device_id', 'IMP_MAPPING', `设备不存在或已删除：${parsed.opsDeviceId}`);
    }

    errors.push(...rowErrors);
    if (rowErrors.length === 0) rows.push({ rowNo: record.rowNo, asset: parsed });
  }
  return {
    rows,
    errors,
    total: records.length,
    validCount: rows.length,
    invalidCount: records.length - rows.length,
  };
}

/* ----------------------------- 数据映射 ----------------------------- */

const ASSET_SELECT = `SELECT id, asset_code, asset_name, category, sub_type, provider_type,
       license_code, current_version, criticality, lifecycle_status, xinchuang_flag,
       risk_level, owner, department, dg_asset_id, ops_device_id, description,
       create_by, create_time, update_by, update_time
  FROM tech_asset`;

function mapAssetRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    category: row.category,
    subType: row.sub_type,
    providerType: row.provider_type,
    licenseCode: row.license_code,
    currentVersion: row.current_version,
    criticality: Number(row.criticality),
    lifecycleStatus: row.lifecycle_status,
    xinchuangFlag: Number(row.xinchuang_flag),
    riskLevel: Number(row.risk_level),
    owner: row.owner,
    department: row.department,
    dgAssetId: row.dg_asset_id === null ? null : Number(row.dg_asset_id),
    opsDeviceId: row.ops_device_id === null ? null : Number(row.ops_device_id),
    description: row.description,
    createBy: row.create_by,
    createTime: row.create_time,
    updateBy: row.update_by,
    updateTime: row.update_time,
  };
}

function mapVersionRow(row) {
  return {
    id: Number(row.id),
    assetId: Number(row.asset_id),
    version: row.version,
    releaseDate: row.release_date,
    eolDate: row.eol_date,
    imageDigest: row.image_digest,
    artifactChecksum: row.artifact_checksum,
    status: row.status,
    verifiedBy: row.verified_by,
    verifiedAt: row.verified_at,
    notes: row.notes,
    createBy: row.create_by,
    createTime: row.create_time,
    updateTime: row.update_time,
    artifacts: [],
  };
}

function mapArtifactRow(row) {
  return {
    id: Number(row.id),
    assetVersionId: Number(row.asset_version_id),
    artifactType: row.artifact_type,
    uri: row.uri,
    sha256: row.sha256,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    sbomChecksum: row.sbom_checksum,
    signatureStatus: row.signature_status,
    createBy: row.create_by,
    createTime: row.create_time,
  };
}

async function loadAsset(code) {
  const rows = await query(`${ASSET_SELECT} WHERE asset_code = ? AND deleted = 0 LIMIT 1`, [code]);
  if (!rows[0]) throw new OpsError('OPS-4040', `技术资产不存在：${code}`, 404);
  return rows[0];
}

/**
 * 映射必须存在且未删除：dg_asset 在治理库，设备映射取运维库资产投影 ops_asset_ref
 * （字段名沿用方案口径 ops_device_id，落地表为 ops_asset_ref）。
 */
async function assertMappings({ dgAssetId, opsDeviceId }) {
  if (dgAssetId) {
    const schema = String(getGovernanceSchema() || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '');
    const rows = await query(
      `SELECT id FROM \`${schema}\`.dg_asset WHERE id = ? AND deleted = 0`,
      [dgAssetId],
    );
    if (!rows[0]) {
      throw new OpsError('OPS-4001', `数据资产映射无效（dg_asset 不存在或已删除）：${dgAssetId}`, 400);
    }
  }
  if (opsDeviceId) {
    const rows = await query(
      'SELECT id FROM ops_asset_ref WHERE id = ? AND deleted = 0',
      [opsDeviceId],
    );
    if (!rows[0]) {
      throw new OpsError(
        'OPS-4001',
        `设备映射无效（ops_asset_ref 不存在或已删除）：${opsDeviceId}`,
        400,
      );
    }
  }
}

async function loadVersions(assetId, { withArtifacts = true } = {}) {
  const rows = await query(
    `SELECT * FROM tech_asset_version WHERE asset_id = ?
      ORDER BY COALESCE(release_date, '1970-01-01') DESC, id DESC`,
    [assetId],
  );
  const versions = rows.map(mapVersionRow);
  if (!withArtifacts || versions.length === 0) return versions;
  const ids = versions.map((item) => item.id);
  const placeholders = ids.map(() => '?').join(', ');
  const artifacts = await query(
    `SELECT * FROM tech_artifact WHERE asset_version_id IN (${placeholders})
      ORDER BY id ASC`,
    ids,
  );
  const grouped = new Map();
  for (const row of artifacts) {
    const item = mapArtifactRow(row);
    const list = grouped.get(item.assetVersionId) || [];
    list.push(item);
    grouped.set(item.assetVersionId, list);
  }
  for (const version of versions) {
    version.artifacts = grouped.get(version.id) || [];
  }
  return versions;
}

function assertVersionTransition(from, to) {
  return assertTransition(VERSION_TRANSITIONS, from, to, '版本状态');
}

/* ----------------------------- 路由实现 ----------------------------- */

function createAssetsRouter() {
  const router = express.Router();

  /* ------------------------------ 列表 ------------------------------ */

  router.get(
    '/assets',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['deleted = 0'];
      const params = [];
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(asset_code LIKE ? OR asset_name LIKE ? OR owner LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      if (hasValue(req.query.category)) {
        where.push('category = ?');
        params.push(String(req.query.category));
      }
      if (hasValue(req.query.lifecycleStatus)) {
        where.push('lifecycle_status = ?');
        params.push(String(req.query.lifecycleStatus));
      }
      if (hasValue(req.query.criticality)) {
        where.push('criticality = ?');
        params.push(Number(req.query.criticality));
      }
      if (hasValue(req.query.providerType)) {
        where.push('provider_type = ?');
        params.push(String(req.query.providerType));
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, countRows] = await Promise.all([
        query(
          `${ASSET_SELECT} ${whereSql}
            ORDER BY update_time DESC, id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(`SELECT COUNT(*) AS total FROM tech_asset ${whereSql}`, params),
      ]);
      success(
        res,
        {
          list: rows.map(mapAssetRow),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  /* ------------------------------ 登记 ------------------------------ */

  router.post(
    '/assets',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const payload = validateAssetPayload(req.body || {});
      const existed = await query(
        'SELECT id FROM tech_asset WHERE asset_code = ? AND deleted = 0 LIMIT 1',
        [payload.assetCode],
      );
      if (existed[0]) {
        throw new OpsError('OPS-4091', `资产编码已存在：${payload.assetCode}`, 409);
      }
      await assertMappings(payload);
      const now = formatNow();
      const operator = req.ctx?.operator || 'system';
      const result = await query(
        `INSERT INTO tech_asset
           (asset_code, asset_name, category, sub_type, provider_type, license_code,
            current_version, criticality, lifecycle_status, xinchuang_flag, risk_level,
            owner, department, dg_asset_id, ops_device_id, description,
            deleted, create_by, create_time, update_by, update_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [
          payload.assetCode,
          payload.assetName,
          payload.category,
          payload.subType ?? null,
          payload.providerType,
          payload.licenseCode ?? null,
          payload.currentVersion ?? null,
          payload.criticality,
          payload.xinchuangFlag ?? 0,
          payload.riskLevel ?? 3,
          payload.owner,
          payload.department ?? null,
          payload.dgAssetId ?? null,
          payload.opsDeviceId ?? null,
          payload.description ?? null,
          operator,
          now,
          operator,
          now,
        ],
      );
      const rows = await query(`${ASSET_SELECT} WHERE id = ?`, [result.insertId]);
      success(res, { asset: mapAssetRow(rows[0]) }, req);
    }),
  );

  /* --------------------------- CSV 导入 --------------------------- */

  router.get(
    '/assets/import/template',
    requireOpsPerm('tech:read'),
    (req, res) => {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="tech-assets-template.csv"',
      );
      res.send(buildImportTemplateCsv());
    },
  );

  router.post(
    '/assets/import',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const { content, fileName = 'assets.csv' } = req.body || {};
      if (!hasValue(content)) {
        throw new OpsError('OPS-4001', '导入内容为空，请上传 CSV 文件', 400);
      }
      const buffer = Buffer.from(String(content), 'utf8');
      const limit = getTechConfig().scan.maxBatchBytes;
      if (buffer.length > limit) {
        throw new OpsError('OPS-4001', `导入文件超过 ${Math.floor(limit / 1024)}KB`, 400);
      }
      const parsed = parseCsv(content);
      if (parsed.records.length === 0) {
        throw new OpsError('OPS-4001', 'CSV 没有数据行', 400);
      }
      const missing = ASSET_IMPORT_COLUMNS.filter((code) => !parsed.headers.includes(code));
      const unknown = parsed.headers.filter((code) => !ASSET_IMPORT_COLUMNS.includes(code));
      if (missing.length > 0 || unknown.length > 0) {
        throw new OpsError(
          'OPS-4001',
          `表头与模板不一致：${[
            missing.length ? `缺少 ${missing.join(',')}` : '',
            unknown.length ? `未知 ${unknown.join(',')}` : '',
          ]
            .filter(Boolean)
            .join('；')}`,
          400,
        );
      }

      const schema = String(getGovernanceSchema() || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '');
      const [existingRows, dgRows, deviceRows] = await Promise.all([
        query('SELECT asset_code FROM tech_asset WHERE deleted = 0'),
        query(`SELECT id FROM \`${schema}\`.dg_asset WHERE deleted = 0`),
        query('SELECT id FROM ops_asset_ref WHERE deleted = 0'),
      ]);
      const validation = validateImportRecords(parsed.records, {
        existingCodes: new Set(existingRows.map((row) => row.asset_code)),
        dgAssetIds: new Set(dgRows.map((row) => Number(row.id))),
        opsDeviceIds: new Set(deviceRows.map((row) => Number(row.id))),
      });

      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      let inserted = 0;
      if (validation.rows.length > 0) {
        await withTransaction(async (conn) => {
          for (const item of validation.rows) {
            const asset = item.asset;
            await conn.execute(
              `INSERT INTO tech_asset
                 (asset_code, asset_name, category, sub_type, provider_type, license_code,
                  current_version, criticality, lifecycle_status, xinchuang_flag, risk_level,
                  owner, department, dg_asset_id, ops_device_id, description,
                  deleted, create_by, create_time, update_by, update_time)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
              [
                asset.assetCode,
                asset.assetName,
                asset.category,
                asset.subType ?? null,
                asset.providerType,
                asset.licenseCode ?? null,
                asset.currentVersion ?? null,
                asset.criticality,
                asset.xinchuangFlag ?? 0,
                asset.riskLevel ?? 3,
                asset.owner,
                asset.department ?? null,
                asset.dgAssetId ?? null,
                asset.opsDeviceId ?? null,
                asset.description ?? null,
                operator,
                now,
                operator,
                now,
              ],
            );
            inserted += 1;
          }
        });
      }

      success(
        res,
        {
          fileName: String(fileName),
          total: validation.total,
          inserted,
          failed: validation.invalidCount,
          errors: validation.errors.slice(0, 200),
          created: validation.rows.map((item) => item.asset.assetCode),
        },
        req,
      );
    }),
  );

  /* ------------------------------ 详情 ------------------------------ */

  router.get(
    '/assets/:code',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const versions = await loadVersions(row.id);
      let dependency = null;
      try {
        const graph = await getDependencyGraph(row, { direction: 'both', depth: 2 });
        dependency = graph.summary;
      } catch (error) {
        if (error.status !== 409) throw error;
        dependency = {
          nodeCount: 0,
          edgeCount: 0,
          upstreamCount: 0,
          downstreamCount: 0,
          maxLayer: 0,
          orphanNodes: 0,
          truncated: false,
        };
      }
      let audits = [];
      try {
        audits = await query(
          `SELECT id, operator, role_code, action, resource, method, path, result,
                  error_code, cost_ms, request_id, create_time
             FROM ops_oper_log
            WHERE path LIKE ?
            ORDER BY id DESC
            LIMIT 20`,
          [`%/assets/${row.asset_code}%`],
        );
      } catch {
        audits = [];
      }
      success(
        res,
        {
          asset: mapAssetRow(row),
          versions,
          dependency,
          audits: audits.map((item) => ({
            id: Number(item.id),
            operator: item.operator,
            roleCode: item.role_code,
            action: item.action,
            resource: item.resource,
            method: item.method,
            path: item.path,
            result: item.result,
            errorCode: item.error_code,
            costMs: item.cost_ms === null ? null : Number(item.cost_ms),
            requestId: item.request_id,
            createTime: item.create_time,
          })),
        },
        req,
      );
    }),
  );

  /* ------------------------------ 编辑 ------------------------------ */

  router.put(
    '/assets/:code',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const payload = validateAssetPayload(req.body || {}, { partial: true });
      if (payload.dgAssetId !== undefined || payload.opsDeviceId !== undefined) {
        await assertMappings({
          dgAssetId: payload.dgAssetId === undefined ? row.dg_asset_id : payload.dgAssetId,
          opsDeviceId: payload.opsDeviceId === undefined ? row.ops_device_id : payload.opsDeviceId,
        });
      }
      const mapping = {
        assetName: 'asset_name',
        category: 'category',
        subType: 'sub_type',
        providerType: 'provider_type',
        licenseCode: 'license_code',
        currentVersion: 'current_version',
        criticality: 'criticality',
        xinchuangFlag: 'xinchuang_flag',
        riskLevel: 'risk_level',
        owner: 'owner',
        department: 'department',
        dgAssetId: 'dg_asset_id',
        opsDeviceId: 'ops_device_id',
        description: 'description',
      };
      const sets = [];
      const params = [];
      for (const [key, column] of Object.entries(mapping)) {
        if (payload[key] === undefined) continue;
        sets.push(`${column} = ?`);
        params.push(payload[key]);
      }
      if (sets.length === 0) {
        throw new OpsError('OPS-4001', '没有可更新的字段', 400);
      }
      sets.push('update_by = ?', 'update_time = ?');
      params.push(req.ctx?.operator || 'system', formatNow(), row.id);
      await query(`UPDATE tech_asset SET ${sets.join(', ')} WHERE id = ?`, params);
      const rows = await query(`${ASSET_SELECT} WHERE id = ?`, [row.id]);
      success(res, { asset: mapAssetRow(rows[0]) }, req);
    }),
  );

  /* --------------------------- 生命周期流转 --------------------------- */

  router.post(
    '/assets/:code/status',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const target = String(req.body?.lifecycleStatus || req.body?.status || '').trim();
      if (!target) throw new OpsError('OPS-4001', 'lifecycleStatus 不能为空', 400);
      assertEnum(target, ['draft', 'approved', 'in_use', 'deprecated', 'retired'], '生命周期状态');
      assertLifecycleTransition(row.lifecycle_status, target);
      await query(
        'UPDATE tech_asset SET lifecycle_status = ?, update_by = ?, update_time = ? WHERE id = ?',
        [target, req.ctx?.operator || 'system', formatNow(), row.id],
      );
      const rows = await query(`${ASSET_SELECT} WHERE id = ?`, [row.id]);
      success(
        res,
        {
          asset: mapAssetRow(rows[0]),
          from: row.lifecycle_status,
          to: target,
          reason: hasValue(req.body?.reason) ? String(req.body.reason).slice(0, 512) : null,
        },
        req,
      );
    }),
  );

  /* ------------------------------ 版本 ------------------------------ */

  router.get(
    '/assets/:code/versions',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const list = await loadVersions(row.id);
      success(res, { list, total: list.length, assetCode: row.asset_code }, req);
    }),
  );

  router.post(
    '/assets/:code/versions',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const payload = validateVersionPayload(req.body || {});
      const existed = await query(
        'SELECT id FROM tech_asset_version WHERE asset_id = ? AND version = ? LIMIT 1',
        [row.id, payload.version],
      );
      if (existed[0]) {
        throw new OpsError(
          'OPS-4091',
          `版本 ${payload.version} 已登记且不可修改，请登记新版本`,
          409,
        );
      }
      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      let versionId = null;
      await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          `INSERT INTO tech_asset_version
             (asset_id, version, release_date, eol_date, image_digest, artifact_checksum,
              status, notes, create_by, create_time, update_by, update_time)
           VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
          [
            row.id,
            payload.version,
            payload.releaseDate,
            payload.eolDate,
            payload.imageDigest,
            payload.artifactChecksum,
            payload.notes,
            operator,
            now,
            operator,
            now,
          ],
        );
        versionId = result.insertId;
        for (const artifact of payload.artifacts) {
          await conn.execute(
            `INSERT INTO tech_artifact
               (asset_version_id, artifact_type, uri, sha256, size_bytes, sbom_checksum,
                signature_status, create_by, create_time)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              versionId,
              artifact.artifactType,
              artifact.uri,
              artifact.sha256,
              artifact.sizeBytes,
              artifact.sbomChecksum,
              artifact.signatureStatus,
              operator,
              now,
            ],
          );
        }
        await conn.execute(
          `UPDATE tech_asset
              SET current_version = COALESCE(current_version, ?),
                  update_by = ?, update_time = ?
            WHERE id = ?`,
          [payload.version, operator, now, row.id],
        );
      });
      const versions = await loadVersions(row.id);
      const version = versions.find((item) => item.id === Number(versionId));
      success(res, { version, artifacts: version?.artifacts || [] }, req);
    }),
  );

  router.post(
    '/versions/:id/verify',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new OpsError('OPS-4001', '版本 id 非法', 400);
      }
      const rows = await query('SELECT * FROM tech_asset_version WHERE id = ?', [id]);
      const version = rows[0];
      if (!version) throw new OpsError('OPS-4040', `版本不存在：${id}`, 404);
      const target = String(req.body?.status || 'verified').trim();
      assertEnum(target, VERSION_STATUS, '版本状态');
      if (version.status === target) {
        throw new OpsError('OPS-4090', `版本已处于 ${target} 状态`, 409);
      }
      assertVersionTransition(version.status, target);
      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      const notes = hasValue(req.body?.notes)
        ? String(req.body.notes).slice(0, MAX_LENGTH.notes)
        : version.notes;
      await query(
        `UPDATE tech_asset_version
            SET status = ?, verified_by = ?, verified_at = ?, notes = ?,
                update_by = ?, update_time = ?
          WHERE id = ?`,
        [
          target,
          target === 'verified' ? operator : version.verified_by,
          target === 'verified' ? now : version.verified_at,
          notes,
          operator,
          now,
          id,
        ],
      );
      const updated = await query('SELECT * FROM tech_asset_version WHERE id = ?', [id]);
      success(res, { version: mapVersionRow(updated[0]) }, req);
    }),
  );

  /* ------------------------------ 依赖 ------------------------------ */

  router.get(
    '/assets/:code/dependencies',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      try {
        const graph = await getDependencyGraph(row, {
          versionId: req.query.versionId,
          version: req.query.version,
          direction: req.query.direction,
          depth: req.query.depth,
        });
        success(res, graph, req);
      } catch (error) {
        if (error.status !== 409) throw error;
        success(
          res,
          {
            anchor: null,
            direction: req.query.direction || 'both',
            depth: 3,
            nodes: [],
            edges: [],
            layers: { upstream: [], downstream: [] },
            summary: {
              nodeCount: 0,
              edgeCount: 0,
              upstreamCount: 0,
              downstreamCount: 0,
              maxLayer: 0,
              orphanNodes: 0,
              truncated: false,
            },
            message: error.message,
          },
          req,
        );
      }
    }),
  );

  router.post(
    '/assets/:code/dependencies/report',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const row = await loadAsset(req.params.code);
      const result = await reportDependencies(row, req.body || {}, {
        operator: req.ctx?.operator || 'system',
      });
      success(res, result, req);
    }),
  );

  return router;
}

module.exports = {
  createAssetsRouter,
  ASSET_IMPORT_COLUMNS,
  parseCsv,
  escapeCsv,
  buildImportTemplateCsv,
  validateAssetPayload,
  validateVersionPayload,
  validateArtifactPayload,
  validateImportRecords,
  mapAssetRow,
  mapVersionRow,
  VERSION_TRANSITIONS,
};
