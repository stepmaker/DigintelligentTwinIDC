/**
 * 运维通用工具：时间格式、分页、参数校验
 */
const { OpsError } = require('../middleware/errors');

function formatNow(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function paging(req, defaultSize = 10) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number.parseInt(req.query.pageSize, 10) || defaultSize),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function ensure(condition, message, details) {
  if (!condition) throw new OpsError('OPS-4001', message, 400, details);
}

function parseId(value) {
  ensure(/^\d+$/.test(String(value)), 'id 非法');
  return Number(value);
}

function toJsonOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** 按字段白名单生成 UPDATE 片段（禁止把请求体直接拼进 SQL） */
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

function normalizeKeyword(value) {
  return value === undefined || value === '' ? null : `%${String(value).trim()}%`;
}

module.exports = {
  formatNow,
  paging,
  ensure,
  parseId,
  toJsonOrNull,
  buildUpdateSets,
  normalizeKeyword,
};
