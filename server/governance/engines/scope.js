/**
 * S6 数据范围引擎
 *
 * 规则：
 *   - admin 角色不受数据范围限制；
 *   - 其他角色按 dg_user_scope（scope_type=datacenter）过滤 datacenter_code；
 *   - 未配置任何范围的用户返回空集（越权查询返回空集而非报错）。
 */
const { query } = require('../db');

const SCOPE_DATACENTER = 'datacenter';

async function loadUserScopes(username) {
  const rows = await query(
    'SELECT scope_type, scope_value FROM dg_user_scope WHERE username = ?',
    [username],
  );
  return rows;
}

/**
 * 纯函数：根据范围行构造过滤条件
 * @param {Array<{scope_type:string, scope_value:string}>} scopes
 * @param {{column?:string, bypass?:boolean}} options
 * @returns {{clause:string, values:string[]}|null} null 表示不限制
 */
function buildScopeFilter(scopes, options = {}) {
  const { column = 'datacenter_code', bypass = false } = options;
  if (bypass) return null;

  const values = (scopes || [])
    .filter((item) => item && item.scope_type === SCOPE_DATACENTER && item.scope_value)
    .map((item) => String(item.scope_value));

  if (values.length === 0) {
    return { clause: '1 = 0', values: [] };
  }
  return {
    clause: `${column} IN (${values.map(() => '?').join(',')})`,
    values,
  };
}

/** 当前请求上下文的数据范围；admin 返回 null（不限制） */
async function resolveScope(ctx, column = 'datacenter_code') {
  if (!ctx) return null;
  const bypass = ctx.role === 'admin' || (ctx.perms || []).includes('*');
  if (bypass) return null;
  const scopes = await loadUserScopes(ctx.operator);
  return buildScopeFilter(scopes, { column });
}

/** 把范围条件拼进 where/values，原地修改并返回 */
function applyScope(where, values, scope) {
  if (!scope) return;
  where.push(scope.clause);
  values.push(...scope.values);
}

module.exports = {
  SCOPE_DATACENTER,
  loadUserScopes,
  buildScopeFilter,
  resolveScope,
  applyScope,
};
