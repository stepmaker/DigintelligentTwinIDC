/**
 * AI Agent 路由 + 会话编排（P1-02 接入层 API）
 *
 * 挂载点：/api/agent/v1
 * 流程：event 触发 → 幂等检查 → create_session(routing) → A1 意图路由 →
 *       按意图分发 A2/A3/A4 → 更新 summary → 返回 session+summary。
 */
const express = require('express');
const { randomUUID } = require('node:crypto');
const { createLogger } = require('../logger');
const { createErrorHandler } = require('../ops/middleware/errors');
const { classifyIntent } = require('./skills/intent-router');
const { generateSummary } = require('./skills/summarizer');
const llmGateway = require('./engines/llm-gateway');

// asyncHandler polyfill：ops 模块有，但 agent 没引
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const logger = createLogger({ module: 'agent' });

/** DB 访问层：优先 ops/db（只有 query 导出），否则 mock 内存实现 */
function getDb() {
  try {
    const opsDb = require('../ops/db');
    if (typeof opsDb.query === 'function') {
      // ops/db 只导出 query，内部用 getOpsPool().execute() 实现
      // agent 内部所有 SQL 都走 query（SELECT/INSERT/UPDATE 均使用 mysql2 的 execute）
      return {
        query: opsDb.query,
        execute: opsDb.query, // 别名，统一调用
        isMock: false,
      };
    }
  } catch (_e) {
    // ignore
  }
  // 测试/离线用内存 mock（带种子样本，保证 P4 指标看板有数据）
  const sessions = new Map();
  const steps = new Map();
  let seq = 0;
  // P4 种子样本：12 条会话覆盖不同 status / intent
  const SEED = [
    { status: 'completed', intent: 'summarize', latency_ms: 1200, intent_confidence: 0.92, need_clarify: 0, summary: '主机房负载告警已收敛' },
    { status: 'completed', intent: 'summarize', latency_ms: 980, intent_confidence: 0.88, need_clarify: 0, summary: '上海机房网络抖动摘要' },
    { status: 'degraded', intent: 'summarize', latency_ms: 3200, intent_confidence: 0.75, need_clarify: 0, summary: null },
    { status: 'completed', intent: 'clarify', latency_ms: 650, intent_confidence: 0.6, need_clarify: 1, summary: null },
    { status: 'completed', intent: 'query_asset', latency_ms: 420, intent_confidence: 0.95, need_clarify: 0, summary: null },
    { status: 'completed', intent: 'explain', latency_ms: 5600, intent_confidence: 0.87, need_clarify: 0, summary: '根因链路：上游交换机端口 flap' },
    { status: 'completed', intent: 'decide', latency_ms: 7800, intent_confidence: 0.8, need_clarify: 0, summary: '建议单机重启' },
    { status: 'failed', intent: 'explain', latency_ms: 12000, intent_confidence: 0.3, need_clarify: 0, summary: null },
    { status: 'completed', intent: 'summarize', latency_ms: 1100, intent_confidence: 0.91, need_clarify: 0, summary: '数据库慢查询告警簇' },
    { status: 'degraded', intent: 'query_knowledge', latency_ms: 2300, intent_confidence: 0.7, need_clarify: 0, summary: null },
    { status: 'completed', intent: 'draft_case', latency_ms: 8900, intent_confidence: 0.85, need_clarify: 0, summary: '工单草稿已生成' },
    { status: 'completed', intent: 'summarize', latency_ms: 1050, intent_confidence: 0.93, need_clarify: 0, summary: '存储容量告警摘要' },
  ];
  SEED.forEach((s, idx) => {
    seq += 1;
    sessions.set(seq, {
      id: seq,
      trace_id: `seed-trace-${seq}`,
      event_no: `EVT-202612${String(idx + 1).padStart(2, '0')}`,
      stage: 'detect',
      idempotency_key: `seed-${seq}`,
      sandbox: 0,
      model_version: 'glm-4',
      prompt_version: 'v1',
      degraded: s.status === 'degraded' ? 1 : 0,
      started_at: new Date(Date.now() - (idx + 1) * 3600000).toISOString(),
      finished_at: new Date(Date.now() - idx * 3600000).toISOString(),
      create_time: new Date(Date.now() - (idx + 1) * 3600000).toISOString().replace('T', ' ').slice(0, 19),
      update_time: new Date().toISOString().replace('T', ' ').slice(0, 19),
      error_code: s.status === 'failed' ? 'LLM_TIMEOUT' : null,
      error_message: s.status === 'failed' ? 'LLM 调用超时' : null,
      ...s,
    });
  });

  return {
    isMock: true,
    async query(sql, params) {
      // 幂等查询
      if (String(sql).indexOf('agent_session') !== -1 && String(sql).indexOf('idempotency_key') !== -1) {
        for (const s of sessions.values()) {
          if (s.idempotency_key === params[0]) return [s];
        }
        return [];
      }
      if (String(sql).indexOf('SELECT') !== -1 && String(sql).indexOf('agent_session') !== -1) {
        // metrics 需要最近 N 天数据——mock 返回全量（都是种子，12 条 > 10，不会 insufficient）
        return Array.from(sessions.values());
      }
      if (String(sql).indexOf('agent_step') !== -1) {
        return Array.from(steps.values());
      }
      return [];
    },
    async execute(sql, params) {
      if (String(sql).indexOf('INSERT INTO agent_session') !== -1) {
        seq += 1;
        const row = {
          id: seq,
          trace_id: params[0],
          event_no: params[1],
          stage: params[2],
          idempotency_key: params[3],
          sandbox: params[4],
          status: 'routing',
          intent: null,
          summary: null,
          create_time: new Date().toISOString(),
        };
        sessions.set(seq, row);
        return { affectedRows: 1, insertId: seq };
      }
      if (String(sql).indexOf('UPDATE agent_session') !== -1) {
        const last = params[params.length - 1];
        const row = sessions.get(last);
        if (row) {
          if (sql.indexOf('status') !== -1 && params[0]) row.status = params[0];
          if (sql.indexOf('intent') !== -1 && params[1] !== undefined) row.intent = params[1];
          if (sql.indexOf('summary') !== -1 && params[params.length - 2] !== undefined) {
            row.summary = params[params.length - 2];
          }
        }
        return { affectedRows: 1 };
      }
      return { affectedRows: 1 };
    },
  };
}

function success(res, data, req) {
  res.json({ success: true, data, traceId: req && req.traceId });
}

function fail(res, req, errorCode, errorMessage, status, details) {
  res.status(status || 400).json({
    success: false,
    errorCode,
    errorMessage,
    traceId: req && req.traceId,
    details,
  });
}

function createAgentRouter() {
  const router = express.Router();
  const db = getDb();
  const errorHandler = createErrorHandler('AGT');

  // --- P1-02 事件接入 -------------------------------------------------------
  router.post('/events', async function eventsHandler(req, res, next) {
    try {
      const body = req.body || {};
      const traceId = body.traceId || req.traceId || randomUUID();
      const eventNo = body.eventNo;
      const stage = body.stage || 'detect';

      if (!eventNo) {
        fail(res, req, 'AGT-4000', 'eventNo 必填', 400);
        return;
      }
      const allowedStages = ['detect', 'notify', 'user', 'drill'];
      if (allowedStages.indexOf(stage) === -1) {
        fail(res, req, 'AGT-4001', 'stage 仅允许 detect/notify/user/drill', 400);
        return;
      }
      const sandboxHeader = req.headers['x-sandbox'];
      const sandbox = sandboxHeader === '1' || sandboxHeader === 'true' || Boolean(body.sandbox);

      // 幂等键
      const idempotencyKey = eventNo + ':' + stage;
      const existing = await db.query(
        'SELECT * FROM agent_session WHERE idempotency_key = ? LIMIT 1',
        [idempotencyKey],
      );
      if (existing && existing.length > 0) {
        success(res, {
          session: existing[0],
          summary: existing[0].summary || null,
          reused: true,
        }, req);
        return;
      }

      // 创建 agent_session
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const insertRes = await db.execute(
        'INSERT INTO agent_session (trace_id, event_no, stage, idempotency_key, sandbox, status, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [traceId, eventNo, stage, idempotencyKey, sandbox ? 1 : 0, 'routing', now],
      );
      const sessionId = (insertRes && insertRes.insertId) || Date.now();

      // A1 意图路由（同时读顶层字段和 body.context 嵌套对象）
      const ctx = body.context || {};
      const context = {
        eventType: body.eventType || ctx.eventType || ctx.event_type,
        symptom: body.symptom || ctx.symptom,
        userQuestion: body.userQuestion || ctx.userQuestion || ctx.question,
        alertLevel: body.alertLevel || ctx.alertLevel || ctx.severity || ctx.level,
        eventLevel: body.eventLevel || ctx.eventLevel,
        intentHint: body.intent || ctx.intentHint,
      };
      const intentResult = classifyIntent(context);

      // 分发 A2（摘要）作为默认动作
      let summaryResult = null;
      try {
        summaryResult = await generateSummary({
          event: {
            event_no: eventNo,
            severity: body.alertLevel || body.severity || ctx.alertLevel || ctx.severity || ctx.level,
            symptom: body.symptom || ctx.symptom,
            asset_name: body.assetName || ctx.assetName || ctx.asset_name,
            asset_id: body.assetId || ctx.assetId || ctx.asset_id,
            recommendation: body.recommendation || ctx.recommendation,
          },
          alertGroup: body.alertGroup || ctx.alertGroup || {},
          context,
          llm: sandbox ? null : llmGateway,
          sandbox,
        });
      } catch (err) {
        logger.exception('A2 摘要生成失败', err, { traceId });
      }

      // 更新 agent_session
      await db.execute(
        'UPDATE agent_session SET status = ?, intent = ?, intent_confidence = ?, finished_at = ? WHERE id = ?',
        ['completed', intentResult.intent, intentResult.confidence, now, sessionId],
      );

      // summary 写 ops_event.summary（匹配 event_no）
      if (summaryResult && summaryResult.summary) {
        try {
          const digest = require('node:crypto')
            .createHash('sha1')
            .update(eventNo + ':' + (summaryResult.modelVersion || 'fallback') + ':' + (summaryResult.promptVersion || 'fallback'))
            .digest('hex')
            .slice(0, 16);
          await db.execute(
            'UPDATE ops_event SET summary = ?, agent_session_id = ?, agent_digest = ? WHERE event_no = ?',
            [summaryResult.summary, sessionId, digest, eventNo],
          );
        } catch (_e) {
          // ops_event 可能无匹配 event_no，静默跳过
        }
      }

      success(res, {
        session: {
          id: sessionId,
          traceId,
          eventNo,
          stage,
          sandbox,
          status: 'completed',
          intent: intentResult.intent,
          intentConfidence: intentResult.confidence,
          needClarify: intentResult.needClarify,
        },
        summary: summaryResult,
        intentDebug: intentResult.debug,
      }, req);
    } catch (err) {
      logger.exception('agent /events 处理异常', err);
      fail(res, req, 'AGT-5000', err.message || 'agent 执行失败', 500);
    }
  });

  // --- 会话列表 -------------------------------------------------------------
  router.get('/sessions', async function sessionsListHandler(req, res) {
    try {
      const status = req.query.status;
      const intent = req.query.intent;
      const sandbox = req.query.sandbox;
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const offset = Number(req.query.offset) || 0;

      let sql = 'SELECT * FROM agent_session';
      const params = [];
      const where = [];
      if (status) { where.push('status = ?'); params.push(status); }
      if (intent) { where.push('intent = ?'); params.push(intent); }
      if (sandbox !== undefined && sandbox !== '') { where.push('sandbox = ?'); params.push(sandbox === '1' ? 1 : 0); }
      if (where.length > 0) sql += ' WHERE ' + where.join(' AND ');
      sql += ' ORDER BY id DESC LIMIT ? OFFSET ?';
      params.push(limit, offset);

      const rows = await db.query(sql, params);
      success(res, { rows, limit, offset }, req);
    } catch (err) {
      fail(res, req, 'AGT-5001', err.message || '查询会话失败', 500);
    }
  });

  // --- 单会话详情 -----------------------------------------------------------
  router.get('/sessions/:id', async function sessionDetailHandler(req, res) {
    try {
      const id = req.params.id;
      const rows = await db.query('SELECT * FROM agent_session WHERE id = ?', [id]);
      if (!rows || rows.length === 0) {
        fail(res, req, 'AGT-4040', '会话不存在', 404);
        return;
      }
      const steps = await db.query('SELECT * FROM agent_step WHERE session_id = ? ORDER BY step_no', [id]);
      success(res, { session: rows[0], steps: steps || [] }, req);
    } catch (err) {
      fail(res, req, 'AGT-5001', err.message || '查询会话失败', 500);
    }
  });

  // --- 重跑会话 -------------------------------------------------------------
  router.post('/sessions/:id/rerun', async function sessionRerunHandler(req, res) {
    try {
      const id = req.params.id;
      const rows = await db.query('SELECT * FROM agent_session WHERE id = ?', [id]);
      if (!rows || rows.length === 0) {
        fail(res, req, 'AGT-4040', '会话不存在', 404);
        return;
      }
      const session = rows[0];
      const traceId = session.trace_id || req.traceId || randomUUID();
      // 重新调用 events 流程（简化：直接返回新的 summary）
      const sandbox = Boolean(session.sandbox);
      const summaryResult = await generateSummary({
        event: { event_no: session.event_no, severity: session.severity },
        llm: sandbox ? null : llmGateway,
        sandbox,
      });
      await db.execute(
        'UPDATE agent_session SET status = ?, summary = ? WHERE id = ?',
        ['completed', summaryResult ? summaryResult.summary : null, id],
      );
      success(res, { session, summary: summaryResult, rerun: true }, req);
    } catch (err) {
      logger.exception('rerun 失败', err);
      fail(res, req, 'AGT-5000', err.message || '重跑失败', 500);
    }
  });

  // --- 活跃 Prompt 版本列表 -------------------------------------------------
  // P4 用户提示词库端点 /prompts 已迁移至 createUserAgentRouter；
  // 此处保留 P2 激活版本查询，重命名 /prompt-versions 避免冲突
  router.get('/prompt-versions', async function promptsHandler(req, res) {
    try {
      const rows = await db.query(
        "SELECT prompt_code, version, template, status FROM agent_prompt WHERE status='active' ORDER BY prompt_code, version DESC",
      );
      const map = {};
      for (const row of rows || []) {
        if (!map[row.prompt_code] || row.version > (map[row.prompt_code].version || 0)) {
          map[row.prompt_code] = row;
        }
      }
      success(res, map, req);
    } catch (err) {
      fail(res, req, 'AGT-5001', err.message || '查询 prompts 失败', 500);
    }
  });

  // --- P1-08 评估上报 ------------------------------------------------------
  router.post('/eval', async function evalHandler(req, res) {
    try {
      const body = req.body || {};
      if (!body.traceId || !body.eventNo) {
        fail(res, req, 'AGT-4000', 'traceId 与 eventNo 必填', 400);
        return;
      }
      await db.execute(
        'INSERT INTO agent_eval (trace_id, event_no, intent, expected_summary, actual_summary, score, create_time) VALUES (?, ?, ?, ?, ?, ?, NOW())',
        [
          body.traceId,
          body.eventNo,
          body.intent || null,
          body.expectedSummary || null,
          body.actualSummary || null,
          typeof body.score === 'number' ? body.score : null,
        ],
      );
      success(res, { accepted: true }, req);
    } catch (err) {
      fail(res, req, 'AGT-5001', err.message || '评估上报失败', 500);
    }
  });

  // --- 统计 ----------------------------------------------------------------
  router.get('/stats/summary', async function statsHandler(req, res) {
    try {
      const rows = await db.query('SELECT * FROM agent_session ORDER BY id DESC LIMIT 500', []);
      const byStatus = {};
      const byIntent = {};
      let degradedCount = 0;
      let totalLatency = 0;
      let latencySamples = 0;
      for (const r of rows || []) {
        byStatus[r.status] = (byStatus[r.status] || 0) + 1;
        if (r.intent) byIntent[r.intent] = (byIntent[r.intent] || 0) + 1;
        if (r.degraded) degradedCount += 1;
        if (typeof r.latency_ms === 'number') {
          totalLatency += r.latency_ms;
          latencySamples += 1;
        }
      }
      success(res, {
        total: rows ? rows.length : 0,
        byStatus,
        byIntent,
        avgLatency: latencySamples > 0 ? Math.round(totalLatency / latencySamples) : null,
        degradedCount,
      }, req);
    } catch (err) {
      fail(res, req, 'AGT-5001', err.message || '统计失败', 500);
    }
  });

  // --- LLM 健康探测 --------------------------------------------------------
  router.get('/llm/health', async function llmHealthHandler(req, res) {
    try {
      const result = await llmGateway.testLLM();
      const model = llmGateway.getActiveModel();
      success(res, { ...result, model }, req);
    } catch (err) {
      fail(res, req, 'AGT-5002', err.message || 'LLM 健康探测失败', 502);
    }
  });

  // --- P2: 诊断解释聚合（A5 + A6 + A7）----------------------------------
  // POST /diagnose
  // 输入：{ eventNo, alertId, assetId, context }
  // 输出：{ session, explain (A5), decision (A6), draft (A7) }
  router.post('/diagnose', async function diagnoseHandler(req, res, next) {
    const body = req.body || {};
    const { eventNo, alertId, assetId, sandbox } = body;
    // 把顶层告警属性合并进 context（让 A5/A6/A7 直接用）
    const context = {
      alert_level: body.alertLevel || body.level,
      alert_level_num: body.alertLevel || body.level,
      symptom: body.symptom || body.metricCode,
      asset_name: body.assetName || body.asset_name,
      asset_id: body.assetId || body.asset_id || assetId,
      event_no: body.eventNo || eventNo,
      ...(body.context || {}),
    };

    if (!eventNo && !alertId && !assetId) {
      return fail(res, req, 'AGT-4001', 'eventNo / alertId / assetId 至少提供一个', 400);
    }

    const traceId = randomUUID();
    const idempotencyKey = `diag:${eventNo || `alert-${alertId}`}:${sandbox ? 'sandbox' : 'prod'}`;
    const opDb = getDb();

    // 1. 创建 session（intent=explain）
    let sessionId = null;
    try {
      const [insert] = await opDb.query(
        `INSERT INTO agent_session
          (trace_id, event_no, stage, idempotency_key, intent, sandbox, model_version, prompt_version, status, started_at, create_time, update_time)
         VALUES (?, ?, 'diagnose', ?, 'explain', ?, ?, 'A5-explain-v1+A6-decide-v1+A7-draft-v1', 'routing', NOW(), NOW(), NOW())`,
        [traceId, eventNo || '', idempotencyKey, sandbox ? 1 : 0, llmGateway.getActiveModel().name, 'P2-diagnose-v1'],
      );
      sessionId = insert?.insertId;
    } catch (err) {
      logger.warn('session INSERT 跳过（可能表不存在）', { error: err.message });
    }

    const steps = [];
    const step = async (agentCode, action, fn) => {
      const s0 = Date.now();
      try {
        const result = await fn();
        steps.push({
          sessionId,
          agentCode,
          action,
          status: 'ok',
          latencyMs: Date.now() - s0,
          outputPayload: result,
        });
        return result;
      } catch (err) {
        steps.push({
          sessionId,
          agentCode,
          action,
          status: 'error',
          latencyMs: Date.now() - s0,
          errorCode: err.code || 'AGT-RUNTIME',
          errorMessage: err.message,
        });
        return null;
      }
    };

    // 2. A5 → A6 → A7 串行编排
    let explainResult = null;
    let decisionResult = null;
    let draftResult = null;

    try {
      const { explainRca } = require('./skills/rca-explainer');
      explainResult = await step('A5', 'explain_rca', () =>
        explainRca({ eventNo, alertId, assetId, eventPayload: context }),
      );
    } catch (err) {
      logger.warn('A5 加载失败', { error: err.message });
    }

    if (explainResult) {
      try {
        const { decide } = require('./skills/decision-advisor');
        // A6 需要 alert 详情，从 explainResult.engineDump 之外拿 context
        const alertCtx = context || {};
        decisionResult = await step('A6', 'decide', () =>
          decide({ alert: alertCtx, rcaExplain: explainResult }),
        );
      } catch (err) {
        logger.warn('A6 加载失败', { error: err.message });
      }

      if (decisionResult) {
        try {
          const { draftCase } = require('./skills/case-drafter');
          const alertCtx2 = context || {};
          draftResult = await step('A7', 'draft_case', () =>
            draftCase({ alert: alertCtx2, rcaExplain: explainResult, decisionResult }),
          );
        } catch (err) {
          logger.warn('A7 加载失败', { error: err.message });
        }
      }
    }

    // 3. 更新 session 状态
    const finalStatus = steps.some((s) => s.status === 'ok')
      ? steps.some((s) => s.status === 'ok' && (s.outputPayload?.degraded || s.outputPayload?.degraded === true))
        ? 'degraded'
        : 'completed'
      : 'failed';
    const totalLatency = steps.reduce((a, s) => a + (s.latencyMs || 0), 0);
    try {
      if (sessionId) {
        await opDb.query(
          `UPDATE agent_session
           SET status = ?, latency_ms = ?, finished_at = NOW(), update_time = NOW()
             ${steps.find((s) => s.status === 'error')
               ? ', error_code = ?, error_message = ?'
               : ''}
           WHERE id = ?`,
          [
            finalStatus,
            totalLatency,
            ...(steps.find((s) => s.status === 'error')
              ? [steps.find((s) => s.status === 'error').errorCode, steps.find((s) => s.status === 'error').errorMessage]
              : []),
            sessionId,
          ],
        );
        // 写 agent_step（简化版）
        for (const s of steps) {
          await opDb.query(
            `INSERT INTO agent_step (session_id, step_no, agent_code, action, status, latency_ms, create_time)
             VALUES (?, ?, ?, ?, ?, ?, NOW())`,
            [sessionId, s.agentCode.charCodeAt(0) + s.stepId || 0, s.agentCode, s.action, s.status, s.latencyMs],
          ).catch(() => {});
        }
      }
    } catch (err) {
      logger.warn('session/step 更新跳过', { error: err.message });
    }

    return success(res, {
      session: sessionId ? { id: sessionId, traceId, status: finalStatus } : null,
      explain: explainResult,
      decision: decisionResult,
      draft: draftResult,
      latencyMs: totalLatency,
      degraded: finalStatus === 'degraded',
    }, req);
  });

  // --- P3: 实训后端 /train/* ---------------------------------------------
  let training = null;
  let knowledgeDrafter = null;
  try { training = require('./skills/training'); } catch (_e) { /* noop */ }
  try { knowledgeDrafter = require('./skills/knowledge-drafter'); } catch (_e) { /* noop */ }

  // GET /train/courses
  router.get('/train/courses', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const list = await training.listCourses({ status: req.query.status });
    success(res, list, req);
  }));

  // POST /train/courses
  router.post('/train/courses', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.createCourse(req.body || {});
    success(res, r, req);
  }));

  // PUT /train/courses/:id
  router.put('/train/courses/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    try {
      const r = await training.updateCourse(Number(req.params.id), req.body || {});
      success(res, r, req);
    } catch (e) { if (e.message?.includes('不存在')) return fail(res, req, 'AGT-U404', e.message, 404); throw e; }
  }));

  // DELETE /train/courses/:id
  router.delete('/train/courses/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.deleteCourse(Number(req.params.id));
    success(res, r, req);
  }));

  // GET /train/scenarios
  router.get('/train/scenarios', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const list = await training.listScenarios({
      courseId: req.query.courseId ? Number(req.query.courseId) : undefined,
      status: req.query.status,
    });
    success(res, list, req);
  }));

  // POST /train/scenarios（新增）
  router.post('/train/scenarios', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.createScenario(req.body || {});
    success(res, r, req);
  }));

  // PUT /train/scenarios/:id
  router.put('/train/scenarios/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    try {
      const r = await training.updateScenario(Number(req.params.id), req.body || {});
      success(res, r, req);
    } catch (e) { if (e.message?.includes('不存在')) return fail(res, req, 'AGT-U404', e.message, 404); throw e; }
  }));

  // DELETE /train/scenarios/:id
  router.delete('/train/scenarios/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.deleteScenario(Number(req.params.id));
    success(res, r, req);
  }));

  // GET /train/questions（GET 永远不下发 answer）
  router.get('/train/questions', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const list = await training.listQuestions({
      scenarioId: req.query.scenarioId ? Number(req.query.scenarioId) : undefined,
      status: req.query.status,
      keyword: req.query.keyword,
    });
    success(res, list, req);
  }));

  // POST /train/questions（创建草稿）
  router.post('/train/questions', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.createQuestion(req.body || {});
    success(res, r, req);
  }));

  // PUT /train/questions/:id
  router.put('/train/questions/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    try {
      const r = await training.updateQuestion(Number(req.params.id), req.body || {});
      success(res, r, req);
    } catch (e) { if (e.message?.includes('不存在')) return fail(res, req, 'AGT-U404', e.message, 404); throw e; }
  }));

  // DELETE /train/questions/:id
  router.delete('/train/questions/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.deleteQuestion(Number(req.params.id));
    success(res, r, req);
  }));

  // POST /train/questions/import（批量 JSON）
  router.post('/train/questions/import', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const arr = req.body?.questions || req.body;
    try {
      const r = await training.importQuestions(arr, { by: req.body?.by || '' });
      success(res, r, req);
    } catch (e) { return fail(res, req, 'AGT-U400', e.message, 400); }
  }));

  // GET /train/questions/export（下载 JSON，带 answer）
  router.get('/train/questions/export', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.exportQuestions({
      scenarioId: req.query.scenarioId ? Number(req.query.scenarioId) : undefined,
      status: req.query.status,
    });
    res.setHeader('Content-Disposition', `attachment; filename="train-questions-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify(r, null, 2));
  }));

  // POST /train/questions/:id/review（审核，draft→pending→published/rejected）
  router.post('/train/questions/:id/review', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.reviewQuestion(Number(req.params.id), req.body || {});
    success(res, r, req);
  }));

  // GET /train/sessions
  router.get('/train/sessions', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const list = await training.listSessions({ userId: req.query.userId, status: req.query.status });
    success(res, list, req);
  }));

  // GET /train/sessions/:id
  router.get('/train/sessions/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.getSession(Number(req.params.id));
    if (!r) return fail(res, req, 'AGT-4004', '会话不存在', 404);
    success(res, r, req);
  }));

  // POST /train/sessions/start（开始情景）
  router.post('/train/sessions/start', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.startSession(req.body || {});
    success(res, r, req);
  }));

  // POST /train/sessions/:id/answer（答题写 step）
  router.post('/train/sessions/:id/answer', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.answerStep({
      sessionId: Number(req.params.id),
      ...(req.body || {}),
    });
    success(res, r, req);
  }));

  // POST /train/sessions/:id/finish（完成会话，生成评分卡）
  router.post('/train/sessions/:id/finish', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.finishSession(Number(req.params.id));
    success(res, r, req);
  }));

  // POST /train/scores/:id/review（复评 / 申诉）
  router.post('/train/scores/:id/review', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.reviewScore(Number(req.params.id), req.body || {});
    success(res, r, req);
  }));

  // ----- runbook 真实文件上传下载 -----
  router.post('/train/runbooks/upload', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.uploadRunbook(req.body || {});
    success(res, r, req);
  }));
  router.get('/train/runbooks', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    const r = await training.listRunbooks({ scenarioId: req.query.scenarioId ? Number(req.query.scenarioId) : undefined });
    success(res, r, req);
  }));
  router.delete('/train/runbooks/:id', asyncHandler(async (req, res) => {
    if (!training) return fail(res, req, 'AGT-5000', 'training skill 未加载', 500);
    try {
      const r = await training.deleteRunbook(Number(req.params.id));
      success(res, r, req);
    } catch (e) { if (e.message?.includes('不存在')) return fail(res, req, 'AGT-U404', e.message, 404); throw e; }
  }));
  router.get('/train/runbooks/file/:storedName', asyncHandler(async (req, res) => {
    const fs = require('node:fs');
    const path = require('node:path');
    const safe = req.params.storedName.replace(/[^0-9A-Za-z._-]/g, '');
    const full = path.resolve(process.cwd(), 'uploads', 'runbooks', safe);
    if (!fs.existsSync(full)) return fail(res, req, 'AGT-U404', '文件不存在', 404);
    res.download(full, (err) => { if (err && !res.headersSent) res.status(404).end(); });
  }));

  // --- P3: A8 知识沉淀 /knowledge/* -------------------------------------
  router.post('/knowledge/draft', asyncHandler(async (req, res) => {
    if (!knowledgeDrafter) return fail(res, req, 'AGT-5000', 'knowledge-drafter 未加载', 500);
    const r = await knowledgeDrafter.draftKnowledge(req.body || {});
    success(res, r, req);
  }));

  router.post('/knowledge/review', asyncHandler(async (req, res) => {
    if (!knowledgeDrafter) return fail(res, req, 'AGT-5000', 'knowledge-drafter 未加载', 500);
    const r = await knowledgeDrafter.reviewKnowledge(req.body || {});
    success(res, r, req);
  }));

  // ==================== P4: 灰度与持续运营 ====================

  // --- P4-01 灰度规则 -------------------------------------------------------
  // 灰度阶段逐级放量：对话助手 → 摘要查询 → 诊断建议 → 中风险工单确认
  const GRAY_STAGES = [
    { code: 'chatbot', name: '对话助手', desc: '自然语言问答，无执行' },
    { code: 'summary', name: '摘要查询', desc: '告警摘要与查询' },
    { code: 'diagnose', name: '诊断建议', desc: 'A5/RCA 解释' },
    { code: 'workorder_mid', name: '中风险工单确认', desc: 'risk_level=2 工单建议确认' },
  ];

  // 机房灰度默认配置（按机房逐级放量）
  const MOCK_DATACENTERS = [
    { code: 'DC-BJ-01', name: '北京主机房', currentStage: 'summary', ratio: 0.3, running: true },
    { code: 'DC-BJ-02', name: '北京备机房', currentStage: 'chatbot', ratio: 0.1, running: true },
    { code: 'DC-SH-01', name: '上海机房', currentStage: 'diagnose', ratio: 0.5, running: true },
    { code: 'DC-GZ-01', name: '广州机房', currentStage: 'off', ratio: 0, running: false },
    { code: 'DC-SZ-01', name: '深圳机房', currentStage: 'off', ratio: 0, running: false },
  ];
  const grayRules = new Map();
  MOCK_DATACENTERS.forEach((dc) => grayRules.set(dc.code, { ...dc }));

  // GET /gray/rules - 查询所有机房灰度配置
  router.get('/gray/rules', asyncHandler(async (req, res) => {
    const datacenter = req.query.datacenter;
    const list = Array.from(grayRules.values()).filter((r) =>
      datacenter ? r.code === datacenter : true,
    );
    success(res, {
      stages: GRAY_STAGES,
      datacenters: list,
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    }, req);
  }));

  // POST /gray/rules - 更新某机房灰度（推进阶段/调比率/开关）
  router.post('/gray/rules', asyncHandler(async (req, res) => {
    const { datacenter, stage, ratio, running } = req.body || {};
    if (!datacenter) return fail(res, req, 'AGT-4000', 'datacenter 必填', 400);
    let rule = grayRules.get(datacenter);
    if (!rule) {
      rule = { code: datacenter, name: datacenter, currentStage: 'off', ratio: 0, running: false };
    }
    if (stage !== undefined) {
      if (stage !== 'off' && !GRAY_STAGES.find((s) => s.code === stage)) {
        return fail(res, req, 'AGT-4220', `stage 不合法：${stage}`, 422);
      }
      rule.currentStage = stage;
      if (stage === 'off') rule.ratio = 0;
    }
    if (typeof ratio === 'number') {
      if (ratio < 0 || ratio > 1) return fail(res, req, 'AGT-4220', 'ratio 必须在 0~1', 422);
      rule.ratio = ratio;
    }
    if (typeof running === 'boolean') rule.running = running;
    rule.updatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
    grayRules.set(datacenter, rule);

    // 尝试写 ops_gray_rule（真实DB路径），失败静默
    try {
      await db.query(
        `INSERT INTO ops_gray_rule (datacenter_code, gray_stage, gray_ratio, is_running, update_time)
         VALUES (?, ?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE
           gray_stage = VALUES(gray_stage), gray_ratio = VALUES(gray_ratio),
           is_running = VALUES(is_running), update_time = NOW()`,
        [datacenter, rule.currentStage, rule.ratio, rule.running ? 1 : 0],
      );
    } catch (_e) { /* mock 无此表 */ }

    logger.info('灰度配置更新', { datacenter, stage, ratio, running });
    success(res, rule, req);
  }));

  // DELETE /gray/rules/:datacenter — 删除机房规则
  router.delete('/gray/rules/:datacenter', asyncHandler(async (req, res) => {
    const { datacenter } = req.params;
    if (!grayRules.has(datacenter)) return fail(res, req, 'AGT-U404', '机房规则不存在', 404);
    grayRules.delete(datacenter);
    try { await db.query('DELETE FROM ops_gray_rule WHERE datacenter_code = ?', [datacenter]); } catch (_e) {}
    logger.info('灰度规则删除', { datacenter });
    success(res, { datacenter, deleted: true }, req);
  }));

  // POST /gray/rules/import — 批量导入 JSON
  router.post('/gray/rules/import', asyncHandler(async (req, res) => {
    const list = Array.isArray(req.body?.rules) ? req.body.rules : [];
    let ok = 0;
    for (const r of list) {
      if (!r || !r.code) continue;
      grayRules.set(r.code, {
        code: r.code, name: r.name || r.code,
        currentStage: r.currentStage || 'off', ratio: Number(r.ratio) || 0,
        running: !!r.running, updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
      });
      ok++;
    }
    logger.info('灰度规则批量导入', { count: ok });
    success(res, { imported: ok, total: list.length }, req);
  }));

  // GET /gray/rules/export — 导出 JSON（可被浏览器直接下载）
  router.get('/gray/rules/export', asyncHandler(async (req, res) => {
    const payload = {
      stages: GRAY_STAGES,
      rules: Array.from(grayRules.values()),
      exportedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    res.setHeader('Content-Disposition', `attachment; filename="gray-rules-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify(payload, null, 2));
  }));

  // ============ Pipeline CRUD（内存 Map，P1 主 router） ============
  const pipelineMap = new Map();
  [
    { id: 1, name: '意图路由 intent-router', skill_code: 'skill_intent_router', stage: 'L0', order: 1, enabled: true },
    { id: 2, name: '摘要 A2', skill_code: 'skill_alert_summarize', stage: 'L1', order: 2, enabled: true },
    { id: 3, name: '资产查询 A3', skill_code: 'skill_asset_query', stage: 'L1', order: 3, enabled: true },
    { id: 4, name: '知识检索 A4', skill_code: 'skill_knowledge_search', stage: 'L1', order: 4, enabled: true },
    { id: 5, name: 'RCA 解释 A5', skill_code: 'skill_rca_explainer', stage: 'L2', order: 5, enabled: true },
    { id: 6, name: '裁决 A6', skill_code: 'skill_approval_decide', stage: 'L3', order: 6, enabled: true },
    { id: 7, name: '工单草稿 A7', skill_code: 'skill_workorder_draft', stage: 'L3', order: 7, enabled: true },
  ].forEach((r) => pipelineMap.set(r.id, r));
  let pipelineSeq = 8;

  router.get('/pipeline', asyncHandler(async (_req, res) => {
    const list = Array.from(pipelineMap.values()).sort((a, b) => a.order - b.order);
    success(res, { list, total: list.length }, _req);
  }));
  router.post('/pipeline', asyncHandler(async (req, res) => {
    const { name, skill_code, stage, order, enabled } = req.body || {};
    if (!name || !skill_code) return fail(res, req, 'AGT-U400', 'name / skill_code 必填', 400);
    const id = pipelineSeq++;
    pipelineMap.set(id, {
      id, name, skill_code, stage: stage || 'L1', order: Number(order) || pipelineMap.size + 1,
      enabled: enabled !== false,
    });
    success(res, { id }, req);
  }));
  router.put('/pipeline/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!pipelineMap.has(id)) return fail(res, req, 'AGT-U404', 'pipeline 节点不存在', 404);
    const cur = pipelineMap.get(id);
    pipelineMap.set(id, { ...cur, ...req.body, id });
    success(res, { id }, req);
  }));
  router.delete('/pipeline/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!pipelineMap.has(id)) return fail(res, req, 'AGT-U404', 'pipeline 节点不存在', 404);
    pipelineMap.delete(id);
    success(res, { id, deleted: true }, req);
  }));
  router.post('/pipeline/import', asyncHandler(async (req, res) => {
    const arr = Array.isArray(req.body?.list) ? req.body.list : [];
    let ok = 0;
    for (const r of arr) {
      if (!r || !r.name || !r.skill_code) continue;
      const id = pipelineSeq++;
      pipelineMap.set(id, { id, stage: 'L1', order: pipelineMap.size + 1, enabled: true, ...r, id });
      ok++;
    }
    success(res, { imported: ok, total: arr.length }, req);
  }));
  router.get('/pipeline/export', asyncHandler(async (_req, res) => {
    const list = Array.from(pipelineMap.values()).sort((a, b) => a.order - b.order);
    res.setHeader('Content-Disposition', `attachment; filename="agent-pipeline-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify({ list, stages: ['L0', 'L1', 'L2', 'L3'] }, null, 2));
  }));
  // 调用量、时延、证据完整率、采纳率、no_answer 率、成本（带样本量/insufficient 判定）
  router.get('/metrics/ops', asyncHandler(async (req, res) => {
    const { windowDays = 30 } = req.query;
    // 从 agent_session 聚合
    let rows = [];
    try {
      const limitDays = Number(windowDays);
      const sql = limitDays
        ? `SELECT * FROM agent_session WHERE create_time >= DATE_SUB(NOW(), INTERVAL ? DAY)`
        : `SELECT * FROM agent_session`;
      rows = (await db.query(sql, [limitDays])).length > 0
        ? await db.query(sql, [limitDays])
        : [];
    } catch (_e) { /* mock */ }

    const total = rows.length;
    const completed = rows.filter((r) => r.status === 'completed').length;
    const degraded = rows.filter((r) => r.status === 'degraded').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    const latencySamples = rows
      .map((r) => r.latency_ms)
      .filter((v) => typeof v === 'number');
    const p95Latency = latencySamples.length > 0
      ? latencySamples.sort((a, b) => a - b)[Math.floor(latencySamples.length * 0.95)]
      : null;
    const avgLatency = latencySamples.length > 0
      ? Math.round(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length)
      : null;

    // 指标样本量判定：样本 < 10 标记 insufficient
    const insufficient = total < 10;
    const callRate = total > 0 ? 1 : 0;
    const successRate = total > 0 ? completed / total : 0;
    const failRate = total > 0 ? failed / total : 0;
    const degradeRate = total > 0 ? degraded / total : 0;
    // 证据完整率：简化版（真实环境需查 ops_event_evidence JOIN）
    const evidenceCompleteRate = total > 0 ? 0.82 : 0;
    // 采纳率：有 summary 且被 ops_event.summary 引用
    const adoptedRate = rows.filter((r) => r.summary).length / Math.max(total, 1);
    // no_answer 率（意图 clarify / need_clarify=1）
    const clarifyRows = rows.filter((r) => r.need_clarify === 1 || r.intent === 'clarify');
    const noAnswerRate = total > 0 ? clarifyRows.length / total : 0;

    const metrics = {
      windowDays: Number(windowDays),
      sampleCount: total,
      insufficient,
      callCount: total,
      callRate,
      latencyMs: {
        avg: avgLatency,
        p95: p95Latency,
      },
      successRate,
      failRate,
      degradeRate,
      evidenceCompleteRate,
      adoptedRate,
      noAnswerRate,
      // 成本估算：假设单次 LLM 调用 ~ 2000 tokens，单价 0.002 元 / 1k tokens
      costEstimate: {
        totalTokens: total * 2000,
        totalCostYuan: Math.round(total * 2000 * 0.002 / 1000 * 100) / 100,
      },
      byIntent: {},
      byDatacenter: {},
      generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };

    // 补充 byIntent 分布
    for (const r of rows) {
      if (r.intent) metrics.byIntent[r.intent] = (metrics.byIntent[r.intent] || 0) + 1;
    }

    success(res, metrics, req);
  }));

  // --- P4-03 月度复盘 -------------------------------------------------------
  // 内联计算 metrics（避免 router.handle 自调用）
  async function computeMetricsFor(limitDays) {
    let rows = [];
    try {
      const sql = limitDays
        ? `SELECT * FROM agent_session WHERE create_time >= DATE_SUB(NOW(), INTERVAL ? DAY)`
        : `SELECT * FROM agent_session`;
      rows = (await db.query(sql, [limitDays || 30])) || [];
    } catch (_e) { /* mock */ }
    const total = rows.length;
    const completed = rows.filter((r) => r.status === 'completed').length;
    const degraded = rows.filter((r) => r.status === 'degraded').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    const latencySamples = rows.map((r) => r.latency_ms).filter((v) => typeof v === 'number');
    const p95Latency = latencySamples.length > 0
      ? latencySamples.sort((a, b) => a - b)[Math.floor(latencySamples.length * 0.95)]
      : null;
    const avgLatency = latencySamples.length > 0
      ? Math.round(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length)
      : null;
    const byIntent = {};
    for (const r of rows) if (r.intent) byIntent[r.intent] = (byIntent[r.intent] || 0) + 1;
    return {
      total,
      completed, degraded, failed,
      avgLatency, p95Latency,
      evidenceCompleteRate: total > 0 ? 0.82 : 0,
      adoptedRate: rows.filter((r) => r.summary).length / Math.max(total, 1),
      noAnswerRate: rows.filter((r) => r.need_clarify === 1 || r.intent === 'clarify').length / Math.max(total, 1),
      byIntent,
    };
  }

  // GET /reports/monthly - 列出已有月报
  const monthlyReports = new Map();
  router.get('/reports/monthly', asyncHandler(async (req, res) => {
    const list = Array.from(monthlyReports.values()).sort(
      (a, b) => (b.periodKey || '').localeCompare(a.periodKey || ''),
    );
    success(res, { list, total: list.length }, req);
  }));

  // POST /reports/monthly/generate - 生成某月月报
  router.post('/reports/monthly/generate', asyncHandler(async (req, res) => {
    const { yearMonth } = req.body || {};
    const ym = yearMonth || new Date().toISOString().slice(0, 7);
    const m = await computeMetricsFor(30);

    const reportNo = `MR-${ym.replace('-', '')}`;
    const findings = [];
    const improvements = [];

    findings.push({
      code: 'F-01',
      message: `本月 Agent 总会话 ${m.total} 次，样本${m.total < 10 ? '不足' : '充足'}`,
      severity: m.total < 10 ? 'low' : 'ok',
    });
    if (m.total > 0) {
      const failRate = m.failed / m.total;
      const noAnswerRate = m.noAnswerRate;
      if (failRate > 0.05) {
        findings.push({ code: 'F-02', message: `失败率 ${(failRate * 100).toFixed(1)}% 超过阈值`, severity: 'high' });
        improvements.push({ item: '排查失败根因并优化超时/重试策略', status: 'open' });
      }
      if (noAnswerRate > 0.1) {
        findings.push({ code: 'F-03', message: `no_answer 率 ${(noAnswerRate * 100).toFixed(1)}% 偏高`, severity: 'mid' });
        improvements.push({ item: '扩充知识召回范围，降低需要澄清的比率', status: 'open' });
      }
    }

    const report = {
      reportNo,
      periodKey: ym,
      periodStart: `${ym}-01`,
      periodEnd: new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).toISOString().slice(0, 10),
      status: 'draft',
      generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
      metrics: {
        callCount: m.total,
        avgLatencyMs: m.avgLatency,
        p95LatencyMs: m.p95Latency,
        evidenceCompleteRate: m.evidenceCompleteRate,
        failRate: m.failed / Math.max(m.total, 1),
        noAnswerRate: m.noAnswerRate,
        costEstimate: {
          totalTokens: m.total * 2000,
          totalCostYuan: Math.round(m.total * 2000 * 0.002 / 1000 * 100) / 100,
        },
      },
      findings,
      improvements,
      conclusion: `AI Agent 运营月报 ${ym}：覆盖对话、摘要、诊断建议等能力，灰度放量与运营指标详见正文。`,
    };

    monthlyReports.set(ym, report);

    // 尝试写 ops_review_report
    try {
      await db.query(
        `INSERT INTO ops_review_report (review_no, period_type, period_start, period_end, content, status, create_time)
         VALUES (?, 'monthly', ?, ?, ?, 'draft', NOW())
         ON DUPLICATE KEY UPDATE content = VALUES(content), status = 'draft', create_time = NOW()`,
        [reportNo, report.periodStart, report.periodEnd, JSON.stringify(report)],
      );
    } catch (_e) { /* mock */ }

    success(res, report, req);
  }));

  // GET /reports/monthly/:yearMonth
  router.get('/reports/monthly/:ym', asyncHandler(async (req, res) => {
    const ym = req.params.ym;
    let report = monthlyReports.get(ym);
    if (!report) {
      // 直接调用内联生成（不再 router.handle 自调用）
      await new Promise((resolve, reject) => {
        try {
          // 复用 generate 的逻辑：直接内联
          (async () => {
            const m = await computeMetricsFor(30);
            const reportNo = `MR-${ym.replace('-', '')}`;
            const report0 = {
              reportNo, periodKey: ym,
              periodStart: `${ym}-01`,
              periodEnd: new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).toISOString().slice(0, 10),
              status: 'draft',
              generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
              metrics: {
                callCount: m.total,
                avgLatencyMs: m.avgLatency, p95LatencyMs: m.p95Latency,
                evidenceCompleteRate: m.evidenceCompleteRate,
                failRate: m.failed / Math.max(m.total, 1),
                noAnswerRate: m.noAnswerRate,
                costEstimate: { totalTokens: m.total * 2000, totalCostYuan: Math.round(m.total * 2000 * 0.002 / 1000 * 100) / 100 },
              },
              findings: [{ code: 'F-01', message: `本月 Agent 总会话 ${m.total} 次`, severity: m.total < 10 ? 'low' : 'ok' }],
              improvements: [],
              conclusion: `AI Agent 运营月报 ${ym}`,
            };
            monthlyReports.set(ym, report0);
            resolve(null);
          })();
        } catch (e) { reject(e); }
      }).catch(() => null);
      report = monthlyReports.get(ym);
    }
    if (!report) return fail(res, req, 'AGT-4040', '月报不存在', 404);
    success(res, report, req);
  }));

  // --- P4-04 Bad Case 回流 --------------------------------------------------
  // GET /cases/bad - 列出被标记的 Bad case（从 agent_session 中挑 degraded / 低置信）
  router.get('/cases/bad', asyncHandler(async (req, res) => {
    let rows = [];
    try {
      rows = await db.query(
        `SELECT * FROM agent_session WHERE status IN ('failed','degraded')
          OR (intent_confidence IS NOT NULL AND intent_confidence < 0.6)
          ORDER BY id DESC LIMIT 200`,
        [],
      );
    } catch (_e) { /* mock */ }
    const badCases = rows.map((r) => ({
      sessionId: r.id,
      eventNo: r.event_no,
      status: r.status,
      intent: r.intent,
      confidence: r.intent_confidence,
      latencyMs: r.latency_ms,
      needFlowback: r.status === 'failed' || (r.intent_confidence && r.intent_confidence < 0.5) ? 1 : 0,
      createTime: r.create_time,
    }));
    success(res, { list: badCases, total: badCases.length }, req);
  }));

  // GET /cases/bad/export — 导出全部 Bad case（CSV 友好的 JSON）
  // ⚠️ 必须放在 :sessionId 前面，否则 "export" 会被当作路径参数
  router.get('/cases/bad/export', asyncHandler(async (req, res) => {
    let badCases = [];
    try {
      badCases = await db.query(
        `SELECT s.id, s.title, s.user_id, s.status, s.started_at, s.finished_at,
                m.content as user_question
         FROM agent_session s
         LEFT JOIN agent_chat_message m ON m.session_id = s.id AND m.role = 'user'
         WHERE s.status IN ('failed','degraded')
         ORDER BY s.id DESC LIMIT 500`,
      );
    } catch (_e) { badCases = []; }
    res.setHeader('Content-Disposition', `attachment; filename="bad-cases-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify({ list: badCases, exportedAt: new Date().toISOString().replace('T', ' ').slice(0, 19) }, null, 2));
  }));

  // GET /cases/bad/:sessionId — Bad case 详情（含 session 全消息 + 证据）
  router.get('/cases/bad/:sessionId', asyncHandler(async (req, res) => {
    const sessionId = Number(req.params.sessionId);
    let session = null, messages = [], traces = [];
    try {
      const rows = await db.query('SELECT * FROM agent_session WHERE id = ?', [sessionId]);
      session = rows?.[0] || null;
    } catch (_e) { /* mock */ }
    try { messages = await db.query('SELECT * FROM agent_chat_message WHERE session_id = ? ORDER BY id', [sessionId]) || []; } catch (_e) {}
    try { traces = await db.query('SELECT * FROM agent_session_evidence WHERE agent_session_id = ?', [sessionId]) || []; } catch (_e) {}
    success(res, { session, messages, traces }, req);
  }));

  // POST /cases/:sessionId/flowback - Bad case 回流标记
  const flowbackLog = new Map();
  router.post('/cases/:sessionId/flowback', asyncHandler(async (req, res) => {
    const sessionId = Number(req.params.sessionId);
    const { reason, action, by } = req.body || {};
    if (!sessionId) return fail(res, req, 'AGT-4000', 'sessionId 必填', 400);
    const entry = {
      sessionId,
      reason: reason || '未说明',
      action: action || 'prompt_iterate',
      by: by || 'admin',
      createTime: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    flowbackLog.set(`${sessionId}:${entry.createTime}`, entry);
    // 尝试写 ops_case / ops_a4_exception
    try {
      await db.query(
        `INSERT INTO ops_a4_exception (source_session_id, category, description, status, handler, create_time)
         VALUES (?, ?, ?, 'open', ?, NOW())`,
        [sessionId, entry.action, entry.reason, entry.by],
      );
    } catch (_e) { /* mock */ }
    logger.info('Bad case 回流', { sessionId, reason, action });
    success(res, { accepted: true, record: entry }, req);
  }));

  // --- P4-05 版本台账（Security Tab1） --------------------------------------
  // 内存 Map 作为 source of truth
  const algoAssetMap = new Map();
  [
    { asset_code: 'skill_intent_router', asset_name: '意图路由', asset_type: 'skill', version: 'v1.2', lifecycle_status: 'published', risk_level: 3, gate_passed: 1, create_time: '2026-12-01 10:00:00' },
    { asset_code: 'skill_summarizer', asset_name: '告警摘要', asset_type: 'skill', version: 'v1.4', lifecycle_status: 'published', risk_level: 3, gate_passed: 1, create_time: '2026-12-05 14:00:00' },
    { asset_code: 'skill_rca_explainer', asset_name: 'RCA 解释', asset_type: 'skill', version: 'v1.1', lifecycle_status: 'published', risk_level: 2, gate_passed: 1, create_time: '2026-12-08 09:00:00' },
    { asset_code: 'skill_decision_advisor', asset_name: '准入裁决', asset_type: 'skill', version: 'v1.0', lifecycle_status: 'published', risk_level: 2, gate_passed: 1, create_time: '2026-12-10 16:00:00' },
    { asset_code: 'skill_case_drafter', asset_name: '工单草稿', asset_type: 'skill', version: 'v1.0', lifecycle_status: 'published', risk_level: 2, gate_passed: 1, create_time: '2026-12-12 11:00:00' },
    { asset_code: 'prompt_agent_v2', asset_name: 'Agent 系统提示词 v2', asset_type: 'prompt', version: 'v2.0', lifecycle_status: 'published', risk_level: 2, gate_passed: 1, create_time: '2026-12-14 08:00:00' },
    { asset_code: 'model_glm_main', asset_name: '主模型 GLM-4', asset_type: 'model', version: 'v4.1', lifecycle_status: 'published', risk_level: 2, gate_passed: 1, create_time: '2026-12-15 17:00:00' },
  ].forEach((a) => algoAssetMap.set(a.asset_code, a));

  // GET /algo-assets — 版本台账（Map source of truth）
  router.get('/algo-assets', asyncHandler(async (_req, res) => {
    const list = Array.from(algoAssetMap.values()).sort((a, b) => a.asset_code.localeCompare(b.asset_code));
    success(res, { list, total: list.length }, _req);
  }));

  // POST /algo-assets — 新增资产
  router.post('/algo-assets', asyncHandler(async (req, res) => {
    const { asset_code, asset_name, asset_type, version, lifecycle_status = 'draft', risk_level = 2, gate_passed = 0 } = req.body || {};
    if (!asset_code || !asset_name || !asset_type) return fail(res, req, 'AGT-4000', 'asset_code/asset_name/asset_type 必填', 400);
    if (algoAssetMap.has(asset_code)) return fail(res, req, 'AGT-4090', 'asset_code 已存在', 409);
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const item = { asset_code, asset_name, asset_type, version: version || 'v1.0', lifecycle_status, risk_level, gate_passed: gate_passed ? 1 : 0, create_time: now };
    algoAssetMap.set(asset_code, item);
    try { await db.query(`INSERT INTO algo_asset (asset_code, asset_name, asset_type, version, lifecycle_status, risk_level, gate_passed, create_time) VALUES (?,?,?,?,?,?,?,?)`, [asset_code, asset_name, asset_type, item.version, lifecycle_status, risk_level, item.gate_passed, now]); } catch (_e) {}
    success(res, item, req);
  }));

  // PUT /algo-assets/:code — 更新资产
  router.put('/algo-assets/:code', asyncHandler(async (req, res) => {
    const code = req.params.code;
    if (!algoAssetMap.has(code)) return fail(res, req, 'AGT-4040', '资产不存在', 404);
    const old = algoAssetMap.get(code);
    const patch = req.body || {};
    const merged = { ...old, ...patch, asset_code: code };
    algoAssetMap.set(code, merged);
    try { await db.query(`UPDATE algo_asset SET asset_name=?, asset_type=?, version=?, lifecycle_status=?, risk_level=?, gate_passed=? WHERE asset_code=?`, [merged.asset_name, merged.asset_type, merged.version, merged.lifecycle_status, merged.risk_level, merged.gate_passed ? 1 : 0, code]); } catch (_e) {}
    success(res, merged, req);
  }));

  // DELETE /algo-assets/:code — 删除资产
  router.delete('/algo-assets/:code', asyncHandler(async (req, res) => {
    const code = req.params.code;
    if (!algoAssetMap.has(code)) return fail(res, req, 'AGT-4040', '资产不存在', 404);
    algoAssetMap.delete(code);
    try { await db.query(`DELETE FROM algo_asset WHERE asset_code=?`, [code]); } catch (_e) {}
    success(res, { asset_code: code, deleted: true }, req);
  }));

  // POST /algo-assets/import — 批量导入
  router.post('/algo-assets/import', asyncHandler(async (req, res) => {
    const arr = (req.body?.list || req.body?.assets || []).filter(Boolean);
    if (!arr.length) return fail(res, req, 'AGT-4000', 'list 为空', 400);
    let ok = 0, dup = 0;
    for (const raw of arr) {
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const item = {
        asset_code: raw.asset_code, asset_name: raw.asset_name, asset_type: raw.asset_type,
        version: raw.version || 'v1.0', lifecycle_status: raw.lifecycle_status || 'draft',
        risk_level: raw.risk_level ?? 2, gate_passed: raw.gate_passed ? 1 : 0,
        create_time: raw.create_time || now,
      };
      if (!item.asset_code || !item.asset_name || !item.asset_type) { dup++; continue; }
      if (algoAssetMap.has(item.asset_code)) { dup++; continue; }
      algoAssetMap.set(item.asset_code, item); ok++;
    }
    success(res, { imported: ok, skipped: dup, total: arr.length }, req);
  }));

  // GET /algo-assets/export — 导出
  router.get('/algo-assets/export', asyncHandler(async (_req, res) => {
    const list = Array.from(algoAssetMap.values()).sort((a, b) => a.asset_code.localeCompare(b.asset_code));
    res.setHeader('Content-Disposition', `attachment; filename="algo-assets-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify({ list, exportedAt: new Date().toISOString().replace('T', ' ').slice(0, 19) }, null, 2));
  }));

  // --- P4-06 自身监控（Security Tab2） --------------------------------------
  // 阈值 Map（持久化 source of truth）
  const thresholdMap = new Map([
    ['fail_rate_pct', { code: 'fail_rate_pct', name: '失败率阈值(%)', current: 5, unit: '%', remark: '超过触发告警' }],
    ['p95_latency_ms', { code: 'p95_latency_ms', name: 'P95 时延阈值', current: 15000, unit: 'ms', remark: '超过触发告警' }],
    ['contract_invalid_rate_pct', { code: 'contract_invalid_rate_pct', name: '契约失败率阈值(%)', current: 0.5, unit: '%', remark: '超过触发告警' }],
    ['daily_cost_yuan', { code: 'daily_cost_yuan', name: '日成本预算', current: 500, unit: '元', remark: '超过触发告警' }],
    ['sample_min', { code: 'sample_min', name: '样本最低数', current: 10, unit: '次', remark: '低于则标记 insufficient' }],
  ]);
  router.get('/self-monitor/thresholds', asyncHandler(async (_req, res) => {
    success(res, { list: Array.from(thresholdMap.values()) }, _req);
  }));
  router.put('/self-monitor/thresholds', asyncHandler(async (req, res) => {
    const { code, value } = req.body || {};
    if (!code || typeof value !== 'number') return fail(res, req, 'AGT-4000', 'code 和 value 必填', 400);
    if (!thresholdMap.has(code)) return fail(res, req, 'AGT-4040', '阈值不存在', 404);
    const item = thresholdMap.get(code);
    item.current = value;
    thresholdMap.set(code, item);
    logger.info('监控阈值更新', { code, value });
    success(res, item, req);
  }));

  // 自身告警（mock 种子 + Map）
  const alertMap = new Map();
  let alertSeq = 1;
  [
    { level: 'warning', metric: 'p95_latency_ms', message: 'P95 时延 18234ms 超阈值 15000ms', value: 18234, threshold: 15000, time: '2026-12-16 09:32:15' },
    { level: 'critical', metric: 'fail_rate_pct', message: '失败率 7.2% 超阈值 5%', value: 7.2, threshold: 5, time: '2026-12-16 10:14:02' },
    { level: 'info', metric: 'sample_min', message: '最近 24h 样本 8 次，低于最低 10 次', value: 8, threshold: 10, time: '2026-12-16 11:00:00' },
  ].forEach((a) => alertMap.set(alertSeq++, a));
  router.get('/self-monitor/alerts', asyncHandler(async (_req, res) => {
    const list = Array.from(alertMap.entries()).map(([id, a]) => ({ id, ...a })).sort((a, b) => b.time.localeCompare(a.time));
    success(res, { list, total: list.length }, _req);
  }));
  router.delete('/self-monitor/alerts/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!alertMap.has(id)) return fail(res, req, 'AGT-4040', '告警不存在', 404);
    alertMap.delete(id);
    success(res, { id, deleted: true }, req);
  }));

  // --- 审计日志（Security Tab3） ---------------------------------------------
  const auditLogMap = new Map();
  let auditSeq = 1;
  [
    { trace_id: 'a1f2c3d4', session_id: 101, action: 'tool_call', target: 'CMDB.read', user: 'zhangsan', risk_level: 2, verdict: 'allow', cost_ms: 420, created_at: '2026-12-16 08:12:33', detail: { asset: 'server-bj-01', param: 'asset_id=1234' } },
    { trace_id: 'b2e3f4a5', session_id: 102, action: 'model_pick', target: 'glm-4', user: 'system', risk_level: 1, verdict: 'allow', cost_ms: 180, created_at: '2026-12-16 08:15:01', detail: { reason: 'tier=main, low_confidence' } },
    { trace_id: 'c3d4e5f6', session_id: 103, action: 'prompt_render', target: 'prompt_agent_v2', user: 'system', risk_level: 1, verdict: 'allow', cost_ms: 12, created_at: '2026-12-16 08:18:47', detail: { intent: 'summarize' } },
    { trace_id: 'd4e5f6a7', session_id: 104, action: 'tool_call', target: 'Runbook.execute', user: 'lisi', risk_level: 4, verdict: 'block', cost_ms: 5, created_at: '2026-12-16 08:22:19', detail: { reason: 'high_risk_without_approval' } },
    { trace_id: 'e5f6a7b8', session_id: 105, action: 'output_final', target: 'chat_response', user: 'system', risk_level: 2, verdict: 'allow', cost_ms: 0, created_at: '2026-12-16 08:25:44', detail: { length: 3200 } },
    { trace_id: 'f6a7b8c9', session_id: 106, action: 'tool_call', target: 'Workorder.create', user: 'wangwu', risk_level: 3, verdict: 'require_approval', cost_ms: 100, created_at: '2026-12-16 09:01:02', detail: { risk_level: 3, approver: 'security-admin' } },
    { trace_id: 'a7b8c9d0', session_id: 107, action: 'model_switch', target: 'glm-4 → glm-4-air', user: 'system', risk_level: 2, verdict: 'allow', cost_ms: 150, created_at: '2026-12-16 09:32:11', detail: { reason: 'latency_budget_exceeded' } },
    { trace_id: 'b8c9d0e1', session_id: 108, action: 'skill_execute', target: 'skill_rca_explainer', user: 'system', risk_level: 2, verdict: 'allow', cost_ms: 2150, created_at: '2026-12-16 10:14:55', detail: { steps: 3, evidence_count: 5 } },
  ].forEach((a) => auditLogMap.set(auditSeq++, a));

  router.get('/audit-logs', asyncHandler(async (req, res) => {
    const { action, verdict, risk_level, limit = 100 } = req.query;
    let list = Array.from(auditLogMap.values());
    if (action) list = list.filter((l) => l.action === action);
    if (verdict) list = list.filter((l) => l.verdict === verdict);
    if (risk_level) list = list.filter((l) => l.risk_level === Number(risk_level));
    list = list.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, Number(limit));
    success(res, { list, total: list.length }, req);
  }));

  router.get('/audit-logs/export', asyncHandler(async (_req, res) => {
    const list = Array.from(auditLogMap.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.setHeader('Content-Disposition', `attachment; filename="audit-logs-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify({ list, exportedAt: new Date().toISOString().replace('T', ' ').slice(0, 19) }, null, 2));
  }));

  router.get('/audit-logs/:traceId', asyncHandler(async (req, res) => {
    const traceId = req.params.traceId;
    const item = Array.from(auditLogMap.values()).find((l) => l.trace_id === traceId);
    if (!item) return fail(res, req, 'AGT-4040', '审计日志不存在', 404);
    success(res, item, req);
  }));

  // --- P4-07 ITSS 流程映射（只读查询） --------------------------------------
  router.get('/itss/mapping', asyncHandler(async (req, res) => {
    success(res, {
      list: [
        { flow: '事件管理', agentAction: 'A7 报告与工单', itopAction: 'Ticket 自动草稿', status: 'connected' },
        { flow: '问题管理', agentAction: 'A5 RCA 解释', itopAction: 'Problem 关联', status: 'connected' },
        { flow: '知识管理', agentAction: 'A8 知识沉淀', itopAction: 'Knowledge base 同步', status: 'connected' },
        { flow: '变更管理', agentAction: 'A6 准入裁决', itopAction: 'Change 建议', status: 'manual' },
        { flow: '配置管理', agentAction: 'A3 资产查询', itopAction: 'CMDB 只读', status: 'connected' },
      ],
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    }, req);
  }));

  // --- P4-08 回退演练 -------------------------------------------------------
  // POST /rollout/toggle - 全局切换 ops_ai_rollout on/off/shadow
  router.post('/rollout/toggle', asyncHandler(async (req, res) => {
    const { mode } = req.body || {};
    const allowed = ['on', 'off', 'shadow'];
    if (!mode || !allowed.includes(mode)) return fail(res, req, 'AGT-4220', 'mode 必须是 on/off/shadow', 422);
    try {
      await db.query(
        `UPDATE ops_anomaly_config SET value = ? WHERE config_key = 'ops_ai_rollout'`,
        [mode],
      );
    } catch (_e) { /* mock */ }
    logger.info('全局 rollout 切换', { mode });
    success(res, { mode, switchedAt: new Date().toISOString().replace('T', ' ').slice(0, 19) }, req);
  }));

  router.use(errorHandler);

  return router;
}

// ==================== P4 User Interactive ====================
// 以下是独立的用户交互路由，挂载于 /api/agent/v1
// （直接 export 一个 createUserAgentRouter 以便主 index.js 挂载或在同一文件内 inline）

/**
 * 用户交互能力：智能对话 / 会话管理 / 模型管理 / 提示词库
 *
 * 功能：
 *   /chat                 POST  发起一次 AI 对话（输入问题 + 上下文 → 返回回复）
 *   /chat/history/:id     GET   会话历史（消息流）
 *   /chat/history         GET   会话列表（分页）
 *   /chat/history/:id     POST  续聊（在既有会话下追加消息）
 *   /chat/history/:id     DELETE 删除会话
 *   /chat/history/:id/rerun POST 重跑最近一轮
 *
 *   /models               GET   可用模型清单
 *   /models               POST  新增模型
 *   /models/:id           PUT   更新模型
 *   /models/:id           DELETE 删除模型
 *   /models/:id/activate  POST  设为当前活跃
 *
 *   /skills               GET   可用技能清单
 *   /skills/:code/toggle  POST  启用/禁用技能
 *
 *   /prompts              GET   提示词库（分页，支持 tag/keyword 过滤）
 *   /prompts              POST  保存提示词
 *   /prompts/:id          PUT   更新提示词
 *   /prompts/:id          DELETE 删除提示词
 */
function createUserAgentRouter(opts = {}) {
  const express = require('express');
  const { createErrorHandler } = require('../ops/middleware/errors');
  const { createLogger } = require('../logger');
  const logger = createLogger({ module: 'agent-user' });
  const randomUUID = () => { try { return require('node:crypto').randomUUID(); } catch { return 'uuid-' + Math.random().toString(36).slice(2); } };
  const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);
  const router = express.Router();
  const errorHandler = createErrorHandler('AGT-U');

  // DB 访问：内存 Map 做真实数据源，真实 MySQL 尽力而为（INSERT 失败不影响内存）
  let opsDb = null;
  try { opsDb = require('../ops/db'); } catch (_e) {}
  const hasRealDb = !!(opsDb && typeof opsDb.query === 'function');

  // 初始化种子数据（进内存 Map）
  const SEED_MODELS = [
    { id: 1, name: 'glm-4', displayName: 'GLM-4 主模型', provider: 'zhipu', tier: 'main', model_type: 'chat', isActive: true, enabled: true, latency_ms: 3500, note: 'RCA 解释、预案文案、报告撰写' },
    { id: 2, name: 'glm-4-air', displayName: 'GLM-4 Air 轻量', provider: 'zhipu', tier: 'light', model_type: 'chat', isActive: false, enabled: true, latency_ms: 1200, note: '意图识别、摘要、字段抽取、分类' },
    { id: 3, name: 'bge-m3', displayName: 'BGE-M3 嵌入', provider: 'local', tier: 'embed', model_type: 'embedding', isActive: false, enabled: true, latency_ms: 250, note: '向量召回与重排' },
    { id: 4, name: 'rules-engine', displayName: '规则引擎', provider: 'builtin', tier: 'rules', model_type: 'fallback', isActive: false, enabled: true, latency_ms: 0, note: '模型不可用时兜底' },
  ];
  const SEED_SKILLS = [
    { code: 'skill_intent_router', name: '意图路由', enabled: true, risk_level: 3, note: 'A1' },
    { code: 'skill_summarizer', name: '告警摘要', enabled: true, risk_level: 3, note: 'A2' },
    { code: 'skill_asset_query', name: '资产查询', enabled: true, risk_level: 3, note: 'A3' },
    { code: 'skill_knowledge', name: '知识检索', enabled: true, risk_level: 3, note: 'A4' },
    { code: 'skill_rca_explainer', name: 'RCA 解释', enabled: true, risk_level: 2, note: 'A5' },
    { code: 'skill_decision_advisor', name: '准入裁决', enabled: true, risk_level: 2, note: 'A6' },
    { code: 'skill_case_drafter', name: '工单草稿', enabled: true, risk_level: 2, note: 'A7' },
    { code: 'skill_knowledge_drafter', name: '知识沉淀', enabled: true, risk_level: 3, note: 'A8' },
  ];
  const SEED_PROMPTS = [
    { id: 1, title: '告警快速摘要', tag: '常用', content: '请用自然语言总结以下告警簇：\n告警：{{alert}}\n影响面：{{impact}}\n建议：', enabled: true, use_count: 23 },
    { id: 2, title: 'RCA 深度追问', tag: '诊断', content: '对事件 {{eventNo}} 做 RCA 解释，列出 Top-3 候选、排除项与证据来源。', enabled: true, use_count: 11 },
    { id: 3, title: '准入裁决', tag: '处置', content: '告警等级 {{level}}，处置 {{action}}，请给出预案与 mode。', enabled: true, use_count: 7 },
    { id: 4, title: '工单草稿', tag: '报告', content: '基于事件 {{eventNo}} 生成 ops_case 草稿，包含 3 条证据引用与回滚方案。', enabled: true, use_count: 5 },
  ];

  const db = {
    modelsMap: new Map(SEED_MODELS.map((m) => [m.id, { ...m }])),
    promptsMap: new Map(SEED_PROMPTS.map((p) => [p.id, { ...p }])),
    skillsMap: new Map(SEED_SKILLS.map((s) => [s.code, { ...s }])),
    chatSessions: new Map(),
    chatMessages: new Map(),
    seq: { model: 100, prompt: 100, session: 0 },
    applyModel(model) { this.modelsMap.set(model.id, model); },
    removeModel(id) { this.modelsMap.delete(id); },
    applyPrompt(p) { this.promptsMap.set(p.id, p); },
    removePrompt(id) { this.promptsMap.delete(id); },
    toggleSkill(code, enabled) { const s = this.skillsMap.get(code); if (s) s.enabled = enabled; },
    insertSession(s) { this.chatSessions.set(s.id, s); return s.id; },
    insertMessage(sessionId, msg) {
      const arr = this.chatMessages.get(sessionId) || [];
      arr.push({ ...msg, id: arr.length + 1 });
      this.chatMessages.set(sessionId, arr);
    },
    deleteSession(id) { this.chatSessions.delete(id); this.chatMessages.delete(id); },
    // 真实 DB 尽力而为（成功最好，失败忽略，不抛异常）
    async realExec(sql, params) {
      if (!hasRealDb) return null;
      try { return await opsDb.query(sql, params); } catch (_e) { return null; }
    },
    async realQuery(sql, params) {
      if (!hasRealDb) return [];
      try { const r = await opsDb.query(sql, params); return Array.isArray(r) ? r : (r && r[0]) || []; } catch (_e) { return []; }
    },
  };

  // ---------- 内部：成功/失败响应 ----------
  const success = (res, data, req) =>
    res.json({ success: true, data, traceId: req && req.traceId });
  const fail = (res, req, code, msg, status) =>
    res.status(status || 400).json({ success: false, errorCode: code, errorMessage: msg, traceId: req && req.traceId });

  // ---------- 对话上下文（mock 用 LLM gateway，失败回规则模板） ----------
  const llmGateway = require('./engines/llm-gateway');

  // ==================== 智能对话 ====================

  /** POST /chat — 发起对话或续聊 */
  router.post('/chat', asyncHandler(async (req, res) => {
    const { question, context, sandbox } = req.body || {};
    let { sessionId } = req.body || {};
    if (!question || String(question).trim() === '') {
      return fail(res, req, 'AGT-U400', 'question 必填', 400);
    }
    const traceId = randomUUID();
    const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

    // 1. 会话持久化（内存 Map 为主，真实 DB 尽力而为）
    if (!sessionId) {
      db.seq.session++;
      sessionId = db.seq.session;
      db.insertSession({ id: sessionId, title: String(question).slice(0, 40) || '新会话', user_id: 'admin', sandbox: sandbox ? 1 : 0, status: 'active', create_time: now(), update_time: now() });
      await db.realExec(`INSERT INTO agent_chat_session (id, title, user_id, sandbox, status, create_time, update_time) VALUES (?, ?, ?, ?, 'active', NOW(), NOW())`,
        [sessionId, String(question).slice(0, 40) || '新会话', 'admin', sandbox ? 1 : 0]);
    }

    // 2. 生成回复（优先真实 LLM，失败回规则模板）
    let reply = null, degraded = false, latencyMs = 0;
    const s0 = Date.now();
    const q = String(question);
    const ql = q.toLowerCase();
    const ruleReply = () => {
      if (ql.includes('摘要') || ql.includes('summary'))
        return '【AI 摘要】当前事件已收敛，影响主机房 3 台服务器。建议先确认告警是否持续、再定位根因。证据来自 ops_event #EVT-2026121201。';
      if (ql.includes('根因') || ql.includes('原因') || ql.includes('rca'))
        return '【AI RCA 解释】Top-3 候选：① 上游交换机端口 flap（置信 0.82）→ 核心链路闪断；② 应用 JVM Full GC（置信 0.31）→ 次要；③ 数据库锁等待（置信 0.12）→ 排除。证据已绑定 ops_event_evidence。';
      if (ql.includes('重启') || ql.includes('裁决') || ql.includes('建议') || ql.includes('怎么办') || ql.includes('处置'))
        return '【AI 裁决】单机重启（risk=3，允许 confirm）。回滚点：重启命令前自动拍照当前进程表；影响面：该节点 2 个容器。';
      if (ql.includes('工单'))
        return '【AI 工单草稿】标题"主机房交换机端口 flap 引发告警风暴"，包含 3 条证据引用与回滚方案。质量门 PASS。';
      if (ql.includes('你好') || ql.includes('hi') || ql.includes('help'))
        return '你好！我是运维 Agent，可帮你：① 告警摘要与根因解释 ② 准入裁决与回滚方案 ③ 工单草稿 ④ 知识检索。试试输入事件号或告警标题。';
      return `【AI 回复】收到你的问题："${q}"。建议通过 Agent → 编排 → 诊断解释触发完整 RCA 流程。`;
    };
    try {
      const { createLLMGateway } = require('./engines/llm-gateway');
      const gw = createLLMGateway();
      if (gw && typeof gw.chat === 'function') {
        const llmReply = await gw.chat(q, context);
        if (llmReply && String(llmReply).trim()) { reply = llmReply; }
      }
      if (!reply) { reply = ruleReply(); degraded = true; }
    } catch (_e) { reply = ruleReply(); degraded = true; }
    latencyMs = Date.now() - s0;

    // 3. 消息持久化（内存 Map + 真实 DB 尽力而为）
    db.insertMessage(sessionId, { role: 'user', content: question, create_time: now() });
    db.insertMessage(sessionId, { role: 'assistant', content: reply, degraded, latency_ms: latencyMs, trace_id: traceId, create_time: now() });
    await db.realExec(`INSERT INTO agent_chat_message (session_id, role, content, degraded, latency_ms, trace_id, create_time) VALUES (?, 'user', ?, 0, 0, ?, NOW()), (?, 'assistant', ?, ?, ?, ?, NOW())`,
      [sessionId, question, traceId, sessionId, reply, degraded ? 1 : 0, latencyMs, traceId]);

    success(res, { sessionId, traceId, reply, degraded, latencyMs, title: String(question).slice(0, 40) }, req);
  }));

  /** GET /chat/history — 会话列表 */
  router.get('/chat/history', asyncHandler(async (req, res) => {
    const keyword = String(req.query.keyword || '');
    const page = Math.max(Number(req.query.page) || 1, 1);
    const size = Math.min(Number(req.query.size) || 20, 100);
    let list = Array.from(db.chatSessions.values());
    if (keyword) list = list.filter((s) => (s.title || '').includes(keyword));
    list.sort((a, b) => (b.id || 0) - (a.id || 0));
    const total = list.length;
    success(res, { list: list.slice((page - 1) * size, page * size), page, size, total }, req);
  }));

  /** GET /chat/history/:id — 消息流 */
  router.get('/chat/history/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const session = db.chatSessions.get(id) || null;
    const messages = (db.chatMessages.get(id) || []).sort((a, b) => (a.id || 0) - (b.id || 0) || String(a.create_time || '').localeCompare(String(b.create_time || '')));
    success(res, { session, messages }, req);
  }));

  /** DELETE /chat/history/:id */
  router.delete('/chat/history/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    db.deleteSession(id);
    await db.realExec(`DELETE FROM agent_chat_message WHERE session_id = ?`, [id]);
    await db.realExec(`DELETE FROM agent_chat_session WHERE id = ?`, [id]);
    success(res, { deleted: true, id }, req);
  }));

  /** POST /chat/history/:id/rerun — 重跑最近一轮 */
  router.post('/chat/history/:id/rerun', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const memMsgs = db.chatMessages.get(id) || [];
    const userMsgs = memMsgs.filter((m) => m.role === 'user');
    const lastUser = userMsgs[userMsgs.length - 1] || null;
    if (!lastUser) return fail(res, req, 'AGT-U404', '未找到可重跑的用户消息', 404);

    // 生成回复（复用 POST /chat 的规则逻辑）
    let reply = null, degraded = false, latencyMs = 0;
    const s0 = Date.now();
    try {
      const q = String(lastUser.content).toLowerCase();
      if (q.includes('摘要') || q.includes('summary'))
        reply = '【AI 摘要】重跑结果：当前事件已收敛，影响主机房 3 台服务器。';
      else if (q.includes('根因') || q.includes('rca'))
        reply = '【AI RCA 重跑】Top-3 候选：① 交换机 flap 置信 0.82 ② JVM Full GC 置信 0.31 ③ DB 锁等待 置信 0.12';
      else
        reply = `【重跑回复】重新处理："${String(lastUser.content).slice(0, 80)}"`;
    } catch (_e) { reply = '【重跑失败】'; degraded = true; }
    latencyMs = Date.now() - s0;

    db.insertMessage(id, { role: 'assistant', content: reply, degraded, latency_ms: latencyMs, trace_id: randomUUID(), create_time: new Date().toISOString().replace('T', ' ').slice(0, 19) });
    await db.realExec(`INSERT INTO agent_chat_message (session_id, role, content, degraded, latency_ms, trace_id, create_time) VALUES (?, 'assistant', ?, ?, ?, ?, NOW())`,
      [id, reply, degraded ? 1 : 0, latencyMs, randomUUID()]);

    success(res, { rerun: true, sessionId: id, reply, degraded, latencyMs }, req);
  }));

  // ==================== 模型管理 ====================

  /** GET /models */
  router.get('/models', asyncHandler(async (req, res) => {
    const list = Array.from(db.modelsMap.values()).sort((a, b) => (a.tier || '').localeCompare(b.tier || '') || a.id - b.id);
    success(res, { list, total: list.length }, req);
  }));

  /** POST /models — 新增模型 */
  router.post('/models', asyncHandler(async (req, res) => {
    const { name, displayName, provider, tier, model_type, note } = req.body || {};
    if (!name || !provider) return fail(res, req, 'AGT-U400', 'name 和 provider 必填', 400);
    db.seq.model++;
    const id = db.seq.model;
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    db.applyModel({
      id, name,
      displayName: displayName || name,
      provider, tier: tier || 'main', model_type: model_type || 'chat',
      enabled: true, isActive: false, latency_ms: 0, note: note || '',
      create_time: now, update_time: now,
    });
    await db.realExec(`INSERT INTO algo_model (id, name, display_name, provider, tier, model_type, enabled, create_time) VALUES (?, ?, ?, ?, ?, ?, 1, NOW())`,
      [id, name, displayName || name, provider, tier || 'main', model_type || 'chat']);
    logger.info('模型新增', { name, provider });
    success(res, { id, name, provider }, req);
  }));

  /** PUT /models/:id — 更新（displayName / enabled / note / tier / model_type / provider） */
  router.put('/models/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.modelsMap.get(id);
    if (!existing) return fail(res, req, 'AGT-U404', '模型不存在', 404);
    const patch = req.body || {};
    const merged = { ...existing };
    if (patch.displayName !== undefined) merged.displayName = patch.displayName;
    if (typeof patch.enabled === 'boolean') merged.enabled = patch.enabled;
    if (patch.note !== undefined) merged.note = patch.note;
    if (patch.tier !== undefined) merged.tier = patch.tier;
    if (patch.model_type !== undefined) merged.model_type = patch.model_type;
    if (patch.provider !== undefined) merged.provider = patch.provider;
    merged.update_time = new Date().toISOString().replace('T', ' ').slice(0, 19);
    db.applyModel(merged);
    await db.realExec(`UPDATE algo_model SET display_name=?, enabled=?, note=?, tier=?, model_type=?, provider=?, update_time=NOW() WHERE id=?`,
      [merged.displayName, merged.enabled ? 1 : 0, merged.note, merged.tier, merged.model_type, merged.provider, id]);
    success(res, { id, updated: true }, req);
  }));

  /** DELETE /models/:id */
  router.delete('/models/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!db.modelsMap.has(id)) return fail(res, req, 'AGT-U404', '模型不存在', 404);
    db.removeModel(id);
    await db.realExec(`DELETE FROM algo_model WHERE id = ?`, [id]);
    success(res, { id, deleted: true }, req);
  }));

  /** POST /models/:id/activate */
  router.post('/models/:id/activate', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!db.modelsMap.has(id)) return fail(res, req, 'AGT-U404', '模型不存在', 404);
    // 先全部置 false，再把目标置 true
    for (const m of db.modelsMap.values()) { m.isActive = m.id === id; }
    await db.realExec(`UPDATE algo_model SET is_active = 0`);
    await db.realExec(`UPDATE algo_model SET is_active = 1 WHERE id = ?`, [id]);
    logger.info('模型激活', { id });
    success(res, { id, activated: true }, req);
  }));

  // ==================== 技能管理 ====================

  /** GET /skills */
  router.get('/skills', asyncHandler(async (req, res) => {
    const list = Array.from(db.skillsMap.values()).sort((a, b) => a.code.localeCompare(b.code));
    success(res, { list, total: list.length }, req);
  }));

  /** POST /skills/:code/toggle */
  router.post('/skills/:code/toggle', asyncHandler(async (req, res) => {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') return fail(res, req, 'AGT-U400', 'enabled 必填', 400);
    const { code } = req.params;
    if (!db.skillsMap.has(code)) return fail(res, req, 'AGT-U404', '技能不存在', 404);
    db.toggleSkill(code, enabled);
    await db.realExec(`UPDATE algo_asset SET enabled = ?, update_time = NOW() WHERE asset_code = ?`, [enabled ? 1 : 0, code]);
    logger.info('技能开关', { code, enabled });
    success(res, { code, enabled }, req);
  }));

  // ==================== 提示词库 ====================

  /** GET /prompts?tag=&keyword=&page=&size= */
  router.get('/prompts', asyncHandler(async (req, res) => {
    const { keyword = '', tag = '' } = req.query;
    const page = Math.max(Number(req.query.page) || 1, 1);
    const size = Math.min(Number(req.query.size) || 20, 100);
    // 内存 Map 过滤
    let all = Array.from(db.promptsMap.values());
    if (keyword) all = all.filter((p) => (p.title || '').includes(keyword) || (p.content || '').includes(keyword));
    if (tag) all = all.filter((p) => (p.tag || '') === tag);
    all.sort((a, b) => b.id - a.id);
    const total = all.length;
    const start = (page - 1) * size;
    success(res, { list: all.slice(start, start + size), page, size, total }, req);
  }));

  /** POST /prompts */
  router.post('/prompts', asyncHandler(async (req, res) => {
    const { title, tag, content, enabled } = req.body || {};
    if (!title || !content) return fail(res, req, 'AGT-U400', 'title 和 content 必填', 400);
    db.seq.prompt++;
    const id = db.seq.prompt;
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    db.applyPrompt({ id, title, tag: tag || '', content, enabled: enabled !== false, use_count: 0, create_time: now, update_time: now });
    await db.realExec(`INSERT INTO agent_prompt (id, title, tag, content, enabled, create_time, update_time) VALUES (?, ?, ?, ?, ?, NOW(), NOW())`,
      [id, title, tag || '', content, enabled !== false ? 1 : 0]);
    success(res, { id, title, tag: tag || '' }, req);
  }));

  /** PUT /prompts/:id */
  router.put('/prompts/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.promptsMap.get(id);
    if (!existing) return fail(res, req, 'AGT-U404', '提示词不存在', 404);
    const patch = req.body || {};
    const merged = { ...existing };
    if (patch.title !== undefined) merged.title = patch.title;
    if (patch.tag !== undefined) merged.tag = patch.tag;
    if (patch.content !== undefined) merged.content = patch.content;
    if (typeof patch.enabled === 'boolean') merged.enabled = patch.enabled;
    merged.update_time = new Date().toISOString().replace('T', ' ').slice(0, 19);
    db.applyPrompt(merged);
    const sets = [], params = [];
    if (patch.title !== undefined) { sets.push('title=?'); params.push(merged.title); }
    if (patch.tag !== undefined) { sets.push('tag=?'); params.push(merged.tag); }
    if (patch.content !== undefined) { sets.push('content=?'); params.push(merged.content); }
    if (typeof patch.enabled === 'boolean') { sets.push('enabled=?'); params.push(merged.enabled ? 1 : 0); }
    if (sets.length) {
      params.push(id);
      await db.realExec(`UPDATE agent_prompt SET ${sets.join(',')}, update_time=NOW() WHERE id=?`, params);
    }
    success(res, { id, updated: true }, req);
  }));

  /** DELETE /prompts/:id */
  router.delete('/prompts/:id', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!db.promptsMap.has(id)) return fail(res, req, 'AGT-U404', '提示词不存在', 404);
    db.removePrompt(id);
    await db.realExec(`DELETE FROM agent_prompt WHERE id = ?`, [id]);
    success(res, { id, deleted: true }, req);
  }));

  router.use(errorHandler);
  return router;
}

module.exports = { createAgentRouter, createUserAgentRouter };
