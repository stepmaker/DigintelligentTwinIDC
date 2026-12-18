/** I2 诊断与预测纯计算测试：拓扑、RCA、影响面、容量/部件预测与评估口径。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const graphEngine = require('../ops/engines/topology-graph.js');
const rca = require('../ops/engines/rca.js');
const impact = require('../ops/engines/impact.js');
const capacity = require('../ops/engines/capacity.js');
const evaluation = require('../ops/engines/evaluation.js');

const assets = [
  { assetId: 'sw-1', assetName: '核心交换机', domainCode: 'network', datacenterCode: 'DC1', cabinetCode: 'CAB-1' },
  { assetId: 'srv-1', assetName: '业务服务器 1', domainCode: 'device', datacenterCode: 'DC1', cabinetCode: 'CAB-1' },
  { assetId: 'srv-2', assetName: '业务服务器 2', domainCode: 'device', datacenterCode: 'DC1', cabinetCode: 'CAB-1' },
  { assetId: 'cab-1', assetName: '机柜 1', domainCode: 'device', datacenterCode: 'DC1', cabinetCode: 'CAB-1' },
];

const relations = [
  { srcId: 'srv-1', dstId: 'sw-1', relType: 'depend' },
  { srcId: 'srv-2', dstId: 'sw-1', relType: 'depend' },
  { srcId: 'cab-1', dstId: 'srv-1', relType: 'contain' },
];

describe('I2 拓扑图与质量', () => {
  it('构建无向邻接并按依赖/包含语义确定上下游', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const up = graphEngine.traverse(graph, 'srv-1', { direction: 'up', maxDepth: 3 });
    expect(up.get('sw-1').hops).toBe(1);
    expect(up.get('cab-1').hops).toBe(1);
    const down = graphEngine.traverse(graph, 'sw-1', { direction: 'down', maxDepth: 3 });
    expect(down.has('srv-1')).toBe(true);
    expect(down.has('srv-2')).toBe(true);
  });

  it('检出依赖环并统计孤儿与覆盖率', () => {
    const cyclic = [
      ...relations,
      { srcId: 'sw-1', dstId: 'srv-1', relType: 'depend' },
    ];
    const graph = graphEngine.buildGraph({ assets: [...assets, { assetId: 'orphan-1', cabinetCode: 'CAB-1' }], relations: cyclic });
    const loops = graphEngine.detectDirectedCycles(graph);
    expect(loops.length).toBeGreaterThanOrEqual(1);
    const report = graphEngine.qualityReport({
      assets: [...assets, { assetId: 'orphan-1', cabinetCode: 'CAB-1' }],
      graph,
    });
    expect(report.orphanCount).toBe(1);
    expect(report.coverage).toBeCloseTo(0.8, 2);
    expect(report.status).not.toBe('ok');
  });

  it('拓扑完整且无环时质量报告为 ok', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const report = graphEngine.qualityReport({ assets, graph });
    expect(report.loopCount).toBe(0);
    expect(report.coverage).toBe(1);
    expect(report.status).toBe('ok');
  });
});

describe('I2 根因定位', () => {
  it('上游网络设备优先于触发资产自身，Top3 命中根因且证据完整', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const signals = new Map([
      ['sw-1', { alertLevel: 'critical', count: 3 }],
      ['srv-1', { alertLevel: 'warning', count: 1 }],
      ['srv-2', { alertLevel: 'major', count: 1 }],
    ]);
    const result = rca.rankCandidates({
      trigger: { assetId: 'srv-1' },
      graph,
      signals,
      maxDepth: 3,
      topN: 5,
    });
    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
    expect(result.candidates[0].assetId).toBe('sw-1');
    expect(result.candidates[0].causeType).toBe('upstream');
    expect(result.candidates.slice(0, 3).map((item) => item.assetId)).toContain('sw-1');
    expect(result.evidenceCompleteRate).toBe(1);
    expect(result.candidates[0].path.length).toBeGreaterThan(1);
  });

  it('无信号时仍输出可解释候选，不伪造置信度', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const result = rca.rankCandidates({
      trigger: { assetId: 'srv-1' },
      graph,
      signals: {},
      maxDepth: 2,
      topN: 3,
    });
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates.every((item) => item.confidence <= 1)).toBe(true);
    expect(result.candidates.every((item) => item.path.length > 0)).toBe(true);
  });
});

describe('I2 影响分析', () => {
  it('沿下游传播并映射业务服务/租户，等级取最高关键度', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const serviceMap = [
      { serviceCode: 'SVC-A', serviceName: '交易', assetId: 'srv-1', tenantCode: 't-1', criticality: 'critical', status: 1 },
      { serviceCode: 'SVC-B', serviceName: '报表', assetId: 'srv-2', tenantCode: 't-2', criticality: 'medium', status: 1 },
      { serviceCode: 'SVC-C', serviceName: '监控', assetId: 'srv-1', tenantCode: 't-1', criticality: 'high', status: 1 },
    ];
    const result = impact.analyzeImpact({
      rootAssetId: 'sw-1',
      graph,
      serviceMap,
      maxDepth: 3,
    });
    expect(result.affectedCount).toBeGreaterThanOrEqual(3);
    expect(result.serviceCount).toBe(3);
    expect(result.tenantCount).toBe(2);
    expect(result.level).toBe('critical');
    expect(result.services[0].path.length).toBeGreaterThan(1);
    expect(result.evidenceCompleteRate).toBe(1);
  });

  it('根资产不在拓扑时返回空影响面而非报错', () => {
    const graph = graphEngine.buildGraph({ assets, relations });
    const result = impact.analyzeImpact({ rootAssetId: 'missing', graph, serviceMap: [] });
    expect(result.affectedCount).toBe(0);
    expect(result.level).toBe('info');
  });
});

function dailySeries(start, days, fn) {
  const base = Date.UTC(2026, 0, 1);
  return Array.from({ length: days }, (_, index) => ({
    date: capacity.formatDay(base + index * capacity.DAY_MS),
    value: fn(index),
  }));
}

describe('I2 容量预测', () => {
  it('线性外推给出阈值穿越日期、置信区间与模型证据', () => {
    const series = dailySeries('2026-01-01', 40, (index) => 60 + 0.2 * index);
    const result = capacity.forecastCapacity({
      series,
      threshold: 85,
      horizonDays: 180,
      minDays: 7,
      minPoints: 7,
    });
    expect(result.status).not.toBe('insufficient');
    expect(result.crossDate).toBeTruthy();
    expect(result.daysToCross).toBeGreaterThan(30);
    expect(result.r2).toBeCloseTo(1, 3);
    expect(result.ciLow).not.toBeNull();
    expect(result.evidence.algorithm).toBeTruthy();
  });

  it('样本不足时明确返回 insufficient，不输出穿越日期', () => {
    const series = dailySeries('2026-01-01', 3, () => 60);
    const result = capacity.forecastCapacity({ series, threshold: 85 });
    expect(result.status).toBe('insufficient');
    expect(result.crossDate).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.evidence.reason).toContain('样本不足');
  });

  it('下降趋势不会误判为容量穿越', () => {
    const series = dailySeries('2026-01-01', 40, (index) => 90 - 0.2 * index);
    const result = capacity.forecastCapacity({ series, threshold: 85, horizonDays: 90 });
    expect(result.daysToCross).toBeNull();
    expect(result.crossDate).toBeNull();
  });
});

describe('I2 部件故障预测', () => {
  it('磁盘健康度下降给出风险分与预计剩余天数', () => {
    const series = dailySeries('2026-01-01', 20, (index) => 90 - index);
    const result = capacity.predictPartFailure({
      series,
      rule: { partType: 'disk', metricCode: 'disk_health', direction: 'down', threshold: 60 },
      minPoints: 7,
    });
    expect(result.status).not.toBe('insufficient');
    expect(result.riskScore).toBeGreaterThan(0.6);
    expect(result.etaDays).toBeGreaterThan(0);
    expect(result.evidence.distance).toBeGreaterThan(0);
  });

  it('样本不足时状态为 insufficient', () => {
    const result = capacity.predictPartFailure({
      series: dailySeries('2026-01-01', 3, () => 80),
      rule: { partType: 'psu', metricCode: 'psu_health', direction: 'down', threshold: 70 },
    });
    expect(result.status).toBe('insufficient');
    expect(result.riskScore).toBe(0);
  });
});

describe('I2 验收指标计算', () => {
  it('RCA Top3、影响面召回、容量有效性、部件准确率与证据完整率', () => {
    const rcaResult = evaluation.summarizeRca([
      { hit: true, evidenceComplete: true },
      { hit: true, evidenceComplete: true },
      { hit: false, evidenceComplete: true },
      { hit: true, evidenceComplete: true },
    ]);
    expect(rcaResult.metric).toBeCloseTo(0.75, 4);
    expect(rcaResult.pass).toBe(false);
    expect(rcaResult.evidencePass).toBe(true);

    const impactResult = evaluation.summarizeImpact([
      { expected: ['A', 'B', 'C'], actual: ['A', 'B'] },
      { expected: ['D', 'E'], actual: ['D', 'E'] },
      { expected: ['F', 'G', 'H', 'I'], actual: ['F', 'G', 'H', 'I'] },
      { expected: ['J'], actual: ['J'] },
    ]);
    expect(impactResult.metric).toBeCloseTo(0.9, 4);
    expect(impactResult.pass).toBe(true);

    const capacityResult = evaluation.summarizeCapacity([
      { leadDays: 60, predictedDays: 65 },
      { leadDays: 90, predictedDays: 80 },
      { leadDays: 20, predictedDays: 20 },
    ]);
    expect(capacityResult.denominator).toBe(2);
    expect(capacityResult.metric).toBe(1);

    const partResult = evaluation.summarizePartFailure([
      { label: 1, riskScore: 0.9, etaDays: 12, failureLeadDays: 20 },
      { label: 1, riskScore: 0.8, etaDays: 9, failureLeadDays: 14 },
      { label: 1, riskScore: 0.2, etaDays: 0, failureLeadDays: 30 },
      { label: 1, riskScore: 0.7, etaDays: 11, failureLeadDays: 18 },
      { label: 0, riskScore: 0.1 },
      { label: 0, riskScore: 0.2 },
      { label: 0, riskScore: 0.3 },
      { label: 0, riskScore: 0.2 },
      { label: 0, riskScore: 0.1 },
      { label: 1, riskScore: 0.75, etaDays: 10, failureLeadDays: 16 },
    ]);
    expect(partResult.metric).toBeCloseTo(0.9, 4);
    expect(partResult.pass).toBe(true);
    expect(partResult.leadRate).toBeCloseTo(0.8, 2);

    const evidence = evaluation.evidenceResult([
      { evidenceComplete: true },
      { evidenceComplete: true },
    ]);
    expect(evidence.metric).toBe(1);
    expect(evidence.pass).toBe(true);
  });

  it('空样本返回 metric=null 且不通过', () => {
    const empty = evaluation.summarizeRca([]);
    expect(empty.metric).toBeNull();
    expect(empty.pass).toBe(false);
    expect(empty.denominator).toBe(0);
  });
});
