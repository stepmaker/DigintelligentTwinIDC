/**
 * A7 工单草稿技能（P2）
 *
 * 输入：A5 RCA 解释 + A6 裁决 + 告警详情
 * 流程：
 *   1. 质量门校验：每条 claim 必须有 evidence；置信度过低的 claim 剔除
 *   2. 草稿结构生成（标题 / 严重级 / 影响面 / 建议 / 回滚点 / 证据引用）
 *   3. 当前阶段只返回 JSON 草稿，不写 ops_case 表
 */

const MIN_CLAIM_CONFIDENCE = 0.3;

const logger = { warn: (...a) => console.warn('[agent.a7]', ...a), info: () => {} };

/** 质量门校验 */
function qualityGate(claims) {
  if (!claims || claims.length === 0) {
    return { passed: false, issues: ['no_claims'] };
  }
  const lowConfidence = claims.filter((c) => (c.confidence ?? 0) < MIN_CLAIM_CONFIDENCE);
  const noEvidence = claims.filter(
    (c) => !c.evidence_ids || !Array.isArray(c.evidence_ids) || c.evidence_ids.length === 0,
  );
  const issues = [];
  if (lowConfidence.length > 0) issues.push(`low_confidence_claims(${lowConfidence.length})`);
  if (noEvidence.length > 0) issues.push(`claims_without_evidence(${noEvidence.length})`);
  return { passed: issues.length === 0, issues };
}

/** 回滚点推断：简单用影响面的反方向 */
function inferRollbackPoints(impactResult, rcaSummary) {
  const points = [];
  if (impactResult?.affected_services?.length) {
    points.push({
      action: '隔离受影响服务',
      target: impactResult.affected_services.slice(0, 3).map((s) => s.name || s.service),
      risk: 'medium',
    });
  }
  if (rcaSummary) {
    points.push({
      action: '人工复查根因',
      note: rcaSummary,
      risk: 'low',
    });
  }
  return points;
}

/** 建议生成（结合解释和裁决） */
function buildRecommendations({ claims, decision }) {
  const recs = [];
  if (decision?.decision === 'block') {
    recs.push({
      type: 'wait_approval',
      priority: 'high',
      text: '高风险事件，等待人工审批后再执行任何变更',
    });
  }
  if (claims?.length) {
    claims.slice(0, 3).forEach((c) => {
      if ((c.confidence ?? 0) >= 0.5) {
        recs.push({
          type: 'investigate',
          priority: 'medium',
          text: `优先排查: ${c.claim}`,
        });
      }
    });
  }
  recs.push({
    type: 'runbook',
    priority: 'medium',
    text: '参考相关 runbook 的 SOP 步骤执行',
  });
  return recs;
}

async function draftCase({ alert, rcaExplain, decisionResult }) {
  const startedAt = Date.now();
  const impact = rcaExplain?.engineDump?.impact;
  const qg = qualityGate(rcaExplain?.claims || []);

  // 标题
  const levelLabel = alert?.alert_level || alert?.level || 'unknown';
  const assetName = alert?.asset_name || alert?.asset_id || '未知资产';
  const symptom = alert?.symptom || alert?.metric_code || '告警';
  const title = `[${levelLabel}] ${assetName} - ${symptom}`;

  const draft = {
    title,
    status: 'draft',
    verified: false,
    severity: levelLabel,
    source: 'agent.a7',
    generatedAt: new Date().toISOString(),
    // 正文
    summary: rcaExplain?.summary || '',
    rootCauseClaims: (rcaExplain?.claims || []).filter((c) => (c.confidence ?? 0) >= MIN_CLAIM_CONFIDENCE),
    excludedCauses: rcaExplain?.excluded || [],
    unknowns: rcaExplain?.unknown || [],
    // 影响面
    affectedServices: impact?.affected_services?.slice(0, 10).map((s) => ({
      name: s.name || s.service || '',
      criticality: s.criticality || s.level || 'unknown',
    })) || [],
    // 裁决
    decision: {
      mode: decisionResult?.mode || 'suggest',
      verdict: decisionResult?.decision || 'block',
      confidence: decisionResult?.confidence || 0,
      blockReasons: decisionResult?.blockReasons || [],
    },
    // 建议
    recommendations: buildRecommendations({
      claims: rcaExplain?.claims,
      decision: decisionResult,
    }),
    rollbackPoints: inferRollbackPoints(impact, rcaExplain?.summary),
    // 证据
    evidenceRefs: (rcaExplain?.evidence || []).map((e) => e.id),
    // 质量门
    qualityGate: qg,
    // 引擎 dump（供前端展开）
    engineDump: rcaExplain?.engineDump || null,
  };

  return {
    agent: 'A7',
    latencyMs: Date.now() - startedAt,
    degraded: false,
    ...draft,
  };
}

module.exports = { draftCase, qualityGate };
