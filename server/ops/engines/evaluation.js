/**
 * I2 诊断效果评估（纯函数）：用冻结评估集样本计算验收指标。
 *
 * 指标与方案 9.7 I2 验收标准一致：
 *   - 根因 Top3 命中率 ≥ 80%；
 *   - 影响面召回率 ≥ 90%；
 *   - 容量预测提前 ≥ 30 天且误差 ≤ 15%；
 *   - 部件预测提前 ≥ 7 天且准确率 ≥ 80%；
 *   - 每条结论证据完整率 100%。
 *
 * 样本不足时返回 sampleCount=0、metric=null、pass=false，由调用方标记为「数据不足」。
 */
function round(value, digits = 4) {
  if (!Number.isFinite(value)) return null;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function metricResult({ name, label, numerator, denominator, threshold, extra = {} }) {
  const sampleCount = Number(denominator) || 0;
  const metric = sampleCount === 0 ? null : round(numerator / sampleCount);
  return {
    name,
    label,
    numerator,
    denominator: sampleCount,
    metric,
    threshold,
    pass: metric !== null && metric >= threshold,
    ...extra,
  };
}

/** RCA：rows = [{hit:boolean, evidenceComplete:boolean}] */
function summarizeRca(rows = []) {
  const evaluated = rows.filter((row) => row && row.hit !== undefined);
  const hits = evaluated.filter((row) => row.hit).length;
  const complete = evaluated.filter((row) => row.evidenceComplete).length;
  return {
    ...metricResult({
      name: 'rca_top3_hit_rate',
      label: '根因 Top3 命中率',
      numerator: hits,
      denominator: evaluated.length,
      threshold: 0.8,
    }),
    evidenceComplete: complete,
    evidenceRate: evaluated.length === 0 ? null : round(complete / evaluated.length),
    evidencePass: evaluated.length > 0 && complete === evaluated.length,
  };
}

/** 影响面：rows = [{expected:[serviceCode], actual:[serviceCode]}] */
function summarizeImpact(rows = []) {
  let expectedTotal = 0;
  let hitTotal = 0;
  for (const row of rows) {
    const expected = [...new Set((row?.expected || []).map(String).filter(Boolean))];
    const actual = new Set((row?.actual || []).map(String).filter(Boolean));
    expectedTotal += expected.length;
    hitTotal += expected.filter((code) => actual.has(code)).length;
  }
  return metricResult({
    name: 'impact_recall',
    label: '影响面召回率',
    numerator: hitTotal,
    denominator: expectedTotal,
    threshold: 0.9,
  });
}

/** 容量：rows = [{leadDays:number, predictedDays:number|null}]，预测提前 ≥30 天且误差 ≤15% */
function summarizeCapacity(rows = []) {
  let valid = 0;
  const evaluated = rows.filter((row) => Number.isFinite(row?.leadDays) && row.leadDays >= 30);
  for (const row of evaluated) {
    if (!Number.isFinite(row.predictedDays) || row.predictedDays <= 0) continue;
    const error = Math.abs(row.predictedDays - row.leadDays) / row.leadDays;
    if (error <= 0.15) valid += 1;
  }
  return metricResult({
    name: 'capacity_prediction_valid_rate',
    label: '容量预测提前≥30天且误差≤15%',
    numerator: valid,
    denominator: evaluated.length,
    threshold: 1,
  });
}

/** 部件：rows = [{label:0|1, riskScore, etaDays, failureLeadDays, riskThreshold}] */
function summarizePartFailure(rows = [], defaultThreshold = 0.6) {
  const evaluated = rows.filter((row) => row && [0, 1].includes(Number(row.label)));
  let correct = 0;
  let leadSatisfied = 0;
  let positives = 0;
  for (const row of evaluated) {
    const label = Number(row.label);
    const threshold = Number.isFinite(Number(row.riskThreshold))
      ? Number(row.riskThreshold)
      : defaultThreshold;
    const predictedPositive = Number(row.riskScore) >= threshold;
    if (predictedPositive === (label === 1)) correct += 1;
    if (label === 1) {
      positives += 1;
      const lead = Number(row.failureLeadDays);
      if (Number.isFinite(lead) && lead >= 7 && Number(row.etaDays) >= 7) leadSatisfied += 1;
    }
  }
  const accuracy = metricResult({
    name: 'part_failure_accuracy',
    label: '部件故障预测准确率',
    numerator: correct,
    denominator: evaluated.length,
    threshold: 0.8,
  });
  return {
    ...accuracy,
    positives,
    leadSatisfied,
    leadRate: positives === 0 ? null : round(leadSatisfied / positives),
    leadPass: positives > 0 && leadSatisfied === positives,
  };
}

function evidenceResult(rows = []) {
  const total = rows.length;
  const complete = rows.filter((row) => row?.evidenceComplete).length;
  const rate = total === 0 ? null : round(complete / total);
  return {
    name: 'evidence_complete_rate',
    label: '证据链完整率',
    numerator: complete,
    denominator: total,
    metric: rate,
    threshold: 1,
    pass: total > 0 && complete === total,
  };
}

module.exports = {
  metricResult,
  summarizeRca,
  summarizeImpact,
  summarizeCapacity,
  summarizePartFailure,
  evidenceResult,
};
