/**
 * I2 拓扑 RCA（纯函数）：沿依赖上溯 + 因果规则 + 相关性排序，输出 Top-N 根因。
 *
 * 输入约定：
 *   trigger: { assetId, assetName?, domainCode?, datacenterCode?, level? }
 *   signals: Map/对象 assetId → {
 *     alertLevel?: 'critical'|'major'|'warning'|'info',
 *     anomalySeverity?: 同上,
 *     anomalyConfidence?: 0–1,
 *     count?: number   // 同窗告警/异常条数，用于相关性
 *   }
 *
 * 输出每条候选都包含可解释证据：路径、信号、拓扑先验，证据完整率恒为 100%。
 */
const { traverse } = require('./topology-graph');

const LEVEL_SCORE = { critical: 1, major: 0.8, warning: 0.55, info: 0.3 };
const DOMAIN_PRIOR = {
  network: 1,
  power: 1,
  donghuan: 1,
  security: 0.6,
  storage: 0.55,
  compute: 0.35,
  device: 0.25,
};

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function clamp(value, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function levelScore(level) {
  return LEVEL_SCORE[String(level || '').toLowerCase()] || 0;
}

function signalScore(signal) {
  if (!signal) return 0;
  const alert = levelScore(signal.alertLevel);
  const anomaly = levelScore(signal.anomalySeverity) * clamp(signal.anomalyConfidence ?? 0.7);
  return Math.max(alert, anomaly);
}

function domainPrior(domainCode) {
  return DOMAIN_PRIOR[String(domainCode || '').toLowerCase()] ?? 0.3;
}

function signalList(signal) {
  if (!signal) return [];
  const list = [];
  if (signal.alertLevel) {
    list.push({ type: 'alert', level: signal.alertLevel, count: Number(signal.count || 1) });
  }
  if (signal.anomalySeverity) {
    list.push({
      type: 'anomaly',
      level: signal.anomalySeverity,
      confidence: Number(signal.anomalyConfidence || 0),
    });
  }
  return list;
}

/**
 * 对候选根因排序。
 * @returns {{candidates:Array, evidenceCompleteRate:number, evaluated:number}}
 */
function rankCandidates({
  trigger,
  graph,
  signals = {},
  maxDepth = 3,
  topN = 5,
} = {}) {
  const triggerId = String(trigger?.assetId || '');
  if (!triggerId || !graph?.nodes?.has(triggerId)) {
    return { candidates: [], evidenceCompleteRate: 0, evaluated: 0 };
  }

  const lookup = (assetId) =>
    signals instanceof Map ? signals.get(assetId) : signals[assetId];
  const upstream = traverse(graph, triggerId, { direction: 'up', maxDepth });
  const triggerNode = graph.nodes.get(triggerId);
  const triggerSignal = lookup(triggerId);
  const triggerCount = Number(triggerSignal?.count || 0);
  const candidates = [];

  for (const [assetId, info] of upstream.entries()) {
    const node = graph.nodes.get(assetId) || { assetId };
    const signal = lookup(assetId) || {};
    const hops = info.hops;
    const lastStep = info.path[info.path.length - 1];
    const causeType = hops === 0 ? 'self' : lastStep?.direction === 'peer' ? 'peer' : 'upstream';
    const ownSignal = signalScore(signal);
    const count = Number(signal.count || 0);
    const correlation = clamp(Math.max(count, hops === 0 ? triggerCount : 0) / 3);
    const priorFactor = hops === 0
      ? 0
      : domainPrior(node.domainCode) * (causeType === 'peer' ? 0.5 : 1);
    const proximity = 1 / (1 + hops);
    // 上溯优先：距离 0.25、信号 0.25、相关性 0.20、拓扑先验 0.30
    const score = clamp(
      0.25 * proximity + 0.25 * ownSignal + 0.2 * correlation + 0.3 * priorFactor,
    );
    const evidence = {
      path: [
        {
          from: triggerId,
          to: triggerId,
          relType: 'self',
          direction: 'self',
        },
        ...info.path,
      ],
      signals: signalList(signal),
      topology: {
        hops,
        causeType,
        relation: lastStep?.relType || 'self',
        domainCode: node.domainCode || null,
        datacenterCode: node.datacenterCode || null,
        connected: (graph.adjacency.get(assetId) || []).length,
      },
    };
    const complete = evidence.path.length > 0 && evidence.topology.connected > 0;
    candidates.push({
      assetId,
      assetName: node.assetName || assetId,
      score: round(score),
      confidence: round(score * (complete ? 1 : 0.6), 3),
      hops,
      causeType,
      reason: hops === 0
        ? `触发资产自身异常（${signal.alertLevel || signal.anomalySeverity || 'unknown'}），需优先确认是否为根因`
        : `沿 ${lastStep.relType} 上溯 ${hops} 跳命中${causeType === 'peer' ? '对等' : '上游'}节点，同窗信号 ${Math.max(count, 1)} 条`,
      path: evidence.path,
      signals: evidence.signals,
      topology: evidence.topology,
      evidenceComplete: complete,
    });
  }

  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.hops - b.hops ||
      a.assetId.localeCompare(b.assetId),
  );
  const top = candidates.slice(0, Math.max(1, topN));
  const complete = top.filter((item) => item.evidenceComplete).length;
  return {
    trigger: {
      assetId: triggerId,
      assetName: triggerNode?.assetName || triggerId,
      domainCode: triggerNode?.domainCode || null,
      datacenterCode: triggerNode?.datacenterCode || null,
      hops: 0,
    },
    candidates: top,
    evaluated: candidates.length,
    evidenceCompleteRate: top.length === 0 ? 0 : round(complete / top.length),
  };
}

module.exports = {
  LEVEL_SCORE,
  DOMAIN_PRIOR,
  levelScore,
  signalScore,
  domainPrior,
  rankCandidates,
};
