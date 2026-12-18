/**
 * §10.6 效果指标取数：把真实表数据聚合为 I0 计算器所需的输入。
 *
 * 纪律：
 *   - 每个指标只在窗口内存在有效样本时返回 input；无样本返回 null 并给出原因，
 *     不返回 0 冒充达标；
 *   - 计算口径统一交给 i0.computeEffectMetric 白名单计算器，避免两处漂移；
 *   - 跨库只读治理库 dg_service_metric / dg_quality_result。
 */
const { query, getGovernanceSchema } = require('../db');

const NIGHT_NOTE = '需生产连续运行与夜班工单标注，测试库不取数';

function num(value) {
  return value === null || value === undefined ? 0 : Number(value);
}

function governanceSchema() {
  return String(getGovernanceSchema() || 'itop_dg').replace(/[^A-Za-z0-9_]/g, '');
}

function sceneClause(sceneCode, column = 'scene_code') {
  return sceneCode ? `AND ${column} = ?` : '';
}

function sceneParams(sceneCode) {
  return sceneCode ? [sceneCode] : [];
}

function parseRuleResults(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function collectAutoRate(ctx) {
  const { start, end, sceneCode } = ctx;
  const [row] = await query(
    `SELECT
       (SELECT COUNT(*) FROM ops_alert a
         WHERE a.deleted = 0 AND a.first_time >= ? AND a.first_time < ?
           AND a.status IN (2, 3)) AS eligible,
       (SELECT COUNT(*) FROM ops_event e
         WHERE e.deleted = 0 AND e.first_seen >= ? AND e.first_seen < ?
           ${sceneClause(sceneCode, 'e.scene_code')}
           AND EXISTS (
             SELECT 1 FROM ops_execution x
              WHERE x.event_id = e.id AND x.deleted = 0 AND x.mode = 'auto'
                AND x.status = 'success' AND x.verify_status = 'passed')) AS auto_closed`,
    [start, end, start, end, ...sceneParams(sceneCode)],
  );
  const eligible = num(row?.eligible);
  if (eligible === 0) {
    return { input: null, note: '窗口内无可处置告警，自动处置率分母为 0' };
  }
  return { input: { autoCompleted: num(row?.auto_closed), eligibleAlerts: eligible } };
}

async function collectMttr(ctx) {
  const { start, end, sceneCode } = ctx;
  const [row] = await query(
    `SELECT COUNT(*) AS recovered,
            SUM(TIMESTAMPDIFF(SECOND, e.first_seen, e.verified_at)) AS seconds
       FROM ops_event e
      WHERE e.deleted = 0 AND e.first_seen >= ? AND e.first_seen < ?
        AND e.verified_at IS NOT NULL ${sceneClause(sceneCode, 'e.scene_code')}`,
    [start, end, ...sceneParams(sceneCode)],
  );
  const recovered = num(row?.recovered);
  if (recovered === 0) {
    return { input: null, note: '窗口内无已验证闭环事件，MTTR 无样本' };
  }
  return {
    input: { totalRecoverySeconds: num(row?.seconds), recoveredCount: recovered },
  };
}

async function collectAlertReduction(ctx) {
  if (!ctx.baseline) {
    return { input: null, note: '缺少基线期，无法计算告警量降幅' };
  }
  const [[base], [current]] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total FROM ops_alert
        WHERE deleted = 0 AND first_time >= ? AND first_time < ?`,
      [ctx.baseline.start, ctx.baseline.end],
    ),
    query(
      `SELECT COUNT(*) AS total FROM ops_alert
        WHERE deleted = 0 AND first_time >= ? AND first_time < ?`,
      [ctx.start, ctx.end],
    ),
  ]);
  const baselineAlertCount = num(base?.total);
  if (baselineAlertCount === 0) {
    return { input: null, note: '基线期告警量为 0，无法计算降幅' };
  }
  return {
    input: {
      baselineAlertCount,
      currentAlertCount: num(current?.total),
    },
  };
}

async function collectExecutionReliability(ctx) {
  const { start, end, sceneCode } = ctx;
  const [row] = await query(
    `SELECT COUNT(*) AS total,
            SUM(status = 'success' AND verify_status = 'passed') AS success,
            SUM(rollback_status = 'success') AS rollback_success,
            SUM(rollback_status = 'failed') AS rollback_failed
       FROM ops_execution
      WHERE deleted = 0 AND dry_run = 0 AND started_at >= ? AND started_at < ?
        ${sceneClause(sceneCode)}`,
    [start, end, ...sceneParams(sceneCode)],
  );
  const total = num(row?.total);
  if (total === 0) {
    return { input: null, note: '窗口内无真实执行样本，执行可靠性不判定' };
  }
  const rollbackSucceeded = num(row?.rollback_success);
  const rollbackTotal = rollbackSucceeded + num(row?.rollback_failed);
  return {
    input: {
      successExecutions: num(row?.success),
      totalExecutions: total,
      rollbackSucceeded,
      rollbackTotal,
    },
  };
}

async function collectServiceAvailability(ctx) {
  const schema = governanceSchema();
  const [row] = await query(
    `SELECT SUM(call_count) AS calls,
            SUM(success_count) AS success,
            MAX(p95_latency_ms) AS p95
       FROM \`${schema}\`.dg_service_metric
      WHERE stat_date >= DATE(?) AND stat_date < DATE(?)`,
    [ctx.start, ctx.end],
  );
  const totalCalls = num(row?.calls);
  if (totalCalls === 0) {
    return { input: null, note: '窗口内无服务调用度量，可用性不判定' };
  }
  if (row?.p95 === null || row?.p95 === undefined) {
    return { input: null, note: '缺少 P95 时延度量，可用性不判定' };
  }
  return {
    input: {
      successfulCalls: num(row?.success),
      totalCalls,
      p95LatencyMs: num(row?.p95),
    },
  };
}

async function collectQualityCompliance(ctx) {
  const schema = governanceSchema();
  const rows = await query(
    `SELECT r.job_id, r.rule_results_json
       FROM \`${schema}\`.dg_quality_result r
       JOIN (
         SELECT job_id, MAX(id) AS max_id
           FROM \`${schema}\`.dg_quality_result
          WHERE start_time >= ? AND start_time < ?
          GROUP BY job_id
       ) x ON x.max_id = r.id`,
    [ctx.start, ctx.end],
  );
  let totalRules = 0;
  let passedRules = 0;
  for (const row of rows) {
    for (const item of parseRuleResults(row.rule_results_json)) {
      totalRules += 1;
      if (num(item?.score) >= 95) passedRules += 1;
    }
  }
  if (totalRules === 0) {
    return { input: null, note: '窗口内无质量规则结果，六性达标率不判定' };
  }
  return {
    input: { passedQualityRules: passedRules, totalQualityRules: totalRules },
    note: `规则 ${passedRules}/${totalRules} 达标（得分 ≥95）`,
  };
}

async function collectCabinetsPerOperator(ctx) {
  const operator = Number(ctx.operatorCount || process.env.OPS_OPERATOR_COUNT);
  if (!Number.isFinite(operator) || operator <= 0) {
    return { input: null, note: '缺少运维人数（OPS_OPERATOR_COUNT），人均机柜数不判定' };
  }
  const [row] = await query(
    `SELECT COUNT(DISTINCT cabinet_code) AS cabinets
       FROM ops_asset_ref
      WHERE deleted = 0 AND cabinet_code IS NOT NULL AND cabinet_code <> ''`,
  );
  const cabinetCount = num(row?.cabinets);
  if (cabinetCount === 0) {
    return { input: null, note: '无在管机柜样本，人均机柜数不判定' };
  }
  return { input: { cabinetCount, operatorCount: operator } };
}

/**
 * 指标取数；返回 { input, note }。input 为 null 表示窗口内无有效样本。
 * @param {string} calcCode 指标白名单计算器编码
 * @param {{start:string,end:string,sceneCode?:string,baseline?:{start:string,end:string},operatorCount?:number|string}} ctx
 */
async function collectEffectInput(calcCode, ctx = {}) {
  switch (calcCode) {
    case 'auto_rate':
      return collectAutoRate(ctx);
    case 'mttr':
      return collectMttr(ctx);
    case 'alert_reduction':
      return collectAlertReduction(ctx);
    case 'execution_reliability':
      return collectExecutionReliability(ctx);
    case 'service_availability':
      return collectServiceAvailability(ctx);
    case 'quality_compliance':
      return collectQualityCompliance(ctx);
    case 'cabinets_per_operator':
      return collectCabinetsPerOperator(ctx);
    case 'alert_accuracy':
      return { input: null, note: '缺少告警复盘有效性标注（ops_feature alert_validity_label）' };
    case 'top3_hit_rate':
      return { input: null, note: '缺少人工复核的根因标注，Top3 命中率不判定' };
    case 'prediction_validity':
      return { input: null, note: '缺少预测到期回验数据，预测有效性不判定' };
    case 'change_failure_rate':
      return { input: null, note: '依赖 iTop 变更单失败记录，当前无同步样本' };
    case 'unattended_hours':
      return { input: null, note: NIGHT_NOTE };
    default:
      return { input: null, note: `未知指标计算器: ${calcCode}` };
  }
}

/** 指标目标口径（与 §10.6 目标列一致） */
const TARGET_RULES = Object.freeze({
  'M-01': { kind: 'min', threshold: 40 },
  'M-02': { kind: 'drop', ratio: 30 },
  'M-03': { kind: 'min', threshold: 85 },
  'M-04': { kind: 'min', threshold: 40 },
  'M-05': { kind: 'min', threshold: 80 },
  'M-06': { kind: 'min', threshold: 80 },
  'M-07': { kind: 'lift', ratio: 50 },
  'M-08': { kind: 'min', threshold: 8 },
  'M-09': { kind: 'execution' },
  'M-10': { kind: 'max', threshold: 5 },
  'M-11': { kind: 'min', threshold: 99.9 },
  'M-12': { kind: 'min', threshold: 95 },
});

/**
 * 达标判定：value 为 null 时返回 pass=null（不判定，不冒充达标）。
 * drop/lift 需要基线值；execution 同时要求回退成功率 100%。
 */
function evaluateTarget(metricCode, value, detail = {}, baselineValue = null) {
  const rule = TARGET_RULES[metricCode];
  if (!rule || value === null || value === undefined) return { pass: null };
  const current = Number(value);
  switch (rule.kind) {
    case 'min':
      return { pass: current >= rule.threshold };
    case 'max':
      return { pass: current <= rule.threshold };
    case 'drop': {
      if (baselineValue === null || baselineValue === undefined || Number(baselineValue) <= 0) {
        return { pass: null };
      }
      const drop = ((Number(baselineValue) - current) / Number(baselineValue)) * 100;
      return { pass: drop >= rule.ratio };
    }
    case 'lift': {
      if (baselineValue === null || baselineValue === undefined || Number(baselineValue) <= 0) {
        return { pass: null };
      }
      const lift = ((current - Number(baselineValue)) / Number(baselineValue)) * 100;
      return { pass: lift >= rule.ratio };
    }
    case 'execution': {
      const rollbackRate = detail.rollbackRate;
      const rollbackOk = rollbackRate === null || rollbackRate === undefined
        ? true
        : Number(rollbackRate) >= 100;
      return { pass: current >= 98 && rollbackOk };
    }
    default:
      return { pass: null };
  }
}

module.exports = {
  collectEffectInput,
  evaluateTarget,
  TARGET_RULES,
};
