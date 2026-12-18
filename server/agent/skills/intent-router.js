/**
 * A1 Skill - 确定性关键词意图路由（P1 无 LLM 版）
 *
 * 纯函数，无 DB、无 LLM，便于单元测试与离线跑批。
 * 规则：关键词命中 + 事件等级因子 → confidence；< 0.6 时标记 needClarify。
 */

const INTENT_RULES = Object.freeze([
  {
    intent: 'summarize',
    keywords: ['摘要', '总结', 'summarize', '什么情况', 'what happened', '概况', '简要'],
  },
  {
    intent: 'query_asset',
    keywords: ['资产', '设备', '拓扑', '在哪', '型号', '机柜', 'asset', 'topology', 'ip', '端口'],
  },
  {
    intent: 'query_knowledge',
    keywords: ['知识', 'runbook', '手册', 'SOP', '历史案例', 'knowledge', 'runbook', '故障树', '方案'],
  },
]);

const HIGH_LEVELS = Object.freeze(['critical', 'alert', 'major']);

function normalizeText(text) {
  if (typeof text !== 'string') return '';
  return text.toLowerCase().trim();
}

function countMatches(text, keywords) {
  const lowered = normalizeText(text);
  let hits = 0;
  for (const kw of keywords) {
    if (!kw) continue;
    if (lowered.indexOf(normalizeText(kw)) !== -1) hits += 1;
  }
  return hits;
}

function eventLevelFactor(context) {
  if (!context) return 0;
  const level = normalizeText(context.alertLevel || context.eventLevel || context.severity || '');
  if (HIGH_LEVELS.indexOf(level) !== -1) return 0.2;
  return 0;
}

function classifyIntent(context) {
  // 聚合所有可搜索文本
  const textParts = [];
  if (context) {
    if (context.userQuestion) textParts.push(context.userQuestion);
    if (context.symptom) textParts.push(context.symptom);
    if (context.eventType) textParts.push(context.eventType);
    if (context.intentHint) textParts.push(context.intentHint);
  }
  const corpus = textParts.join(' ');

  let bestIntent = 'unknown';
  let bestHits = 0;
  let bestTotalKeywords = 1;

  for (const rule of INTENT_RULES) {
    const hits = countMatches(corpus, rule.keywords);
    if (hits > bestHits) {
      bestHits = hits;
      bestIntent = rule.intent;
      bestTotalKeywords = rule.keywords.length;
    }
  }

  // keyword_match_ratio：命中数 / 总关键词数（限 0~1）
  const ratio = bestHits > 0 ? Math.min(1, bestHits / Math.max(bestTotalKeywords, 1)) : 0;
  const confidence = Number((ratio * 0.8 + eventLevelFactor(context)).toFixed(3));
  const needClarify = confidence < 0.6;

  return {
    intent: bestIntent,
    confidence,
    needClarify,
    debug: {
      matchedHits: bestHits,
      ratio,
      levelFactor: eventLevelFactor(context),
    },
  };
}

module.exports = {
  classifyIntent,
  INTENT_RULES,
  HIGH_LEVELS,
};
