/**
 * T3 风险定级引擎（方案 §10.4）
 *
 *   - mapSeverity：扫描结果可能直接给 critical/high/medium/low，也可能只给 CVSS 分数，
 *     统一映射到四档；未知降级为 medium 并记录，不阻断导入。
 *   - resolveLicensePolicy：复用 gate.js 口径（worst-case：deny > review > allow），
 *     保持准入门禁与基线纳管、漏洞例外三处许可证判定一致。
 *   - summarizeCves：从 cve_json 汇总各严重级别未闭环数量，供门禁与基线预检复用。
 */
const { SEVERITIES, HIGH_SEVERITIES } = require('./state-machine');
const { resolveLicensePolicy } = require('./gate');

const SEVERITY_SET = new Set(SEVERITIES);

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * 映射严重级别。
 * @param {string|number} input 扫描器给出的 severity 或 cvss 分数
 * @returns {'critical'|'high'|'medium'|'low'}
 */
function mapSeverity(input) {
  if (typeof input === 'string') {
    const normalized = input.trim().toLowerCase();
    if (SEVERITY_SET.has(normalized)) return normalized;
    // 兼容常见别名
    if (normalized === 'crit' || normalized === 'critical') return 'critical';
    if (normalized === 'high' || normalized === 'h') return 'high';
    if (normalized === 'medium' || normalized === 'med' || normalized === 'moderate' || normalized === 'm') return 'medium';
    if (normalized === 'low' || normalized === 'l') return 'low';
    if (normalized === 'info' || normalized === 'none' || normalized === 'unknown') return 'low';
  }
  const score = toNumber(input);
  if (score !== null && score >= 0) {
    if (score >= 9) return 'critical';
    if (score >= 7) return 'high';
    if (score >= 4) return 'medium';
    return 'low';
  }
  return 'medium';
}

function isHighRisk(severity) {
  return HIGH_SEVERITIES.includes(mapSeverity(severity));
}

/**
 * 从 cve_json 汇总各严重级别数量。
 * cve_json 形态兼容：[{ cveId, severity/cvss, component, componentVersion, fixedVersion }]
 */
function summarizeCves(cves = []) {
  const summary = { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  if (!Array.isArray(cves)) return summary;
  for (const item of cves) {
    const severity = mapSeverity(item?.severity ?? item?.cvss ?? item?.cvssScore);
    summary[severity] += 1;
    summary.total += 1;
  }
  return summary;
}

/** 把扫描 cve_json 规整成可写库的漏洞行（不含 scan_id / asset_id，由模块层补） */
function normalizeCveRows(cves = []) {
  if (!Array.isArray(cves)) return [];
  return cves.map((item) => ({
    cveId: String(item?.cveId || item?.cve_id || item?.id || '').trim().slice(0, 32),
    severity: mapSeverity(item?.severity ?? item?.cvss ?? item?.cvssScore),
    component: item?.component ? String(item.component).trim().slice(0, 128) : null,
    componentVersion: item?.componentVersion || item?.version
      ? String(item.componentVersion || item.version).trim().slice(0, 128)
      : null,
    fixedVersion: item?.fixedVersion || item?.fixVersion
      ? String(item.fixedVersion || item.fixVersion).trim().slice(0, 64)
      : null,
  })).filter((row) => row.cveId);
}

module.exports = {
  mapSeverity,
  isHighRisk,
  summarizeCves,
  normalizeCveRows,
  resolveLicensePolicy,
};
