/**
 * I1 异常检测（方案 I1-2）
 *
 * 在动态基线之上做三件事：
 *   1. 逐点计算偏离度、置信度、严重级别；
 *   2. 把连续异常点合并为异常时段（episode），去除瞬时毛刺；
 *   3. 只有持续时长达到阈值的时段才产出异常，并附带可解释证据。
 */
const { OpsError } = require('../middleware/errors');
const baselineEngine = require('./baseline');

const DEFAULT_GAP_SEC = 600;
const DEFAULT_MIN_DURATION_SEC = 300;

function toMs(value) {
  return baselineEngine.toDate(value).getTime();
}

function severityRank(severity) {
  return { warning: 1, major: 2, critical: 3 }[severity] || 0;
}

/**
 * 将逐点评估结果合并为异常时段。
 * @param {Array<{time, value, evaluation}>} points 已按时间升序
 * @param {{gapSec?: number, minDurationSec?: number}} options
 * @returns {Array<object>} episodes
 */
function mergeEpisodes(points, options = {}) {
  const gapMs = Number(options.gapSec ?? DEFAULT_GAP_SEC) * 1000;
  const minDurationSec = Number(options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC);
  if (gapMs < 0 || minDurationSec < 0) {
    throw new OpsError('OPS-4102', 'gapSec/minDurationSec 不能为负数', 400);
  }
  const ordered = [...points].sort((a, b) => toMs(a.time) - toMs(b.time));
  const episodes = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const durationSec = Math.max(0, Math.round((current.lastMs - current.firstMs) / 1000));
    if (durationSec >= minDurationSec) {
      episodes.push({
        firstTime: current.firstTime,
        lastTime: current.lastTime,
        durationSec,
        pointCount: current.pointCount,
        severity: current.severity,
        peak: current.peak,
        confidence: baselineEngine.round(current.confidenceSum / current.pointCount, 3),
        truncated: current.truncated,
      });
    }
    current = null;
  };

  for (const point of ordered) {
    const evaluation = point.evaluation || {};
    if (!evaluation.isAnomaly) {
      flush();
      continue;
    }
    const timeMs = toMs(point.time);
    const observed = Number(point.value);
    const candidate = {
      time: point.time,
      value: observed,
      zScore: Number(evaluation.zScore || 0),
      confidence: Number(evaluation.confidence || 0),
      severity: evaluation.severity || 'warning',
      baselineValue: evaluation.baselineValue ?? null,
      upper: evaluation.upper ?? null,
      lower: evaluation.lower ?? null,
      bucketKey: point.bucketKey || null,
    };

    if (!current) {
      current = {
        firstTime: point.time,
        lastTime: point.time,
        firstMs: timeMs,
        lastMs: timeMs,
        pointCount: 1,
        severity: candidate.severity,
        confidenceSum: candidate.confidence,
        peak: { ...candidate },
        samples: [candidate],
        truncated: false,
      };
      continue;
    }

    if (timeMs - current.lastMs > gapMs) {
      flush();
      current = {
        firstTime: point.time,
        lastTime: point.time,
        firstMs: timeMs,
        lastMs: timeMs,
        pointCount: 1,
        severity: candidate.severity,
        confidenceSum: candidate.confidence,
        peak: { ...candidate },
        samples: [candidate],
        truncated: false,
      };
      continue;
    }

    current.lastTime = point.time;
    current.lastMs = timeMs;
    current.pointCount += 1;
    current.confidenceSum += candidate.confidence;
    if (severityRank(candidate.severity) > severityRank(current.severity)) {
      current.severity = candidate.severity;
    }
    if (Math.abs(candidate.zScore) > Math.abs(current.peak.zScore)) current.peak = { ...candidate };
    if (current.samples.length < 20) current.samples.push(candidate);
    else current.truncated = true;
  }
  flush();
  return episodes;
}

/**
 * 基于基线检测一段时序。
 * @param {Array<{time, value}>} points
 * @param {object|Array<object>} baseline 单条基线或基线数组
 * @param {{granularity?: string, sigma?: number, gapSec?: number, minDurationSec?: number, minConfidence?: number}} options
 */
function detectAnomalies(points, baseline, options = {}) {
  const granularity = options.granularity || 'hour';
  const list = Array.isArray(baseline) ? baseline : baseline ? [baseline] : [];
  if (list.length === 0) return { points: [], episodes: [], anomalousPoints: 0 };

  const evaluated = points.map((point) => {
    const key = baselineEngine.bucketKey(point.time, granularity);
    const selected = baselineEngine.selectBaseline(list, key);
    const evaluation = baselineEngine.evaluateValue(point.value, selected, options);
    return { ...point, bucketKey: key, evaluation };
  });

  const minConfidence = Number(options.minConfidence ?? 0.6);
  const filtered = evaluated.map((point) => ({
    ...point,
    evaluation:
      point.evaluation.isAnomaly && point.evaluation.confidence < minConfidence
        ? { ...point.evaluation, isAnomaly: false, reason: 'low-confidence' }
        : point.evaluation,
  }));

  const episodes = mergeEpisodes(filtered, options);
  return {
    points: evaluated,
    episodes,
    anomalousPoints: filtered.filter((point) => point.evaluation.isAnomaly).length,
  };
}

/** 生成可解释证据（落库前统一口径） */
function buildEvidence(episode, extra = {}) {
  return {
    baseline: {
      value: episode.peak.baselineValue,
      upper: episode.peak.upper,
      lower: episode.peak.lower,
      bucketKey: episode.peak.bucketKey,
      ...(extra.baseline || {}),
    },
    peak: {
      time: episode.peak.time,
      value: episode.peak.value,
      zScore: episode.peak.zScore,
      severity: episode.peak.severity,
    },
    durationSec: episode.durationSec,
    pointCount: episode.pointCount,
    samples: episode.samples || [],
    truncated: Boolean(episode.truncated),
    granularity: extra.granularity || 'hour',
    ...extra.more,
  };
}

module.exports = {
  DEFAULT_GAP_SEC,
  DEFAULT_MIN_DURATION_SEC,
  mergeEpisodes,
  detectAnomalies,
  buildEvidence,
  severityRank,
};
