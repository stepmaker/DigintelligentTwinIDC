/**
 * 后台管理模块 · 数据标准服务（localStorage Mock）
 *
 * 统一管理机房 / 资源 / 电源 / 网络四类数据标准，
 * 导入导出均在前端完成，不依赖后端与第三方库。
 */
import {
  DATA_STANDARD_DOMAINS,
  DATA_STANDARD_TYPES,
  DEFAULT_DATA_STANDARDS,
  getDataStandardDomainLabel,
} from './constants';
import { readStore, STORAGE_KEYS, writeStore } from './storage';
import type {
  DataStandard,
  DataStandardDomain,
  DataStandardType,
} from './types';

/** 新建 / 导入时的标准字段（id 与更新时间由服务端生成） */
export type DataStandardInput = Omit<DataStandard, 'id' | 'updatedAt'>;

const now = () => new Date().toISOString();

export function getDataStandards(): DataStandard[] {
  return readStore<DataStandard[]>(STORAGE_KEYS.dataStandards, DEFAULT_DATA_STANDARDS).map(
    (item) => ({ ...item }),
  );
}

export function saveDataStandards(items: DataStandard[]): void {
  writeStore(STORAGE_KEYS.dataStandards, items);
}

export function createDataStandard(input: DataStandardInput): DataStandard {
  const item: DataStandard = {
    ...input,
    id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: now(),
  };
  saveDataStandards([...getDataStandards(), item]);
  return item;
}

export function updateDataStandard(
  id: string,
  patch: Partial<DataStandardInput>,
): void {
  saveDataStandards(
    getDataStandards().map((item) =>
      item.id === id ? { ...item, ...patch, updatedAt: now() } : item,
    ),
  );
}

export function deleteDataStandard(id: string): void {
  saveDataStandards(getDataStandards().filter((item) => item.id !== id));
}

export function deleteDataStandards(ids: string[]): void {
  const removing = new Set(ids);
  saveDataStandards(getDataStandards().filter((item) => !removing.has(item.id)));
}

export function setDataStandardEnabled(id: string, enabled: boolean): void {
  updateDataStandard(id, { enabled });
}

/** 编码在当前数据域内是否已被占用 */
export function isCodeTaken(
  domain: DataStandardDomain,
  code: string,
  excludeId?: string,
): boolean {
  return getDataStandards().some(
    (item) =>
      item.domain === domain &&
      item.code.toLowerCase() === code.toLowerCase() &&
      item.id !== excludeId,
  );
}

// ============================================================
// 导入
// ============================================================

export interface ImportError {
  row: number;
  message: string;
}

/** 单行解析结果 */
export interface ParsedStandardRow {
  row: number;
  input?: DataStandardInput;
  errors: string[];
}

export interface ImportSummary {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: ImportError[];
}

/** 表头别名 → 标准字段 */
const FIELD_ALIASES: Record<string, keyof DataStandardInput> = {
  数据域: 'domain',
  所属域: 'domain',
  域: 'domain',
  domain: 'domain',
  标准编码: 'code',
  编码: 'code',
  code: 'code',
  标准名称: 'name',
  名称: 'name',
  name: 'name',
  分类: 'category',
  category: 'category',
  数据类型: 'dataType',
  类型: 'dataType',
  dataType: 'dataType',
  type: 'dataType',
  单位: 'unit',
  unit: 'unit',
  取值范围: 'valueRange',
  枚举值: 'valueRange',
  值域: 'valueRange',
  valueRange: 'valueRange',
  range: 'valueRange',
  是否必填: 'required',
  必填: 'required',
  required: 'required',
  启用: 'enabled',
  状态: 'enabled',
  enabled: 'enabled',
  版本: 'version',
  version: 'version',
  说明: 'description',
  描述: 'description',
  description: 'description',
};

/** 导出使用的表头顺序 */
export const STANDARD_EXPORT_HEADERS = [
  '数据域',
  '标准编码',
  '标准名称',
  '分类',
  '数据类型',
  '单位',
  '取值范围',
  '是否必填',
  '启用',
  '版本',
  '说明',
  '更新时间',
] as const;

const DOMAIN_MATCHERS: { value: DataStandardDomain; test: RegExp }[] = [
  { value: 'room', test: /机房|room/i },
  { value: 'resource', test: /资源|resource/i },
  { value: 'power', test: /电源|供配电|power/i },
  { value: 'network', test: /网络|network/i },
];

function normalizeDomain(value: string): DataStandardDomain | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const direct = DATA_STANDARD_DOMAINS.find((item) => item.value === text);
  if (direct) return direct.value;
  return DOMAIN_MATCHERS.find((item) => item.test.test(text))?.value;
}

function normalizeType(value: string): DataStandardType | undefined {
  const text = value.trim();
  if (!text) return 'string';
  const direct = DATA_STANDARD_TYPES.find(
    (item) => item.value === text || item.label === text,
  );
  if (direct) return direct.value;
  const matched = DATA_STANDARD_TYPES.find((item) => item.label === text);
  return matched?.value;
}

function toBool(value: string, fallback: boolean): boolean {
  const text = value.trim().toLowerCase();
  if (!text) return fallback;
  if (['是', 'y', 'yes', 'true', '1', '启用', '必填'].includes(text)) return true;
  if (['否', 'n', 'no', 'false', '0', '停用', '非必填'].includes(text)) return false;
  return fallback;
}

/** 将一行原始键值对映射为标准字段 */
function toCanonical(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  Object.entries(raw).forEach(([key, value]) => {
    const field = FIELD_ALIASES[key.trim()];
    if (!field) return;
    out[field] = value == null ? '' : String(value).trim();
  });
  return out;
}

function buildRow(
  raw: Record<string, unknown>,
  row: number,
): ParsedStandardRow {
  const fields = toCanonical(raw);
  const errors: string[] = [];
  const domain = normalizeDomain(fields.domain ?? '');
  const dataType = normalizeType(fields.dataType ?? '');
  const code = (fields.code ?? '').trim();
  const name = (fields.name ?? '').trim();
  const category = (fields.category ?? '').trim();
  const valueRange = (fields.valueRange ?? '').trim();

  if (!domain) errors.push('数据域无效（可选：机房 / 资源 / 电源 / 网络）');
  if (!code) errors.push('标准编码不能为空');
  else if (!/^[A-Za-z][\w.-]*$/.test(code))
    errors.push('标准编码需以字母开头，仅支持字母、数字、下划线、点与中划线');
  if (!name) errors.push('标准名称不能为空');
  if (!category) errors.push('分类不能为空');
  if (!dataType) errors.push('数据类型无效（可选：文本 / 数值 / 枚举 / 布尔 / 日期）');
  if (dataType === 'enum' && !valueRange)
    errors.push('枚举类型必须填写取值范围，多个值用 | 分隔');

  if (errors.length || !domain || !dataType) {
    return { row, errors };
  }

  return {
    row,
    errors,
    input: {
      domain,
      code,
      name,
      category,
      dataType,
      unit: fields.unit ?? '',
      valueRange,
      required: toBool(fields.required ?? '', false),
      enabled: toBool(fields.enabled ?? '', true),
      version: fields.version || 'V1.0',
      description: fields.description ?? '',
    },
  };
}

function splitCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value.trim() !== ''));
}

/**
 * 解析导入文件（支持 CSV / JSON）
 * 返回逐行校验结果，行号从 2 开始（CSV 首行为表头）
 */
export function parseStandardFile(
  text: string,
  filename: string,
): ParsedStandardRow[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('文件内容为空');

  let records: Record<string, unknown>[];
  let startRow = 2;

  if (/\.json$/i.test(filename) || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : ((parsed as { items?: unknown[] })?.items ?? []);
    if (!Array.isArray(list)) throw new Error('JSON 结构无效，应为标准数组或 { items: [] }');
    records = list as Record<string, unknown>[];
    startRow = 1;
  } else {
    const matrix = splitCsv(trimmed);
    const header = matrix[0].map((item) => item.trim());
    const known = header.filter((item) => FIELD_ALIASES[item]);
    if (known.length === 0) {
      throw new Error('未识别到有效表头，请使用 CSV 模板或导出文件作为导入模板');
    }
    records = matrix.slice(1).map((cells) => {
      const record: Record<string, string> = {};
      header.forEach((key, index) => {
        record[key] = cells[index] ?? '';
      });
      return record;
    });
  }

  const parsedRows = records.map((record, index) => buildRow(record, startRow + index));

  // 文件内同域编码去重
  const seen = new Map<string, number[]>();
  parsedRows.forEach((item) => {
    if (!item.input) return;
    const key = `${item.input.domain}:${item.input.code.toLowerCase()}`;
    seen.set(key, [...(seen.get(key) ?? []), item.row]);
  });
  seen.forEach((rows, key) => {
    if (rows.length < 2) return;
    parsedRows.forEach((item) => {
      if (item.input && `${item.input.domain}:${item.input.code.toLowerCase()}` === key) {
        item.errors.push(`标准编码 ${item.input.code} 在文件中重复（行 ${rows.join('、')}）`);
        item.input = undefined;
      }
    });
  });

  return parsedRows;
}

/**
 * 批量导入
 * - append：已存在（同域同编码）的标准跳过
 * - overwrite：已存在的标准按文件内容更新
 */
export function importDataStandards(
  inputs: DataStandardInput[],
  mode: 'append' | 'overwrite',
): ImportSummary {
  const all = getDataStandards();
  const index = new Map(
    all.map((item) => [`${item.domain}:${item.code.toLowerCase()}`, item]),
  );
  let created = 0;
  let updated = 0;
  let skipped = 0;

  inputs.forEach((input) => {
    const key = `${input.domain}:${input.code.toLowerCase()}`;
    const existing = index.get(key);
    if (existing) {
      if (mode === 'append') {
        skipped += 1;
        return;
      }
      const merged: DataStandard = {
        ...existing,
        ...input,
        id: existing.id,
        updatedAt: now(),
      };
      index.set(key, merged);
      updated += 1;
      return;
    }
    const item: DataStandard = {
      ...input,
      id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: now(),
    };
    index.set(key, item);
    created += 1;
  });

  saveDataStandards([...index.values()]);
  return { total: inputs.length, created, updated, skipped, errors: [] };
}

// ============================================================
// 导出
// ============================================================

function csvCell(value: string | number | undefined): string {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function typeLabel(type: DataStandardType): string {
  return DATA_STANDARD_TYPES.find((item) => item.value === type)?.label ?? type;
}

/** 导出为 CSV（含 BOM，Excel 可直接打开，也可再次导入） */
export function standardsToCsv(items: DataStandard[]): string {
  const lines = [STANDARD_EXPORT_HEADERS.join(',')];
  items.forEach((item) => {
    lines.push(
      [
        getDataStandardDomainLabel(item.domain),
        item.code,
        item.name,
        item.category,
        typeLabel(item.dataType),
        item.unit,
        item.valueRange,
        item.required ? '是' : '否',
        item.enabled ? '是' : '否',
        item.version,
        item.description,
        item.updatedAt.replace('T', ' ').slice(0, 19),
      ]
        .map(csvCell)
        .join(','),
    );
  });
  return `\uFEFF${lines.join('\r\n')}`;
}

/** 导出为 JSON（保留域编码等原始字段） */
export function standardsToJson(items: DataStandard[]): string {
  return JSON.stringify(items, null, 2);
}

/** 导入模板（四域各一条示例） */
export function buildStandardTemplate(): string {
  const lines = [STANDARD_EXPORT_HEADERS.join(',')];
  const samples: string[][] = [
    ['机房', 'room_code', '机房编码', '基础属性', '文本', '', '', '是', '是', 'V1.0', '机房的唯一编码', ''],
    ['资源', 'resource_code', '资源编码', '资产信息', '文本', '', '', '是', '是', 'V1.0', '资产系统中的唯一编码', ''],
    ['电源', 'power_voltage', '额定电压', '供电参数', '数值', 'V', '220|380', '是', '是', 'V1.0', '设备额定输入电压', ''],
    ['网络', 'network_vlan_id', 'VLAN ID', 'IP 与 VLAN', '数值', '', '1-4094', '是', '是', 'V1.0', 'VLAN 标识，全局唯一', ''],
  ];
  samples.forEach((row) => lines.push(row.map(csvCell).join(',')));
  return `\uFEFF${lines.join('\r\n')}`;
}
