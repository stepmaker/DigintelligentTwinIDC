/**
 * I4 自适应与运营单元测试：漂移计算、案例提炼、自治认证门槛与复盘阻断项。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const drift = require('../ops/engines/drift.js');
const knowledge = require('../ops/engines/knowledge-closure.js');
const autonomy = require('../ops/engines/autonomy.js');

const ADAPTIVE_CONFIG = {
  adaptive: {
    a3MinEvents: 20,
    a3MinObservationDays: 7,
    a4MinObservationDays: 30,
    nightHoursTarget: 8,
    driftThreshold: 0.1,
  },
};

function goodStats(overrides = {}) {
  return {
    sceneCode: 'S-09',
    observationDays: 15,
    executions: 40,
    success: 40,
    successRate: 1,
    failed: 0,
    takeover: 0,
    falseActionCount: 0,
    rollback: { success: 2, failed: 0, sample: 2, successRate: 1 },
    impact: { total: 40, passed: 40, passRate: 1 },
    audit: { total: 40, complete: 40, completeRate: 1 },
    nightHours: 9,
    events: { total: 30, closed: 30, closedRate: 1 },
    ...overrides,
  };
}

describe('I4 准确率漂移', () => {
  it('准确率下降超过阈值判定为 drift', () => {
    const result = drift.computeAccuracyDrift({ baseline: 0.9, current: 0.75, threshold: 0.1 });
    expect(result.status).toBe('drift');
    expect(result.driftScore).toBeCloseTo(0.166667, 4);
  });

  it('轻微下降判定为 watch', () => {
    const result = drift.computeAccuracyDrift({ baseline: 0.9, current: 0.85, threshold: 0.1 });
    expect(result.status).toBe('watch');
  });

  it('准确率稳定判定为 ok', () => {
    const result = drift.computeAccuracyDrift({ baseline: 0.9, current: 0.9, threshold: 0.1 });
    expect(result.status).toBe('ok');
  });

  it('缺少评估数据返回 insufficient', () => {
    const result = drift.computeAccuracyDrift({ baseline: null, current: 0.9 });
    expect(result.status).toBe('insufficient');
    expect(result.driftScore).toBeNull();
  });
});

describe('I4 特征分布漂移', () => {
  it('明显均值漂移判定为 drift', () => {
    const result = drift.computeMeanShiftDrift({
      baselineSeries: [10, 10.2, 9.8, 10.1],
      currentSeries: [15, 15.2, 14.8, 15.1],
    });
    expect(result.status).toBe('drift');
    expect(result.zScore).toBeGreaterThan(3);
  });

  it('样本不足返回 insufficient', () => {
    const result = drift.computeMeanShiftDrift({ baselineSeries: [1, 2], currentSeries: [3, 4] });
    expect(result.status).toBe('insufficient');
  });

  it('合并漂移时取更严重状态', () => {
    const merged = drift.combineDrift({ status: 'ok' }, { status: 'drift', driftScore: 0.3 });
    expect(merged.status).toBe('drift');
  });
});

describe('I4 案例提炼', () => {
  it('验证通过的事件生成已发布案例', () => {
    const result = knowledge.buildCaseFromEvent(
      { id: 1, eventNo: 'EV-1', sceneCode: 'S-09', assetId: 'SRV-1', symptom: 'health_check_failed', verifiedAt: '2026-11-26 10:00:00' },
      { id: 9, runbookCode: 'RB-S09-RESTART-SERVICE', status: 'success', verifyStatus: 'passed' },
    );
    expect(result.caseNo).toBe('CASE-EV-1');
    expect(result.verified).toBe(true);
    expect(result.status).toBe('published');
    expect(result.resolution).toContain('RB-S09-RESTART-SERVICE');
  });

  it('未闭环事件生成草稿案例', () => {
    const result = knowledge.buildCaseFromEvent(
      { id: 2, eventNo: 'EV-2', sceneCode: 'S-09', assetId: 'SRV-2', symptom: 'x', verifiedAt: null },
      { id: 10, runbookCode: 'RB', status: 'failed', verifyStatus: 'failed' },
    );
    expect(result.verified).toBe(false);
    expect(result.status).toBe('draft');
  });
});

describe('I4 自治认证门槛', () => {
  it('A3 指标全部达标时通过', () => {
    const result = autonomy.evaluateCertification({
      level: 'A3',
      stats: goodStats(),
      config: ADAPTIVE_CONFIG,
    });
    expect(result.eligible).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  it('执行成功率不足时拒绝', () => {
    const result = autonomy.evaluateCertification({
      level: 'A3',
      stats: goodStats({ successRate: 0.95 }),
      config: ADAPTIVE_CONFIG,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('success_rate_low');
  });

  it('存在误动作时拒绝', () => {
    const result = autonomy.evaluateCertification({
      level: 'A3',
      stats: goodStats({ falseActionCount: 1 }),
      config: ADAPTIVE_CONFIG,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('false_action');
  });

  it('观察期不足时拒绝', () => {
    const result = autonomy.evaluateCertification({
      level: 'A3',
      stats: goodStats({ observationDays: 3 }),
      config: ADAPTIVE_CONFIG,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('observation_short');
  });

  it('A4 缺少 A3 前置认证时拒绝', () => {
    const result = autonomy.evaluateCertification({
      level: 'A4',
      stats: goodStats({ observationDays: 60 }),
      config: ADAPTIVE_CONFIG,
      hasA3: false,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('a3_required');
  });

  it('A4 夜间无人值守不足时拒绝', () => {
    const result = autonomy.evaluateCertification({
      level: 'A4',
      stats: goodStats({ observationDays: 60, nightHours: 4 }),
      config: ADAPTIVE_CONFIG,
      hasA3: true,
    });
    expect(result.eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('night_hours_short');
  });
});
