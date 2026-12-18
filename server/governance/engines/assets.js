/**
 * 加工治理共用的资产实体口径与字段白名单。
 */
const ENTITY_DEFINITIONS = Object.freeze({
  datacenter: { entityType: 'datacenter', itopClass: null },
  cabinet: { entityType: 'cabinet', itopClass: null },
  device: { entityType: 'device', itopClass: null },
  server: { entityType: 'device', itopClass: 'Server' },
  network_device: { entityType: 'device', itopClass: 'NetworkDevice' },
  storage: { entityType: 'device', itopClass: 'Storage' },
});

const ENTITY_ALIASES = Object.freeze({ network: 'network_device' });

const CLEAN_FIELDS = Object.freeze([
  'asset_code',
  'asset_name',
  'serial_number',
  'management_ip',
  'datacenter_code',
  'cabinet_code',
  'status',
  'owner',
]);

/** 各实体实际可清洗的字段，避免为机房配置 management_ip 这类无效规则 */
const ENTITY_CLEAN_FIELDS = Object.freeze({
  datacenter: Object.freeze(['asset_code', 'asset_name', 'status', 'owner']),
  cabinet: Object.freeze([
    'asset_code',
    'asset_name',
    'datacenter_code',
    'status',
    'owner',
  ]),
  device: CLEAN_FIELDS,
  server: CLEAN_FIELDS,
  network_device: CLEAN_FIELDS,
  storage: CLEAN_FIELDS,
});

const ASSET_FIELDS = Object.freeze([
  'id',
  'entity_type',
  'external_id',
  'itop_class',
  ...CLEAN_FIELDS,
  'u_start',
  'u_end',
  'quality_status',
  'last_sync_time',
]);

function normalizeEntityCode(entityCode) {
  const requested = String(entityCode || '').trim();
  const normalized = ENTITY_ALIASES[requested] || requested;
  if (!ENTITY_DEFINITIONS[normalized]) {
    throw new Error(`不支持的资产实体: ${requested}`);
  }
  return normalized;
}

function buildAssetFilter(entityCode) {
  const normalized = normalizeEntityCode(entityCode);
  const definition = ENTITY_DEFINITIONS[normalized];
  const where = ['entity_type = ?'];
  const params = [definition.entityType];
  if (definition.itopClass) {
    where.push('itop_class = ?');
    params.push(definition.itopClass);
  }
  return { entityCode: normalized, clause: where.join(' AND '), params };
}

function cleanFieldsOf(entityCode) {
  return ENTITY_CLEAN_FIELDS[normalizeEntityCode(entityCode)] || CLEAN_FIELDS;
}

function isCleanFieldCompatible(field, entityCode) {
  try {
    return cleanFieldsOf(entityCode).includes(field);
  } catch {
    return false;
  }
}

function isRuleCompatibleWithEntity(ruleEntity, jobEntity) {
  try {
    const rule = normalizeEntityCode(ruleEntity);
    const job = normalizeEntityCode(jobEntity);
    return rule === job || (rule === 'device' && ['device', 'server', 'network_device'].includes(job));
  } catch {
    return false;
  }
}

module.exports = {
  ASSET_FIELDS,
  CLEAN_FIELDS,
  ENTITY_CLEAN_FIELDS,
  cleanFieldsOf,
  isCleanFieldCompatible,
  normalizeEntityCode,
  buildAssetFilter,
  isRuleCompatibleWithEntity,
};
