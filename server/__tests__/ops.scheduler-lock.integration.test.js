/**
 * P1-5 调度单实例租约锁真实库验收。
 *
 * 门控：OPS_TEST_DB=1，且运维库名以 _test 结尾。
 * 覆盖：首次获取、他人争抢失败、持有者续约、过期接管、释放后重新获取。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { runOpsMigrations } = require('../ops/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const {
  acquireSchedulerLock,
  getSchedulerLock,
  releaseSchedulerLock,
  LOCK_NAME,
} = require('../ops/engines/scheduler-lock.js');

const enabled = process.env.OPS_TEST_DB === '1';
const OWNER_A = 'test-owner-a';
const OWNER_B = 'test-owner-b';

async function cleanup() {
  await query('DELETE FROM ops_scheduler_lock WHERE lock_name = ?', [LOCK_NAME]).catch(() => {});
}

describe.skipIf(!enabled)('调度单实例租约锁（P1-5）', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行调度锁用例: ${dbName}`);
    await runOpsMigrations({ info() {}, warn() {}, error() {} });
    await cleanup();
  }, 120000);

  afterAll(async () => {
    await cleanup().catch(() => {});
    await closeOpsPool().catch(() => {});
  });

  it('同一时刻只允许一个副本持有调度锁', async () => {
    const first = await acquireSchedulerLock({ owner: OWNER_A, ttlSec: 60 });
    expect(first.acquired).toBe(true);

    const second = await acquireSchedulerLock({ owner: OWNER_B, ttlSec: 60 });
    expect(second.acquired).toBe(false);

    const lock = await getSchedulerLock();
    expect(lock.owner).toBe(OWNER_A);

    // 持有者续约仍然成功
    const renewed = await acquireSchedulerLock({ owner: OWNER_A, ttlSec: 60 });
    expect(renewed.acquired).toBe(true);
  });

  it('租约过期后其他副本自动接管，释放后可重新获取', async () => {
    // 人为把租约改为已过期，模拟持有者崩溃
    await query(
      'UPDATE ops_scheduler_lock SET expires_at = ? WHERE lock_name = ?',
      ['2000-01-01 00:00:00', LOCK_NAME],
    );
    const takeover = await acquireSchedulerLock({ owner: OWNER_B, ttlSec: 60 });
    expect(takeover.acquired).toBe(true);
    expect((await getSchedulerLock()).owner).toBe(OWNER_B);

    expect(await releaseSchedulerLock(OWNER_B)).toBe(true);
    expect(await getSchedulerLock()).toBeNull();

    const reacquire = await acquireSchedulerLock({ owner: OWNER_A, ttlSec: 60 });
    expect(reacquire.acquired).toBe(true);
  });
});
