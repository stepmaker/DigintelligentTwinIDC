/** I0 纯计算与门禁单元测试，不依赖 MySQL。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  calculatePriority,
  validateDataset,
  checksumSamples,
  checksumPayload,
  effectChecksum,
  computeEffectMetric,
} = require('../ops/engines/i0.js');
const { validateScenePayload } = require('../ops/modules/scene.js');
const { validateKnowledge } = require('../ops/modules/knowledge.js');
const { validateMetric } = require('../ops/modules/model.js');

const NOW = new Date('2026-11-26T00:00:00+08:00');
const validDataset = {
  windowStart: '2026-09-01 00:00:00',
  windowEnd: '2026-10-31 00:00:00',
  requiredPositive: 30,
  requiredNegative: 100,
  positiveCount: 30,
  negativeCount: 100,
  sampleCount: 130,
  labelDefinition: '人工复盘标注',
  sourceType: 'history',
  confidence: 1,
  ownerName: 'admin',
};

describe('I0 场景评分与登记校验', () => {
  it('按价值 50% + 可行性 30% - 风险 20% 计算并四舍五入', () => {
    expect(calculatePriority(9, 8, 3)).toBe(6.3);
    expect(calculatePriority(8, 6, 4)).toBe(5);
    expect(calculatePriority(7, 6, 8)).toBe(3.7);
  });

  it('拒绝超出 0～10 的评分', () => {
    expect(() => calculatePriority(11, 8, 3)).toThrow('价值评分');
    expect(() => validateScenePayload({ category: 'bad' })).toThrow('category');
  });

  it('新建场景必须登记三类责任人与回退方案', () => {
    expect(() => validateScenePayload({ sceneCode: 'S-11', sceneName: '测试' }, true)).toThrow('rollbackPlan');
  });

  it('知识与模型指标输入执行边界校验', () => {
    expect(() => validateKnowledge({ knowledgeNo: 'KB-1', knowledgeType: 'bad', title: 't', content: 'c', source: 'manual' }, true)).toThrow('knowledgeType');
    expect(validateMetric(0.85, 'accuracy')).toBe(0.85);
    expect(() => validateMetric(85, 'accuracy')).toThrow('0～1');
  });
});

describe('I0 评估集门禁', () => {
  it('接受 30～90 天且正负样本达标的历史评估集', () => {
    const result = validateDataset(validDataset, NOW);
    expect(result.errors).toEqual([]);
    expect(result.windowDays).toBe(60);
  });

  it('样本不足、总数不一致时禁止冻结', () => {
    const result = validateDataset({ ...validDataset, positiveCount: 29, sampleCount: 130 }, NOW);
    expect(result.errors.join('\n')).toContain('正样本不足');
    expect(result.errors.join('\n')).toContain('总样本数');
  });

  it('短窗口仅允许低置信度，并输出明确警告', () => {
    const short = {
      ...validDataset,
      windowStart: '2026-10-01 00:00:00',
      windowEnd: '2026-10-15 00:00:00',
      confidence: 0.5,
    };
    const allowed = validateDataset(short, NOW);
    expect(allowed.errors).toEqual([]);
    expect(allowed.warnings.join('\n')).toContain('不足 30 天');
    expect(validateDataset({ ...short, confidence: 0.8 }, NOW).errors.join('\n')).toContain('置信度');
  });

  it('拒绝未来窗口和超过 90 天的窗口', () => {
    expect(validateDataset({ ...validDataset, windowEnd: '2027-01-01 00:00:00' }, NOW).errors.length).toBeGreaterThan(0);
    expect(validateDataset({ ...validDataset, windowEnd: '2026-12-15 00:00:00' }, NOW).errors.join('\n')).toContain('90 天');
  });

  it('合成样本只给出功能测试警告', () => {
    const result = validateDataset({ ...validDataset, sourceType: 'synthetic' }, NOW);
    expect(result.errors).toEqual([]);
    expect(result.warnings.join('\n')).toContain('不计入正式 I0 门禁');
  });
});

describe('I0 确定性校验和', () => {
  const samples = [
    { sampleKey: 'b', sampleTime: '2026-09-02 00:00:00', label: 0, featureValues: { z: 1, a: 2 } },
    { sampleKey: 'a', sampleTime: '2026-09-01 00:00:00', label: 1, featureValues: { x: 1 } },
  ];

  it('样本顺序和 JSON 键顺序不影响校验和', () => {
    const reversed = [
      { ...samples[1], featureValues: { x: 1 } },
      { ...samples[0], featureValues: { a: 2, z: 1 } },
    ];
    expect(checksumSamples(reversed)).toBe(checksumSamples(samples));
  });

  it('任何样本内容变化都会改变校验和', () => {
    const changed = samples.map((item) => ({ ...item }));
    changed[0].label = 1;
    expect(checksumSamples(changed)).not.toBe(checksumSamples(samples));
  });

  it('通用摘要与基线摘要均采用规范化 JSON', () => {
    expect(checksumPayload({ b: 2, a: 1 })).toBe(checksumPayload({ a: 1, b: 2 }));
    const metric = { metricCode: 'M-02', calcCode: 'mttr', version: 1, windowStart: '2026-09-01 00:00:00', windowEnd: '2026-10-01 00:00:00', input: { recoveredCount: 8 }, value: 15, detail: {}, sampleCount: 8 };
    expect(effectChecksum(metric)).toBe(effectChecksum({ ...metric, input: { recoveredCount: 8 } }));
  });
});

describe('I0 效果指标冻结公式', () => {
  const cases = [
    ['auto_rate', { autoCompleted: 5, eligibleAlerts: 20 }, 25],
    ['mttr', { totalRecoverySeconds: 7200, recoveredCount: 8 }, 15],
    ['alert_accuracy', { validAlerts: 85, totalAlerts: 100 }, 85],
    ['alert_reduction', { baselineAlertCount: 200, currentAlertCount: 100 }, 50],
    ['top3_hit_rate', { top3HitCount: 8, reviewedFaultCount: 10 }, 80],
    ['prediction_validity', { validPredictionCount: 8, totalPredictionCount: 10 }, 80],
    ['cabinets_per_operator', { cabinetCount: 100, operatorCount: 5 }, 20],
    ['unattended_hours', { totalUnattendedSeconds: 28800, targetDays: 1 }, 8],
    ['execution_reliability', { successExecutions: 98, totalExecutions: 100, rollbackSucceeded: 2, rollbackTotal: 2 }, 98],
    ['change_failure_rate', { failedChanges: 5, totalChanges: 100 }, 5],
    ['service_availability', { successfulCalls: 999, totalCalls: 1000, p95LatencyMs: 400 }, 99.9],
    ['quality_compliance', { passedQualityRules: 95, totalQualityRules: 100 }, 95],
  ];

  it.each(cases)('%s 按冻结公式计算', (calcCode, input, expected) => {
    expect(computeEffectMetric(calcCode, input).value).toBe(expected);
  });

  it('执行可靠性同时记录回退成功率，可用性同时记录 P95', () => {
    expect(computeEffectMetric('execution_reliability', cases[8][1]).detail.rollbackRate).toBe(100);
    expect(computeEffectMetric('service_availability', cases[10][1]).detail.p95LatencyMs).toBe(400);
  });

  it('分母为 0 返回 null，避免把无数据误判为满分', () => {
    expect(computeEffectMetric('alert_accuracy', { validAlerts: 0, totalAlerts: 0 }).value).toBeNull();
    expect(computeEffectMetric('mttr', { totalRecoverySeconds: 0, recoveredCount: 0 }).value).toBeNull();
  });

  it('未知计算器与缺失输入会被拒绝', () => {
    expect(() => computeEffectMetric('unknown', {})).toThrow('未知效果指标计算器');
    expect(() => computeEffectMetric('mttr', {})).toThrow('缺少指标输入');
  });
});
