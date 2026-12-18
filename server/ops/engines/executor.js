/**
 * I3 受控执行器：Runbook 计划执行、状态机、幂等、超时、回退、接管与审计。
 *
 * 设计要点：
 *   - 默认 dry-run；真实执行由 executor-policy 与动作白名单双重约束；
 *   - 一个事件同一时刻只允许一个执行实例（DB 生成列唯一键兜底）；
 *   - 每步写审计，回退/接管单独审计，保证「谁/何时/输入/动作/结果/回退」完整；
 *   - runPlan 不直接访问数据库，便于单元测试注入 handler 与 persist。
 */
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const runbookDsl = require('./runbook');
const { handlers: defaultHandlers } = require('./executor-actions');
const { requiredActionFor, resolvePolicy } = require('./executor-policy');
const { buildEventFacts } = require('./facts');
const { transitionEvent } = require('./events');

const MAX_STEP_TIMEOUT_MS = 30 * 60 * 1000;
const DEDUP_WINDOW_MS = 10 * 60 * 1000;
const activeRuns = new Map();

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function genNo(prefix) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  return `${prefix}${suffix}`.slice(0, 48);
}

function withTimeout(fn, timeoutMs, context) {
  if (typeof fn !== 'function') {
    return Promise.reject(new OpsError('OPS-4001', `动作未实现: ${context?.step?.action}`, 400));
  }
  const ms = Math.min(MAX_STEP_TIMEOUT_MS, Math.max(1, Number(timeoutMs) || 60000));
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new OpsError('OPS-5090', `步骤 ${context?.step?.id} 超时（${ms}ms）`, 408);
      error.code = 'STEP_TIMEOUT';
      reject(error);
    }, ms);
    Promise.resolve()
      .then(() => fn(context))
      .then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
  });
}

/**
 * 执行计划（纯逻辑 + 注入的持久化回调）。
 * @param {object} params
 * @param {Array} params.plan 步骤计划
 * @param {object} params.event 事件快照
 * @param {boolean} params.dryRun 是否 dry-run
 * @param {object} params.persist { stepStart, stepDone, rollbackStart }
 * @param {Function} [params.shouldStop] 每步前检查是否人工接管
 * @param {object} params.handlers 动作处理器（可覆盖）
 */
async function runPlan({ plan, event, dryRun = true, persist = {}, shouldStop, handlers, config, policy, operator }) {
  const handlerMap = { ...defaultHandlers, ...(handlers || {}) };
  const rollbackSteps = plan.filter((step) => step.action === 'escalate_and_isolate' || step.id === 'rollback');
  const mainSteps = plan.filter((step) => !rollbackSteps.includes(step));
  const results = [];
  let failure = null;
  let rollback = false;
  let takeover = false;
  let aborted = false;

  for (const step of mainSteps) {
    if (shouldStop && (await shouldStop())) {
      takeover = true;
      break;
    }
    if (persist.stepStart) await persist.stepStart(step);
    try {
      const output = await withTimeout(handlerMap[step.action], step.timeout * 1000, {
        event,
        step,
        dryRun,
        config,
        policy,
        operator,
      });
      if (output && output.passed === false) {
        throw new OpsError('OPS-5091', `步骤 ${step.id} 验证未通过`, 409, output);
      }
      results.push({ step, status: 'success', output });
      if (persist.stepDone) await persist.stepDone(step, { status: 'success', output });
    } catch (error) {
      const status = error.code === 'STEP_TIMEOUT' ? 'timeout' : 'failed';
      results.push({ step, status, error: error.message, details: error.details || null });
      if (persist.stepDone) {
        await persist.stepDone(step, { status: 'failed', error: error.message, details: error.details || null });
      }
      failure = { step, error };
      if (step.onFail === 'continue') {
        failure = null;
        continue;
      }
      if (step.onFail === 'abort') {
        aborted = true;
        break;
      }
      if (step.onFail === 'takeover') {
        takeover = true;
        break;
      }
      rollback = true;
      break;
    }
  }

  let rollbackStatus = 'none';
  let rollbackOutput = null;
  if (rollback && rollbackSteps.length > 0) {
    if (persist.rollbackStart) await persist.rollbackStart();
    for (const step of rollbackSteps) {
      if (persist.stepStart) await persist.stepStart(step);
      try {
        const output = await withTimeout(handlerMap[step.action], step.timeout * 1000, {
          event,
          step,
          dryRun,
          config,
          policy,
          operator,
          rollback: true,
        });
        if (persist.stepDone) await persist.stepDone(step, { status: 'success', output });
        rollbackOutput = output;
        rollbackStatus = 'success';
      } catch (error) {
        if (persist.stepDone) await persist.stepDone(step, { status: 'failed', error: error.message });
        rollbackStatus = 'failed';
        break;
      }
    }
  }

  const verifyResult = results.find((item) => item.step.action === 'verify_health');
  let verifyStatus = 'skipped';
  if (!aborted && !takeover && !rollback) {
    if (failure) verifyStatus = 'failed';
    else if (dryRun) verifyStatus = 'dry_run';
    else if (verifyResult?.status === 'success') verifyStatus = 'passed';
    else verifyStatus = 'pending';
  } else if (failure?.step?.action === 'verify_health') {
    verifyStatus = 'failed';
  }

  let status = 'success';
  if (takeover) status = 'takeover';
  else if (aborted) status = 'failed';
  else if (rollback) status = rollbackStatus === 'success' ? 'rolled_back' : 'failed';
  else if (failure) status = 'failed';
  else if (dryRun) status = 'success';

  return {
    status,
    verifyStatus,
    rollbackStatus,
    results,
    failure: failure ? { stepId: failure.step.id, action: failure.step.action, error: failure.error.message } : null,
    rollbackOutput,
    takeover,
    aborted,
  };
}

/* ------------------------------ DB 查询 ------------------------------ */

async function loadRunbook(planCode, version) {
  const params = [planCode];
  let clause = 'runbook_code = ? AND deleted = 0';
  if (version) {
    clause += ' AND version = ?';
    params.push(Number(version));
  }
  const rows = await query(
    `SELECT * FROM ops_runbook WHERE ${clause} ORDER BY version DESC LIMIT 1`,
    params,
  );
  if (!rows[0]) return null;
  const row = rows[0];
  let steps = parseJson(row.steps);
  if (!Array.isArray(steps) || steps.length === 0) {
    const stepRows = await query(
      'SELECT step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency FROM ops_runbook_step WHERE runbook_id = ? ORDER BY step_order',
      [row.id],
    );
    steps = stepRows.map((step) => ({
      id: step.step_id,
      name: step.step_name,
      action: step.action,
      params: parseJson(step.params_json) || {},
      timeout: Number(step.timeout_sec),
      on_fail: step.on_fail,
      idempotency: step.idempotency,
    }));
  }
  return {
    id: row.id,
    code: row.runbook_code,
    name: row.runbook_name,
    version: Number(row.version),
    sceneCode: row.scene_code,
    riskLevel: row.risk_level,
    modes: parseJson(row.modes) || [],
    preconditions: parseJson(row.preconditions) || [],
    steps,
    status: row.status,
  };
}

async function selectRunbook({ planCode, sceneCode }) {
  if (planCode) {
    const runbook = await loadRunbook(planCode);
    if (!runbook) throw new OpsError('OPS-4106', `Runbook 不存在: ${planCode}`, 404);
    return runbook;
  }
  const rows = await query(
    `SELECT runbook_code FROM ops_runbook
      WHERE scene_code = ? AND status = 'enabled' AND deleted = 0
      ORDER BY version DESC LIMIT 1`,
    [sceneCode],
  );
  if (!rows[0]) throw new OpsError('OPS-4106', `场景 ${sceneCode} 没有可用的 Runbook`, 404);
  return loadRunbook(rows[0].runbook_code);
}

async function loadEvent(eventId) {
  const rows = await query(
    `SELECT e.*, f.datacenter_code, f.cabinet_code, f.asset_type
       FROM ops_event e
       LEFT JOIN ops_asset_ref f ON f.asset_id = e.asset_id AND f.deleted = 0
      WHERE e.id = ? AND e.deleted = 0`,
    [eventId],
  );
  if (!rows[0]) throw new OpsError('OPS-4107', '事件不存在', 404);
  const row = rows[0];
  const evidence = await query(
    'SELECT evidence_type, ref_id, summary, payload FROM ops_event_evidence WHERE event_id = ? ORDER BY id',
    [eventId],
  );
  return {
    id: row.id,
    eventNo: row.event_no,
    sceneCode: row.scene_code,
    alertId: row.alert_id,
    assetId: row.asset_id,
    assetName: row.asset_name,
    eventType: row.event_type,
    symptom: row.symptom,
    severity: Number(row.severity),
    status: row.status,
    confidence: Number(row.confidence),
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    verifiedAt: row.verified_at,
    topologyPath: parseJson(row.topology_path) || [],
    impact: parseJson(row.impact_json) || {},
    datacenterCode: row.datacenter_code,
    cabinetCode: row.cabinet_code,
    evidence: evidence.map((item) => ({
      type: item.evidence_type,
      ref: item.ref_id,
      summary: item.summary,
      payload: parseJson(item.payload),
    })),
  };
}

async function latestDecision(eventId) {
  const rows = await query(
    `SELECT * FROM ops_decision WHERE event_id = ? ORDER BY id DESC LIMIT 1`,
    [eventId],
  );
  if (!rows[0]) return null;
  const row = rows[0];
  return {
    id: row.id,
    eventId: row.event_id,
    planCode: row.plan_code,
    selectedPlan: row.selected_plan,
    rootCause: row.root_cause,
    rootCauseLabel: row.root_cause_label,
    riskLevel: row.risk_level,
    confidence: Number(row.confidence),
    score: Number(row.score),
    a3Eligible: Number(row.a3_eligible) === 1,
    blockers: parseJson(row.block_reasons) || [],
    candidates: parseJson(row.candidates) || [],
    accepted: Number(row.accepted) === 1,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

async function findGrayRule(sceneCode, datacenterCode) {
  const rows = await query(
    `SELECT * FROM ops_gray_rule
      WHERE scene_code = ? AND deleted = 0 AND status = 'enabled'
        AND datacenter_code IN ('*', ?)
      ORDER BY (datacenter_code = ?) DESC LIMIT 1`,
    [sceneCode, datacenterCode || '', datacenterCode || ''],
  );
  if (!rows[0]) return null;
  const row = rows[0];
  return {
    id: row.id,
    sceneCode: row.scene_code,
    datacenterCode: row.datacenter_code,
    mode: row.mode,
    ratio: Number(row.ratio),
    status: row.status,
  };
}

async function writeAudit(executionId, action, operator, operatorType, detail) {
  await query(
    `INSERT INTO ops_execution_audit (execution_id, action, operator, operator_type, detail_json, create_time)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [executionId, action, operator || 'system', operatorType || 'system', detail === undefined ? null : JSON.stringify(detail), formatNow()],
  );
}

function shouldStopFor(executionId) {
  return async () => {
    const entry = activeRuns.get(executionId);
    if (entry?.stopped) return true;
    const rows = await query('SELECT status FROM ops_execution WHERE id = ?', [executionId]);
    return ['takeover', 'aborted'].includes(rows[0]?.status);
  };
}

/* ------------------------------ 执行编排 ------------------------------ */

/**
 * 创建并同步执行一次 Runbook。
 * mode=suggest 只返回决策，不创建执行单。
 */
async function startExecution({
  eventId,
  planCode,
  mode = 'confirm',
  approvedBy,
  operatorType = 'human',
  operator,
  idempotencyKey,
}) {
  const config = getOpsConfig();
  if (!runbookDsl.MODES.includes(mode)) throw new OpsError('OPS-4001', `mode 非法: ${mode}`, 400);
  const event = await loadEvent(eventId);

  const runbook = await selectRunbook({ planCode, sceneCode: event.sceneCode });
  if (runbook.sceneCode !== event.sceneCode) {
    throw new OpsError('OPS-4001', `Runbook ${runbook.code} 与事件场景 ${event.sceneCode} 不匹配`, 400);
  }
  if (runbook.modes.length > 0 && !runbook.modes.includes(mode)) {
    throw new OpsError('OPS-4001', `Runbook ${runbook.code} 不支持模式 ${mode}`, 400);
  }

  if (idempotencyKey) {
    const existing = await query(
      "SELECT id, status FROM ops_execution WHERE idempotency_key = ? AND deleted = 0 LIMIT 1",
      [idempotencyKey],
    );
    if (existing[0]) {
      return { duplicated: true, executionId: Number(existing[0].id), status: existing[0].status };
    }
  }

  if (mode === 'auto' && !idempotencyKey) {
    throw new OpsError('OPS-4001', 'mode=auto 必须携带 Idempotency-Key', 400);
  }

  // 同事件同 Runbook 的近期有效执行直接复用（幂等），即使事件已闭环
  const recent = await query(
    `SELECT id, status FROM ops_execution
      WHERE event_id = ? AND runbook_code = ? AND deleted = 0
        AND status IN ('pending', 'running', 'success')
        AND create_time >= ?
      ORDER BY id DESC LIMIT 1`,
    [event.id, runbook.code, formatNow(new Date(Date.now() - DEDUP_WINDOW_MS))],
  );
  if (recent[0]) {
    return { duplicated: true, executionId: Number(recent[0].id), status: recent[0].status };
  }

  if (event.status === 'closed') throw new OpsError('OPS-4095', '事件已闭环，不能重复执行', 409);

  const decision = await latestDecision(event.id);
  const facts = await buildEventFacts(event, { config, action: requiredActionFor(event.sceneCode, event) });

  if (mode === 'suggest') {
    return {
      duplicated: false,
      executionId: null,
      status: 'suggested',
      decision: decision || null,
      blockers: decision?.blockers || [],
    };
  }

  if (mode === 'auto') {
    if (!decision || !decision.a3Eligible) {
      throw new OpsError('OPS-4093', 'A3 准入未通过，禁止自动执行', 409, {
        blockers: decision?.blockers || [{ code: 'decision_missing', message: '缺少可用的 A3 决策' }],
      });
    }
    const gray = await findGrayRule(event.sceneCode, facts.asset?.datacenterCode);
    if (!gray || gray.mode !== 'auto' || !require('./decision').grayAllows(gray, event.id)) {
      throw new OpsError('OPS-4094', '灰度规则不允许自动执行', 409, {
        gray: gray || null,
      });
    }
  } else if (!approvedBy) {
    throw new OpsError('OPS-4001', 'confirm/auto 模式必须提供 approvedBy', 400);
  }

  const action = requiredActionFor(event.sceneCode, event);
  const policy = resolvePolicy({ action, config });
  const dryRun = policy.dryRun;
  const planContext = { eventNo: event.eventNo, eventId: event.id, assetId: event.assetId, sceneCode: event.sceneCode };
  const plan = runbookDsl.buildPlan(runbook, planContext);
  if (plan.length === 0) throw new OpsError('OPS-4106', `Runbook ${runbook.code} 没有可执行步骤`, 400);

  const now = formatNow();
  let executionId;
  try {
    const result = await query(
      `INSERT INTO ops_execution
         (execution_no, event_id, scene_code, asset_id, runbook_code, runbook_version, mode, status,
          verify_status, operator_type, operator_name, idempotency_key, dry_run, risk_level,
          rollback_status, approved_by, approved_at, manual_flag, input_json, started_at,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?, ?, ?, ?, ?, 'none', ?, ?, 'none', ?, ?, ?, ?, ?, ?, 0)`,
      [
        genNo('EX'),
        event.id,
        event.sceneCode,
        event.assetId,
        runbook.code,
        runbook.version,
        mode,
        operatorType,
        operator || approvedBy || 'system',
        idempotencyKey || null,
        dryRun ? 1 : 0,
        decision?.riskLevel || runbook.riskLevel,
        approvedBy || null,
        approvedBy ? now : null,
        JSON.stringify({
          planCode: runbook.code,
          mode,
          approvedBy: approvedBy || null,
          policy,
          facts: {
            assetManaged: facts.assetManaged,
            serviceMapComplete: facts.serviceMapComplete,
            replicasHealthy: facts.replicasHealthy,
            changeWindowActive: facts.changeWindowActive,
            autoFail7d: facts.autoFail7d,
          },
          event: { eventNo: event.eventNo, eventType: event.eventType, symptom: event.symptom },
        }),
        now,
        now,
        now,
        operator || approvedBy || 'system',
        operator || approvedBy || 'system',
      ],
    );
    executionId = result.insertId;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new OpsError('OPS-4090', 'execution in progress', 409);
    }
    throw error;
  }

  for (const step of plan) {
    await query(
      `INSERT INTO ops_execution_step
         (execution_id, step_order, step_id, step_name, action, status, timeout_sec,
          create_time, update_time)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
       ON DUPLICATE KEY UPDATE step_name = VALUES(step_name), action = VALUES(action),
         timeout_sec = VALUES(timeout_sec), update_time = VALUES(update_time)`,
      [executionId, step.order, step.id, step.name, step.action, step.timeout, now, now],
    );
  }

  await query(
    "UPDATE ops_execution SET status = 'running', update_time = ? WHERE id = ?",
    [formatNow(), executionId],
  );
  await writeAudit(executionId, 'start', operator || approvedBy || 'system', operatorType, {
    runbook: runbook.code,
    mode,
    dryRun,
    policy,
    plan: plan.map((step) => ({ id: step.id, action: step.action, timeout: step.timeout, onFail: step.onFail })),
  });
  activeRuns.set(executionId, { stopped: false });
  await transitionEvent(event.id, 'executing', {
    action: 'execute_start',
    operator: operator || approvedBy || 'system',
    detail: { executionId, runbook: runbook.code, mode, dryRun },
  });

  const persist = {
    stepStart: async (step) => {
      await query(
        `UPDATE ops_execution_step SET status = 'running', started_at = ?, update_time = ?
          WHERE execution_id = ? AND step_id = ?`,
        [formatNow(), formatNow(), executionId, step.id],
      );
      await writeAudit(executionId, 'step', operator || 'system', operatorType, {
        stepId: step.id,
        action: step.action,
        params: step.params,
      });
    },
    stepDone: async (step, result) => {
      await query(
        `UPDATE ops_execution_step
            SET status = ?, output_json = ?, error_message = ?, finished_at = ?, update_time = ?
          WHERE execution_id = ? AND step_id = ?`,
        [
          result.status,
          result.output === undefined ? null : JSON.stringify(result.output),
          result.error ? String(result.error).slice(0, 1000) : null,
          formatNow(),
          formatNow(),
          executionId,
          step.id,
        ],
      );
      await writeAudit(executionId, 'step_result', operator || 'system', operatorType, {
        stepId: step.id,
        status: result.status,
        output: result.output || null,
        error: result.error || null,
      });
    },
    rollbackStart: async () => {
      await query(
        "UPDATE ops_execution SET status = 'rolling_back', rollback_status = 'running', update_time = ? WHERE id = ?",
        [formatNow(), executionId],
      );
      await writeAudit(executionId, 'rollback', operator || 'system', operatorType, { reason: 'step failed' });
    },
  };

  let outcome;
  try {
    outcome = await runPlan({
      plan,
      event,
      dryRun,
      persist,
      shouldStop: shouldStopFor(executionId),
      config,
      policy,
      operator: operator || approvedBy || 'system',
    });
  } catch (error) {
    await query(
      `UPDATE ops_execution SET status = 'failed', error_message = ?, finished_at = ?, update_time = ?
        WHERE id = ?`,
      [String(error.message).slice(0, 1000), formatNow(), formatNow(), executionId],
    );
    activeRuns.delete(executionId);
    throw error;
  }

  const finishedAt = formatNow();
  await query(
    `UPDATE ops_execution
        SET status = ?, verify_status = ?, rollback_status = ?, result_json = ?, error_message = ?,
            finished_at = ?, update_time = ?
      WHERE id = ?`,
    [
      outcome.status,
      outcome.verifyStatus,
      outcome.rollbackStatus,
      JSON.stringify({
        steps: outcome.results.map((item) => ({
          stepId: item.step.id,
          status: item.status,
          output: item.output || null,
          error: item.error || null,
        })),
        rollback: outcome.rollbackOutput || null,
        failure: outcome.failure || null,
      }),
      outcome.failure ? outcome.failure.error.slice(0, 1000) : null,
      finishedAt,
      finishedAt,
      executionId,
    ],
  );
  await writeAudit(executionId, 'finish', operator || approvedBy || 'system', operatorType, {
    status: outcome.status,
    verifyStatus: outcome.verifyStatus,
    rollbackStatus: outcome.rollbackStatus,
    failure: outcome.failure,
  });
  activeRuns.delete(executionId);

  await applyEventOutcome(event.id, outcome, operator || approvedBy || 'system', executionId);
  return {
    duplicated: false,
    executionId,
    status: outcome.status,
    verifyStatus: outcome.verifyStatus,
    rollbackStatus: outcome.rollbackStatus,
    dryRun,
    failure: outcome.failure,
  };
}

async function applyEventOutcome(eventId, outcome, operator, executionId) {
  if (outcome.status === 'success' && outcome.verifyStatus === 'passed') {
    await transitionEvent(eventId, 'closed', {
      action: 'auto_close',
      operator,
      detail: { executionId },
    });
    await query(
      "UPDATE ops_event SET verified_at = ?, update_time = ? WHERE id = ? AND deleted = 0",
      [formatNow(), formatNow(), eventId],
    );
    return;
  }
  if (outcome.status === 'rolled_back') {
    await transitionEvent(eventId, 'escalated', {
      action: 'rollback',
      operator,
      detail: { executionId, rollbackStatus: outcome.rollbackStatus },
    });
    return;
  }
  if (outcome.status === 'takeover') {
    await transitionEvent(eventId, 'escalated', { action: 'takeover', operator, detail: { executionId } });
    return;
  }
  if (outcome.status === 'failed') {
    await transitionEvent(eventId, 'failed', { action: 'execution_failed', operator, detail: { executionId } });
  }
}

async function takeoverExecution(executionId, operator) {
  const rows = await query(
    'SELECT id, event_id, status FROM ops_execution WHERE id = ? AND deleted = 0',
    [executionId],
  );
  const execution = rows[0];
  if (!execution) throw new OpsError('OPS-4108', '执行单不存在', 404);
  if (!['pending', 'running', 'rolling_back'].includes(execution.status)) {
    throw new OpsError('OPS-4096', `当前状态 ${execution.status} 不支持接管`, 409);
  }
  const entry = activeRuns.get(executionId);
  if (entry) entry.stopped = true;
  await query(
    `UPDATE ops_execution SET status = 'takeover', finished_at = ?, update_time = ?, update_by = ?
      WHERE id = ?`,
    [formatNow(), formatNow(), operator, executionId],
  );
  await writeAudit(executionId, 'takeover', operator || 'system', 'human', { reason: '人工接管，停止后续步骤' });
  await transitionEvent(execution.event_id, 'escalated', {
    action: 'takeover',
    operator,
    detail: { executionId },
  });
  return { id: executionId, status: 'takeover' };
}

async function rollbackExecution(executionId, operator) {
  const rows = await query(
    'SELECT id, event_id, scene_code, asset_id, runbook_code, runbook_version, status FROM ops_execution WHERE id = ? AND deleted = 0',
    [executionId],
  );
  const execution = rows[0];
  if (!execution) throw new OpsError('OPS-4108', '执行单不存在', 404);
  if (['pending', 'running', 'rolling_back'].includes(execution.status)) {
    throw new OpsError('OPS-4096', '执行进行中，请先接管再回退', 409);
  }
  const runbook = await loadRunbook(execution.runbook_code, execution.runbook_version);
  if (!runbook) throw new OpsError('OPS-4106', 'Runbook 不存在', 404);
  const event = await loadEvent(execution.event_id);
  const config = getOpsConfig();
  const plan = runbookDsl.buildPlan(runbook, {
    eventNo: event.eventNo,
    eventId: event.id,
    assetId: event.assetId,
    sceneCode: event.sceneCode,
  });
  const rollbackSteps = plan.filter((step) => step.action === 'escalate_and_isolate' || step.id === 'rollback');
  if (rollbackSteps.length === 0) {
    throw new OpsError('OPS-4097', '该 Runbook 未定义回退步骤', 409);
  }
  const policy = resolvePolicy({ action: requiredActionFor(event.sceneCode, event), config });
  const now = formatNow();
  await query(
    "UPDATE ops_execution SET rollback_status = 'running', status = 'rolling_back', update_time = ? WHERE id = ?",
    [now, executionId],
  );
  await writeAudit(executionId, 'rollback', operator || 'system', 'human', { manual: true });

  let success = true;
  let lastError = null;
  for (const step of rollbackSteps) {
    const output = await (async () => {
      try {
        return await withTimeout(defaultHandlers[step.action], step.timeout * 1000, {
          event,
          step,
          dryRun: policy.dryRun,
          config,
          policy,
          operator,
          rollback: true,
        });
      } catch (error) {
        lastError = error.message;
        success = false;
        return null;
      }
    })();
    await writeAudit(executionId, 'step_result', operator || 'system', 'human', {
      stepId: step.id,
      status: success ? 'success' : 'failed',
      output,
      error: success ? null : lastError,
    });
  }

  await query(
    `UPDATE ops_execution SET status = 'rolled_back', rollback_status = ?, error_message = ?,
            finished_at = ?, update_time = ? WHERE id = ?`,
    [success ? 'success' : 'failed', success ? null : lastError, formatNow(), formatNow(), executionId],
  );
  await writeAudit(executionId, 'finish', operator || 'system', 'human', {
    rollback: true,
    rollbackStatus: success ? 'success' : 'failed',
    error: lastError,
  });
  if (success) {
    await transitionEvent(execution.event_id, 'escalated', {
      action: 'manual_rollback',
      operator,
      detail: { executionId },
    });
  }
  return { id: executionId, rollbackStatus: success ? 'success' : 'failed' };
}

async function flagExecution(executionId, flag, operator) {
  if (!['none', 'wrong', 'correct'].includes(flag)) {
    throw new OpsError('OPS-4001', 'flag 仅支持 none/wrong/correct', 400);
  }
  const rows = await query(
    'SELECT id, scene_code, event_id FROM ops_execution WHERE id = ? AND deleted = 0',
    [executionId],
  );
  const execution = rows[0];
  if (!execution) throw new OpsError('OPS-4108', '执行单不存在', 404);
  await query(
    'UPDATE ops_execution SET manual_flag = ?, update_time = ?, update_by = ? WHERE id = ?',
    [flag, formatNow(), operator || 'system', executionId],
  );
  await writeAudit(executionId, 'flag', operator || 'system', 'human', { flag });
  let downgrade = null;
  if (flag === 'wrong') {
    const autonomy = require('./autonomy');
    downgrade = await autonomy.downgradeScene(execution.scene_code, '人工复盘标记误动作', operator);
  }
  return { id: executionId, manualFlag: flag, downgrade };
}

async function getExecutionDetail(id) {
  const rows = await query(
    `SELECT e.*, f.datacenter_code FROM ops_execution e
       LEFT JOIN ops_asset_ref f ON f.asset_id = e.asset_id AND f.deleted = 0
      WHERE e.id = ? AND e.deleted = 0`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new OpsError('OPS-4108', '执行单不存在', 404);
  const [steps, audits] = await Promise.all([
    query(
      'SELECT * FROM ops_execution_step WHERE execution_id = ? ORDER BY step_order',
      [id],
    ),
    query(
      'SELECT * FROM ops_execution_audit WHERE execution_id = ? ORDER BY id',
      [id],
    ),
  ]);
  return {
    id: row.id,
    executionNo: row.execution_no,
    eventId: row.event_id,
    sceneCode: row.scene_code,
    assetId: row.asset_id,
    datacenterCode: row.datacenter_code,
    runbookCode: row.runbook_code,
    runbookVersion: Number(row.runbook_version),
    mode: row.mode,
    status: row.status,
    verifyStatus: row.verify_status,
    rollbackStatus: row.rollback_status,
    operatorType: row.operator_type,
    operatorName: row.operator_name,
    dryRun: Number(row.dry_run) === 1,
    riskLevel: row.risk_level,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    manualFlag: row.manual_flag,
    idempotencyKey: row.idempotency_key,
    input: parseJson(row.input_json),
    result: parseJson(row.result_json),
    errorMessage: row.error_message,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createTime: row.create_time,
    steps: steps.map((step) => ({
      id: step.id,
      stepId: step.step_id,
      stepName: step.step_name,
      action: step.action,
      status: step.status,
      timeoutSec: Number(step.timeout_sec),
      output: parseJson(step.output_json),
      errorMessage: step.error_message,
      startedAt: step.started_at,
      finishedAt: step.finished_at,
    })),
    audits: audits.map((audit) => ({
      id: audit.id,
      action: audit.action,
      operator: audit.operator,
      operatorType: audit.operator_type,
      detail: parseJson(audit.detail_json),
      createTime: audit.create_time,
    })),
  };
}

async function listExecutions({ sceneCode, status, assetId, limit = 100 } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (sceneCode) {
    where.push('scene_code = ?');
    params.push(sceneCode);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  const rows = await query(
    `SELECT id, execution_no, event_id, scene_code, asset_id, runbook_code, mode, status,
            verify_status, rollback_status, dry_run, operator_type, operator_name,
            manual_flag, started_at, finished_at, create_time
       FROM ops_execution WHERE ${where.join(' AND ')}
      ORDER BY id DESC LIMIT ?`,
    [...params, Math.min(500, Number(limit) || 100)],
  );
  return rows.map((row) => ({
    id: row.id,
    executionNo: row.execution_no,
    eventId: row.event_id,
    sceneCode: row.scene_code,
    assetId: row.asset_id,
    runbookCode: row.runbook_code,
    mode: row.mode,
    status: row.status,
    verifyStatus: row.verify_status,
    rollbackStatus: row.rollback_status,
    dryRun: Number(row.dry_run) === 1,
    operatorType: row.operator_type,
    operatorName: row.operator_name,
    manualFlag: row.manual_flag,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createTime: row.create_time,
  }));
}

async function countExecutions({ sceneCode, status, assetId } = {}) {
  const where = ['deleted = 0'];
  const params = [];
  if (sceneCode) {
    where.push('scene_code = ?');
    params.push(sceneCode);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (assetId) {
    where.push('asset_id = ?');
    params.push(assetId);
  }
  const rows = await query(
    `SELECT COUNT(*) AS total FROM ops_execution WHERE ${where.join(' AND ')}`,
    params,
  );
  return Number(rows[0]?.total || 0);
}

module.exports = {
  runPlan,
  withTimeout,
  loadRunbook,
  selectRunbook,
  loadEvent,
  latestDecision,
  findGrayRule,
  startExecution,
  takeoverExecution,
  rollbackExecution,
  flagExecution,
  getExecutionDetail,
  listExecutions,
  countExecutions,
  writeAudit,
};
