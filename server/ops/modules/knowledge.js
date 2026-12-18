/** I0 运维知识库：SOP、案例、故障树、配置与手册。 */
const express = require('express');
const { query, withOpsTransaction } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  paging,
  normalizeKeyword,
  formatNow,
  ensure,
  parseId,
  buildUpdateSets,
} = require('../common/utils');

const KNOWLEDGE_TYPES = ['sop', 'case', 'fault_tree', 'config', 'manual'];
const KNOWLEDGE_SOURCES = ['manual', 'import', 'ticket', 'ai'];
const KNOWLEDGE_STATUS = ['draft', 'published', 'archived'];

const knowledgeMapper = (row) => ({
  id: row.id,
  knowledgeNo: row.knowledge_no,
  knowledgeType: row.knowledge_type,
  title: row.title,
  sceneCode: row.scene_code,
  assetId: row.asset_id,
  keyword: row.keyword,
  content: row.content,
  source: row.source,
  ticketId: row.ticket_id,
  status: row.status,
  version: Number(row.version),
  createTime: row.create_time,
  updateTime: row.update_time,
});

function validateKnowledge(body, creating = false) {
  if (creating || body.knowledgeNo !== undefined) {
    ensure(/^[A-Za-z0-9_.-]{2,64}$/.test(String(body.knowledgeNo || '')), 'knowledgeNo 格式非法');
  }
  if (creating || body.title !== undefined) ensure(String(body.title || '').trim().length > 0, 'title 必填');
  if (creating || body.content !== undefined) ensure(String(body.content || '').trim().length > 0, 'content 必填');
  if (body.knowledgeType !== undefined || creating) ensure(KNOWLEDGE_TYPES.includes(body.knowledgeType), 'knowledgeType 非法');
  if (body.source !== undefined || creating) ensure(KNOWLEDGE_SOURCES.includes(body.source), 'source 非法');
  if (body.status !== undefined) ensure(KNOWLEDGE_STATUS.includes(body.status), 'status 非法');
}

async function validateSceneReference(sceneCode) {
  if (!sceneCode) return;
  const rows = await query('SELECT id FROM ops_scene WHERE scene_code = ? AND deleted = 0', [sceneCode]);
  ensure(rows.length > 0, `场景不存在: ${sceneCode}`);
}

function createKnowledgeRouter() {
  const router = express.Router();

  router.get('/knowledge', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const { page, pageSize, offset } = paging(req, 20);
    const where = ['deleted = 0'];
    const params = [];
    for (const [queryKey, column] of [['knowledgeType', 'knowledge_type'], ['sceneCode', 'scene_code'], ['status', 'status']]) {
      if (req.query[queryKey]) {
        where.push(`${column} = ?`);
        params.push(req.query[queryKey]);
      }
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      where.push('(title LIKE ? OR keyword LIKE ? OR content LIKE ? OR knowledge_no LIKE ?)');
      params.push(keyword, keyword, keyword, keyword);
    }
    const clause = where.join(' AND ');
    const [countRows, rows] = await Promise.all([
      query(`SELECT COUNT(*) AS total FROM ops_knowledge WHERE ${clause}`, params),
      query(`SELECT * FROM ops_knowledge WHERE ${clause} ORDER BY update_time DESC, id DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
    ]);
    success(res, { list: rows.map(knowledgeMapper), total: Number(countRows[0]?.total || 0), page, pageSize }, req);
  }));

  router.post('/knowledge', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const body = { knowledgeType: 'sop', source: 'manual', status: 'draft', ...req.body };
    validateKnowledge(body, true);
    await validateSceneReference(body.sceneCode);
    const id = await withOpsTransaction(async (conn) => {
      const now = formatNow();
      const [result] = await conn.execute(
        `INSERT INTO ops_knowledge
           (knowledge_no, knowledge_type, title, scene_code, asset_id, keyword, content,
            source, ticket_id, status, version, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0)`,
        [body.knowledgeNo, body.knowledgeType, body.title, body.sceneCode || null, body.assetId || null,
          body.keyword || null, body.content, body.source, body.ticketId || null, body.status,
          now, now, req.ctx.operator, req.ctx.operator],
      );
      if (body.sceneCode) {
        await conn.execute(
          "INSERT INTO ops_knowledge_ref (knowledge_id, ref_type, ref_value, create_time, create_by) VALUES (?, 'scene', ?, ?, ?)",
          [result.insertId, body.sceneCode, now, req.ctx.operator],
        );
      }
      return result.insertId;
    });
    success(res, { id }, req);
  }));

  router.get('/knowledge/:id', requireOpsPerm('ops:read'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await query('SELECT * FROM ops_knowledge WHERE id = ? AND deleted = 0', [id]);
    ensure(rows[0], '知识条目不存在');
    const refs = await query('SELECT id, ref_type AS refType, ref_value AS refValue, create_time AS createTime FROM ops_knowledge_ref WHERE knowledge_id = ?', [id]);
    success(res, { knowledge: knowledgeMapper(rows[0]), refs }, req);
  }));

  router.put('/knowledge/:id', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    validateKnowledge(body);
    const beforeRows = await query('SELECT * FROM ops_knowledge WHERE id = ? AND deleted = 0', [id]);
    ensure(beforeRows[0], '知识条目不存在');
    if (body.sceneCode !== undefined) await validateSceneReference(body.sceneCode);
    const { sets, params } = buildUpdateSets(body, {
      title: 'title', knowledgeType: 'knowledge_type', sceneCode: 'scene_code', assetId: 'asset_id',
      keyword: 'keyword', content: 'content', source: 'source', ticketId: 'ticket_id', status: 'status',
    });
    ensure(sets.length > 0, '没有可更新字段');
    sets.push('version = version + 1', 'update_time = ?', 'update_by = ?');
    params.push(formatNow(), req.ctx.operator, id);

    await withOpsTransaction(async (conn) => {
      await conn.execute(`UPDATE ops_knowledge SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, params);
      if (body.sceneCode !== undefined) {
        await conn.execute("DELETE FROM ops_knowledge_ref WHERE knowledge_id = ? AND ref_type = 'scene'", [id]);
        if (body.sceneCode) {
          await conn.execute(
            "INSERT INTO ops_knowledge_ref (knowledge_id, ref_type, ref_value, create_time, create_by) VALUES (?, 'scene', ?, ?, ?)",
            [id, body.sceneCode, formatNow(), req.ctx.operator],
          );
        }
      }
    });
    success(res, { id }, req);
  }));

  router.delete('/knowledge/:id', requireOpsPerm('ops:write'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const result = await query(
      'UPDATE ops_knowledge SET deleted = 1, status = \'archived\', update_time = ?, update_by = ? WHERE id = ? AND deleted = 0',
      [formatNow(), req.ctx.operator, id],
    );
    ensure(result.affectedRows > 0, '知识条目不存在');
    success(res, { id }, req);
  }));

  return router;
}

module.exports = { createKnowledgeRouter, knowledgeMapper, validateKnowledge };
