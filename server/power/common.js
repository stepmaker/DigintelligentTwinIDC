/**
 * 电源管理模块通用工具
 *
 * 电源管理与数字运维同级，但数据仍落 itop_ops、复用 ops 的 DB 与响应工具。
 */
const { query } = require('../ops/db');
const {
  ensure,
  formatNow,
  paging,
  normalizeKeyword,
} = require('../ops/common/utils');

const POWER_READ = 'power:read';
const POWER_WRITE = 'power:write';
const POWER_EXECUTE = 'power:execute';
const POWER_EXPORT = 'power:export';

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value, digits = 2) {
  const num = toNumber(value);
  if (num === null) return null;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function qualityOf(value) {
  return Number(value) === 1 ? 'good' : 'bad';
}

function dateTimeText(value) {
  if (value === null || value === undefined || value === '') return null;
  return value instanceof Date ? formatNow(value) : String(value);
}

function dateOnlyText(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function timeMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(String(value).replace(' ', 'T')).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

module.exports = {
  query,
  ensure,
  formatNow,
  paging,
  normalizeKeyword,
  toNumber,
  round,
  clamp,
  qualityOf,
  dateTimeText,
  dateOnlyText,
  timeMs,
  parseJson,
  POWER_READ,
  POWER_WRITE,
  POWER_EXECUTE,
  POWER_EXPORT,
};
