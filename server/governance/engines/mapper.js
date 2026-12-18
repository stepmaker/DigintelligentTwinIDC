/**
 * S4 映射引擎
 *
 * 负责两件事：
 *   1. 映射校验（类型兼容、必填字段已定义、transform 合法）
 *   2. 归一化执行：按映射定义把源数据（iTop 原始字段）转换成目标字段
 *
 * 与 dg_model_mapping 表对齐；v1 默认映射在 DEFAULT_MAPPINGS 中固化。
 */

/** 支持的本地目标字段（dg_asset/dg_asset_ledger 基线） */
const LOCAL_FIELDS = Object.freeze({
  entity_code: 'string',
  entity_type: 'string',
  asset_code: 'string',
  asset_name: 'string',
  serial_number: 'string',
  management_ip: 'string',
  datacenter_code: 'string',
  cabinet_code: 'string',
  u_start: 'number',
  u_end: 'number',
  status: 'string',
  owner: 'string',
});

/** 数据类型兼容矩阵；null 表示全部可接受（string 是默认源） */
const TYPE_COMPATIBILITY = Object.freeze({
  string: ['string', 'number', 'boolean'],
  number: ['number', 'string'],
  boolean: ['boolean', 'string', 'number'],
  datetime: ['string'],
});

const TRANSFORMS = ['none', 'trim', 'upper', 'lower', 'itop_status'];

/** iTop 生命周期状态 → 治理归一化状态（与 device_status 字典一致） */
const ITOP_STATUS_MAP = Object.freeze({
  stock: 'idle',
  implementation: 'in_use',
  production: 'in_use',
  obsolete: 'retired',
});

/** 各 iTop 类可映射字段白名单（managementip 为前向兼容占位） */
const ITOP_FIELDS_BY_CLASS = Object.freeze({
  Rack: ['external_id', 'dc_external_id', 'name', 'status'],
  Server: ['external_id', 'cabinet_external_id', 'name', 'serialnumber', 'status', 'managementip'],
  NetworkDevice: [
    'external_id',
    'cabinet_external_id',
    'name',
    'serialnumber',
    'status',
    'managementip',
  ],
});

const RELATION_TYPES = Object.freeze([
  'contains',
  'connects',
  'depends',
  'deployed',
  'links',
  'references',
]);

/** v1 默认映射：采集引擎在无配置映射时使用，直接列字段 */
const DEFAULT_MAPPINGS = Object.freeze({
  Rack: [
    { local_field: 'entity_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'entity_type', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_name', itop_field: 'name', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'datacenter_code', itop_field: 'dc_external_id', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'cabinet_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
  ],
  Server: [
    { local_field: 'entity_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'entity_type', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_name', itop_field: 'name', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'serial_number', itop_field: 'serialnumber', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'management_ip', itop_field: 'managementip', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'cabinet_code', itop_field: 'cabinet_external_id', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'status', itop_field: 'status', data_type: 'string', required: 0, transform: 'itop_status' },
  ],
  NetworkDevice: [
    { local_field: 'entity_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'entity_type', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_code', itop_field: 'external_id', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'asset_name', itop_field: 'name', data_type: 'string', required: 1, transform: 'trim' },
    { local_field: 'serial_number', itop_field: 'serialnumber', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'management_ip', itop_field: 'managementip', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'cabinet_code', itop_field: 'cabinet_external_id', data_type: 'string', required: 0, transform: 'trim' },
    { local_field: 'status', itop_field: 'status', data_type: 'string', required: 0, transform: 'itop_status' },
  ],
});

/** 采集引擎实际使用的 entity_type 推断规则 */
function inferEntityType(itopClass) {
  const map = { Rack: 'cabinet', Server: 'device', NetworkDevice: 'device' };
  return map[itopClass] || 'device';
}

function applyTransform(value, transform) {
  if (value === undefined || value === null) return null;
  const text = String(value);
  if (!transform || transform === 'none') return text;
  switch (transform) {
    case 'trim':
      return text.trim();
    case 'upper':
      return text.trim().toUpperCase();
    case 'lower':
      return text.trim().toLowerCase();
    case 'itop_status': {
      const key = text.trim().toLowerCase();
      return ITOP_STATUS_MAP[key] || key;
    }
    default:
      return text;
  }
}

function castToDataType(value, dataType) {
  if (value === undefined || value === null || value === '') return null;
  if (dataType === 'number') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (dataType === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    const text = String(value).toLowerCase().trim();
    return ['1', 'true', 'yes', 'y'].includes(text);
  }
  if (dataType === 'datetime') return String(value);
  return String(value);
}

/**
 * 校验一条映射规则。
 * @returns {{field:string,message:string}[]} issues；空数组表示合法
 */
function validateMapping(entry, { localFields = LOCAL_FIELDS } = {}) {
  const issues = [];
  if (!entry || typeof entry !== 'object') {
    issues.push({ field: 'mapping', message: '映射条目必须是对象' });
    return issues;
  }

  if (!entry.local_field || !/^[a-z][a-z0-9_]{0,63}$/.test(String(entry.local_field))) {
    issues.push({ field: 'local_field', message: '本地字段需为小写字母开头的编码' });
  }
  if (!entry.itop_field || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(String(entry.itop_field))) {
    issues.push({ field: 'itop_field', message: 'iTop 字段非法' });
  }
  if (!entry.data_type || !TYPE_COMPATIBILITY[entry.data_type]) {
    issues.push({ field: 'data_type', message: `data_type 需为 ${Object.keys(TYPE_COMPATIBILITY).join('|')}` });
  }
  if (entry.required !== undefined && ![0, 1, true, false].includes(entry.required)) {
    issues.push({ field: 'required', message: 'required 仅允许 0/1' });
  }
  if (entry.transform && !TRANSFORMS.includes(entry.transform)) {
    issues.push({ field: 'transform', message: `transform 需为 ${TRANSFORMS.join('|')}` });
  }

  // 本地字段与类型不匹配：这是方案 T4-3 约定的核心校验
  const declaredType = localFields[entry.local_field];
  if (declaredType && entry.data_type !== declaredType) {
    issues.push({
      field: 'data_type',
      message: `本地字段 ${entry.local_field} 期望 ${declaredType}，但映射 data_type=${entry.data_type} 不兼容`,
    });
  }

  return issues;
}

/** 校验一组映射，返回每条映射对应的 issues 与汇总 */
function validateMappings(list) {
  const issues = [];
  const details = [];

  if (!Array.isArray(list) || list.length === 0) {
    return { valid: false, total: 0, passed: 0, issues: [{ field: 'mappings', message: '至少一条映射' }], details: [] };
  }

  for (let index = 0; index < list.length; index += 1) {
    const itemIssues = validateMapping(list[index]);
    details.push({ index, issues: itemIssues });
    for (const issue of itemIssues) {
      issues.push({ ...issue, index });
    }
  }

  return {
    valid: issues.length === 0,
    total: list.length,
    passed: list.length - new Set(issues.map((i) => i.index)).size,
    issues,
    details,
  };
}

/** 归一化：把源对象 + 映射 → 目标对象 */
function normalize(source, mappings, itopClass = null) {
  const target = {};
  const applied = [];

  for (const mapping of mappings) {
    if (!mapping || !mapping.local_field || !mapping.itop_field) continue;

    let raw;
    // entity_type 始终从 itopClass 推断，忽略映射里的 itop_field
    if (mapping.local_field === 'entity_type') {
      raw = inferEntityType(itopClass);
    } else {
      raw = source?.[mapping.itop_field];
      if (raw === undefined && mapping.local_field === 'entity_code') {
        raw = source?.external_id;
      }
    }

    if (raw === undefined || raw === null || raw === '') {
      if (mapping.required) {
        target[mapping.local_field] = undefined;
      }
      continue;
    }

    const transformed = applyTransform(raw, mapping.transform);
    const value = castToDataType(transformed, mapping.data_type || 'string');
    if (value !== null) {
      target[mapping.local_field] = value;
      applied.push(mapping.local_field);
    } else if (mapping.required) {
      target[mapping.local_field] = undefined;
    }
  }

  return { target, applied };
}

module.exports = {
  LOCAL_FIELDS,
  TYPE_COMPATIBILITY,
  TRANSFORMS,
  RELATION_TYPES,
  DEFAULT_MAPPINGS,
  ITOP_STATUS_MAP,
  ITOP_FIELDS_BY_CLASS,
  inferEntityType,
  applyTransform,
  castToDataType,
  validateMapping,
  validateMappings,
  normalize,
};
