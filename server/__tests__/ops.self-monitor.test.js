/**
 * P2-4 自监控阈值判定（纯函数）
 *
 * 覆盖：无样本不告警、等于阈值不告警、越线分级、四项指标齐全。
 * 落库与调度集成由真实库集成测试覆盖。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { evaluateThresholds, getSchedulerTick, resetSchedulerTick, markSchedulerTick } = require(
  '../ops/engines/self-monitor.js',
);

const THRESHOLDS = {
  schedulerDelaySec: 180,
  slowQueryCount: 10,
  collectFailureRate: 0.1,
  executeFailureRate: 0.1,
};

function metrics(overrides = {}) {
  return {
    schedulerDelaySec: 10,
    slowQueryCount: 0,
    collectFailureRate: 0,
    executeFailureRate: 0,
    ...overrides,
  };
}

describe('自监控阈值判定', () => {
  it('全部正常时不产生告警', () => {
    expect(evaluateThresholds(metrics(), THRESHOLDS)).toEqual([]);
  });

  it('无样本（null）不判定为越线', () => {
    const result = evaluateThresholds(
      {
        schedulerDelaySec: null,
        slowQueryCount: null,
        collectFailureRate: null,
        executeFailureRate: null,
      },
      THRESHOLDS,
    );
    expect(result).toEqual([]);
  });

  it('等于阈值不告警，超过阈值告警', () => {
    expect(evaluateThresholds(metrics({ schedulerDelaySec: 180 }), THRESHOLDS)).toEqual([]);
    const breached = evaluateThresholds(metrics({ schedulerDelaySec: 181 }), THRESHOLDS);
    expect(breached).toHaveLength(1);
    expect(breached[0].metricCode).toBe('scheduler_delay');
    expect(breached[0].level).toBe('warning');
  });

  it('达到阈值 2 倍升级为 critical', () => {
    const result = evaluateThresholds(metrics({ collectFailureRate: 0.2 }), THRESHOLDS);
    expect(result[0].level).toBe('critical');
    expect(result[0].metricCode).toBe('collect_failure_rate');
  });

  it('四项指标同时越线全部返回', () => {
    const result = evaluateThresholds(
      {
        schedulerDelaySec: 400,
        slowQueryCount: 20,
        collectFailureRate: 0.3,
        executeFailureRate: 0.4,
      },
      THRESHOLDS,
    );
    expect(result.map((item) => item.metricCode).sort()).toEqual([
      'collect_failure_rate',
      'execute_failure_rate',
      'scheduler_delay',
      'slow_query',
    ]);
  });
});

describe('调度心跳', () => {
  it('记录与清空', () => {
    resetSchedulerTick();
    expect(getSchedulerTick()).toBeNull();
    markSchedulerTick(new Date('2026-11-27T10:00:00Z'));
    expect(getSchedulerTick()).toBe('2026-11-27T10:00:00.000Z');
    resetSchedulerTick();
  });
});
