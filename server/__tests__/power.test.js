/**
 * 电源模块纯函数验收（方案 11.3）
 *
 * 覆盖：PUE 口径（不重复计量、计量点可追溯）、容量等级判定、
 * 电池 SOH 与样本不足返回 insufficient。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { summarizePue, pickTotalPoints, buildPueTrend } = require('../power/engines/power-pue.js');
const { levelOf } = require('../power/engines/power-capacity.js');
const { predictBattery, SOH_VERSION } = require('../power/engines/power-battery.js');
const {
  batteryAdvice,
  POWER_CAPACITY_METRICS,
} = require('../power/engines/power-risk.js');
const { rankCauses } = require('../power/engines/power-rca.js');
const {
  capacityPlanAdvice,
  buildPlanItem,
} = require('../power/engines/power-plan.js');
const { getPowerConfig } = require('../power/config.js');
const { ROLE_PERMISSIONS } = require('../governance/middleware/auth.js');
const { isImpactBlocked } = require('../power/engines/power-topology.js');

describe('PUE 口径（7.4 / P0-5）', () => {
  it('优先使用进线 total 计量点，父级总表不计入 load_class 分项', () => {
    const result = summarizePue([
      { valueNum: 1000, meterRole: 'total', loadClass: 'other', circuitType: 'acinput' },
      { valueNum: 950, meterRole: 'total', loadClass: 'other', circuitType: 'dist' },
      { valueNum: 800, meterRole: 'branch', loadClass: 'it' },
      { valueNum: 100, meterRole: 'branch', loadClass: 'cooling' },
      { valueNum: 50, meterRole: 'branch', loadClass: 'loss' },
    ]);
    expect(result.source).toBe('total');
    expect(result.totalPointCount).toBe(1);
    expect(result.totalPowerKw).toBe(1000);
    expect(result.itPowerKw).toBe(800);
    expect(result.pue).toBe(1.25);
    expect(result.breakdown).toEqual({ it: 800, cooling: 100, loss: 50, other: 0 });
  });

  it('没有 total 计量点时按 load_class 求和不重复', () => {
    const result = summarizePue([
      { valueNum: 700, meterRole: 'branch', loadClass: 'it' },
      { valueNum: 200, meterRole: 'branch', loadClass: 'cooling' },
      { valueNum: 100, meterRole: 'branch', loadClass: 'loss' },
      { valueNum: 50, meterRole: 'branch', loadClass: 'other' },
    ]);
    expect(result.source).toBe('sum');
    expect(result.totalPowerKw).toBe(1000);
    expect(result.itPowerKw).toBe(700);
    expect(result.pue).toBe(1.43);
  });

  it('IT 功率缺失时 PUE 返回 null，不用 0 冒充', () => {
    const result = summarizePue([
      { valueNum: 1000, meterRole: 'total', loadClass: 'other', circuitType: 'acinput' },
    ]);
    expect(result.itPowerKw).toBe(0);
    expect(result.pue).toBeNull();
  });

  it('空值与无总表无分项时返回 null', () => {
    expect(summarizePue([]).pue).toBeNull();
    expect(summarizePue([{ valueNum: null, loadClass: 'it' }]).itPowerKw).toBe(0);
  });

  it('pickTotalPoints 无 total 时返回 null', () => {
    expect(pickTotalPoints([{ meterRole: 'branch' }])).toBeNull();
  });
});

describe('PUE 日趋势', () => {
  it('按日期分组并复用同一口径', () => {
    const list = buildPueTrend([
      { date: '2026-01-02', valueNum: 1200, meterRole: 'total', loadClass: 'other', circuitType: 'acinput' },
      { date: '2026-01-01', valueNum: 800, meterRole: 'branch', loadClass: 'it' },
      { date: '2026-01-02', valueNum: 900, meterRole: 'branch', loadClass: 'it' },
      { date: '2026-01-01', valueNum: 1000, meterRole: 'total', loadClass: 'other', circuitType: 'acinput' },
    ]);
    expect(list.map((item) => item.date)).toEqual(['2026-01-01', '2026-01-02']);
    expect(list[0]).toMatchObject({
      date: '2026-01-01',
      totalPowerKw: 1000,
      itPowerKw: 800,
      pue: 1.25,
      source: 'total',
    });
    expect(list[1].pue).toBe(1.33);
  });

  it('某天缺少 IT 计量点时该天 PUE 为 null', () => {
    const list = buildPueTrend([
      { date: '2026-01-03', valueNum: 500, meterRole: 'total', loadClass: 'other', circuitType: 'acinput' },
    ]);
    expect(list[0].pue).toBeNull();
  });

  it('空数据返回空数组', () => {
    expect(buildPueTrend([])).toEqual([]);
  });
});

describe('容量等级（7.3）', () => {
  it('按负载率分级，额定缺失为 unconfigured', () => {
    expect(levelOf(50, true)).toBe('ample');
    expect(levelOf(60, true)).toBe('attention');
    expect(levelOf(80, true)).toBe('warning');
    expect(levelOf(90, true)).toBe('warning');
    expect(levelOf(90.5, true)).toBe('critical');
    expect(levelOf(50, false)).toBe('unconfigured');
    expect(levelOf(null, true)).toBe('unconfigured');
  });
});

describe('电源风险接入（P2-4）', () => {
  it('电池更换建议按剩余天数分级', () => {
    expect(batteryAdvice(null)).toContain('样本不足');
    expect(batteryAdvice(60)).toContain('3 个月内更换');
    expect(batteryAdvice(120)).toContain('核容');
    expect(batteryAdvice(400)).toContain('季度巡检');
  });

  it('容量预测接入 UPS/配电负载率，阈值 90', () => {
    expect(POWER_CAPACITY_METRICS.map((item) => item.metricCode)).toEqual([
      'pw_ups_load_rate',
      'pw_dist_load_rate',
    ]);
    expect(POWER_CAPACITY_METRICS.every((item) => item.threshold === 90)).toBe(true);
  });
});

describe('供电路径 RCA（I2）', () => {
  it('识别单路供电、上级过载与电池风险并按等级排序', () => {
    const result = rankCauses({
      path: [
        {
          nodeId: 'AC-IN-01',
          nodeName: '进线1',
          nodeType: 'acinput',
          status: 'normal',
          loadRate: 50,
          marginPct: 30,
          configured: true,
        },
        {
          nodeId: 'UPS-01',
          nodeName: 'UPS-01',
          nodeType: 'ups',
          status: 'normal',
          loadRate: 88,
          marginPct: -8,
          configured: true,
        },
      ],
      feedCountByNode: { 'AC-IN-01': 0, 'UPS-01': 1 },
      batteries: [
        {
          assetId: 'UPS-01',
          batteryCode: 'B1',
          status: 'critical',
          healthScore: 45,
          remainingDays: 60,
        },
      ],
    });
    expect(result.summary.level).toBe('critical');
    expect(result.causes[0].level).toBe('critical');
    const codes = result.causes.map((item) => item.code);
    expect(codes).toContain('single_feed');
    expect(codes).toContain('upstream_overload');
    expect(codes).toContain('battery_risk');
    // 进线是天然根节点，不应报缺边
    expect(codes).not.toContain('missing_feed');
    expect(result.causes.every((item) => item.evidence.length > 0)).toBe(true);
  });

  it('非进线节点缺失入边时给出拓扑缺口，不臆造根因', () => {
    const result = rankCauses({
      path: [
        {
          nodeId: 'PDU-01',
          nodeName: 'PDU-01',
          nodeType: 'pdu',
          status: 'normal',
          loadRate: null,
          marginPct: null,
          configured: false,
        },
      ],
      feedCountByNode: { 'PDU-01': 0 },
      batteries: [],
    });
    expect(result.causes).toHaveLength(1);
    expect(result.causes[0].code).toBe('missing_feed');
    expect(result.causes[0].level).toBe('warning');
    expect(result.causes[0].evidence[0].summary).toContain('0 条');
  });

  it('无异常时返回空根因且等级为 ok', () => {
    const result = rankCauses({
      path: [
        {
          nodeId: 'UPS-02',
          nodeName: 'UPS-02',
          nodeType: 'ups',
          status: 'normal',
          loadRate: 55,
          marginPct: 25,
          configured: true,
        },
      ],
      feedCountByNode: { 'UPS-02': 2 },
      batteries: [],
    });
    expect(result.causes).toEqual([]);
    expect(result.summary).toEqual({ critical: 0, warning: 0, info: 0, level: 'ok' });
  });

  it('最多返回 3 条根因，但统计保留全部数量', () => {
    const result = rankCauses({
      path: [
        {
          nodeId: 'UPS-03',
          nodeName: 'UPS-03',
          nodeType: 'ups',
          status: 'critical',
          loadRate: 95,
          marginPct: -15,
          configured: true,
        },
      ],
      feedCountByNode: { 'UPS-03': 1 },
      batteries: [
        { assetId: 'UPS-03', batteryCode: 'B1', status: 'warning', healthScore: 55, remainingDays: 100 },
        { assetId: 'UPS-03', batteryCode: 'B2', status: 'critical', healthScore: 40, remainingDays: 30 },
      ],
    });
    expect(result.causes).toHaveLength(3);
    expect(result.totalCauses).toBeGreaterThan(3);
  });
});

describe('容量规划（I2）', () => {
  it('按剩余天数给出扩容建议', () => {
    expect(capacityPlanAdvice('insufficient', null, 180)).toContain('样本不足');
    expect(capacityPlanAdvice('ok', 20, 180)).toContain('立即');
    expect(capacityPlanAdvice('ok', 60, 180)).toContain('本季度');
    expect(capacityPlanAdvice('ok', 150, 180)).toContain('滚动规划');
    expect(capacityPlanAdvice('ok', null, 180)).toContain('不会触及阈值');
  });

  it('规划项使用预测穿越日期并标注风险等级', () => {
    const item = buildPlanItem({
      assetId: 'UPS-01',
      assetName: 'UPS-01',
      metricCode: 'pw_ups_load_rate',
      threshold: 90,
      horizonDays: 180,
      forecast: {
        status: 'ok',
        currentValue: 82.5,
        slope: 0.2,
        r2: 0.9,
        daysToCross: 38,
        crossDate: '2026-01-08',
        evidence: { sampleCount: 30 },
      },
    });
    expect(item.riskLevel).toBe('warning');
    expect(item.projectedDate).toBe('2026-01-08');
    expect(item.daysToCross).toBe(38);
    expect(item.recommendation).toContain('38');
  });

  it('样本不足时 riskLevel=none 且不臆造日期', () => {
    const item = buildPlanItem({
      assetId: 'UPS-02',
      metricCode: 'pw_ups_load_rate',
      threshold: 90,
      horizonDays: 180,
      forecast: {
        status: 'insufficient',
        currentValue: null,
        daysToCross: null,
        crossDate: null,
        evidence: { reason: '样本不足：3/7' },
      },
    });
    expect(item.riskLevel).toBe('none');
    expect(item.projectedDate).toBeNull();
    expect(item.currentValue).toBeNull();
    expect(item.recommendation).toContain('样本不足');
  });
});

describe('电源控制安全（8.3 / 9.1）', () => {
  it('静态权限矩阵补齐 power:*，operator 无写入/导出', () => {
    expect(ROLE_PERMISSIONS.engineer).toEqual(
      expect.arrayContaining(['power:read', 'power:write', 'power:execute', 'power:export']),
    );
    expect(ROLE_PERMISSIONS.operator).toEqual(
      expect.arrayContaining(['power:read', 'power:execute']),
    );
    expect(ROLE_PERMISSIONS.operator).not.toContain('power:write');
    expect(ROLE_PERMISSIONS.viewer).toEqual(
      expect.arrayContaining(['power:read']),
    );
    expect(ROLE_PERMISSIONS.viewer).not.toContain('power:execute');
  });

  it('控制默认关闭，影响面阈值可配置', () => {
    const config = getPowerConfig({});
    expect(config.controlEnabled).toBe(false);
    expect(config.controlImpactLimit).toBe(50);
    expect(getPowerConfig({ POWER_CONTROL_IMPACT_LIMIT: '10' }).controlImpactLimit).toBe(10);
  });

  it('影响面超过阈值时禁止直接执行', () => {
    expect(isImpactBlocked(51, 50)).toBe(true);
    expect(isImpactBlocked(50, 50)).toBe(false);
    expect(isImpactBlocked(0, 50)).toBe(false);
    expect(isImpactBlocked(51, 0)).toBe(false);
  });
});

describe('电池 SOH 预测（P0-6 / P2-A1）', () => {
  const now = new Date('2026-01-01T00:00:00');

  it('无样本返回 insufficient，不填默认值', () => {
    const result = predictBattery({}, now);
    expect(result.status).toBe('insufficient');
    expect(result.healthScore).toBeNull();
    expect(result.remainingDays).toBeNull();
    expect(result.sohVersion).toBe(SOH_VERSION);
  });

  it('健康电池返回 normal 且有算法版本与扣分明细', () => {
    const result = predictBattery(
      { installTime: '2025-12-01', cycleCount: 0, capacityRate: 100 },
      now,
    );
    expect(result.status).toBe('normal');
    expect(result.healthScore).toBeGreaterThanOrEqual(80);
    expect(result.remainingDays).toBeGreaterThan(0);
    expect(result.sohVersion).toBe(SOH_VERSION);
    expect(result.sohDetail.capacityScore).toBe(100);
  });

  it('内阻过高产生惩罚并降级', () => {
    const base = predictBattery(
      { installTime: '2025-12-01', cycleCount: 0, capacityRate: 100 },
      now,
    );
    const withResistance = predictBattery(
      { installTime: '2025-12-01', cycleCount: 0, capacityRate: 100, internalResistance: 80 },
      now,
    );
    expect(withResistance.healthScore).toBe((base.healthScore || 0) - 10);
    expect(withResistance.sohDetail.resistancePenalty).toBe(10);
  });

  it('服役超设计寿命且容量衰减返回 critical', () => {
    const result = predictBattery(
      {
        installTime: '2018-01-01',
        designLifeYears: 5,
        cycleCount: 1800,
        capacityRate: 35,
      },
      now,
    );
    expect(result.status).toBe('critical');
    expect(result.healthScore).toBeLessThan(60);
    expect(result.remainingDays).toBe(0);
  });
});
