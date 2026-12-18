/**
 * 幂等键执行器（方案 10.4 A2-F8）
 *
 *   - 请求头 Idempotency-Key 缺失时直接执行业务，不做任何缓存；
 *   - 首次请求先占位（唯一键 scope+key），成功写入响应快照后返回；
 *   - 重复请求原样返回首次响应，不产生第二条业务记录；
 *   - 同键不同请求体返回 409，避免误用同一个键提交不同内容；
 *   - 业务失败时删除占位，允许用户修正后重试。
 */
const { createHash } = require('node:crypto');
const { query } = require('../db');
const { OpsError } = require('../../ops/middleware/errors');
const { formatNow, ensure } = require('../../ops/common/utils');

const KEY_MAX_LENGTH = 128;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * @param {import('express').Request} req
 * @param {string} scope 业务作用域，如 gate-run / approval / approval-review:1
 * @param {Function} handler 返回可 JSON 序列化的业务数据
 * @returns {Promise<{ data: any, replayed: boolean }>}
 */
async function withIdempotency(req, scope, handler) {
  const rawKey = req.headers['idempotency-key'];
  const key = rawKey === undefined ? '' : String(rawKey).trim();
  if (!key) {
    return { data: await handler(), replayed: false };
  }
  ensure(key.length <= KEY_MAX_LENGTH, `Idempotency-Key 不超过 ${KEY_MAX_LENGTH} 字符`);

  const requestHash = createHash('sha256')
    .update(JSON.stringify(req.body || {}))
    .digest('hex');
  const now = formatNow();

  const inserted = await query(
    `INSERT IGNORE INTO algo_idempotency
       (scope, idem_key, request_hash, response_json, create_time, update_time)
     VALUES (?, ?, ?, NULL, ?, ?)`,
    [scope, key, requestHash, now, now],
  );

  if (!inserted.affectedRows) {
    const rows = await query(
      'SELECT request_hash, response_json FROM algo_idempotency WHERE scope = ? AND idem_key = ?',
      [scope, key],
    );
    const row = rows[0];
    if (!row) {
      throw new OpsError('OPS-4099', '幂等键冲突，请重试', 409);
    }
    if (row.request_hash && row.request_hash !== requestHash) {
      throw new OpsError('OPS-4099', '相同 Idempotency-Key 的请求内容不一致，请更换幂等键', 409);
    }
    const cached = parseJson(row.response_json);
    if (!cached) {
      throw new OpsError('OPS-4099', '相同 Idempotency-Key 的请求正在处理中，请稍后重试', 409);
    }
    return { data: cached, replayed: true };
  }

  try {
    const data = await handler();
    await query(
      'UPDATE algo_idempotency SET response_json = ?, update_time = ? WHERE scope = ? AND idem_key = ?',
      [JSON.stringify(data), formatNow(), scope, key],
    );
    return { data, replayed: false };
  } catch (error) {
    await query('DELETE FROM algo_idempotency WHERE scope = ? AND idem_key = ?', [scope, key]);
    throw error;
  }
}

module.exports = { withIdempotency, KEY_MAX_LENGTH };
