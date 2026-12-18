/**
 * A4 Skill - 知识检索与充分性评估（P1 轻量档）
 *
 * 读 ops_knowledge + ops_knowledge_ref，按关键词召回 Top-N 候选，
 * 计算 4 维充分性评分（coverage/authority/freshness/consistency）。
 * sufficiency = 4 维均值；任何一维 < 0.4 标记 INSUFFICIENT。
 */
const { query } = require('../../ops/db');

async function retrieveCandidates({ question, assetId, eventType, limit = 5 }) {
  const params = [];
  let sql = `SELECT k.id, k.title, k.category, k.source, k.authority_level,
                    k.last_verified_at, k.verified_by, k.content_hash, k.relevance_score,
                    k.tags
               FROM ops_knowledge k WHERE 1=1`;
  const parts = [];
  if (question) {
    parts.push('(k.title LIKE ? OR k.content_hash LIKE ?)');
    const like = `%${question}%`;
    params.push(like, like);
  }
  if (eventType) {
    parts.push('(k.tags LIKE ? OR k.category LIKE ?)');
    const like = `%${eventType}%`;
    params.push(like, like);
  }
  if (assetId) {
    parts.push('(k.tags LIKE ?)');
    params.push(`%${assetId}%`);
  }
  if (parts.length) sql += ' AND (' + parts.join(' OR ') + ')';
  sql += ' ORDER BY k.authority_level DESC, k.relevance_score DESC LIMIT ?';
  params.push(limit);

  try {
    const [rows] = await query(sql, params);
    return rows;
  } catch (_e) {
    return [];
  }
}

function scoreCoverage(candidate, question) {
  if (!question || !candidate.tags) return 0.3;
  const tags = String(candidate.tags).split(',').map((s) => s.trim().toLowerCase());
  const qLower = question.toLowerCase();
  let hits = 0;
  for (const t of tags) if (t && qLower.indexOf(t) !== -1) hits += 1;
  return Math.min(1, hits / Math.max(tags.length, 1));
}

function scoreAuthority(candidate) {
  const lvl = Number(candidate.authority_level || 0);
  if (lvl >= 4) return 1.0;
  if (lvl >= 3) return 0.8;
  if (lvl >= 2) return 0.5;
  return 0.3;
}

function scoreFreshness(candidate) {
  const verified = candidate.last_verified_at;
  if (!verified) return 0.2;
  const days = (Date.now() - new Date(verified).getTime()) / 86400000;
  if (days < 30) return 1.0;
  if (days < 90) return 0.7;
  if (days < 365) return 0.4;
  return 0.2;
}

function scoreConsistency(candidate) {
  if (!candidate.content_hash) return 0.5;
  return 0.8; // 有 content_hash 说明通过一致性校验
}

async function retrieveKnowledge({ question, assetId, eventType, sandbox }) {
  const candidates = await retrieveCandidates({ question, assetId, eventType });

  if (!candidates.length) {
    return {
      sufficiency: 0,
      insufficient: true,
      gapExplanation: 'ops_knowledge 中无匹配候选，请先采集该领域 runbook/案例。',
      topCandidate: null,
      degraded: true,
    };
  }

  const scored = candidates.map((c) => {
    const coverage = scoreCoverage(c, question);
    const authority = scoreAuthority(c);
    const freshness = scoreFreshness(c);
    const consistency = scoreConsistency(c);
    const sufficiency = Number(((coverage + authority + freshness + consistency) / 4).toFixed(3));
    const insufficient = coverage < 0.4 || authority < 0.4 || freshness < 0.4 || consistency < 0.4;
    return { ...c, coverage, authority, freshness, consistency, sufficiency, insufficient };
  });

  // 取最高分
  scored.sort((a, b) => b.sufficiency - a.sufficiency);
  const top = scored[0];

  const dimLabels = ['coverage', 'authority', 'freshness', 'consistency'];
  const weakDims = dimLabels.filter((d) => top[d] < 0.4);

  return {
    sufficiency: top.sufficiency,
    insufficient: top.insufficient,
    gapExplanation: top.insufficient
      ? `维度不足: ${weakDims.join(', ')}(<0.4)，建议补充相应领域的权威/新鲜知识。`
      : null,
    topCandidate: {
      id: top.id,
      title: top.title,
      source: top.source,
      authorityLevel: top.authority_level,
      lastVerified: top.last_verified_at,
      scores: {
        coverage: top.coverage,
        authority: top.authority,
        freshness: top.freshness,
        consistency: top.consistency,
      },
    },
    allCandidates: scored.map((c) => ({
      id: c.id,
      title: c.title,
      sufficiency: c.sufficiency,
      insufficient: c.insufficient,
    })),
    degraded: true, // P1 轻量档未做 LLM 增强摘要
  };
}

module.exports = { retrieveKnowledge };
