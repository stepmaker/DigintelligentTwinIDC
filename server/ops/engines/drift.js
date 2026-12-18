/**
 * I4 模型漂移计算（纯函数）。
 *
 * 口径：
 *   - 准确率漂移：相对下降比例 (baseline - current) / baseline；
 *   - 特征均值漂移：当前窗口均值相对基线的 z-score，归一化到 0–1；
 *   - 历史不足时返回 insufficient，不用默认值代替。
 */

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function stdDev(values) {
  if (values.length < 2) return null;
  const avg = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** 准确率漂移 */
function computeAccuracyDrift({ baseline, current, threshold = 0.1 } = {}) {
  const base = Number(baseline);
  const cur = Number(current);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(cur)) {
    return {
      status: 'insufficient',
      driftScore: null,
      baseline: Number.isFinite(base) ? base : null,
      current: Number.isFinite(cur) ? cur : null,
      threshold,
      reason: '评估历史不足，无法计算准确率漂移',
    };
  }
  const drop = (base - cur) / base;
  const status = drop >= threshold ? 'drift' : drop >= threshold / 2 ? 'watch' : 'ok';
  return {
    status,
    driftScore: round(drop, 6),
    baseline: round(base, 6),
    current: round(cur, 6),
    threshold,
    reason: status === 'drift' ? '准确率相对下降超过阈值' : null,
  };
}

function numericSeries(series) {
  if (!Array.isArray(series)) return [];
  return series
    .map((item) => (typeof item === 'number' ? item : Number(item?.value)))
    .filter((value) => Number.isFinite(value));
}

/** 特征分布均值漂移（z-score 归一化） */
function computeMeanShiftDrift({ baselineSeries, currentSeries } = {}) {
  const base = numericSeries(baselineSeries);
  const cur = numericSeries(currentSeries);
  if (base.length < 3 || cur.length < 3) {
    return { status: 'insufficient', driftScore: null, zScore: null, sample: { baseline: base.length, current: cur.length } };
  }
  const baseMean = mean(base);
  const curMean = mean(cur);
  const baseStd = stdDev(base);
  const eps = Math.max(1e-6, Math.abs(baseMean) * 1e-4);
  const z = Math.abs(curMean - baseMean) / (baseStd && baseStd > 0 ? baseStd : eps);
  const normalized = Math.min(1, z / 3);
  const status = normalized >= 1 ? 'drift' : normalized >= 0.66 ? 'watch' : 'ok';
  return {
    status,
    driftScore: round(normalized, 6),
    zScore: round(z, 4),
    baselineMean: round(baseMean, 6),
    currentMean: round(curMean, 6),
    baselineStd: round(baseStd, 6),
    sample: { baseline: base.length, current: cur.length },
  };
}

/** 合并两类漂移：任一 drift 即 drift，其次 watch */
function combineDrift(primary, secondary) {
  if (!primary) return secondary || { status: 'insufficient', driftScore: null };
  if (!secondary || secondary.status === 'insufficient') return primary;
  const order = { drift: 3, watch: 2, ok: 1, insufficient: 0 };
  if ((order[secondary.status] || 0) > (order[primary.status] || 0)) {
    return { ...secondary, primary };
  }
  return { ...primary, secondary };
}

module.exports = {
  computeAccuracyDrift,
  computeMeanShiftDrift,
  combineDrift,
  mean,
  stdDev,
};
