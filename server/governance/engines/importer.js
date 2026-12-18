/**
 * S2 外部导入引擎
 *
 * 职责：
 *   - 导入模板定义与 CSV 生成
 *   - CSV 解码（UTF-8 / GB18030）与 RFC4180 解析
 *   - 预检：表头、字段、枚举、编码、父级引用、批次内重复、IP 冲突
 *   - 执行：按 (entity_type, external_id) 幂等 upsert，写血缘与元数据注册
 *
 * 约束：
 *   - 与采集共用 dg_asset 口径与唯一键；
 *   - 不写 iTop；重复导入不产生重复行；
 *   - 行级错误写 dg_import_error，供错误报告下载。
 */
const { randomInt, randomUUID, createHash } = require('node:crypto');
const { TextDecoder } = require('node:util');
const { query, withTransaction } = require('../db');
const { getConfig } = require('../config');
const { AppError } = require('../middleware/errors');

const LINEAGE_CHUNK = 200;
const ERROR_CHUNK = 200;

const ENTITY_TYPE = Object.freeze({
  datacenter: 'datacenter',
  cabinet: 'cabinet',
  server: 'device',
  network_device: 'device',
});

const MAX_LENGTHS = Object.freeze({
  datacenter_code: 64,
  datacenter_name: 255,
  cabinet_code: 64,
  cabinet_name: 255,
  asset_code: 128,
  asset_name: 255,
  serial_number: 128,
  management_ip: 64,
  owner: 64,
  status: 32,
  u_height: 8,
  u_start: 8,
  u_end: 8,
  device_category: 32,
});

const ENTITY_TEMPLATES = Object.freeze({
  datacenter: {
    entityCode: 'datacenter',
    entityName: '机房',
    entityType: 'datacenter',
    itopClass: null,
    templateVersion: 'v1',
    columns: [
      { code: 'datacenter_code', name: '机房编码', required: true, type: 'string', example: 'DC-BJ01' },
      { code: 'datacenter_name', name: '机房名称', required: true, type: 'string', example: '北京亦庄机房' },
      { code: 'status', name: '运行状态', required: false, type: 'enum', dict: 'datacenter_status', example: 'active' },
      { code: 'owner', name: '负责人', required: false, type: 'string', example: 'ops' },
    ],
  },
  cabinet: {
    entityCode: 'cabinet',
    entityName: '机柜',
    entityType: 'cabinet',
    itopClass: 'Rack',
    templateVersion: 'v1',
    columns: [
      { code: 'cabinet_code', name: '机柜编码', required: true, type: 'string', example: 'CAB-A001' },
      { code: 'cabinet_name', name: '机柜名称', required: true, type: 'string', example: '核心机柜-A01' },
      { code: 'datacenter_code', name: '所属机房编码', required: true, type: 'string', example: 'DC-BJ01' },
      { code: 'u_height', name: 'U 位高度', required: false, type: 'number', example: '42' },
      { code: 'status', name: '健康状态', required: false, type: 'enum', dict: 'cabinet_status', example: 'normal' },
      { code: 'owner', name: '负责人', required: false, type: 'string', example: 'ops' },
    ],
  },
  server: {
    entityCode: 'server',
    entityName: '服务器',
    entityType: 'device',
    itopClass: 'Server',
    templateVersion: 'v1',
    columns: [
      { code: 'asset_code', name: '资产编码', required: true, type: 'string', example: 'SRV-A001' },
      { code: 'asset_name', name: '资产名称', required: true, type: 'string', example: '计算节点-01' },
      { code: 'cabinet_code', name: '所属机柜编码', required: true, type: 'string', example: 'CAB-A001' },
      { code: 'datacenter_code', name: '所属机房编码', required: false, type: 'string', example: 'DC-BJ01' },
      { code: 'serial_number', name: '序列号', required: false, type: 'string', example: 'SN12345678' },
      { code: 'management_ip', name: '管理 IP', required: false, type: 'string', example: '10.0.0.10' },
      { code: 'u_start', name: '起始 U 位', required: false, type: 'number', example: '1' },
      { code: 'u_end', name: '结束 U 位', required: false, type: 'number', example: '2' },
      { code: 'status', name: '生命周期状态', required: false, type: 'enum', dict: 'device_status', example: 'in_use' },
      { code: 'owner', name: '负责人', required: false, type: 'string', example: 'ops' },
    ],
  },
  network_device: {
    entityCode: 'network_device',
    entityName: '网络设备',
    entityType: 'device',
    itopClass: 'NetworkDevice',
    templateVersion: 'v1',
    columns: [
      { code: 'asset_code', name: '资产编码', required: true, type: 'string', example: 'NET-A001' },
      { code: 'asset_name', name: '资产名称', required: true, type: 'string', example: '核心交换机-01' },
      { code: 'cabinet_code', name: '所属机柜编码', required: true, type: 'string', example: 'CAB-A001' },
      { code: 'datacenter_code', name: '所属机房编码', required: false, type: 'string', example: 'DC-BJ01' },
      { code: 'serial_number', name: '序列号', required: false, type: 'string', example: 'SN87654321' },
      { code: 'management_ip', name: '管理 IP', required: false, type: 'string', example: '10.0.0.1' },
      { code: 'u_start', name: '起始 U 位', required: false, type: 'number', example: '40' },
      { code: 'u_end', name: '结束 U 位', required: false, type: 'number', example: '41' },
      { code: 'device_category', name: '设备类型', required: false, type: 'enum', dict: 'device_category', example: 'switch' },
      { code: 'status', name: '生命周期状态', required: false, type: 'enum', dict: 'device_status', example: 'in_use' },
      { code: 'owner', name: '负责人', required: false, type: 'string', example: 'ops' },
    ],
  },
});

const SUPPORTED_ENTITIES = Object.freeze(Object.keys(ENTITY_TEMPLATES));

/** 各实体的导入主键列 */
const KEY_FIELDS = Object.freeze({
  datacenter: 'datacenter_code',
  cabinet: 'cabinet_code',
  server: 'asset_code',
  network_device: 'asset_code',
});

/** 各实体参与编码规范校验的字段 → dg_code_spec (target_entity, target_field) */
const CODE_SPEC_FIELDS = Object.freeze({
  datacenter: { datacenter_code: ['datacenter', 'code'] },
  cabinet: { cabinet_code: ['cabinet', 'code'] },
  server: {
    asset_code: ['device', 'asset_code'],
    serial_number: ['device', 'serial_number'],
    management_ip: ['device', 'management_ip'],
  },
  network_device: {
    asset_code: ['device', 'asset_code'],
    serial_number: ['device', 'serial_number'],
    management_ip: ['device', 'management_ip'],
  },
});

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatNow() {
  return formatDateTime(new Date());
}

function makeBatchId() {
  return `I${Date.now().toString(36)}${randomUUID().slice(0, 8)}`.toUpperCase();
}

function generateImportCode() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `IMP${stamp}${String(randomInt(0, 1000)).padStart(3, '0')}`;
}

function getTemplate(entityCode) {
  const template = ENTITY_TEMPLATES[entityCode];
  if (!template) throw new AppError('DG-4001', `不支持的导入实体: ${entityCode}`, 400);
  return template;
}

function listTemplates() {
  return SUPPORTED_ENTITIES.map((entityCode) => ({
    entityCode,
    entityName: ENTITY_TEMPLATES[entityCode].entityName,
    entityType: ENTITY_TEMPLATES[entityCode].entityType,
    itopClass: ENTITY_TEMPLATES[entityCode].itopClass,
    templateVersion: ENTITY_TEMPLATES[entityCode].templateVersion,
    columns: ENTITY_TEMPLATES[entityCode].columns,
  }));
}

function escapeCsv(value) {
  const text = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function buildTemplateCsv(entityCode) {
  const template = getTemplate(entityCode);
  const headers = template.columns.map((column) => column.code);
  const example = template.columns.map((column) => column.example ?? '');
  const lines = [headers, example].map((row) => row.map(escapeCsv).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 解码 CSV：UTF-8（含/不含 BOM）优先，失败回退 GB18030 */
function decodeCsvBuffer(input) {
  if (typeof input === 'string') return input.replace(/^\uFEFF/, '');
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || '');
  let offset = 0;
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    offset = 3;
  }
  const body = buffer.subarray(offset);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(body);
    } catch {
      return body.toString('latin1');
    }
  }
}

/**
 * RFC4180 解析。
 * @returns {{headers:string[], records:Array<{rowNo:number, values:Record<string,string>}>}}
 */
function parseCsv(text) {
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
    } else if (char === '\r') {
      if (text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char === '\n') {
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

  const cleaned = rows.filter((item) => item.some((cell) => String(cell).trim() !== ''));
  if (cleaned.length === 0) return { headers: [], records: [] };

  const headers = cleaned[0].map((item) => String(item).trim());
  const records = cleaned.slice(1).map((cells, index) => {
    const values = {};
    for (let columnIndex = 0; columnIndex < headers.length; columnIndex += 1) {
      values[headers[columnIndex]] = cells[columnIndex] === undefined ? '' : String(cells[columnIndex]).trim();
    }
    return { rowNo: index + 2, values };
  });
  return { headers, records };
}

/** 表头必须与模板列一一对应（顺序可变，不允许缺列/多列/重名） */
function checkHeader(template, headers) {
  const expected = template.columns.map((column) => column.code);
  const actual = (headers || []).map((item) => String(item || '').trim());
  const missing = expected.filter((code) => !actual.includes(code));
  const unknown = actual.filter((code) => !expected.includes(code));
  const duplicate = actual.filter((code, index) => actual.indexOf(code) !== index);
  return {
    ok: missing.length === 0 && unknown.length === 0 && duplicate.length === 0,
    missing,
    unknown,
    duplicate,
  };
}

function toInt(value) {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) return { ok: false, value: null };
  const parsed = Number.parseInt(text, 10);
  return { ok: Number.isSafeInteger(parsed), value: parsed };
}

function mapImportTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    importCode: row.import_code,
    entityCode: row.entity_code,
    sourceId: row.source_id,
    importMode: row.import_mode,
    fileName: row.file_name,
    fileSize: row.file_size,
    templateVersion: row.template_version,
    totalCount: row.total_count,
    validCount: row.valid_count,
    invalidCount: row.invalid_count,
    insertCount: row.insert_count,
    updateCount: row.update_count,
    skipCount: row.skip_count,
    runStatus: row.run_status,
    errorSummary: row.error_summary,
    operator: row.operator,
    startTime: row.start_time,
    endTime: row.end_time,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function mapImportError(row) {
  if (!row) return null;
  return {
    id: row.id,
    importId: row.import_id,
    rowNo: row.row_no,
    fieldName: row.field_name,
    cellValue: row.cell_value,
    errorCode: row.error_code,
    errorMessage: row.error_message,
  };
}

function buildCodeSpecMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = `${row.target_entity}.${row.target_field}`;
    try {
      map.set(key, new RegExp(row.regex));
    } catch {
      // 非法正则跳过，避免一条脏配置阻塞导入
    }
  }
  return map;
}

function buildDictMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const values = map.get(row.dict_code) || new Set();
    values.add(row.item_value);
    map.set(row.dict_code, values);
  }
  return map;
}

/** 加载预检/执行所需的只读上下文 */
async function loadValidationContext(entityCode, importMode, importCode) {
  const entityType = ENTITY_TYPE[entityCode];
  const [assetRows, datacenterRows, cabinetRows, codeSpecRows, dictRows] = await Promise.all([
    query(
      'SELECT external_id, itop_class, management_ip FROM dg_asset WHERE deleted = 0 AND entity_type = ?',
      [entityType],
    ),
    query("SELECT external_id FROM dg_asset WHERE deleted = 0 AND entity_type = 'datacenter'"),
    query(
      "SELECT external_id, datacenter_code FROM dg_asset WHERE deleted = 0 AND entity_type = 'cabinet'",
    ),
    query(
      'SELECT target_entity, target_field, regex FROM dg_code_spec WHERE deleted = 0 AND status = 1',
    ),
    query(
      `SELECT d.dict_code, i.item_value
         FROM dg_data_dict d
         JOIN dg_dict_item i ON i.dict_id = d.id
        WHERE d.deleted = 0 AND d.status = 1 AND i.deleted = 0 AND i.status = 1`,
    ),
  ]);

  const existingKeys = new Map();
  const ipOwners = new Map();
  for (const row of assetRows) {
    existingKeys.set(row.external_id, row.itop_class || null);
    if (row.management_ip) ipOwners.set(row.management_ip, row.external_id);
  }

  return {
    importMode,
    importCode,
    existingKeys,
    ipOwners,
    datacenters: new Set(datacenterRows.map((row) => row.external_id)),
    cabinets: new Map(cabinetRows.map((row) => [row.external_id, row.datacenter_code || null])),
    codeSpecs: buildCodeSpecMap(codeSpecRows),
    dictValues: buildDictMap(dictRows),
  };
}

/**
 * 校验记录并生成待落库资产（纯函数，便于单测）。
 * @returns {{rows:Array, errors:Array, total:number, validCount:number, invalidCount:number}}
 */
function validateRecords(entityCode, records, context) {
  const template = getTemplate(entityCode);
  const importMode = context.importMode || 'upsert';
  const errors = [];
  const rows = [];
  const seenKeys = new Map();
  const seenIps = new Map();
  const invalidRows = new Set();

  for (const record of records) {
    const rowNo = record.rowNo;
    const values = record.values || {};
    const get = (code) => String(values[code] === undefined || values[code] === null ? '' : values[code]).trim();
    const addError = (fieldName, errorCode, message) => {
      errors.push({
        rowNo,
        fieldName: fieldName || null,
        cellValue: fieldName ? get(fieldName).slice(0, 512) : null,
        errorCode,
        errorMessage: message,
      });
      invalidRows.add(rowNo);
    };

    for (const column of template.columns) {
      const value = get(column.code);
      if (column.required && !value) {
        addError(column.code, 'IMP_REQUIRED', `${column.name}不能为空`);
      }
      const maxLength = MAX_LENGTHS[column.code];
      if (value && maxLength && value.length > maxLength) {
        addError(column.code, 'IMP_TYPE', `${column.name}长度不能超过 ${maxLength}`);
      }
      if (value && column.dict) {
        const allowed = context.dictValues?.get(column.dict);
        if (allowed && allowed.size > 0 && !allowed.has(value)) {
          addError(column.code, 'IMP_ENUM', `${column.name}取值不在字典 ${column.dict} 内: ${value}`);
        }
      }
    }

    const specFields = CODE_SPEC_FIELDS[entityCode] || {};
    for (const [fieldCode, [targetEntity, targetField]] of Object.entries(specFields)) {
      const value = get(fieldCode);
      if (!value) continue;
      const regex = context.codeSpecs?.get(`${targetEntity}.${targetField}`);
      if (regex && !regex.test(value)) {
        addError(fieldCode, 'IMP_REGEX', `编码不符合规范 ${targetEntity}.${targetField}: ${value}`);
      }
    }

    const uHeight = toInt(get('u_height'));
    if (entityCode === 'cabinet' && get('u_height') && !uHeight.ok) {
      addError('u_height', 'IMP_TYPE', `U 位高度必须为整数: ${get('u_height')}`);
    }
    if (uHeight.ok && uHeight.value !== null && (uHeight.value < 1 || uHeight.value > 60)) {
      addError('u_height', 'IMP_U_RANGE', `U 位高度需在 1-60 之间: ${uHeight.value}`);
    }

    const uStart = toInt(get('u_start'));
    const uEnd = toInt(get('u_end'));
    if (get('u_start') && !uStart.ok) addError('u_start', 'IMP_TYPE', `起始 U 位必须为整数: ${get('u_start')}`);
    if (get('u_end') && !uEnd.ok) addError('u_end', 'IMP_TYPE', `结束 U 位必须为整数: ${get('u_end')}`);
    if ((uStart.value !== null) !== (uEnd.value !== null)) {
      addError('u_start', 'IMP_U_RANGE', 'u_start 与 u_end 需同时填写');
    } else if (uStart.value !== null && uEnd.value !== null) {
      if (uStart.value < 1 || uStart.value > 60 || uEnd.value < 1 || uEnd.value > 60) {
        addError('u_start', 'IMP_U_RANGE', 'U 位需在 1-60 之间');
      } else if (uStart.value > uEnd.value) {
        addError('u_start', 'IMP_U_RANGE', `u_start(${uStart.value}) 不能大于 u_end(${uEnd.value})`);
      }
    }

    let externalId = '';
    let entityType = template.entityType;
    let asset = null;

    if (entityCode === 'datacenter') {
      externalId = get('datacenter_code');
      const datacenterCode = externalId;
      asset = {
        entityType,
        externalId,
        itopClass: null,
        assetCode: datacenterCode,
        assetName: get('datacenter_name'),
        serialNumber: null,
        managementIp: null,
        datacenterCode,
        cabinetCode: null,
        uStart: null,
        uEnd: null,
        status: get('status') || null,
        owner: get('owner') || null,
        raw: values,
      };
    } else if (entityCode === 'cabinet') {
      externalId = get('cabinet_code');
      const datacenterCode = get('datacenter_code');
      if (datacenterCode && !context.datacenters.has(datacenterCode)) {
        addError('datacenter_code', 'IMP_PARENT_NOT_FOUND', `所属机房不存在: ${datacenterCode}`);
      }
      asset = {
        entityType,
        externalId,
        itopClass: template.itopClass,
        assetCode: externalId,
        assetName: get('cabinet_name'),
        serialNumber: null,
        managementIp: null,
        datacenterCode: datacenterCode || null,
        cabinetCode: externalId,
        uStart: null,
        uEnd: null,
        status: get('status') || null,
        owner: get('owner') || null,
        raw: { ...values, u_height: uHeight.value },
      };
    } else {
      externalId = get('asset_code');
      const cabinetCode = get('cabinet_code');
      const cabinetDatacenter = cabinetCode ? context.cabinets.get(cabinetCode) : null;
      if (cabinetCode && !context.cabinets.has(cabinetCode)) {
        addError('cabinet_code', 'IMP_PARENT_NOT_FOUND', `所属机柜不存在: ${cabinetCode}`);
      }
      const declaredDatacenter = get('datacenter_code');
      if (declaredDatacenter && cabinetDatacenter && declaredDatacenter !== cabinetDatacenter) {
        addError(
          'datacenter_code',
          'IMP_CROSS_LEVEL',
          `设备机房(${declaredDatacenter})与机柜所属机房(${cabinetDatacenter})不一致`,
        );
      }
      const managementIp = get('management_ip') || null;
      if (managementIp) {
        let ipConflict = false;
        const owner = context.ipOwners.get(managementIp);
        if (owner && owner !== externalId) {
          ipConflict = true;
          addError('management_ip', 'IMP_IP_CONFLICT', `管理 IP 已被 ${owner} 占用: ${managementIp}`);
        }
        const fileOwner = seenIps.get(managementIp);
        if (fileOwner && fileOwner !== externalId) {
          ipConflict = true;
          addError('management_ip', 'IMP_IP_CONFLICT', `文件内管理 IP 重复: ${managementIp}`);
        }
        if (!ipConflict) seenIps.set(managementIp, externalId);
      }
      asset = {
        entityType,
        externalId,
        itopClass: template.itopClass,
        assetCode: externalId,
        assetName: get('asset_name'),
        serialNumber: get('serial_number') || null,
        managementIp,
        datacenterCode: declaredDatacenter || cabinetDatacenter || null,
        cabinetCode: cabinetCode || null,
        uStart: uStart.value,
        uEnd: uEnd.value,
        status: get('status') || null,
        owner: get('owner') || null,
        raw: values,
      };
    }

    const keyField = KEY_FIELDS[entityCode];
    if (externalId) {
      if (seenKeys.has(externalId)) {
        addError(
          keyField,
          'IMP_DUPLICATE_IN_FILE',
          `文件内主键重复: ${externalId}（首次出现在第 ${seenKeys.get(externalId)} 行）`,
        );
      } else if (!invalidRows.has(rowNo)) {
        seenKeys.set(externalId, rowNo);
      }
      const existingClass = context.existingKeys.get(externalId);
      if (template.itopClass && existingClass && existingClass !== template.itopClass) {
        addError(
          keyField,
          'IMP_DUPLICATE_KEY',
          `主键 ${externalId} 已被 ${existingClass} 占用，不能导入为 ${template.itopClass}`,
        );
      }
    }

    if (invalidRows.has(rowNo)) continue;
    if (!externalId || !asset) continue;

    const skip = importMode === 'insert_only' && context.existingKeys.has(externalId);
    rows.push({ rowNo, values, asset: { ...asset, raw: { ...values, _origin: 'import', _import_code: context.importCode || null } }, skip });
  }

  return {
    rows,
    errors,
    total: records.length,
    validCount: rows.length,
    invalidCount: invalidRows.size,
  };
}

async function insertErrors(importId, errors) {
  if (!errors || errors.length === 0) return;
  const now = formatNow();
  for (let index = 0; index < errors.length; index += ERROR_CHUNK) {
    const chunk = errors.slice(index, index + ERROR_CHUNK);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const item of chunk) {
      params.push(
        importId,
        item.rowNo,
        item.fieldName || null,
        item.cellValue === undefined || item.cellValue === null ? null : String(item.cellValue).slice(0, 512),
        item.errorCode,
        String(item.errorMessage).slice(0, 512),
        now,
      );
    }
    await query(
      `INSERT INTO dg_import_error
         (import_id, row_no, field_name, cell_value, error_code, error_message, create_time)
       VALUES ${placeholders}`,
      params,
    );
  }
}

async function ensureImportSourceId(now, operator) {
  const sources = await query(
    "SELECT id FROM dg_metadata_source WHERE source_code = 'local_import' AND deleted = 0",
  );
  if (sources[0]?.id) return sources[0].id;
  const inserted = await query(
    `INSERT INTO dg_metadata_source
       (source_code, source_name, source_type, status, create_time, update_time, create_by, update_by, deleted)
     VALUES ('local_import', '外部文件导入', 'local', 1, ?, ?, ?, ?, 0)`,
    [now, now, operator, operator],
  );
  return inserted.insertId;
}

async function getImportTask(importId) {
  const rows = await query('SELECT * FROM dg_import_task WHERE id = ? AND deleted = 0', [importId]);
  return rows[0] ? mapImportTask(rows[0]) : null;
}

/**
 * 预检：解码、解析、校验并落导入记录（不写 dg_asset）。
 */
async function resolveImportSource(sourceId, now, operator) {
  if (sourceId === undefined || sourceId === null || sourceId === '') {
    return ensureImportSourceId(now, operator);
  }
  const numeric = Number(sourceId);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    throw new AppError('DG-4001', 'sourceId 非法', 400);
  }
  const rows = await query(
    'SELECT id, source_type, status FROM dg_metadata_source WHERE id = ? AND deleted = 0',
    [numeric],
  );
  if (!rows[0]) throw new AppError('DG-4003', '归属数据源不存在', 404);
  if (rows[0].source_type !== 'local') {
    throw new AppError('DG-4001', '仅本地数据源支持文件导入', 400);
  }
  if (rows[0].status !== 1) throw new AppError('DG-4001', '归属数据源已停用', 400);
  return rows[0].id;
}

async function precheckImport({
  entityCode,
  buffer,
  fileName = 'import.csv',
  importMode = 'upsert',
  operator = 'system',
  force = false,
  sourceId,
}) {
  const template = getTemplate(entityCode);
  if (!['upsert', 'insert_only'].includes(importMode)) {
    throw new AppError('DG-4001', 'importMode 仅支持 upsert/insert_only', 400);
  }
  const config = getConfig().import || {};
  const maxSizeMb = config.maxSizeMb || 10;
  const maxRows = config.maxRows || 5000;
  const rawBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (rawBuffer.length === 0) throw new AppError('DG-4001', '导入文件为空', 400);
  if (rawBuffer.length > maxSizeMb * 1024 * 1024) {
    throw new AppError('DG-4001', `文件超过 ${maxSizeMb}MB，请拆分后重试`, 400);
  }

  const fileMd5 = createHash('md5').update(rawBuffer).digest('hex');
  if (!force) {
    const duplicates = await query(
      `SELECT id, import_code FROM dg_import_task
        WHERE file_md5 = ? AND entity_code = ? AND deleted = 0
          AND run_status IN ('success', 'partial')
        ORDER BY id DESC LIMIT 1`,
      [fileMd5, entityCode],
    );
    if (duplicates[0]) {
      throw new AppError(
        'DG-4002',
        `疑似重复导入（${duplicates[0].import_code}），如确认请加 force=true`,
        409,
        { duplicateImportId: duplicates[0].id },
      );
    }
  }

  const text = decodeCsvBuffer(rawBuffer);
  const parsed = parseCsv(text);
  if (parsed.records.length > maxRows) {
    throw new AppError('DG-4001', `数据行超过 ${maxRows}，请拆分后重试`, 400);
  }

  const importCode = generateImportCode();
  const context = await loadValidationContext(entityCode, importMode, importCode);
  const headerCheck = checkHeader(template, parsed.headers);
  let validation;

  if (!headerCheck.ok) {
    const detail = [
      headerCheck.missing.length ? `缺少列: ${headerCheck.missing.join(',')}` : '',
      headerCheck.unknown.length ? `未知列: ${headerCheck.unknown.join(',')}` : '',
      headerCheck.duplicate.length ? `重复列: ${headerCheck.duplicate.join(',')}` : '',
    ]
      .filter(Boolean)
      .join('；');
    validation = {
      rows: [],
      errors: [
        {
          rowNo: 1,
          fieldName: 'header',
          cellValue: parsed.headers.join(','),
          errorCode: 'IMP_HEADER',
          errorMessage: detail || '表头与模板不一致',
        },
      ],
      total: parsed.records.length,
      validCount: 0,
      invalidCount: parsed.records.length || 1,
    };
  } else if (parsed.records.length === 0) {
    validation = {
      rows: [],
      errors: [
        {
          rowNo: 1,
          fieldName: 'file',
          cellValue: '',
          errorCode: 'IMP_REQUIRED',
          errorMessage: '文件没有数据行',
        },
      ],
      total: 0,
      validCount: 0,
      invalidCount: 1,
    };
  } else {
    validation = validateRecords(entityCode, parsed.records, context);
  }

  const runStatus = validation.errors.length === 0 ? 'validated' : 'invalid';
  const now = formatNow();
  const resolvedSourceId = await resolveImportSource(sourceId, now, operator);
  const insertResult = await query(
    `INSERT INTO dg_import_task
       (import_code, entity_code, source_id, import_mode, file_name, file_size, file_content,
        file_md5, template_version, total_count, valid_count, invalid_count,
        run_status, operator, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      importCode,
      entityCode,
      resolvedSourceId,
      importMode,
      String(fileName || 'import.csv').slice(0, 255),
      rawBuffer.length,
      text,
      fileMd5,
      template.templateVersion,
      validation.total,
      validation.validCount,
      validation.invalidCount,
      runStatus,
      operator,
      now,
      now,
      operator,
      operator,
    ],
  );
  const importId = insertResult.insertId;
  await insertErrors(importId, validation.errors);

  return {
    task: await getImportTask(importId),
    errors: validation.errors.slice(0, 20).map((item) => ({ ...item, importId })),
  };
}

async function insertLineage(conn, rows) {
  if (rows.length === 0) return;
  for (let index = 0; index < rows.length; index += LINEAGE_CHUNK) {
    const chunk = rows.slice(index, index + LINEAGE_CHUNK);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const row of chunk) {
      params.push(
        row.batchId,
        row.jobType,
        row.upstreamType,
        row.upstreamId,
        row.downstreamType,
        row.downstreamId,
        row.now,
      );
    }
    await conn.execute(
      `INSERT INTO dg_lineage
         (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
       VALUES ${placeholders}`,
      params,
    );
  }
}

function assetParams(asset, now, operator) {
  return [
    asset.entityType,
    asset.externalId,
    asset.itopClass,
    asset.assetCode,
    asset.assetName,
    asset.serialNumber,
    asset.managementIp,
    asset.datacenterCode,
    asset.cabinetCode,
    asset.uStart,
    asset.uEnd,
    asset.status,
    asset.owner,
    JSON.stringify(asset.raw || {}),
    now,
    now,
    now,
    operator,
    operator,
  ];
}

/** 按 (entity_type, external_id) 写入；upsert 时空值不覆盖已有值 */
async function upsertAsset(conn, asset, now, operator, updateExisting) {
  if (updateExisting) {
    const [result] = await conn.execute(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, serial_number,
          management_ip, datacenter_code, cabinet_code, u_start, u_end, status, owner,
          raw_json, last_sync_time,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         itop_class = COALESCE(VALUES(itop_class), itop_class),
         asset_code = COALESCE(VALUES(asset_code), asset_code),
         asset_name = COALESCE(VALUES(asset_name), asset_name),
         serial_number = COALESCE(VALUES(serial_number), serial_number),
         management_ip = COALESCE(VALUES(management_ip), management_ip),
         datacenter_code = COALESCE(VALUES(datacenter_code), datacenter_code),
         cabinet_code = COALESCE(VALUES(cabinet_code), cabinet_code),
         u_start = COALESCE(VALUES(u_start), u_start),
         u_end = COALESCE(VALUES(u_end), u_end),
         status = COALESCE(VALUES(status), status),
         owner = COALESCE(VALUES(owner), owner),
         raw_json = VALUES(raw_json),
         last_sync_time = VALUES(last_sync_time),
         update_time = VALUES(update_time),
         update_by = VALUES(update_by)`,
      assetParams(asset, now, operator),
    );
    return { id: result.insertId || null, skipped: false };
  }

  const [result] = await conn.execute(
    `INSERT IGNORE INTO dg_asset
       (entity_type, external_id, itop_class, asset_code, asset_name, serial_number,
        management_ip, datacenter_code, cabinet_code, u_start, u_end, status, owner,
        raw_json, last_sync_time,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    assetParams(asset, now, operator),
  );
  return { id: result.insertId || null, skipped: result.affectedRows === 0 };
}

async function ensureImportMetadata(entityCode, now, operator, sourceId) {
  const template = ENTITY_TEMPLATES[entityCode];
  if (!template) return null;

  let resolvedSourceId = sourceId;
  if (resolvedSourceId) {
    const sources = await query(
      'SELECT id FROM dg_metadata_source WHERE id = ? AND deleted = 0',
      [resolvedSourceId],
    );
    if (!sources[0]) throw new AppError('DG-4003', '归属数据源不存在', 404);
    resolvedSourceId = sources[0].id;
  } else {
    resolvedSourceId = await ensureImportSourceId(now, operator);
  }

  const existing = await query(
    'SELECT id FROM dg_metadata WHERE source_id = ? AND entity_code = ? AND deleted = 0',
    [resolvedSourceId, entityCode],
  );
  let metadataId = existing[0]?.id;
  if (!metadataId) {
    const inserted = await query(
      `INSERT INTO dg_metadata
         (source_id, entity_code, entity_name, itop_class, last_sync_time,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [resolvedSourceId, entityCode, template.entityName, template.itopClass, now, now, now, operator, operator],
    );
    metadataId = inserted.insertId;
  } else {
    await query('UPDATE dg_metadata SET last_sync_time = ?, update_time = ? WHERE id = ?', [
      now,
      now,
      metadataId,
    ]);
  }

  for (const column of template.columns) {
    const isCode = column.code.endsWith('_code') || column.code === 'asset_code';
    const length = column.type === 'number' ? null : MAX_LENGTHS[column.code] || null;
    await query(
      `INSERT INTO dg_metadata_col
         (metadata_id, col_code, col_name, data_type, length, nullable, is_unique, is_pk,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         col_name = VALUES(col_name),
         data_type = VALUES(data_type),
         length = VALUES(length),
         update_time = VALUES(update_time),
         update_by = VALUES(update_by)`,
      [
        metadataId,
        column.code,
        column.name,
        column.type === 'number' ? 'number' : 'string',
        length,
        isCode ? 1 : 0,
        isCode ? 1 : 0,
        now,
        now,
        operator,
        operator,
      ],
    );
  }
  return metadataId;
}

/**
 * 执行导入：仅允许 validated 状态，按批事务写入 dg_asset。
 */
async function runImport(importId, operator = 'system') {
  const rawRows = await query('SELECT * FROM dg_import_task WHERE id = ? AND deleted = 0', [
    importId,
  ]);
  const raw = rawRows[0];
  if (!raw) throw new AppError('DG-4003', '导入批次不存在', 404);
  if (raw.run_status === 'importing') throw new AppError('DG-4090', '导入正在执行，禁止重入', 409);
  const canRun =
    raw.run_status === 'validated' || (raw.run_status === 'invalid' && raw.valid_count > 0);
  if (!canRun) {
    throw new AppError(
      'DG-4003',
      `当前批次无可导入数据，状态: ${raw.run_status}，有效行: ${raw.valid_count}`,
      400,
    );
  }

  const template = getTemplate(raw.entity_code);
  const config = getConfig().import || {};
  const batchSize = config.batchSize || 500;
  const startedAt = Date.now();
  const startTime = formatNow();

  await query(
    `UPDATE dg_import_task
       SET run_status = 'importing', start_time = ?, end_time = NULL, error_summary = NULL,
           update_time = ?, update_by = ?
     WHERE id = ?`,
    [startTime, startTime, operator, importId],
  );

  let insertCount = 0;
  let updateCount = 0;
  let skipCount = 0;

  try {
    const parsed = parseCsv(raw.file_content || '');
    const headerCheck = checkHeader(template, parsed.headers);
    if (!headerCheck.ok) {
      throw new AppError('DG-4001', '文件表头与模板不一致，请重新上传', 400);
    }
    const context = await loadValidationContext(
      raw.entity_code,
      raw.import_mode,
      raw.import_code,
    );
    const validation = validateRecords(raw.entity_code, parsed.records, context);

    await query('DELETE FROM dg_import_error WHERE import_id = ?', [importId]);
    await insertErrors(importId, validation.errors);

    const batchId = makeBatchId();
    const syncedAt = formatNow();

    for (let index = 0; index < validation.rows.length; index += batchSize) {
      const chunk = validation.rows.slice(index, index + batchSize);
      let chunkInsert = 0;
      let chunkUpdate = 0;
      let chunkSkip = 0;
      await withTransaction(async (conn) => {
        const lineageRows = [];
        for (const row of chunk) {
          const existed = context.existingKeys.has(row.asset.externalId);
          if (raw.import_mode === 'insert_only' && existed) {
            chunkSkip += 1;
            continue;
          }
          const { id, skipped } = await upsertAsset(
            conn,
            row.asset,
            syncedAt,
            operator,
            raw.import_mode === 'upsert',
          );
          if (skipped) {
            chunkSkip += 1;
            continue;
          }
          if (existed) chunkUpdate += 1;
          else chunkInsert += 1;
          if (id) {
            lineageRows.push({
              batchId,
              jobType: 'import',
              upstreamType: 'import',
              upstreamId: String(importId),
              downstreamType: 'asset',
              downstreamId: String(id),
              now: syncedAt,
            });
          }
        }
        await insertLineage(conn, lineageRows);
      });
      insertCount += chunkInsert;
      updateCount += chunkUpdate;
      skipCount += chunkSkip;
    }

    try {
      await ensureImportMetadata(raw.entity_code, syncedAt, operator, raw.source_id);
    } catch (error) {
      console.warn('[import] 元数据注册失败:', error.message);
    }

    const hasErrors = validation.errors.length > 0;
    const runStatus = hasErrors ? (insertCount + updateCount > 0 ? 'partial' : 'failed') : 'success';
    const errorSummary = hasErrors
      ? validation.errors
          .slice(0, 5)
          .map((item) => `第 ${item.rowNo} 行 ${item.errorCode}: ${item.errorMessage}`)
          .join('；')
          .slice(0, 1024)
      : null;
    const endTime = formatNow();

    await query(
      `UPDATE dg_import_task
         SET total_count = ?, valid_count = ?, invalid_count = ?, insert_count = ?,
             update_count = ?, skip_count = ?, run_status = ?, error_summary = ?,
             batch_id = ?, end_time = ?, update_time = ?, update_by = ?
       WHERE id = ?`,
      [
        validation.total,
        validation.validCount,
        validation.invalidCount,
        insertCount,
        updateCount,
        skipCount,
        runStatus,
        errorSummary,
        batchId,
        endTime,
        endTime,
        operator,
        importId,
      ],
    );

    const task = await getImportTask(importId);
    return { ...task, costMs: Date.now() - startedAt };
  } catch (error) {
    const endTime = formatNow();
    const message = String(error.message || error).slice(0, 1024);
    await query(
      `UPDATE dg_import_task
         SET run_status = 'failed', insert_count = ?, update_count = ?, skip_count = ?,
             error_summary = ?, end_time = ?, update_time = ?, update_by = ?
       WHERE id = ?`,
      [insertCount, updateCount, skipCount, message, endTime, endTime, operator, importId],
    );
    if (error instanceof AppError) throw error;
    throw new AppError('DG-5000', `导入失败: ${message}`, 500, { importId });
  }
}

module.exports = {
  ENTITY_TEMPLATES,
  ENTITY_TYPE,
  SUPPORTED_ENTITIES,
  MAX_LENGTHS,
  getTemplate,
  listTemplates,
  buildTemplateCsv,
  decodeCsvBuffer,
  parseCsv,
  checkHeader,
  validateRecords,
  loadValidationContext,
  precheckImport,
  runImport,
  getImportTask,
  mapImportTask,
  mapImportError,
  generateImportCode,
};
