/**
 * P1-5 调度单实例租约锁（MySQL 行级租约）。
 *
 * 语义：
 *   - 每个副本有唯一 owner（hostname:pid:random）；
 *   - 每轮调度前续约；租约未过期且属于其他副本时放弃本轮；
 *   - 持有者崩溃后租约到期，其他副本自动接管，无需人工切换；
 *   - 释放锁只在优雅停机时执行，避免正常滚动更新期间出现空窗。
 */
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { query } = require('../db');
const { formatNow } = require('../common/utils');

const LOCK_NAME = 'ops_scheduler';
const OWNER = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`.slice(0, 128);

function expiresAt(ttlSec) {
  return formatNow(new Date(Date.now() + ttlSec * 1000));
}

/**
 * 尝试获取或续约调度锁。
 * @param {{ttlSec?:number, owner?:string}} options
 * @returns {Promise<{acquired:boolean, owner:string}>}
 */
async function acquireSchedulerLock(options = {}) {
  const owner = options.owner || OWNER;
  const ttlSec = Number(options.ttlSec) > 0 ? Number(options.ttlSec) : 300;
  const now = formatNow();
  const expires = expiresAt(ttlSec);

  const inserted = await query(
    `INSERT IGNORE INTO ops_scheduler_lock (lock_name, owner, expires_at, update_time)
     VALUES (?, ?, ?, ?)`,
    [LOCK_NAME, owner, expires, now],
  );
  if (Number(inserted?.affectedRows) === 1) {
    return { acquired: true, owner };
  }

  const updated = await query(
    `UPDATE ops_scheduler_lock
        SET owner = ?, expires_at = ?, update_time = ?
      WHERE lock_name = ? AND (owner = ? OR expires_at < ?)`,
    [owner, expires, now, LOCK_NAME, owner, now],
  );
  return { acquired: Number(updated?.affectedRows) === 1, owner };
}

/** 读取当前锁状态，供诊断接口/脚本使用 */
async function getSchedulerLock() {
  const rows = await query(
    'SELECT owner, expires_at, update_time FROM ops_scheduler_lock WHERE lock_name = ?',
    [LOCK_NAME],
  );
  return rows[0] || null;
}

/** 优雅停机时释放；只有持有者才能删除 */
async function releaseSchedulerLock(owner = OWNER) {
  const result = await query(
    'DELETE FROM ops_scheduler_lock WHERE lock_name = ? AND owner = ?',
    [LOCK_NAME, owner],
  );
  return Number(result?.affectedRows) === 1;
}

module.exports = {
  LOCK_NAME,
  OWNER,
  acquireSchedulerLock,
  getSchedulerLock,
  releaseSchedulerLock,
};
