/** A0 算法治理：配置、枚举口径与一致性机检单元测试（不依赖 MySQL）。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { getAlgoConfig, describeAlgoConfig } = require('../algo/config.js');
const {
  EXEC_MODES,
  EXEC_MODE_CEILING,
  EXEC_MODE_RANK,
  LIFECYCLE_TRANSITIONS,
  GATE_RESULTS,
} = require('../algo/constants.js');
const {
  runConsistencyCheck,
  summarize,
  CONSISTENCY_META,
} = require('../algo/engines/consistency.js');
const { parseIncludeDemo } = require('../algo/modules/overview.js');

describe('A0 算法治理配置', () => {
  it('缺省值符合方案约定', () => {
    const config = getAlgoConfig({});
    expect(config.enabled).toBe(true);
    expect(config.gate.expireHours).toBe(72);
    expect(config.approval.minReviewers).toBe(2);
    expect(config.catalog.cacheSec).toBe(15);
    expect(config.catalog.maxIds).toBe(2000);
    expect(config.runtime.timeoutMs).toBe(5000);
    expect(config.runtime.retries).toBe(2);
    expect(config.overview.windowDays).toBe(30);
  });

  it('数据库配置复用运维库口径', () => {
    const config = getAlgoConfig({
      OPS_DB_HOST: 'db-host',
      OPS_DB_NAME: 'itop_ops',
      OPS_DB_USER: 'itop',
      OPS_DB_PASSWORD: 'secret',
    });
    expect(config.db.host).toBe('db-host');
    expect(config.db.database).toBe('itop_ops');
  });

  it('环境变量可覆盖默认值，ALGO_ENABLED=0 关闭模块', () => {
    const config = getAlgoConfig({
      ALGO_ENABLED: 'false',
      ALGO_GATE_EXPIRE_HOURS: '24',
      ALGO_APPROVAL_MIN_REVIEWERS: '3',
      ALGO_RUNTIME_RETRIES: '0',
    });
    expect(config.enabled).toBe(false);
    expect(config.gate.expireHours).toBe(24);
    expect(config.approval.minReviewers).toBe(3);
    expect(config.runtime.retries).toBe(0);
  });

  it('脱敏输出不包含明文口令', () => {
    const described = describeAlgoConfig(
      getAlgoConfig({ OPS_DB_PASSWORD: 'secret' }),
    );
    expect(described.db.password).toBe('***');
  });
});

describe('A0 枚举口径', () => {
  it('执行模式按强弱排序，风险等级 1 的上限为辅助建议', () => {
    expect(EXEC_MODES).toEqual(['simulate', 'assist', 'shadow', 'auto']);
    expect(EXEC_MODE_RANK.auto).toBeGreaterThan(EXEC_MODE_RANK.shadow);
    expect(EXEC_MODE_CEILING[1]).toBe('assist');
    expect(EXEC_MODE_CEILING[2]).toBe('shadow');
    expect(EXEC_MODE_CEILING[3]).toBe('auto');
  });

  it('生命周期仅允许白名单内的流转', () => {
    expect(LIFECYCLE_TRANSITIONS.gated).toContain('approved');
    expect(LIFECYCLE_TRANSITIONS.gated).toContain('developing');
    expect(LIFECYCLE_TRANSITIONS.draft).not.toContain('published');
    expect(LIFECYCLE_TRANSITIONS.retired).toEqual([]);
  });

  it('门禁结果包含样本不足，且不等于通过', () => {
    expect(GATE_RESULTS).toEqual(['pass', 'blocked', 'insufficient']);
  });

  it('includeDemo 仅识别显式真值', () => {
    expect(parseIncludeDemo('1')).toBe(true);
    expect(parseIncludeDemo('true')).toBe(true);
    expect(parseIncludeDemo('0')).toBe(false);
    expect(parseIncludeDemo(undefined)).toBe(false);
  });
});

describe('A0 一致性机检引擎', () => {
  const buildQuery = (counts) => {
    let call = 0;
    return async () => {
      const value = counts[call] ?? 0;
      call += 1;
      return [{ total: value }];
    };
  };

  it('C1–C10 全部实现，无异常时全部通过且无 not_ready', async () => {
    const result = await runConsistencyCheck({ queryFn: buildQuery([0, 0, 0, 0, 0, 0, 0, 0, 0]) });
    expect(result.items).toHaveLength(CONSISTENCY_META.length);
    expect(result.items[0]).toMatchObject({ code: 'C1', status: 'pass' });
    expect(result.items[1]).toMatchObject({ code: 'C2', status: 'pass' });
    expect(result.items[2]).toMatchObject({ code: 'C3', status: 'pass' });
    expect(result.items[3]).toMatchObject({ code: 'C4', status: 'pass' });
    expect(result.items[4]).toMatchObject({ code: 'C5', status: 'pass' });
    expect(result.items[5]).toMatchObject({ code: 'C6', status: 'pass' });
    expect(result.items[6]).toMatchObject({ code: 'C7', status: 'pass' });
    expect(result.items[7]).toMatchObject({ code: 'C8', status: 'pass' });
    expect(result.items[8]).toMatchObject({ code: 'C9', status: 'pass' });
    expect(result.items[9]).toMatchObject({ code: 'C10', status: 'pass' });
    const notReady = result.items.filter((item) => item.status === 'not_ready');
    expect(notReady.length).toBe(0); // C9 已在 A5 落地
    expect(result.summary.notReady).toBe(0);
    expect(result.summary.ok).toBe(true);
  });

  it('存在孤儿资产或编码不一致时判为 fail 并给出条数', async () => {
    const result = await runConsistencyCheck({ queryFn: buildQuery([3, 2]) });
    expect(result.items[0]).toMatchObject({ status: 'fail', failureCount: 3 });
    expect(result.items[0].detail).toContain('3');
    expect(result.items[1]).toMatchObject({ status: 'fail', failureCount: 2 });
    expect(result.summary.fail).toBe(2);
    expect(result.summary.ok).toBe(false);
  });

  it('汇总统计区分通过/失败/未实现', () => {
    const summary = summarize([
      { status: 'pass' },
      { status: 'fail' },
      { status: 'not_ready' },
    ]);
    expect(summary).toMatchObject({
      total: 3,
      pass: 1,
      fail: 1,
      notReady: 1,
      ok: false,
    });
  });

  it('一致性检查项固定为 C1–C10', () => {
    expect(CONSISTENCY_META.map((item) => item.code)).toEqual([
      'C1',
      'C2',
      'C3',
      'C4',
      'C5',
      'C6',
      'C7',
      'C8',
      'C9',
      'C10',
    ]);
  });
});
