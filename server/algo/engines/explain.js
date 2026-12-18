/**
 * 可解释归因引擎（方案 5.5 / A3-F7）
 *
 * 纯函数：校验 Top-N 结构、生成 checksum、一级风险归因要求。
 */
const { createHash } = require('node:crypto');

const EXPLAIN_METHODS = ['shap', 'feature_importance', 'rule_trace', 'external'];

function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const feature = String(item.feature || item.name || '').trim();
  if (!feature) return null;
  const contribution = Number(item.contribution);
  if (!Number.isFinite(contribution)) return null;
  const direction = item.direction === undefined || item.direction === null
    ? contribution >= 0 ? 'up' : 'down'
    : String(item.direction);
  if (!['up', 'down', 'neutral'].includes(direction)) return null;
  return { feature, contribution, direction };
}

/**
 * Top-N 结构校验
 *   - 至少 1 项；
 *   - 每项必须有 feature / contribution（数字）；
 *   - contribution 绝对值必须降序（允许相等）；
 *   - feature 不可重复。
 */
function validateTopK(topk) {
  if (!Array.isArray(topk) || topk.length === 0) {
    return { ok: false, error: 'topk 至少包含 1 个特征贡献项' };
  }
  const normalized = [];
  const seen = new Set();
  let prevAbs = Infinity;
  for (const raw of topk) {
    const item = normalizeItem(raw);
    if (!item) return { ok: false, error: '每项需提供 feature 与 contribution（数字）' };
    if (seen.has(item.feature)) {
      return { ok: false, error: `topk 出现重复特征 ${item.feature}` };
    }
    seen.add(item.feature);
    const abs = Math.abs(item.contribution);
    if (abs > prevAbs + 1e-9) {
      return { ok: false, error: 'topk 必须按贡献绝对值降序排列' };
    }
    prevAbs = abs;
    normalized.push(item);
  }
  return { ok: true, normalized };
}

/** 归一化 Top-N 的 SHA-256，用于平台对账 */
function computeExplainChecksum({ algoCode, method, topk, sampleRef }) {
  const sortedTopk = [...topk]
    .map((item) => ({ feature: item.feature, contribution: item.contribution, direction: item.direction }))
    .sort((a, b) => b.contribution - a.contribution || a.feature.localeCompare(b.feature));
  const payload = JSON.stringify({
    algo_code: String(algoCode || '').trim(),
    method: String(method || 'feature_importance'),
    sample_ref: sampleRef || null,
    topk: sortedTopk,
  });
  return createHash('sha256').update(payload).digest('hex');
}

/** 一级风险算法必须至少有一条 active 的归因留存 */
function requiresExplainForLevel(riskLevel) {
  return Number(riskLevel) === 1;
}

module.exports = {
  EXPLAIN_METHODS,
  validateTopK,
  computeExplainChecksum,
  requiresExplainForLevel,
};
