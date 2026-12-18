/**
 * A6 准入裁决技能（P2）
 *
 * 输入：告警详情 + A5 RCA 解释结果
 * 规则：
 *   - mode 只取 suggest（不允许 execute/confirm）
 *   - 高风险告警（critical + 影响面大）→ block_reasons 包含 "high_risk_needs_approval"
 *   - 执行通道未就绪 → block_reasons 包含 "no_execution_channel"
 *   - 裁决结果只记录，不触发执行
 * 降级：引擎不可用时按告警 level + criticality 硬判
 */

/** risk 评估：critical 告警 = 3，major = 2，minor = 1，其余 = 0 */
function levelWeight(level) {
  const map = { critical: 3, high: 3, major: 2, medium: 2, minor: 1, low: 1, info: 0 };
  return map[String(level).toLowerCase()] ?? 0;
}

/** 从 A5 impact 影响面估算 criticality */
function estimateCriticality(impact) {
  if (!impact) return 0;
  const services = Array.isArray(impact.affected_services) ? impact.affected_services.length : 0;
  const criticalServices = impact.affected_services?.filter(
    (s) => /critical|核心|生产|prod/i.test(`${s.name || s.service || ''}`),
  ).length || 0;
  if (criticalServices > 0) return 3;
  if (services >= 5) return 3;
  if (services >= 2) return 2;
  if (services >= 1) return 1;
  return 0;
}

/** LLM 裁决 prompt（只建议，不执行） */
function buildDecisionPrompt({ alert, rca, impact }) {
  const level = alert?.alert_level || alert?.level || 'unknown';
  const asset = alert?.asset_name || alert?.asset_id || '?';
  const summary = rca?.summary || rca?.claims?.[0]?.claim || '无解释';
  return `你是数据中心 AI 裁决助手。基于以下输入，给出准入建议。严格 JSON。

告警级别: ${level}
资产: ${asset}
AI 解释: ${summary}
影响面: ${impact?.affected_services?.length || 0} 个服务受影响

## 约束
- mode 固定为 "suggest"（当前阶段 Agent 不执行任何动作）
- 列出所有阻断原因，不要隐瞒高风险
- confidence 表示"这个裁决本身我有多确信"，不是根因置信度

## 输出 JSON
{
  "mode": "suggest",
  "decision": "allow" | "block",
  "confidence": 0.0,
  "reasons": ["..."],
  "block_reasons": ["high_risk_needs_approval", "insufficient_evidence", "system_overload"]
}`;
}

/** 硬规则兜底 */
function ruleBasedDecision({ alert, rca, impact }) {
  const lw = levelWeight(alert?.alert_level || alert?.level);
  const crit = estimateCriticality(impact);
  const totalRisk = lw + crit;
  const blockReasons = [];

  if (totalRisk >= 4) blockReasons.push('high_risk_needs_approval');
  if (rca?.claims?.length === 0) blockReasons.push('insufficient_evidence');
  blockReasons.push('no_execution_channel'); // 永远加这个，因为 P2 不做执行

  return {
    mode: 'suggest',
    decision: blockReasons.length > 1 ? 'block' : 'allow',
    confidence: Math.max(0.3, Math.min(0.9, 0.5 + totalRisk * 0.1)),
    reasons: [
      `告警 level=${alert?.alert_level || alert?.level}，影响面=${crit}，综合风险=${totalRisk}`,
      ...(totalRisk >= 4 ? ['高风险需人工审批'] : []),
      ...(rca?.claims?.length === 0 ? ['无充分证据支撑结论'] : []),
      '执行通道未开放，仅建议不执行',
    ],
    block_reasons: blockReasons,
  };
}

const logger = { warn: (...a) => console.warn('[agent.a6]', ...a), info: () => {} };

async function decide({ alert, rcaExplain, impactResult }) {
  const startedAt = Date.now();
  const impact = impactResult || rcaExplain?.engineDump?.impact;

  // 尝试 LLM 裁决
  try {
    const llmGateway = require('../engines/llm-gateway');
    const prompt = buildDecisionPrompt({ alert, rca: rcaExplain, impact });
    const raw = await llmGateway.generate({
      prompt,
      model: process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
      maxTokens: 400,
      temperature: 0.2,
    });
    const text = typeof raw === 'string' ? raw : raw?.text || raw?.content || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      // 强制覆盖 mode，只允许 suggest
      parsed.mode = 'suggest';
      if (!parsed.block_reasons) parsed.block_reasons = [];
      parsed.block_reasons.push('no_execution_channel');
      return {
        agent: 'A6',
        latencyMs: Date.now() - startedAt,
        degraded: false,
        decision: parsed.decision || 'block',
        mode: 'suggest',
        confidence: parsed.confidence ?? 0.5,
        reasons: parsed.reasons || [],
        blockReasons: parsed.block_reasons,
      };
    }
  } catch (err) {
    logger.warn('LLM 裁决失败，走硬规则', { error: err.message });
  }

  // 硬规则兜底
  const rule = ruleBasedDecision({ alert, rca: rcaExplain, impact });
  return {
    agent: 'A6',
    latencyMs: Date.now() - startedAt,
    degraded: true,
    degradedReason: 'RULE_BASED_FALLBACK',
    ...rule,
  };
}

module.exports = { decide };
