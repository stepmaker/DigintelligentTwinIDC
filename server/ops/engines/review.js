/**
 * I4 运营复盘：月度质量/告警复盘、季度效果评估、半年等级复审。
 *
 * 报告只汇总真实数据；改进项根据指标缺口自动生成，初始状态 open，
 * 闭环率按改进项状态计算，不预先标记完成。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const { computeOperationsMetrics } = require('./operations-metrics');
const { getKnowledgeClosureReport } = require('./knowledge-closure');
const autonomy = require('./autonomy');

const REVIEW_TYPES = ['monthly', 'quarterly', 'halfyear'];
const DAY_MS = 24 * 60 * 60 * 1000;

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function dateOnly(value) {
  let date;
  if (value instanceof Date) date = value;
  else if (value) date = new Date(String(value).replace(' ', 'T'));
  else date = new Date();
  if (Number.isNaN(date.getTime())) date = new Date();
  const pad = (item) => String(item).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function defaultPeriod(reviewType) {
  const now = new Date();
  const end = dateOnly(now);
  if (reviewType === 'monthly') {
    return { periodStart: dateOnly(new Date(now.getFullYear(), now.getMonth(), 1)), periodEnd: end };
  }
  if (reviewType === 'quarterly') {
    const quarterStartMonth = Math.floor(now.getMonth() / 3) * 3;
    return { periodStart: dateOnly(new Date(now.getFullYear(), quarterStartMonth, 1)), periodEnd: end };
  }
  const halfStartMonth = now.getMonth() < 6 ? 0 : 6;
  return { periodStart: dateOnly(new Date(now.getFullYear(), halfStartMonth, 1)), periodEnd: end };
}

async function alertSummary(startAt, endAt) {
  const [levelRows, anomalyRows] = await Promise.all([
    query(
      `SELECT level, COUNT(*) AS total FROM ops_alert
        WHERE deleted = 0 AND first_time >= ? AND first_time <= ?
        GROUP BY level`,
      [startAt, endAt],
    ),
    query(
      `SELECT severity, COUNT(*) AS total FROM ops_anomaly
        WHERE deleted = 0 AND first_time >= ? AND first_time <= ?
        GROUP BY severity`,
      [startAt, endAt],
    ),
  ]);
  return {
    alerts: levelRows.map((row) => ({ level: row.level, total: Number(row.total) })),
    anomalies: anomalyRows.map((row) => ({ severity: row.severity, total: Number(row.total) })),
  };
}

async function latestDrift() {
  const rows = await query(
    `SELECT d.* FROM ops_model_drift d
       JOIN (SELECT model_code, MAX(id) AS id FROM ops_model_drift WHERE deleted = 0 GROUP BY model_code) t
         ON t.id = d.id
      WHERE d.deleted = 0
      ORDER BY d.computed_at DESC LIMIT 50`,
  );
  return rows.map((row) => ({
    id: row.id,
    modelCode: row.model_code,
    modelVersion: row.model_version,
    sceneCode: row.scene_code,
    status: row.status,
    driftScore: row.drift_score === null ? null : Number(row.drift_score),
    triggered: Number(row.triggered) === 1,
    computedAt: row.computed_at,
  }));
}

function buildFindings({ metrics, knowledge, drift, config }) {
  const findings = [];
  const improvements = [];
  const push = (code, message, metric, target) => {
    findings.push({ code, message, metric, target });
    improvements.push({ code, item: message, status: 'open', metric, target });
  };

  if (metrics.l02.rate !== null && metrics.l02.rate < 0.4) {
    push('automation_rate_low', '目标场景自动化处置率低于 40%', metrics.l02.rate, 0.4);
  }
  if (metrics.l01.rate !== null && metrics.l01.rate < 0.9) {
    push('closure_rate_low', '事件闭环率低于 90%', metrics.l01.rate, 0.9);
  }
  if (metrics.l07.rate !== null && metrics.l07.rate > 0) {
    push('false_action', '存在误动作，需要复盘并降级', metrics.l07.rate, 0);
  }
  if (metrics.l03 && (metrics.l03.decisionBreak || 0) > 0.2) {
    push('decision_break_high', '决策断点率高于 20%', metrics.l03.decisionBreak, 0.2);
  }
  if (knowledge.cases.total > 0 && (knowledge.cases.precipitateRate || 0) < 1) {
    push('knowledge_closure_low', '案例知识沉淀率未达 100%', knowledge.cases.precipitateRate, 1);
  }
  const driftCount = drift.filter((item) => item.status === 'drift').length;
  if (driftCount > 0) {
    push('model_drift', `${driftCount} 个模型发生漂移，需要再训练`, driftCount, 0);
  }
  if (metrics.l04.mttrMinutes === null) {
    findings.push({
      code: 'mttr_insufficient',
      message: '窗口内没有已闭环事件，MTTR 无法计算',
      metric: null,
      target: config.adaptive.mttrTargetDrop,
    });
  }
  return { findings, improvements };
}

async function buildReview({ reviewType, periodStart, periodEnd, operator = 'system', persist = true } = {}) {
  if (!REVIEW_TYPES.includes(reviewType)) {
    throw new OpsError('OPS-4001', `reviewType 仅支持 ${REVIEW_TYPES.join('/')}`, 400);
  }
  const config = getOpsConfig();
  const defaults = defaultPeriod(reviewType);
  const start = periodStart || defaults.periodStart;
  const end = periodEnd || defaults.periodEnd;
  const startAt = `${start} 00:00:00`;
  const endAt = `${end} 23:59:59`;

  const [metrics, knowledge, alerts, drift, autonomyOverview] = await Promise.all([
    computeOperationsMetrics({ start: startAt, end: endAt }),
    getKnowledgeClosureReport({ start: startAt, end: endAt }),
    alertSummary(startAt, endAt),
    latestDrift(),
    autonomy.getAutonomyOverview(),
  ]);
  const { findings, improvements } = buildFindings({ metrics, knowledge, drift, config });

  const mttrDrop =
    metrics.l04.mttrMinutes === null ? null : metrics.l04.mttrMinutes;
  const conclusion = [
    `本期事件 ${metrics.l01.total} 条，闭环率 ${metrics.l01.rate === null ? 'N/A' : `${(metrics.l01.rate * 100).toFixed(1)}%`}`,
    `自动闭环率 ${metrics.l02.rate === null ? 'N/A' : `${(metrics.l02.rate * 100).toFixed(1)}%`}`,
    `执行成功率 ${metrics.execution.successRate === null ? 'N/A' : `${(metrics.execution.successRate * 100).toFixed(1)}%`}`,
    `审计完整率 ${metrics.audit.rate === null ? 'N/A' : `${(metrics.audit.rate * 100).toFixed(1)}%`}`,
    `误动作 ${metrics.l07.wrong} 次`,
    `漂移模型 ${drift.filter((item) => item.status === 'drift').length} 个`,
    `待改进项 ${improvements.filter((item) => item.status === 'open').length} 个`,
  ].join('；');

  const payload = {
    reviewType,
    periodStart: start,
    periodEnd: end,
    metrics: {
      operations: metrics,
      knowledge,
      alerts,
      drift,
      autonomy: autonomyOverview.scenes,
      mttrMinutes: mttrDrop,
      mttrTargetDrop: config.adaptive.mttrTargetDrop,
    },
    findings,
    improvements,
    conclusion,
    improvementClosureRate:
      improvements.length === 0
        ? 1
        : Math.round((improvements.filter((item) => item.status === 'closed').length / improvements.length) * 10000) / 10000,
  };

  if (!persist) return payload;

  const reviewNo = `RV-${reviewType.toUpperCase()}-${start.replace(/-/g, '')}`.slice(0, 48);
  const now = formatNow();
  await query(
    `INSERT INTO ops_review_report
       (review_no, review_type, period_start, period_end, status, metrics_json, findings_json,
        improvements_json, conclusion, reviewer, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       metrics_json = VALUES(metrics_json), findings_json = VALUES(findings_json),
       improvements_json = VALUES(improvements_json), conclusion = VALUES(conclusion),
       update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0`,
    [
      reviewNo,
      reviewType,
      start,
      end,
      JSON.stringify(payload.metrics),
      JSON.stringify(findings),
      JSON.stringify(improvements),
      conclusion,
      operator,
      now,
      now,
      operator,
      operator,
    ],
  );
  const rows = await query('SELECT * FROM ops_review_report WHERE review_no = ? AND deleted = 0', [reviewNo]);
  return mapReview(rows[0]);
}

function mapReview(row) {
  if (!row) return null;
  const improvements = parseJson(row.improvements_json) || [];
  return {
    id: row.id,
    reviewNo: row.review_no,
    reviewType: row.review_type,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: row.status,
    metrics: parseJson(row.metrics_json),
    findings: parseJson(row.findings_json) || [],
    improvements,
    improvementClosureRate:
      improvements.length === 0
        ? 1
        : Math.round((improvements.filter((item) => item.status === 'closed').length / improvements.length) * 10000) / 10000,
    conclusion: row.conclusion,
    reviewer: row.reviewer,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

async function listReviews({ reviewType, limit = 50 } = {}) {
  const params = [];
  let clause = 'deleted = 0';
  if (reviewType) {
    clause += ' AND review_type = ?';
    params.push(reviewType);
  }
  const rows = await query(
    `SELECT * FROM ops_review_report WHERE ${clause} ORDER BY period_start DESC, id DESC LIMIT ?`,
    [...params, Math.min(200, Number(limit) || 50)],
  );
  return rows.map(mapReview);
}

async function getReview(id) {
  const rows = await query('SELECT * FROM ops_review_report WHERE id = ? AND deleted = 0', [id]);
  if (!rows[0]) throw new OpsError('OPS-4112', '复盘报告不存在', 404);
  return mapReview(rows[0]);
}

async function publishReview(id, operator = 'system') {
  const rows = await query('SELECT * FROM ops_review_report WHERE id = ? AND deleted = 0', [id]);
  if (!rows[0]) throw new OpsError('OPS-4112', '复盘报告不存在', 404);
  await query(
    "UPDATE ops_review_report SET status = 'published', reviewer = ?, update_time = ?, update_by = ? WHERE id = ?",
    [operator, formatNow(), operator, id],
  );
  return getReview(id);
}

module.exports = {
  REVIEW_TYPES,
  buildReview,
  mapReview,
  listReviews,
  getReview,
  publishReview,
  DAY_MS,
};
