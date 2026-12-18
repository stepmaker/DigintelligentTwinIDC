/**
 * A5 RCA 解释技能（P2）
 *
 * 输入：eventNo / alertId / assetId
 * 流程：
 *   1. 从 ops_event / ops_alert 读取告警详情
 *   2. 调 ops.engines.diagnosis.runRca 取候选根因
 *   3. 调 ops.engines.diagnosis.runImpact 取影响面
 *   4. 调 A4 knowledge-retrieval 查相关 runbook（可选）
 *   5. LLM 综合解释 → claims / 排除项 / 未知项 / 摘要
 * 降级：RCA 引擎失败时用规则兜底 + 模板解释
 */
const { createLogger } = require('../../logger');
const llmGateway = require('../engines/llm-gateway');

const logger = createLogger({ module: 'agent.a5' });

/** 获取 DB 访问（复用 agent/index.js 的 getDb 模式） */
function getDb() {
  try {
    const opsDb = require('../../ops/db');
    if (typeof opsDb.query === 'function') {
      return { query: opsDb.query, isMock: false };
    }
  } catch (_e) { /* noop */ }
  return {
    query: async () => [],
    isMock: true,
  };
}

/**
 * 安全调用 ops 内部函数，所有异常返回 null
 */
async function safeCall(fn, ...args) {
  try {
    if (typeof fn !== 'function') return null;
    return await fn(...args);
  } catch (err) {
    logger.warn('ops 内部调用失败', { error: err.message });
    return null;
  }
}

/** 加载告警详情（所有 DB 错误静默返回 null） */
async function loadAlertDetail({ eventNo, alertId, assetId }) {
  const db = getDb();
  // 按字段名从宽到窄构建候选 where
  const tries = [];
  if (eventNo) tries.push({ sql: 'SELECT * FROM ops_event WHERE event_no = ? LIMIT 1', params: [eventNo] });
  if (alertId) tries.push({ sql: 'SELECT * FROM ops_event WHERE id = ? LIMIT 1', params: [alertId] });
  if (assetId) tries.push({ sql: 'SELECT * FROM ops_event WHERE asset_id = ? LIMIT 1', params: [assetId] });
  // ops_alert 回退
  if (alertId) tries.push({ sql: 'SELECT * FROM ops_alert WHERE id = ? LIMIT 1', params: [alertId] });
  if (eventNo) tries.push({ sql: 'SELECT * FROM ops_alert WHERE alert_no = ? LIMIT 1', params: [eventNo] });

  for (const t of tries) {
    try {
      const rows = await db.query(t.sql, t.params);
      if (rows && rows.length) return rows[0];
    } catch (_e) { /* 字段/表不存在 → 试下一个 */ }
  }
  return null;
}

/** 调用 ops RCA 引擎（非持久化，只读候选根因） */
async function runOpsRca({ alertId, assetId }) {
  try {
    const diagnosis = require('../../ops/engines/diagnosis');
    if (typeof diagnosis.runRca !== 'function') return null;
    const result = await diagnosis.runRca({
      alertId: alertId ? Number(alertId) : undefined,
      assetId: assetId || undefined,
      topN: 5,
      persist: false, // 只读，不写 run 表
      operator: 'agent.a5',
    });
    return result;
  } catch (err) {
    logger.warn('runRca 调用失败', { error: err.message });
    return null;
  }
}

/** 调用 ops Impact 引擎（非持久化） */
async function runOpsImpact({ assetId }) {
  if (!assetId) return null;
  try {
    const diagnosis = require('../../ops/engines/diagnosis');
    if (typeof diagnosis.runImpact !== 'function') return null;
    return await diagnosis.runImpact({
      assetId,
      maxDepth: 3,
      persist: false,
      operator: 'agent.a5',
    });
  } catch (err) {
    logger.warn('runImpact 调用失败', { error: err.message });
    return null;
  }
}

/** LLM 解释 prompt 构造 */
function buildExplainPrompt({ alert, rcaResult, impactResult, knowledgeHits }) {
  const symptom = alert?.symptom || alert?.metric_code || '未知症状';
  const level = alert?.alert_level || alert?.level || 'unknown';
  const assetName = alert?.asset_name || alert?.asset_id || '未知资产';
  const rcaText = rcaResult?.candidates
    ?.slice(0, 5)
    .map((c, i) => `  ${i + 1}. [${c.confidence?.toFixed(2) || '?'}] ${c.cause || c.candidate || c.asset_name || JSON.stringify(c).slice(0, 120)}`)
    .join('\n') || '  (RCA 引擎未返回候选)';
  const impactText = impactResult?.affected_services
    ?.slice(0, 5)
    .map((s) => `  - ${s.name || s.service || s.asset_name || JSON.stringify(s).slice(0, 80)}`)
    .join('\n') || '  (Impact 引擎未返回影响面)';
  const knowledgeText = knowledgeHits?.length
    ? knowledgeHits.slice(0, 3).map((k, i) => `  ${i + 1}. ${k.title || k.name || k.content?.slice(0, 80)}`).join('\n')
    : '  (无相关 runbook)';

  return `你是数据中心 AI 诊断助手。请基于以下确定性引擎输出，给出结构化解释。严格遵守格式。

## 告警
- 症状: ${symptom}
- 级别: ${level}
- 资产: ${assetName}

## RCA 候选根因（引擎输出，置信度已归一化）
${rcaText}

## 影响面
${impactText}

## 相关知识库
${knowledgeText}

## 要求
- 只在引擎有输出时才宣称结论，空引擎要显式标记
- 置信度直接引用引擎值，不重算
- 每条 claim 必须绑定至少一条 evidence
- 用中文，简洁

## 输出 JSON
{
  "claims": [{"claim":"...","confidence":0.0,"evidence_ids":["..."]}],
  "excluded": [{"item":"...","reason":"引擎低分或相反信号"}],
  "unknown": ["..."],
  "summary": "一句话总括",
  "evidence": [{"id":"e1","source":"rca|impact|knowledge","content":"..."}]
}`;
}

/** LLM 解释 + 解析 JSON */
async function llmExplain(prompt) {
  const startedAt = Date.now();
  try {
    const raw = await llmGateway.generate({
      prompt,
      model: process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
      maxTokens: 800,
      temperature: 0.3,
    });
    const text = typeof raw === 'string' ? raw : raw?.text || raw?.content || '';
    // 尝试提取 JSON
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { degraded: true, reason: 'LLM 输出无法解析为 JSON', rawText: text, latencyMs: Date.now() - startedAt };
    }
    const parsed = JSON.parse(jsonMatch[0]);
    return { ...parsed, degraded: false, latencyMs: Date.now() - startedAt };
  } catch (err) {
    return { degraded: true, reason: err.message, latencyMs: Date.now() - startedAt };
  }
}

/** 降级模板：RCA/LLM 都不行时的兜底 */
function buildFallbackExplain({ alert, rcaResult }) {
  const symptom = alert?.symptom || alert?.metric_code || '未知告警';
  const asset = alert?.asset_name || alert?.asset_id || '未知资产';
  const candidates = rcaResult?.candidates || [];
  return {
    claims: candidates.length
      ? candidates.slice(0, 3).map((c) => ({
          claim: `候选根因: ${c.cause || c.candidate || c.asset_name || '未知'}`,
          confidence: c.confidence || 0,
          evidence_ids: ['rca-engine'],
        }))
      : [
          {
            claim: `告警 "${symptom}" 影响资产 ${asset}，建议请参考历史 runbook 排查`,
            confidence: 0.3,
            evidence_ids: ['alert-direct'],
          },
        ],
    excluded: [],
    unknown: ['RCA 引擎或 LLM 不可用，以下为模板兜底解释'],
    summary: `${asset} 告警 "${symptom}"，RCA/LLM 不可用，模板兜底`,
    evidence: [{ id: 'alert-direct', source: 'alert', content: symptom }],
    degraded: true,
    reason: 'FALLBACK_TEMPLATE',
  };
}

/** 主入口（永不返回 null，全链路降级） */
async function explainRca({ eventNo, alertId, assetId, eventPayload }) {
  const startedAt = Date.now();
  try {
    // 1. 拿告警详情（可能 null，不阻塞）
    const alert = eventPayload || (await loadAlertDetail({ eventNo, alertId, assetId })) || {};
    // 把 eventPayload 合并到 alert（如果 alert 为空）
    const merged = { ...alert, ...(eventPayload || {}) };

    // 2. 调 ops RCA / Impact（全部可 null）
    const [rcaResult, impactResult] = await Promise.all([
      runOpsRca({ alertId: merged?.id || alertId, assetId: merged?.asset_id || assetId || merged?.assetId }),
      runOpsImpact({ assetId: merged?.asset_id || assetId || merged?.assetId }),
    ]);

    // 3. 调 A4 知识检索（轻量 try，不阻塞）
    let knowledgeHits = [];
    try {
      const retrieval = require('./knowledge-retrieval');
      if (typeof retrieval.retrieveKnowledge === 'function') {
        const r = await retrieval.retrieveKnowledge({
          query: `${merged.symptom || ''} ${merged.asset_name || merged.assetName || ''} runbook 排障`,
          limit: 3,
        });
        knowledgeHits = Array.isArray(r?.results) ? r.results : [];
      }
    } catch (_e) { /* 忽略 */ }

    // 4. LLM 综合解释（失败走模板兜底）
    const prompt = buildExplainPrompt({ alert: merged, rcaResult, impactResult, knowledgeHits });
    const llmResult = await llmExplain(prompt);

    // 5. 降级兜底：LLM 失败 或 引擎全空 都走模板
    const rcaEmpty = !rcaResult?.candidates || rcaResult.candidates.length === 0;
    const useFallback = llmResult?.degraded || (rcaEmpty && !impactResult);
    const finalResult = useFallback
      ? buildFallbackExplain({ alert: merged, rcaResult })
      : { ...llmResult, degraded: false };

    return {
      agent: 'A5',
      intent: 'explain_rca',
      latencyMs: Date.now() - startedAt,
      degraded: finalResult.degraded || false,
      claims: finalResult.claims || [],
      excluded: finalResult.excluded || [],
      unknown: finalResult.unknown || [],
      summary: finalResult.summary || '',
      evidence: finalResult.evidence || [],
      engineDump: {
        rca: rcaResult ? {
          candidates: rcaResult.candidates?.slice(0, 5),
          topCandidate: rcaResult.topCandidate,
          total: rcaResult.total || rcaResult.candidates?.length || 0,
        } : null,
        impact: impactResult ? {
          affected_services: impactResult.affected_services?.slice(0, 5),
          criticality: impactResult.criticality,
        } : null,
      },
      degradedReason: finalResult.reason,
    };
  } catch (err) {
    logger.warn('explainRca 顶层异常，返回兜底', { error: err.message });
    const fb = buildFallbackExplain({ alert: eventPayload || {} });
    return {
      agent: 'A5',
      intent: 'explain_rca',
      latencyMs: Date.now() - startedAt,
      degraded: true,
      ...fb,
    };
  }
}

module.exports = { explainRca };
