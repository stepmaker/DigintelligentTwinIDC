/**
 * I3/I4 自治等级认证与强制降级。
 *
 * 认证只依据真实执行统计，且必须存在非 dry-run 的执行样本；
 * 任一硬指标不满足即拒绝，并记录阻断原因。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');

const LEVEL_TARGET = { A3: 0.98, A4: 0.98 };
const DAY_MS = 24 * 60 * 60 * 1000;

function rate(numerator, denominator) {
  const total = Number(denominator || 0);
  if (total <= 0) return null;
  return Math.round((Number(numerator || 0) / total) * 10000) / 10000;
}

function genCertNo() {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  return `AC${suffix}`.slice(0, 48);
}

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** 汇总场景真实执行统计 */
async function computeSceneStats(sceneCode, options = {}) {
  const config = options.config || getOpsConfig();
  const end = options.end || formatNow();
  const start = options.start || formatNow(new Date(Date.now() - 180 * DAY_MS));
  const [eventRows, execRows, rollbackRows, impactRows, auditRows, nightRows, firstRows, eventClosedRows] =
    await Promise.all([
      query(
        `SELECT COUNT(*) AS total FROM ops_execution
          WHERE scene_code = ? AND deleted = 0 AND dry_run = 0 AND started_at >= ? AND started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT COUNT(*) AS total,
                SUM(status = 'success' AND verify_status = 'passed') AS success,
                SUM(status IN ('failed', 'rolled_back', 'aborted')) AS failed,
                SUM(manual_flag = 'wrong') AS wrong,
                SUM(status = 'takeover') AS takeover
           FROM ops_execution
          WHERE scene_code = ? AND deleted = 0 AND dry_run = 0 AND started_at >= ? AND started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT SUM(rollback_status = 'success') AS success,
                SUM(rollback_status = 'failed') AS failed
           FROM ops_execution
          WHERE scene_code = ? AND deleted = 0 AND rollback_status IN ('success', 'failed')
            AND started_at >= ? AND started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT COUNT(*) AS total,
                SUM(EXISTS(
                  SELECT 1 FROM ops_execution_step s
                   WHERE s.execution_id = x.id AND s.action = 'check_preconditions' AND s.status = 'success'
                )) AS passed
           FROM ops_execution x
          WHERE x.scene_code = ? AND x.deleted = 0 AND x.dry_run = 0
            AND x.started_at >= ? AND x.started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT COUNT(*) AS total,
                SUM(EXISTS(SELECT 1 FROM ops_execution_audit a WHERE a.execution_id = x.id AND a.action = 'start')
                    AND EXISTS(SELECT 1 FROM ops_execution_audit a WHERE a.execution_id = x.id AND a.action = 'finish')) AS complete
           FROM ops_execution x
          WHERE x.scene_code = ? AND x.deleted = 0 AND x.started_at >= ? AND x.started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT COUNT(DISTINCT DATE_FORMAT(started_at, '%Y-%m-%d %H')) AS hours
           FROM ops_execution
          WHERE scene_code = ? AND deleted = 0 AND mode = 'auto' AND dry_run = 0
            AND status = 'success' AND verify_status = 'passed'
            AND HOUR(started_at) < 8 AND started_at >= ? AND started_at <= ?`,
        [sceneCode, start, end],
      ),
      query(
        `SELECT MIN(started_at) AS first_run FROM ops_execution
          WHERE scene_code = ? AND deleted = 0 AND dry_run = 0`,
        [sceneCode],
      ),
      query(
        `SELECT COUNT(*) AS total, SUM(verified_at IS NOT NULL) AS closed
           FROM ops_event
          WHERE scene_code = ? AND deleted = 0 AND first_seen >= ? AND first_seen <= ?`,
        [sceneCode, start, end],
      ),
    ]);

  const totalExecutions = Number(execRows[0]?.total || 0);
  const success = Number(execRows[0]?.success || 0);
  const rollbackSuccess = Number(rollbackRows[0]?.success || 0);
  const rollbackFailed = Number(rollbackRows[0]?.failed || 0);
  const rollbackTotal = rollbackSuccess + rollbackFailed;
  const impactTotal = Number(impactRows[0]?.total || 0);
  const impactPassed = Number(impactRows[0]?.passed || 0);
  const auditTotal = Number(auditRows[0]?.total || 0);
  const auditComplete = Number(auditRows[0]?.complete || 0);
  const eventTotal = Number(eventClosedRows[0]?.total || 0);
  const eventClosed = Number(eventClosedRows[0]?.closed || 0);
  const firstRun = firstRows[0]?.first_run;
  const observationDays = firstRun
    ? Math.round(((Date.now() - new Date(String(firstRun).replace(' ', 'T')).getTime()) / DAY_MS) * 10) / 10
    : 0;
  const windowDays = Math.max(
    1,
    Math.round((new Date(String(end).replace(' ', 'T')).getTime() - new Date(String(start).replace(' ', 'T')).getTime()) / DAY_MS),
  );

  return {
    sceneCode,
    window: { start, end, windowDays },
    observationDays: Math.max(0, observationDays),
    executions: totalExecutions,
    success,
    successRate: rate(success, totalExecutions),
    failed: Number(execRows[0]?.failed || 0),
    takeover: Number(execRows[0]?.takeover || 0),
    falseActionCount: Number(execRows[0]?.wrong || 0),
    rollback: {
      success: rollbackSuccess,
      failed: rollbackFailed,
      sample: rollbackTotal,
      successRate: rollbackTotal > 0 ? rate(rollbackSuccess, rollbackTotal) : 1,
    },
    impact: {
      total: impactTotal,
      passed: impactPassed,
      passRate: impactTotal > 0 ? rate(impactPassed, impactTotal) : null,
    },
    audit: {
      total: auditTotal,
      complete: auditComplete,
      completeRate: auditTotal > 0 ? rate(auditComplete, auditTotal) : null,
    },
    nightHours: Math.round((Number(nightRows[0]?.hours || 0) / windowDays) * 100) / 100,
    events: {
      total: eventTotal,
      closed: eventClosed,
      closedRate: rate(eventClosed, eventTotal),
    },
    config: {
      minEvents: config.adaptive.a3MinEvents,
      a3ObservationDays: config.adaptive.a3MinObservationDays,
      a4ObservationDays: config.adaptive.a4MinObservationDays,
      nightHoursTarget: config.adaptive.nightHoursTarget,
    },
  };
}

/** 认证门槛判定（纯函数） */
function evaluateCertification({ level, stats, config, hasA3 = false }) {
  const blockers = [];
  const add = (code, message) => blockers.push({ code, message });
  const threshold = LEVEL_TARGET[level] || 0.98;

  if (level !== 'A3' && level !== 'A4') {
    add('level_invalid', '仅支持 A3/A4 认证');
    return { eligible: false, blockers };
  }
  if (!stats || stats.executions === 0) {
    add('no_execution_sample', '没有非 dry-run 的执行样本');
  } else if (stats.successRate === null || stats.successRate < threshold) {
    add('success_rate_low', `执行成功率 ${stats.successRate ?? 'N/A'} 低于 ${threshold}`);
  }
  if (stats.falseActionCount > 0) add('false_action', `存在 ${stats.falseActionCount} 次误动作`);
  if (stats.rollback.successRate < 1) add('rollback_failed', '存在回退失败记录');
  if (stats.impact.passRate !== null && stats.impact.passRate < 1) {
    add('impact_check_failed', '存在执行前影响面校验未通过');
  }
  if (stats.audit.completeRate !== null && stats.audit.completeRate < 1) {
    add('audit_incomplete', '存在审计不完整的执行');
  }
  if (level === 'A3') {
    if (stats.observationDays < config.adaptive.a3MinObservationDays) {
      add('observation_short', `观察期 ${stats.observationDays} 天，需 ≥ ${config.adaptive.a3MinObservationDays} 天`);
    }
    if (stats.events.total < config.adaptive.a3MinEvents) {
      add('event_sample_short', `事件样本 ${stats.events.total}，需 ≥ ${config.adaptive.a3MinEvents}`);
    }
  } else {
    if (!hasA3) add('a3_required', 'A4 认证前必须已获得 A3');
    if (stats.observationDays < config.adaptive.a4MinObservationDays) {
      add('observation_short', `观察期 ${stats.observationDays} 天，需 ≥ ${config.adaptive.a4MinObservationDays} 天`);
    }
    if (stats.nightHours < config.adaptive.nightHoursTarget) {
      add('night_hours_short', `夜间无人值守 ${stats.nightHours} h/天，需 ≥ ${config.adaptive.nightHoursTarget} h/天`);
    }
  }
  return { eligible: blockers.length === 0, blockers };
}

async function hasApprovedCert(sceneCode, level) {
  const rows = await query(
    `SELECT id FROM ops_autonomy_cert
      WHERE scene_code = ? AND level = ? AND status = 'approved' AND deleted = 0
      ORDER BY id DESC LIMIT 1`,
    [sceneCode, level],
  );
  return Boolean(rows[0]);
}

async function certifyScene({ sceneCode, level = 'A3', reviewer, operator = 'system', start, end }) {
  const config = getOpsConfig();
  const stats = await computeSceneStats(sceneCode, { config, start, end });
  const a3 = level === 'A4' ? await hasApprovedCert(sceneCode, 'A3') : false;
  const evaluation = evaluateCertification({ level, stats, config, hasA3: a3 });
  const now = formatNow();
  const certNo = genCertNo();
  const status = evaluation.eligible ? 'approved' : 'rejected';
  const validTo = evaluation.eligible ? formatNow(new Date(Date.now() + 90 * DAY_MS)) : null;
  const result = await query(
    `INSERT INTO ops_autonomy_cert
       (cert_no, scene_code, level, status, observation_start, observation_end, observation_days,
        event_count, success_rate, rollback_success_rate, impact_pass_rate, false_action_count,
        audit_complete_rate, night_hours, evidence_json, reviewer, reviewed_at, revoke_reason,
        valid_from, valid_to, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0)`,
    [
      certNo,
      sceneCode,
      level,
      status,
      stats.window.start,
      stats.window.end,
      Math.round(stats.observationDays),
      stats.events.total,
      stats.successRate === null ? 0 : stats.successRate,
      stats.rollback.successRate,
      stats.impact.passRate === null ? 0 : stats.impact.passRate,
      stats.falseActionCount,
      stats.audit.completeRate === null ? 0 : stats.audit.completeRate,
      stats.nightHours,
      JSON.stringify({ stats, blockers: evaluation.blockers }),
      reviewer || operator,
      now,
      evaluation.eligible ? now : null,
      validTo,
      now,
      now,
      operator,
      operator,
    ],
  );
  if (evaluation.eligible) {
    await query(
      "UPDATE ops_scene SET current_autonomy = ?, update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0",
      [level, now, operator, sceneCode],
    );
  }
  return {
    certId: result.insertId,
    certNo,
    sceneCode,
    level,
    status,
    eligible: evaluation.eligible,
    blockers: evaluation.blockers,
    stats,
  };
}

async function revokeCertification(certId, reason, operator = 'system') {
  const rows = await query('SELECT * FROM ops_autonomy_cert WHERE id = ? AND deleted = 0', [certId]);
  const cert = rows[0];
  if (!cert) throw new OpsError('OPS-4111', '认证记录不存在', 404);
  if (cert.status !== 'approved') throw new OpsError('OPS-4098', '仅已通过的认证可撤销', 409);
  const now = formatNow();
  await query(
    `UPDATE ops_autonomy_cert
        SET status = 'revoked', revoke_reason = ?, valid_to = ?, update_time = ?, update_by = ?
      WHERE id = ?`,
    [String(reason || '强制降级').slice(0, 500), now, now, operator, certId],
  );
  await query(
    "UPDATE ops_scene SET current_autonomy = 'A1', update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0",
    [now, operator, cert.scene_code],
  );
  await query(
    "UPDATE ops_gray_rule SET status = 'paused', update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0",
    [now, operator, cert.scene_code],
  );
  return { id: certId, sceneCode: cert.scene_code, previousLevel: cert.level, currentLevel: 'A1' };
}

/** 误动作/回退失败触发强制降级 */
async function downgradeScene(sceneCode, reason, operator = 'system') {
  const rows = await query(
    `SELECT id, level FROM ops_autonomy_cert
      WHERE scene_code = ? AND status = 'approved' AND deleted = 0`,
    [sceneCode],
  );
  const now = formatNow();
  let revoked = 0;
  for (const row of rows) {
    await query(
      `UPDATE ops_autonomy_cert
          SET status = 'revoked', revoke_reason = ?, valid_to = ?, update_time = ?, update_by = ?
        WHERE id = ?`,
      [String(reason || '强制降级').slice(0, 500), now, now, operator, row.id],
    );
    revoked += 1;
  }
  await query(
    "UPDATE ops_scene SET current_autonomy = 'A1', update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0",
    [now, operator, sceneCode],
  );
  await query(
    "UPDATE ops_gray_rule SET status = 'paused', update_time = ?, update_by = ? WHERE scene_code = ? AND deleted = 0",
    [now, operator, sceneCode],
  );
  return { sceneCode, revoked, currentLevel: 'A1' };
}

function mapCert(row) {
  return {
    id: row.id,
    certNo: row.cert_no,
    sceneCode: row.scene_code,
    level: row.level,
    status: row.status,
    observationStart: row.observation_start,
    observationEnd: row.observation_end,
    observationDays: Number(row.observation_days),
    eventCount: Number(row.event_count),
    successRate: Number(row.success_rate),
    rollbackSuccessRate: Number(row.rollback_success_rate),
    impactPassRate: Number(row.impact_pass_rate),
    falseActionCount: Number(row.false_action_count),
    auditCompleteRate: Number(row.audit_complete_rate),
    nightHours: Number(row.night_hours),
    evidence: parseJson(row.evidence_json),
    reviewer: row.reviewer,
    reviewedAt: row.reviewed_at,
    revokeReason: row.revoke_reason,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    createTime: row.create_time,
  };
}

async function listCerts({ sceneCode, limit = 100 } = {}) {
  const params = [];
  let clause = 'deleted = 0';
  if (sceneCode) {
    clause += ' AND scene_code = ?';
    params.push(sceneCode);
  }
  const rows = await query(
    `SELECT * FROM ops_autonomy_cert WHERE ${clause} ORDER BY id DESC LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map(mapCert);
}

async function getAutonomyOverview() {
  const [scenes, certs] = await Promise.all([
    query(
      `SELECT scene_code, scene_name, current_autonomy, target_autonomy, status
         FROM ops_scene WHERE deleted = 0 ORDER BY scene_code`,
    ),
    query(
      `SELECT * FROM ops_autonomy_cert WHERE deleted = 0 ORDER BY id DESC LIMIT 50`,
    ),
  ]);
  return {
    scenes: scenes.map((row) => ({
      sceneCode: row.scene_code,
      sceneName: row.scene_name,
      currentAutonomy: row.current_autonomy,
      targetAutonomy: row.target_autonomy,
      status: row.status,
    })),
    certs: certs.map(mapCert),
    generatedAt: formatNow(),
  };
}

module.exports = {
  computeSceneStats,
  evaluateCertification,
  certifyScene,
  revokeCertification,
  downgradeScene,
  listCerts,
  getAutonomyOverview,
  mapCert,
};
