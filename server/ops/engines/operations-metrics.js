/**
 * I3 L-01～L-07 运营指标取数（对应 S-09 §10）。
 *
 * 所有指标来自真实事件/执行/决策记录；窗口内无数据时返回 null，不返回 0 冒充达标。
 */
const { query } = require('../db');
const { formatNow } = require('../common/utils');

function rate(numerator, denominator) {
  const total = Number(denominator || 0);
  if (total <= 0) return null;
  return Math.round((Number(numerator || 0) / total) * 10000) / 10000;
}

function number(value) {
  return value === null || value === undefined ? 0 : Number(value);
}

function parseBoundary(value, fallback) {
  if (!value) return fallback;
  const text = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? `${value} 00:00:00`
    : String(value).replace('T', ' ');
  const date = new Date(text.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? fallback : formatNow(date);
}

function normalizedWindow(start, end) {
  const startAt = parseBoundary(start, formatNow(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)));
  // 默认窗口按秒截断，右端点放宽 1 秒，避免同一秒内产生的记录被 `first_seen < end` 漏掉
  const endAt = parseBoundary(end, formatNow(new Date(Date.now() + 1000)));
  return { start: startAt, end: endAt };
}

async function computeOperationsMetrics({ sceneCode, start, end } = {}) {
  const window = normalizedWindow(start, end);
  const scope = sceneCode ? 'AND e.scene_code = ?' : '';
  const scopeEx = sceneCode ? 'AND scene_code = ?' : '';
  const scopeParams = sceneCode ? [sceneCode] : [];
  const eventWhere = `e.deleted = 0 AND e.first_seen >= ? AND e.first_seen < ? ${scope}`;
  const eventParams = [window.start, window.end, ...scopeParams];

  const [l01Rows, l02Rows, l03Rows, l04Rows, l05Rows, l06Rows, l07Rows, auditRows, executionRows] =
    await Promise.all([
    query(
      `SELECT COUNT(*) AS total, SUM(e.verified_at IS NOT NULL) AS closed
         FROM ops_event e WHERE ${eventWhere}`,
      eventParams,
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(EXISTS(
                SELECT 1 FROM ops_execution ex
                 WHERE ex.event_id = e.id AND ex.deleted = 0 AND ex.mode = 'auto'
                   AND ex.status = 'success' AND ex.verify_status = 'passed'
              )) AS auto_closed
         FROM ops_event e WHERE ${eventWhere}`,
      eventParams,
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(e.topology_path IS NULL OR e.impact_json IS NULL) AS desc_break,
              SUM(NOT EXISTS(
                SELECT 1 FROM ops_decision d WHERE d.event_id = e.id AND d.selected_plan IS NOT NULL
              )) AS decision_break,
              SUM(NOT EXISTS(
                SELECT 1 FROM ops_execution ex
                 WHERE ex.event_id = e.id AND ex.deleted = 0
                   AND ex.status NOT IN ('failed', 'rolled_back')
              )) AS exec_break,
              SUM(e.verified_at IS NULL) AS verify_break
         FROM ops_event e WHERE ${eventWhere}`,
      eventParams,
    ),
    query(
      `SELECT AVG(TIMESTAMPDIFF(SECOND, e.first_seen, e.verified_at)) AS avg_seconds,
              COUNT(*) AS sample
         FROM ops_event e
        WHERE ${eventWhere} AND e.verified_at IS NOT NULL`,
      eventParams,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(d.accepted = 1) AS accepted
         FROM ops_decision d JOIN ops_event e ON e.id = d.event_id
        WHERE e.deleted = 0 AND e.first_seen >= ? AND e.first_seen < ? ${scope}`,
      eventParams,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(e.knowledge_ref IS NOT NULL) AS reused
         FROM ops_event e WHERE ${eventWhere}`,
      eventParams,
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(manual_flag = 'wrong') AS wrong,
              SUM(dry_run = 1) AS dry_run_count
         FROM ops_execution
        WHERE deleted = 0 AND started_at >= ? AND started_at < ? ${scopeEx}`,
      [window.start, window.end, ...scopeParams],
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(EXISTS(SELECT 1 FROM ops_execution_audit a WHERE a.execution_id = x.id AND a.action = 'start')
                  AND EXISTS(SELECT 1 FROM ops_execution_audit a WHERE a.execution_id = x.id AND a.action = 'finish')) AS complete
         FROM ops_execution x
        WHERE x.deleted = 0 AND x.started_at >= ? AND x.started_at < ? ${sceneCode ? 'AND x.scene_code = ?' : ''}`,
      [window.start, window.end, ...scopeParams],
    ),
    query(
      `SELECT COUNT(*) AS total,
              SUM(dry_run = 0) AS real_total,
              SUM(dry_run = 0 AND status = 'success' AND verify_status = 'passed') AS success,
              SUM(rollback_status = 'success') AS rollback_success,
              SUM(rollback_status = 'failed') AS rollback_failed
         FROM ops_execution
        WHERE deleted = 0 AND started_at >= ? AND started_at < ? ${scopeEx}`,
      [window.start, window.end, ...scopeParams],
    ),
  ]);

  const l01Total = number(l01Rows[0]?.total);
  const l01Closed = number(l01Rows[0]?.closed);
  const l02Total = number(l02Rows[0]?.total);
  const l02Auto = number(l02Rows[0]?.auto_closed);
  const l03Total = number(l03Rows[0]?.total);
  const l07Total = number(l07Rows[0]?.total);

  return {
    window,
    sceneCode: sceneCode || null,
    l01: {
      label: 'L-01 事件闭环率',
      total: l01Total,
      closed: l01Closed,
      rate: rate(l01Closed, l01Total),
    },
    l02: {
      label: 'L-02 自动闭环率',
      total: l02Total,
      autoClosed: l02Auto,
      rate: rate(l02Auto, l02Total),
    },
    l03: {
      label: 'L-03 链路断点率',
      total: l03Total,
      descriptionBreak: rate(number(l03Rows[0]?.desc_break), l03Total),
      decisionBreak: rate(number(l03Rows[0]?.decision_break), l03Total),
      executeBreak: rate(number(l03Rows[0]?.exec_break), l03Total),
      verifyBreak: rate(number(l03Rows[0]?.verify_break), l03Total),
    },
    l04: {
      label: 'L-04 平均闭环时长（分钟）',
      sample: number(l04Rows[0]?.sample),
      mttrMinutes:
        l04Rows[0]?.avg_seconds === null || l04Rows[0]?.avg_seconds === undefined
          ? null
          : Math.round((Number(l04Rows[0].avg_seconds) / 60) * 100) / 100,
    },
    l05: {
      label: 'L-05 决策采纳率',
      total: number(l05Rows[0]?.total),
      accepted: number(l05Rows[0]?.accepted),
      rate: rate(number(l05Rows[0]?.accepted), number(l05Rows[0]?.total)),
    },
    l06: {
      label: 'L-06 知识复用率',
      total: number(l06Rows[0]?.total),
      reused: number(l06Rows[0]?.reused),
      rate: rate(number(l06Rows[0]?.reused), number(l06Rows[0]?.total)),
    },
    l07: {
      label: 'L-07 误动作率',
      total: l07Total,
      wrong: number(l07Rows[0]?.wrong),
      dryRun: number(l07Rows[0]?.dry_run_count),
      rate: rate(number(l07Rows[0]?.wrong), l07Total),
    },
    audit: {
      label: '审计完整率',
      total: number(auditRows[0]?.total),
      complete: number(auditRows[0]?.complete),
      rate: rate(number(auditRows[0]?.complete), number(auditRows[0]?.total)),
    },
    execution: {
      label: '执行成功率（非 dry-run）',
      total: number(executionRows[0]?.total),
      realTotal: number(executionRows[0]?.real_total),
      success: number(executionRows[0]?.success),
      successRate: rate(number(executionRows[0]?.success), number(executionRows[0]?.real_total)),
      rollbackSuccessRate: rate(
        number(executionRows[0]?.rollback_success),
        number(executionRows[0]?.rollback_success) + number(executionRows[0]?.rollback_failed),
      ),
    },
    generatedAt: formatNow(),
  };
}

module.exports = { computeOperationsMetrics, rate };
