/**
 * I3 诊断决策矩阵与 A3 准入评分（纯函数）。
 *
 * 评分口径（方案 4.10.3 / S-09 §6.2）：
 *   score = 0.35*根因置信度 + 0.25*影响面可控性 + 0.20*回退可行性 + 0.20*历史成功率
 *
 * 约束：
 *   - 根因属于「禁止自动重启」类时，无论评分多高都不允许自动执行；
 *   - 置信度低于阈值只允许 A1/A2；
 *   - 无历史样本时使用策略先验 0.8，并在结果中标注 prior=true，不伪装成实测。
 */
const ROOT_CAUSES = {
  oom: { key: 'oom', label: 'OOM/内存泄漏', allowAuto: true, rollbackFeasibility: 0.9 },
  process_deadlock: { key: 'process_deadlock', label: '进程死锁/假死', allowAuto: true, rollbackFeasibility: 0.9 },
  process_crash: { key: 'process_crash', label: '进程异常退出', allowAuto: true, rollbackFeasibility: 0.9 },
  restart_loop: { key: 'restart_loop', label: '重启风暴', allowAuto: true, rollbackFeasibility: 0.8 },
  disk_full: { key: 'disk_full', label: '磁盘空间不足', allowAuto: false, rollbackFeasibility: 0.8, action: 'S-07' },
  dependency_unavailable: {
    key: 'dependency_unavailable',
    label: '依赖不可用',
    allowAuto: false,
    rollbackFeasibility: 0.3,
  },
  config_error: { key: 'config_error', label: '配置变更错误', allowAuto: false, rollbackFeasibility: 0.5 },
  single_instance: { key: 'single_instance', label: '单实例/无副本', allowAuto: false, rollbackFeasibility: 0.4 },
  cluster_quorum: { key: 'cluster_quorum', label: '集群多数派异常', allowAuto: false, rollbackFeasibility: 0.2 },
  unknown: { key: 'unknown', label: '根因未确定', allowAuto: false, rollbackFeasibility: 0.5 },
};

const LEVEL_WEIGHT = { critical: 4, major: 3, warning: 2, info: 1 };

function clamp(value, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function parseEvidence(event) {
  const list = Array.isArray(event?.evidence) ? event.evidence : [];
  return list.map((item) => ({
    type: String(item.type || 'event'),
    ref: String(item.ref || item.refId || ''),
    summary: String(item.summary || ''),
    value: item.value === undefined ? null : item.value,
    count: Number(item.count || 0),
    payload: item.payload || null,
  }));
}

function numberFrom(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function evidenceText(evidence) {
  return evidence.map((item) => `${item.ref} ${item.summary}`.toLowerCase()).join(' ');
}

/** 根因推断：仅基于事件证据，不猜测缺省根因 */
function inferRootCause(event = {}) {
  const evidence = parseEvidence(event);
  const text = evidenceText(evidence);
  const metricValue = (code) => {
    const hit = evidence.find((item) => item.ref === code);
    return hit ? numberFrom(hit.value) : null;
  };
  const hasOom = /oom|out of memory|oomkilled/.test(text);
  const depFailed = evidence.some(
    (item) =>
      /dep_health|db_health|cache_health|gateway_health/.test(item.ref) &&
      (item.value === 0 || item.value === '0' || item.value === false || item.value === 'false'),
  );
  const diskUsed = metricValue('disk_usage');

  let cause = 'unknown';
  let confidence = 0.5;
  if (depFailed) {
    cause = 'dependency_unavailable';
    confidence = 0.92;
  } else if (hasOom) {
    cause = 'oom';
    confidence = 0.9;
  } else if (diskUsed !== null && diskUsed >= 95) {
    cause = 'disk_full';
    confidence = 0.9;
  } else if (event.eventType === 'restart_loop') {
    cause = 'restart_loop';
    confidence = 0.82;
  } else if (event.eventType === 'process_down') {
    cause = 'process_crash';
    confidence = 0.8;
  } else if (event.eventType === 'service_unavailable') {
    cause = 'process_deadlock';
    confidence = 0.78;
  } else if (event.eventType === 'resource_exhausted') {
    cause = 'oom';
    confidence = 0.8;
  }

  const meta = ROOT_CAUSES[cause] || ROOT_CAUSES.unknown;
  const evidenceCount = evidence.length;
  // 证据少于 2 条时下调置信度，避免弱证据触发自动决策
  const adjusted = evidenceCount >= 2 ? Math.min(0.95, confidence + 0.02 * (evidenceCount - 2)) : clamp(confidence - 0.2);
  return {
    key: meta.key,
    label: meta.label,
    allowAuto: meta.allowAuto,
    rollbackFeasibility: meta.rollbackFeasibility,
    confidence: round(adjusted, 4),
    evidenceCount,
    evidence: evidence.slice(0, 10),
  };
}

/** 影响面可控性：单实例、副本 >=2 时最高 */
function computeImpactControllability(impact = {}, minReplicas = 2) {
  const replicas = Number(impact.replicasHealthy ?? impact.healthyReplicas ?? 0);
  const scope = String(impact.scope || 'unknown');
  if (scope !== 'single_instance' && scope !== 'single_port' && scope !== 'single_disk') return 0.4;
  if (replicas >= minReplicas) return 1;
  if (replicas === 1) return 0.4;
  return 0.1;
}

function computeScore({ rootCauseConfidence, impactControllability, rollbackFeasibility, historicalSuccess }) {
  const score =
    0.35 * clamp(rootCauseConfidence) +
    0.25 * clamp(impactControllability) +
    0.2 * clamp(rollbackFeasibility) +
    0.2 * clamp(historicalSuccess);
  return round(score, 4);
}

function riskLevelOf(rootCause, score) {
  if (!rootCause.allowAuto) return 'high';
  if (score >= 0.8) return 'medium';
  if (score >= 0.6) return 'medium';
  return 'high';
}

/**
 * 计算 A3 准入与建议模式。
 * @param {object} params
 * @param {object} params.event 事件（含 eventType/impact/evidence）
 * @param {object} params.facts 事实（资产纳管、服务映射、副本、变更窗口、执行器、历史失败）
 * @param {object} params.config decision 配置
 * @param {string} params.planCode 计划编码
 * @param {string} [params.requestedMode] 请求模式（用于提示不可执行原因）
 */
function evaluateDecision({ event, facts = {}, config = {}, planCode }) {
  const rootCause = inferRootCause(event);
  const impact = event?.impact || facts.impact || {};
  const impactControllability = computeImpactControllability(impact, config.minReplicas || 2);
  const historicalSample = Number(facts.autoSample7d || 0);
  const historicalSuccess = historicalSample > 0 ? clamp(facts.autoSuccessRate7d) : 0.8;
  const score = computeScore({
    rootCauseConfidence: rootCause.confidence,
    impactControllability,
    rollbackFeasibility: rootCause.rollbackFeasibility,
    historicalSuccess,
  });

  const blockers = [];
  const add = (code, message) => blockers.push({ code, message });

  if (!facts.assetManaged) add('asset_not_managed', '资产未纳管');
  if (!facts.serviceMapComplete) add('service_map_incomplete', '业务服务映射不完整');
  if (Number(impact.replicasHealthy || 0) < (config.minReplicas || 2)) {
    add('replicas_insufficient', `健康副本不足 ${config.minReplicas || 2}`);
  }
  if (!rootCause.allowAuto) add('root_cause_not_allowed', `根因「${rootCause.label}」禁止自动处置`);
  if (rootCause.confidence < (config.minConfidence || 0.7)) {
    add('confidence_low', `根因置信度 ${rootCause.confidence} 低于门槛 ${config.minConfidence || 0.7}`);
  }
  if (facts.changeWindowActive) add('change_window_active', '处于变更窗口或存在进行中变更');
  if (facts.autoFail7d > 0) add('auto_fail_7d', `近 ${config.autoFailLookbackDays || 7} 天存在自动执行失败记录`);
  if (facts.executorBlocked) add('executor_not_registered', facts.executorBlocked);
  if (rootCause.key === 'restart_loop' && Number(facts.autoCount1h || 0) >= 1) {
    add('restart_rate_limited', '同资产 1 小时内已自动处置一次');
  }
  if (rootCause.evidenceCount < 2) add('evidence_incomplete', '证据不足 2 条，禁止自动决策');

  const a3Eligible = blockers.length === 0 && score >= (config.autoThreshold || 0.8);
  const autoThreshold = config.autoThreshold || 0.8;
  const confirmThreshold = config.confirmThreshold || 0.6;
  const suggestedMode =
    a3Eligible && score >= autoThreshold
      ? 'auto'
      : score >= confirmThreshold && rootCause.allowAuto
        ? 'confirm'
        : 'suggest';

  return {
    planCode: planCode || null,
    rootCause: rootCause.key,
    rootCauseLabel: rootCause.label,
    rootCauseConfidence: rootCause.confidence,
    evidenceCount: rootCause.evidenceCount,
    evidence: rootCause.evidence,
    impactControllability,
    rollbackFeasibility: rootCause.rollbackFeasibility,
    historicalSuccess: round(historicalSuccess, 4),
    historicalSample,
    historicalPrior: historicalSample === 0,
    score,
    a3Eligible,
    blockers,
    suggestedMode,
    riskLevel: riskLevelOf(rootCause, score),
    candidates: buildCandidates(rootCause, score),
    evaluatedAt: new Date().toISOString(),
  };
}

function buildCandidates(rootCause, score) {
  return [
    {
      planCode: 'primary',
      rootCause: rootCause.key,
      label: rootCause.label,
      score,
      allowAuto: rootCause.allowAuto,
      reason: rootCause.allowAuto ? '根因允许受控重启/隔离' : '根因不在自动处置白名单',
    },
  ];
}

/** 灰度放量：ratio<1 时按事件 ID 稳定散列决定是否放行 */
function grayAllows(rule, eventId, hashFn) {
  if (!rule || rule.status !== 'enabled') return false;
  const ratio = Number(rule.ratio);
  if (!Number.isFinite(ratio) || ratio <= 0) return false;
  if (ratio >= 1) return true;
  const hash = hashFn ? hashFn(eventId) : defaultHash(eventId);
  return (hash % 1000) / 1000 < ratio;
}

function defaultHash(value) {
  const text = String(value ?? '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 1000003;
  }
  return hash;
}

module.exports = {
  ROOT_CAUSES,
  LEVEL_WEIGHT,
  clamp,
  round,
  parseEvidence,
  inferRootCause,
  computeImpactControllability,
  computeScore,
  evaluateDecision,
  grayAllows,
  defaultHash,
};
