/**
 * 审计查询与导出纯函数（方案 10.6 A4-F2 / A4-F3）
 *
 *   - 字段白名单：只返回 ops_oper_log 允许暴露的 13 个字段；
 *   - CSV 采用 RFC 4180 双引号包裹，内部双引号翻倍，逗号/换行天然安全；
 *   - 时间参数接受 'YYYY-MM-DD' 与 'YYYY-MM-DD HH:mm:ss' 两种写法。
 */

/** 允许返回/导出的字段（列名 → 接口字段名） */
const AUDIT_FIELD_MAP = Object.freeze([
  { column: 'id', key: 'id', title: '编号' },
  { column: 'operator', key: 'operator', title: '操作人' },
  { column: 'role_code', key: 'roleCode', title: '角色' },
  { column: 'action', key: 'action', title: '动作' },
  { column: 'resource', key: 'resource', title: '对象' },
  { column: 'method', key: 'method', title: '方法' },
  { column: 'path', key: 'path', title: '路径' },
  { column: 'result', key: 'result', title: '结果' },
  { column: 'error_code', key: 'errorCode', title: '错误码' },
  { column: 'ip', key: 'ip', title: '来源 IP' },
  { column: 'cost_ms', key: 'costMs', title: '耗时(ms)' },
  { column: 'request_id', key: 'requestId', title: '请求追踪号' },
  { column: 'create_time', key: 'createTime', title: '时间' },
]);

const AUDIT_SELECT_COLUMNS = AUDIT_FIELD_MAP.map((field) => field.column).join(', ');
const BOM = '\uFEFF';
const CSV_LINE_END = '\r\n';

/** 字段白名单映射：未知列一律丢弃 */
function mapAuditRow(row = {}) {
  const mapped = {};
  for (const field of AUDIT_FIELD_MAP) {
    mapped[field.key] = row[field.column] === undefined ? null : row[field.column];
  }
  if (mapped.costMs !== null) mapped.costMs = Number(mapped.costMs);
  return mapped;
}

/** RFC 4180：始终加双引号，内部双引号翻倍 */
function escapeCsvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function auditCsvHeader() {
  return AUDIT_FIELD_MAP.map((field) => escapeCsvCell(field.title)).join(',');
}

function auditCsvLine(row) {
  return AUDIT_FIELD_MAP.map((field) => escapeCsvCell(row[field.key])).join(',');
}

function buildAuditCsv(rows = []) {
  const lines = [auditCsvHeader(), ...rows.map(auditCsvLine)];
  return `${BOM}${lines.join(CSV_LINE_END)}${CSV_LINE_END}`;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * 归一化时间入参：
 *   - 'YYYY-MM-DD' 原样返回（结束时间由 SQL 端按 < 次日处理）；
 *   - 'YYYY-MM-DD HH:mm:ss' 原样返回；
 *   - 其它返回 null（非法值由调用方决定忽略或拒绝）。
 */
function normalizeDateTime(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (DATE_PATTERN.test(text) || DATETIME_PATTERN.test(text)) return text;
  return null;
}

/** 日期型结束时间转次日零点，保证“今日”包含当天全部记录 */
function endDateExclusive(value) {
  if (!value || !DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + 1);
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} 00:00:00`;
}

/** 将白名单字段值转为接口返回的纯文本（用于时间线展示） */
function describeAuditEvent(row) {
  const mapped = mapAuditRow(row);
  const verb = mapped.method || 'GET';
  return `${verb} ${mapped.path || mapped.resource || '-'}`;
}

module.exports = {
  AUDIT_FIELD_MAP,
  AUDIT_SELECT_COLUMNS,
  BOM,
  CSV_LINE_END,
  mapAuditRow,
  escapeCsvCell,
  auditCsvHeader,
  auditCsvLine,
  buildAuditCsv,
  normalizeDateTime,
  endDateExclusive,
  describeAuditEvent,
};
