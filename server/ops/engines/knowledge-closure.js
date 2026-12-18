/**
 * I4 知识沉淀闭环：事件/工单关闭 → 案例提炼 → 知识入库 → RCA 引用。
 *
 * 幂等：
 *   - 案例编号由事件号派生（CASE-<eventNo>），同一事件只生成一个案例；
 *   - 知识编号由案例号派生（KB-CASE-<caseNo>），重复沉淀直接返回已有关联。
 */
const { query, withOpsTransaction } = require('../db');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');

function parseJson(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function truncate(text, length) {
  const value = String(text || '');
  return value.length > length ? value.slice(0, length) : value;
}

/** 由事件与执行结果提炼案例（纯函数） */
function buildCaseFromEvent(event = {}, execution = null, extra = {}) {
  const verified = Boolean(event.verifiedAt) && execution?.verifyStatus === 'passed';
  const resolution =
    extra.resolution ||
    (execution
      ? `执行 ${execution.runbookCode || execution.runbook_code || '-'}，状态 ${execution.status || '-'}，验证 ${execution.verifyStatus || execution.verify_status || '-'}`
      : null);
  return {
    caseNo: extra.caseNo || `CASE-${event.eventNo || event.event_no || event.id}`.slice(0, 48),
    eventId: event.id || null,
    executionId: execution?.id || null,
    ticketId: extra.ticketId || event.ticketId || event.ticket_id || null,
    sceneCode: event.sceneCode || event.scene_code || null,
    assetId: event.assetId || event.asset_id || null,
    symptom: event.symptom || null,
    rootCause: extra.rootCause || event.rootCause || event.root_cause || null,
    resolution,
    verified,
    status: verified ? 'published' : 'draft',
    closeTime: event.verifiedAt || event.verified_at || extra.closeTime || null,
    evidence: {
      eventType: event.eventType || event.event_type || null,
      impact: event.impact || null,
      execution: execution
        ? {
            id: execution.id,
            runbookCode: execution.runbookCode || execution.runbook_code || null,
            status: execution.status,
            verifyStatus: execution.verifyStatus || execution.verify_status || null,
            dryRun: Boolean(execution.dryRun ?? execution.dry_run),
          }
        : null,
    },
  };
}

async function closeCaseFromEvent({ eventId, executionId, operator = 'system', resolution } = {}) {
  const eventRows = await query('SELECT * FROM ops_event WHERE id = ? AND deleted = 0', [eventId]);
  const event = eventRows[0];
  if (!event) throw new OpsError('OPS-4107', '事件不存在', 404);
  let execution = null;
  if (executionId) {
    const rows = await query(
      'SELECT * FROM ops_execution WHERE id = ? AND event_id = ? AND deleted = 0',
      [executionId, eventId],
    );
    execution = rows[0] || null;
  } else {
    const rows = await query(
      `SELECT * FROM ops_execution WHERE event_id = ? AND deleted = 0
        ORDER BY (verify_status = 'passed') DESC, id DESC LIMIT 1`,
      [eventId],
    );
    execution = rows[0] || null;
  }
  const payload = buildCaseFromEvent(
    {
      id: event.id,
      eventNo: event.event_no,
      sceneCode: event.scene_code,
      assetId: event.asset_id,
      symptom: event.symptom,
      eventType: event.event_type,
      impact: parseJson(event.impact_json),
      verifiedAt: event.verified_at,
      ticketId: event.ticket_id,
    },
    execution
      ? {
          id: execution.id,
          runbookCode: execution.runbook_code,
          status: execution.status,
          verifyStatus: execution.verify_status,
          dryRun: Number(execution.dry_run) === 1,
        }
      : null,
    { resolution },
  );

  const now = formatNow();
  await query(
    `INSERT INTO ops_case
       (case_no, event_id, execution_id, ticket_id, scene_code, asset_id, symptom, root_cause,
        resolution, verified, status, evidence_json, close_time, create_time, update_time,
        create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       execution_id = VALUES(execution_id), ticket_id = VALUES(ticket_id),
       root_cause = VALUES(root_cause), resolution = VALUES(resolution),
       verified = VALUES(verified), evidence_json = VALUES(evidence_json),
       close_time = VALUES(close_time), update_time = VALUES(update_time),
       update_by = VALUES(update_by), deleted = 0`,
    [
      payload.caseNo,
      payload.eventId,
      payload.executionId,
      payload.ticketId,
      payload.sceneCode,
      payload.assetId,
      payload.symptom,
      payload.rootCause,
      payload.resolution,
      payload.verified ? 1 : 0,
      payload.status,
      JSON.stringify(payload.evidence),
      payload.closeTime,
      now,
      now,
      operator,
      operator,
    ],
  );
  const rows = await query('SELECT * FROM ops_case WHERE case_no = ? AND deleted = 0', [payload.caseNo]);
  return mapCase(rows[0]);
}

function mapCase(row) {
  if (!row) return null;
  return {
    id: row.id,
    caseNo: row.case_no,
    eventId: row.event_id,
    executionId: row.execution_id,
    ticketId: row.ticket_id,
    sceneCode: row.scene_code,
    assetId: row.asset_id,
    symptom: row.symptom,
    rootCause: row.root_cause,
    resolution: row.resolution,
    verified: Number(row.verified) === 1,
    status: row.status,
    knowledgeId: row.knowledge_id,
    evidence: parseJson(row.evidence_json),
    closeTime: row.close_time,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function buildKnowledgeContent(caseRow) {
  return [
    `案例编号：${caseRow.caseNo}`,
    `场景：${caseRow.sceneCode || '-'}`,
    `资产：${caseRow.assetId || '-'}`,
    `症状：${caseRow.symptom || '-'}`,
    `根因：${caseRow.rootCause || '-'}`,
    `处置：${caseRow.resolution || '-'}`,
    `验证：${caseRow.verified ? '已通过' : '未通过/待确认'}`,
    `关闭时间：${caseRow.closeTime || '-'}`,
  ].join('\n');
}

/** 案例 → 知识条目（幂等） */
async function precipitateKnowledge(caseId, operator = 'system') {
  const rows = await query('SELECT * FROM ops_case WHERE id = ? AND deleted = 0', [caseId]);
  const caseRow = mapCase(rows[0]);
  if (!caseRow) throw new OpsError('OPS-4110', '案例不存在', 404);
  if (caseRow.knowledgeId) {
    const existing = await query('SELECT * FROM ops_knowledge WHERE id = ?', [caseRow.knowledgeId]);
    if (existing[0]) return { knowledgeId: caseRow.knowledgeId, knowledgeNo: existing[0].knowledge_no, duplicated: true };
  }
  const knowledgeNo = truncate(`KB-${caseRow.caseNo}`, 64);
  const now = formatNow();
  let knowledgeId;
  await withOpsTransaction(async (conn) => {
    const [result] = await conn.execute(
      `INSERT INTO ops_knowledge
         (knowledge_no, knowledge_type, title, scene_code, asset_id, keyword, content,
          source, ticket_id, status, version, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, 'case', ?, ?, ?, ?, ?, 'ticket', ?, ?, 1, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         title = VALUES(title), scene_code = VALUES(scene_code), asset_id = VALUES(asset_id),
         keyword = VALUES(keyword), content = VALUES(content), status = VALUES(status),
         update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0`,
      [
        knowledgeNo,
        truncate(`案例：${caseRow.symptom || caseRow.caseNo} - ${caseRow.assetId || ''}`, 255),
        caseRow.sceneCode,
        caseRow.assetId,
        [caseRow.symptom, caseRow.rootCause, caseRow.sceneCode].filter(Boolean).join(','),
        buildKnowledgeContent(caseRow),
        caseRow.ticketId,
        caseRow.verified ? 'published' : 'draft',
        now,
        now,
        operator,
        operator,
      ],
    );
    if (result.insertId) {
      knowledgeId = result.insertId;
    } else {
      const [existing] = await conn.execute('SELECT id FROM ops_knowledge WHERE knowledge_no = ? AND deleted = 0', [knowledgeNo]);
      knowledgeId = existing[0]?.id;
    }
    if (knowledgeId) {
      if (caseRow.sceneCode) {
        await conn.execute(
          `INSERT INTO ops_knowledge_ref (knowledge_id, ref_type, ref_value, create_time, create_by)
           VALUES (?, 'scene', ?, ?, ?)
           ON DUPLICATE KEY UPDATE create_time = VALUES(create_time)`,
          [knowledgeId, caseRow.sceneCode, now, operator],
        );
      }
      if (caseRow.assetId) {
        await conn.execute(
          `INSERT INTO ops_knowledge_ref (knowledge_id, ref_type, ref_value, create_time, create_by)
           VALUES (?, 'ci', ?, ?, ?)
           ON DUPLICATE KEY UPDATE create_time = VALUES(create_time)`,
          [knowledgeId, caseRow.assetId, now, operator],
        );
      }
      await conn.execute(
        'UPDATE ops_case SET knowledge_id = ?, status = ?, update_time = ?, update_by = ? WHERE id = ?',
        [knowledgeId, caseRow.verified ? 'published' : 'draft', now, operator, caseId],
      );
      if (caseRow.eventId) {
        await conn.execute(
          'UPDATE ops_event SET knowledge_ref = ?, update_time = ?, update_by = ? WHERE id = ?',
          [knowledgeId, now, operator, caseRow.eventId],
        );
      }
    }
  });
  return { knowledgeId, knowledgeNo, duplicated: false };
}

async function getKnowledgeClosureReport({ start, end } = {}) {
  const startAt = start || '1970-01-01 00:00:00';
  const endAt = end || formatNow();
  const [caseRows, knowledgeRows, reuseRows] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total,
              SUM(verified = 1) AS verified,
              SUM(knowledge_id IS NOT NULL) AS precipitated,
              SUM(status = 'published') AS published
         FROM ops_case WHERE deleted = 0 AND create_time >= ? AND create_time <= ?`,
      [startAt, endAt],
    ),
    query(
      `SELECT COUNT(*) AS total FROM ops_knowledge
        WHERE deleted = 0 AND source = 'ticket' AND create_time >= ? AND create_time <= ?`,
      [startAt, endAt],
    ),
    query(
      `SELECT COUNT(*) AS total, SUM(knowledge_ref IS NOT NULL) AS reused
         FROM ops_event WHERE deleted = 0 AND verified_at IS NOT NULL
           AND verified_at >= ? AND verified_at <= ?`,
      [startAt, endAt],
    ),
  ]);
  const total = Number(caseRows[0]?.total || 0);
  const precipitated = Number(caseRows[0]?.precipitated || 0);
  const reused = Number(reuseRows[0]?.reused || 0);
  const reusedTotal = Number(reuseRows[0]?.total || 0);
  return {
    window: { start: startAt, end: endAt },
    cases: {
      total,
      verified: Number(caseRows[0]?.verified || 0),
      precipitated,
      published: Number(caseRows[0]?.published || 0),
      precipitateRate: total > 0 ? Math.round((precipitated / total) * 10000) / 10000 : null,
    },
    knowledgeCreated: Number(knowledgeRows[0]?.total || 0),
    knowledgeReuse: {
      total: reusedTotal,
      reused,
      rate: reusedTotal > 0 ? Math.round((reused / reusedTotal) * 10000) / 10000 : null,
    },
    generatedAt: formatNow(),
  };
}

async function listCases({ sceneCode, status, page = 1, pageSize = 20 } = {}) {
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
  const clause = where.join(' AND ');
  const [countRows, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM ops_case WHERE ${clause}`, params),
    query(
      `SELECT * FROM ops_case WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return { list: rows.map(mapCase), total: Number(countRows[0]?.total || 0), page, pageSize };
}

module.exports = {
  buildCaseFromEvent,
  closeCaseFromEvent,
  precipitateKnowledge,
  getKnowledgeClosureReport,
  listCases,
  mapCase,
};
