/**
 * A8 知识沉淀（P3）
 *
 * 输入：P2 A7 工单草稿（claims / recommendations / rollbackPoints）
 * 输出：写入 ops_knowledge（或 agent_knowledge_draft 表如不存在则 mock）
 * 流程：
 *   1. 把 A7 草稿转成 SOP 草案结构
 *   2. LLM 润色为 runbook 步骤
 *   3. 写 knowledge_draft（status='draft', source='ai', version=1）
 *   4. 审核后 status→published, version+1
 * 降级：ops_knowledge 不存在 → 返回 JSON 草稿，不落库
 */

const logger = {
  warn: (...a) => console.warn('[agent.a8]', ...a),
  info: (...a) => console.log('[agent.a8]', ...a),
};

function getDb() {
  try {
    const opsDb = require('../../ops/db');
    if (typeof opsDb.query === 'function') return { query: opsDb.query, isMock: false };
  } catch (_e) { /* noop */ }
  return { query: async () => [], isMock: true };
}

/** 把 A7 工单草稿 + traceId 转为 SOP 草案 */
async function draftKnowledge({ caseDraft, traceId, eventNo, operator = 'agent.a8' }) {
  const db = getDb();
  const { draft, decision, explain } = caseDraft || {};
  if (!draft) {
    return { degraded: true, reason: 'NO_DRAFT', knowledge: null };
  }

  // 1. 组装草稿结构
  const title = `[SOP] ${draft.title || eventNo || 'AI 生成的 SOP'}`;
  const sop = {
    title,
    source: 'ai',
    trace_id: traceId || '',
    event_no: eventNo || '',
    version: 1,
    status: 'draft',
    summary: draft.summary || explain?.summary || '',
    root_causes: (draft.rootCauseClaims || explain?.claims || []).map((c) => c.claim),
    recommended_steps: (draft.recommendations || []).map((r) => r.text),
    rollback: (draft.rollbackPoints || []).map((p) => p.action),
    affected_services: (draft.affectedServices || []).map((s) => s.name),
    quality_gate: draft.qualityGate || null,
    operator,
  };

  // 2. LLM 润色（可选，失败则直接用）
  try {
    const llmGateway = require('../engines/llm-gateway');
    const raw = await llmGateway.generate({
      prompt: `以下是一个数据中心告警的 AI 诊断结果。请把它整理为结构化 SOP runbook 草案，保持中文，不要幻觉。输出 JSON：
{
  "steps": [{"step": 1, "title": "...", "action": "...", "expected_result": "...", "risk": "..."}],
  "notes": ["注意事项..."]
}

根因: ${explain?.claims?.map((c) => c.claim).join(' / ') || '无'}
建议: ${(draft.recommendations || []).map((r) => r.text).join(' / ')}
回滚: ${(draft.rollbackPoints || []).map((p) => p.action).join(' / ')}`,
      model: process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
      maxTokens: 600,
      temperature: 0.3,
    });
    const text = typeof raw === 'string' ? raw : raw?.text || raw?.content || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      sop.sop_steps = parsed.steps || [];
      sop.sop_notes = parsed.notes || [];
    }
  } catch (err) {
    logger.warn('LLM 润色失败，用原始草稿', { error: err.message });
    sop.sop_steps = (draft.recommendations || []).map((r, i) => ({
      step: i + 1, title: r.text, action: r.text, expected_result: '执行成功', risk: r.priority,
    }));
  }

  // 3. 写库（尝试多个候选表）
  const tryTables = [
    'agent_knowledge_draft',
    'ops_knowledge',
    'ops_case',
  ];
  for (const table of tryTables) {
    try {
      // 先检查表是否存在
      const [chk] = await db.query(
        "SHOW TABLES LIKE ?",
        [table],
      );
      if (!chk || Object.values(chk[0] || {})[0] !== table) continue;

      const cols = ['title', 'source', 'trace_id', 'status', 'content_json', 'version', 'created_by'];
      const vals = [title, 'ai', traceId || '', 'draft', JSON.stringify(sop), 1, operator];
      const [r] = await db.query(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        vals,
      );
      sop.id = r.insertId;
      sop.table = table;
      sop.degraded = false;
      return sop;
    } catch (err) {
      logger.warn(`写 ${table} 失败`, { error: err.message });
    }
  }

  // 全表不存在 → 返回 JSON 草稿（不降级，只是不落库）
  sop.degraded = true;
  sop.reason = 'NO_TABLE_AVAILABLE';
  return sop;
}

/** 审核知识草案：draft → published / rejected，version+1 */
async function reviewKnowledge({ id, table = 'agent_knowledge_draft', action = 'approve', by = '' }) {
  const db = getDb();
  try {
    const target = action === 'approve' ? 'published' : 'rejected';
    if (action === 'approve') {
      // published 时 version + 1
      await db.query(
        `UPDATE ${table} SET status = ?, version = version + 1, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
        [target, by, id],
      );
    } else {
      await db.query(
        `UPDATE ${table} SET status = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
        [target, by, id],
      );
    }
    return { id, table, status: target };
  } catch (err) {
    logger.warn('审核失败', { error: err.message });
    return { id, table, degraded: true, reason: err.message };
  }
}

module.exports = { draftKnowledge, reviewKnowledge };
