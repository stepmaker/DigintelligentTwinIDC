/**
 * A2 Skill - 告警/事件摘要生成
 *
 * 两种路径：
 *   1. sandbox=true 或 LLM 不可用（degraded）→ 确定性模板降级，不调 LLM；
 *   2. 正常路径：从 agent_prompt 表取 A2-summarize-v1 模板，调 llm.callLLM，
 *      解析输出，回写 ops_event.summary / ops_alert_event.ai_summary。
 *
 * 去重：sha1(event_no + prompt_version + model_version) 前 16 位 → agent_digest。
 *       相同 digest 已存在则直接返回缓存结果，不重复生成。
 */
const { sha1Short } = require('../engines/llm-gateway');

function readDb() {
  // 按项目约定：优先 ops/db 的 query 函数，找不到则 mock 空实现
  try {
    const opsDb = require('../../ops/db');
    if (typeof opsDb.query === 'function') return opsDb;
  } catch (_e) {
    // ignore
  }
  // 内存 mock，用于无 DB 的测试与离线开发
  const memoryRows = [];
  return {
    isMock: true,
    query: async function mockQuery(sql) {
      if (sql && String(sql).indexOf('agent_prompt') !== -1 && String(sql).indexOf('A2-summarize') !== -1) {
        return [{
          prompt_code: 'A2-summarize',
          version: 1,
          template:
            '你是数据中心运维 AI。请根据以下事件生成不超过 80 字的中文摘要，包含：现象、影响资产、建议。\n' +
            '事件号：{{event_no}}\n症状：{{symptom}}\n资产：{{asset_name}}（{{asset_id}}）\n等级：{{severity}}\n告警组：{{alert_group}}\n\n摘要：',
        }];
      }
      if (sql && String(sql).indexOf('agent_digest') !== -1 && String(sql).indexOf('SELECT') !== -1) {
        return [];
      }
      return [];
    },
    execute: async function mockExec(sql) {
      memoryRows.push(sql);
      return [{ affectedRows: 1, insertId: memoryRows.length }];
    },
  };
}

function renderTemplate(template, vars) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, function (_m, key) {
    if (vars[key] === undefined || vars[key] === null) return '';
    return String(vars[key]);
  });
}

function buildFallbackSummary(event) {
  const severity = (event && (event.severity || event.level)) || '未知等级';
  const symptom = (event && event.symptom) || '未命名事件';
  const assetName = (event && (event.asset_name || event.assetName)) || '未知资产';
  const assetId = (event && (event.asset_id || event.assetId)) || '';
  const recommendation = (event && event.recommendation) || '请参考历史 runbook 排查';
  return '[' + severity + ']' + symptom + ' 影响 ' + assetName + '(' + assetId + ')，建议 ' + recommendation;
}

async function loadPromptTemplate(db) {
  const rows = await db.query(
    "SELECT prompt_code, prompt_version, template_json FROM agent_prompt WHERE prompt_code='A2' AND active=1 ORDER BY published_at DESC LIMIT 1",
  );
  if (rows && rows.length > 0) return rows[0];
  // 兜底：模块内置默认模板
  return {
    prompt_code: 'A2',
    prompt_version: 'A2-summarize-v1',
    template_json: null,
  };
}

async function generateSummary(payload) {
  const event = payload && payload.event ? payload.event : {};
  const alertGroup = payload && payload.alertGroup ? payload.alertGroup : {};
  const context = payload && payload.context ? payload.context : {};
  const llm = payload && payload.llm ? payload.llm : null;
  const sandbox = Boolean(payload && payload.sandbox);

  const db = readDb();

  // sandbox 或无 LLM 实例 → 模板降级
  if (sandbox || !llm) {
    const degradedSummary = buildFallbackSummary(event);
    return {
      summary: degradedSummary,
      impactScope: (event.impactScope) || alertGroup.affectedAssets || [],
      recommendation: (event.recommendation) || '请参考历史 runbook 排查',
      tokensIn: 0,
      tokensOut: 0,
      degraded: true,
      degradedReason: sandbox ? 'sandbox=true' : 'llm 未提供',
    };
  }

  // 加载模板
  const promptRow = await loadPromptTemplate(db);
  const vars = {
    event_no: event.event_no || event.eventNo || '',
    symptom: event.symptom || event.description || '',
    asset_name: event.asset_name || event.assetName || '',
    asset_id: event.asset_id || event.assetId || '',
    severity: event.severity || event.level || '',
    alert_group: alertGroup.name || alertGroup.alertGroup || '',
  };
  const promptTemplate = (promptRow && promptRow.template_json)
    ? (typeof promptRow.template_json === 'string' ? promptRow.template_json : promptRow.template_json.template)
    : '';
  const prompt = renderTemplate(promptTemplate || '请根据事件生成摘要。事件号：{{event_no}} 症状：{{symptom}} 资产：{{asset_name}} 等级：{{severity}}', vars);

  // 计算 digest 做去重
  const digest = sha1Short(vars.event_no + ':' + (promptRow.prompt_version || 'fallback') + ':' + vars.severity);
  try {
    const existing = await db.query(
      'SELECT digest, summary_text FROM agent_digest WHERE digest = ?',
      [digest],
    );
    if (existing && existing.length > 0) {
      return {
        summary: existing[0].summary_text,
        impactScope: event.impactScope || [],
        recommendation: event.recommendation || '',
        tokensIn: 0,
        tokensOut: 0,
        degraded: false,
        cached: true,
      };
    }
  } catch (_e) {
    // 表不存在等情况不阻塞主流程
  }

  // 调 LLM
  let llmResult;
  try {
    llmResult = await llm.callLLM({
      system: '你是一名资深数据中心运维专家，输出简洁、准确的中文摘要。',
      prompt,
      maxTokens: 128,
      temperature: 0.2,
    });
  } catch (err) {
    if (err && err.code === 'AGT-LLM-UNAVAILABLE') {
      const degradedSummary = buildFallbackSummary(event);
      return {
        summary: degradedSummary,
        impactScope: event.impactScope || [],
        recommendation: event.recommendation || '请参考历史 runbook 排查',
        tokensIn: 0,
        tokensOut: 0,
        degraded: true,
        degradedReason: 'AGT-LLM-UNAVAILABLE',
        errorCode: err.code,
      };
    }
    throw err;
  }

  const summaryText = (llmResult && llmResult.text) ? String(llmResult.text).trim() : '';

  // 尝试回写 ops_event.summary
  if (!db.isMock) {
    try {
      await db.execute(
        'UPDATE ops_event SET summary = ? WHERE event_no = ?',
        [summaryText, vars.event_no],
      );
    } catch (_e) {
      // 静默：表未迁移或字段不存在时不影响返回
    }
    // 尝试回写 agent_digest 去重
    try {
      await db.execute(
        'INSERT INTO agent_digest (digest, event_no, summary_text, prompt_version, create_time) VALUES (?, ?, ?, ?, NOW())',
        [digest, vars.event_no, summaryText, promptRow.version],
      );
    } catch (_e) {
      // ignore
    }
  }

  return {
    summary: summaryText,
    impactScope: event.impactScope || [],
    recommendation: event.recommendation || '请参考历史 runbook 排查',
    tokensIn: llmResult.tokensIn || 0,
    tokensOut: llmResult.tokensOut || 0,
    degraded: false,
    digest,
    model: llmResult.model,
    provider: llmResult.provider,
    latencyMs: llmResult.latencyMs,
  };
}

module.exports = {
  generateSummary,
  buildFallbackSummary,
};
