/**
 * P3 实训后端：课程/情景/题库/会话/评分
 *
 * 职责：
 *   - 出题审核：draft → pending → published / rejected
 *   - 会话管理：play / exam 模式，会话隔离
 *   - 答题与评分：session + step + score 写库；不产生 answer 字段下发
 *   - 复评与申诉：review_status 流转 final → pending → overridden / appealed
 *   - 隔离：实训数据禁止进入 ops_model_eval / 生产表
 *
 * 所有 DB 访问通过 ops/db.query；GET 不返回 answer 字段（P3-05 要求）。
 */
const { createLogger } = require('../../logger');

const logger = createLogger({ module: 'agent.train' });

function getDb() {
  try {
    const opsDb = require('../../ops/db');
    if (typeof opsDb.query === 'function') {
      // ops/db 只导出 query，但 query 是 mysql2 execute 包装，返回 [rows]，含 insertId
      return { query: opsDb.query, isMock: false };
    }
  } catch (_e) { /* noop */ }
  return { query: async () => [], isMock: true };
}

/** mysql2 execute 返回对象（INSERT）或数组（SELECT） */
function insertId(r) {
  if (!r) return null;
  if (Array.isArray(r)) return r[0]?.insertId ?? null;
  return r.insertId ?? null;
}

const genSessionNo = () => {
  const d = new Date();
  const ymd = d.getFullYear().toString() +
    String(d.getMonth() + 1).padStart(2, '0') +
    String(d.getDate()).padStart(2, '0');
  const r = Math.floor(Math.random() * 1000000).toString().padStart(6, '0');
  return `TR-${ymd}-${r}`;
};
const genQuestionCode = (n) => `Q-${String(n).padStart(6, '0')}`;
const genScenarioCode = (n) => `CS-${String(n).padStart(3, '0')}`;

// ==================== 课程 ====================

async function listCourses({ status } = {}) {
  const db = getDb();
  const wh = [];
  const params = [];
  if (status) { wh.push('status = ?'); params.push(status); }
  const rows = await db.query(
    `SELECT * FROM agent_train_course ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id DESC`,
    params,
  );
  return rows || [];
}

async function getCourse(id) {
  const db = getDb();
  const rows = await db.query('SELECT * FROM agent_train_course WHERE id = ?', [id]);
  return rows && rows.length ? rows[0] : null;
}

async function createCourse({ title, description, difficulty = 3, pass_score = 60, created_by = '' }) {
  const db = getDb();
  const rows = await db.query('SELECT COUNT(*) as c FROM agent_train_course');
  const code = `S-${String((rows[0]?.c || 0) + 1).padStart(2, '0')}`;
  const r = await db.query(
    `INSERT INTO agent_train_course (course_code, title, description, difficulty, pass_score, created_by, status)
     VALUES (?, ?, ?, ?, ?, ?, 'published')`,
    [code, title, description || '', difficulty, pass_score, created_by],
  );
  return { id: insertId(r), course_code: code };
}

// ==================== 情景 ====================

async function listScenarios({ courseId, status } = {}) {
  const db = getDb();
  const wh = [];
  const params = [];
  if (courseId) { wh.push('course_id = ?'); params.push(courseId); }
  if (status) { wh.push('status = ?'); params.push(status); }
  const rows = await db.query(
    `SELECT * FROM agent_train_scenario ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id`,
    params,
  );
  return rows || [];
}

async function getScenario(id) {
  const db = getDb();
  const rows = await db.query('SELECT * FROM agent_train_scenario WHERE id = ?', [id]);
  return rows && rows.length ? rows[0] : null;
}

// ==================== 题库 ====================

/** 列表查询（GET 不返回 answer） */
async function listQuestions({ scenarioId, status, keyword } = {}) {
  const db = getDb();
  const wh = [];
  const params = [];
  if (scenarioId) { wh.push('scenario_id = ?'); params.push(scenarioId); }
  if (status) { wh.push('status = ?'); params.push(status); }
  if (keyword) { wh.push('title LIKE ?'); params.push(`%${keyword}%`); }
  const rows = await db.query(
    `SELECT id, question_code, scenario_id, question_type, title, options_json,
            point_value, source_required, difficulty, status, review_by, reviewed_at,
            created_by, create_time, update_time
     FROM agent_train_question
     ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id`,
    params,
  );
  return (rows || []).map((r) => {
    let opts = null;
    try {
      if (r.options_json == null) {
        opts = null;
      } else if (Array.isArray(r.options_json)) {
        opts = r.options_json; // mysql2 新版对 JSON 列自动 parse
      } else if (typeof r.options_json === 'string') {
        opts = JSON.parse(r.options_json);
      }
    } catch (_e) { opts = null; }
    return {
      ...r,
      options: opts,
      answer: undefined, // GET 永远不下发
    };
  });
}

/** 创建题目（草稿，需要审核） */
async function createQuestion(data) {
  const db = getDb();
  const cnt = await db.query('SELECT MAX(id) as m FROM agent_train_question');
  const code = genQuestionCode(Number(cnt?.[0]?.m || 0) + 1);
  const r = await db.query(
    `INSERT INTO agent_train_question
       (scenario_id, question_code, question_type, title, options_json, answer, point_value,
        source_required, difficulty, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
    [
      data.scenario_id || null,
      code,
      data.question_type || 'mcq',
      data.title,
      data.options_json ? JSON.stringify(data.options_json) : null,
      data.answer || '',
      data.point_value || 10,
      data.source_required || '',
      data.difficulty || 3,
      data.created_by || '',
    ],
  );
  return { id: insertId(r), question_code: code };
}

/** 审核：draft → pending → published / rejected */
async function reviewQuestion(id, { action, note = '', by = '' }) {
  const db = getDb();
  let target = 'pending';
  if (action === 'approve') target = 'published';
  else if (action === 'reject') target = 'rejected';
  else if (action === 'submit') target = 'pending';
  await db.query(
    `UPDATE agent_train_question SET status = ?, review_by = ?, reviewed_at = NOW(), review_note = ? WHERE id = ?`,
    [target, by, note, id],
  );
  return { id, status: target };
}

// ==================== 会话（play / exam） ====================

async function listSessions({ userId, status } = {}) {
  const db = getDb();
  const wh = [];
  const params = [];
  if (userId) { wh.push('user_id = ?'); params.push(userId); }
  if (status) { wh.push('status = ?'); params.push(status); }
  const rows = await db.query(
    `SELECT * FROM agent_train_session ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id DESC LIMIT 100`,
    params,
  );
  return rows || [];
}

async function getSession(id) {
  const db = getDb();
  const sess = await db.query('SELECT * FROM agent_train_session WHERE id = ?', [id]);
  if (!sess) return null;
  const steps = await db.query(
    'SELECT * FROM agent_train_step WHERE train_session_id = ? ORDER BY step_no',
    [id],
  );
  const score = await db.query(
    'SELECT * FROM agent_train_score WHERE train_session_id = ?',
    [id],
  );
  return { session: sess, steps: steps || [], score: score || null };
}

async function startSession({ scenarioId, userId = 'student', userName = '', mode = 'play' }) {
  const db = getDb();
  const scenario = await getScenario(scenarioId);
  if (!scenario) throw new Error('情景不存在');
  // 情景必须 published
  if (scenario.status !== 'published') throw new Error('情景未发布，不能开始会话');
  // 防重入：同一情景 24h 内最多 3 次（设计文档 P3-08）
  const recent = await db.query(
    `SELECT COUNT(*) as c FROM agent_train_session
     WHERE user_id = ? AND scenario_id = ? AND started_at >= NOW() - INTERVAL 24 HOUR`,
    [userId, scenarioId],
  );
  if ((recent?.c || 0) >= 3) throw new Error('同一情景 24h 内最多 3 次');

  const courseId = scenario.course_id;
  const r = await db.query(
    `INSERT INTO agent_train_session
       (session_no, user_id, user_name, course_id, scenario_id, mode, status, started_at)
     VALUES (?, ?, ?, ?, ?, ?, 'playing', NOW())`,
    [genSessionNo(), userId, userName, courseId, scenarioId, mode],
  );
  // 预加载情景题目（GET 不下发 answer）
  const questions = await listQuestions({ scenarioId, status: 'published' });
  return { id: insertId(r), session_no: null, questions };
}

/** 答题写 step + 计算得分 + 更新会话（不返回 answer） */
async function answerStep({ sessionId, questionId, stepNo, userInput }) {
  const db = getDb();
  const q = await db.query('SELECT * FROM agent_train_question WHERE id = ?', [questionId]);
  if (!q) throw new Error('题目不存在');
  // 打分逻辑：mcq 全等 / multi JSON / text 判空
  let score = 0;
  const correct = q.answer || '';
  const inputStr = typeof userInput === 'string' ? userInput : JSON.stringify(userInput || '');
  if (q.question_type === 'mcq') {
    score = inputStr.trim() === correct ? q.point_value : 0;
  } else if (q.question_type === 'multi') {
    try {
      const correctArr = JSON.parse(correct || '[]');
      const inputArr = Array.isArray(userInput) ? userInput : JSON.parse(inputStr || '[]');
      const hit = correctArr.filter((x) => inputArr.includes(x)).length;
      score = hit === correctArr.length && correctArr.length > 0 ? q.point_value : 0;
    } catch (_e) { score = 0; }
  } else if (q.question_type === 'text') {
    score = inputStr.trim().length > 0 ? Math.round(q.point_value / 2) : 0; // 简答题一半
  }

  await db.query(
    `INSERT INTO agent_train_step (train_session_id, step_no, question_id, user_action, user_input, score_gained, latency_ms)
     VALUES (?, ?, ?, 'answer', ?, ?, 0)`,
    [sessionId, stepNo, questionId, JSON.stringify(userInput), score],
  );

  const total = await db.query(
    'SELECT SUM(score_gained) as g FROM agent_train_step WHERE train_session_id = ?',
    [sessionId],
  );
  await db.query(
    'UPDATE agent_train_session SET score_gained = ? WHERE id = ?',
    [total?.g || 0, sessionId],
  );

  return {
    score_gained: score,
    feedback: score > 0 ? '正确' : '答案错误',
    score_total: q.point_value,
  };
}

/** 完成会话 + 生成评分卡 */
async function finishSession(sessionId) {
  const db = getDb();
  const sess = await db.query('SELECT * FROM agent_train_session WHERE id = ?', [sessionId]);
  if (!sess) throw new Error('会话不存在');
  // 情景满分
  const scen = await db.query('SELECT points_total FROM agent_train_scenario WHERE id = ?', [sess.scenario_id]);
  const total = await db.query(
    'SELECT SUM(score_gained) as g FROM agent_train_step WHERE train_session_id = ?',
    [sessionId],
  );
  const gained = total?.g || 0;
  const max = scen?.points_total || 100;
  const pct = gained / max * 100;
  const passFlag = pct >= 60 ? 1 : 0;

  await db.query(
    `INSERT INTO agent_train_score
       (train_session_id, score_total, score_gained, score_pct, pass_flag, review_status)
     VALUES (?, ?, ?, ?, ?, 'final')
     ON DUPLICATE KEY UPDATE score_gained = VALUES(score_gained), score_pct = VALUES(score_pct)`,
    [sessionId, max, gained, pct, passFlag],
  );
  await db.query(
    "UPDATE agent_train_session SET status = 'completed', finished_at = NOW(), score_total = ?, score_gained = ? WHERE id = ?",
    [max, gained, sessionId],
  );
  return { score_total: max, score_gained: gained, score_pct: pct, pass_flag: !!passFlag };
}

/** 复评 / 申诉 */
async function reviewScore(id, { action, by = '', note = '', reason = '' }) {
  const db = getDb();
  let status = 'final';
  if (action === 'appeal') status = 'appealed';
  else if (action === 'overrides') status = 'overridden';
  else if (action === 'pending') status = 'pending';
  const sqls = [];
  const params = [];
  sqls.push('review_status = ?'); params.push(status);
  if (by) { sqls.push('review_by = ?'); params.push(by); }
  if (note) { sqls.push('review_note = ?'); params.push(note); }
  if (action === 'appeal') {
    sqls.push('appeal_at = NOW()');
    sqls.push('appeal_by = ?'); params.push(by);
    sqls.push('appeal_reason = ?'); params.push(reason);
  }
  sqls.push('reviewed_at = NOW()');
  params.push(id);
  await db.query(`UPDATE agent_train_score SET ${sqls.join(', ')} WHERE id = ?`, params);
  return { id, review_status: status };
}

// ==================== 课程 CRUD（新增 update/delete） ====================

async function updateCourse(id, patch) {
  const db = getDb();
  const rows = await db.query('SELECT id FROM agent_train_course WHERE id = ?', [id]);
  if (!rows || !rows.length) throw new Error('课程不存在');
  const sqls = []; const params = [];
  const allowed = ['title', 'description', 'difficulty', 'pass_score', 'status'];
  for (const k of allowed) {
    if (patch[k] !== undefined) { sqls.push(`${k} = ?`); params.push(patch[k]); }
  }
  if (!sqls.length) return { id };
  params.push(id);
  await db.query(`UPDATE agent_train_course SET ${sqls.join(', ')} WHERE id = ?`, params);
  return { id };
}

async function deleteCourse(id) {
  const db = getDb();
  await db.query('DELETE FROM agent_train_course WHERE id = ?', [id]);
  return { id };
}

// ==================== 情景 CRUD（全补） ====================

async function createScenario(data) {
  const db = getDb();
  // 用 MAX(id) 生成 code，避免 COUNT(*) 在删除+新增下的唯一约束冲突
  const mx = await db.query('SELECT MAX(id) as m FROM agent_train_scenario');
  const nextId = Number(mx?.[0]?.m || 0) + 1;
  const code = genScenarioCode(nextId);
  // course_id NOT NULL：给默认值（课程不存在时用 1 兜底）
  let courseId = data.course_id;
  if (!courseId) {
    const c = await db.query('SELECT MIN(id) as m FROM agent_train_course');
    courseId = c?.[0]?.m || 1;
  }
  const r = await db.query(
    `INSERT INTO agent_train_scenario
       (scenario_code, course_id, title, description, expected_steps, points_total, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, 'draft', ?)`,
    [code, courseId, data.title || '未命名情景', data.description || '',
     data.expected_steps || 0, data.points_total || 100, data.created_by || ''],
  );
  return { id: insertId(r), scenario_code: code };
}

async function updateScenario(id, patch) {
  const db = getDb();
  const rows = await db.query('SELECT id FROM agent_train_scenario WHERE id = ?', [id]);
  if (!rows || !rows.length) throw new Error('情景不存在');
  const sqls = []; const params = [];
  // agent_train_scenario 没有 difficulty 列（course/question 有）
  const allowed = ['title', 'description', 'course_id', 'expected_steps', 'points_total', 'status'];
  for (const k of allowed) {
    if (patch[k] !== undefined) { sqls.push(`${k} = ?`); params.push(patch[k]); }
  }
  if (!sqls.length) return { id };
  params.push(id);
  await db.query(`UPDATE agent_train_scenario SET ${sqls.join(', ')} WHERE id = ?`, params);
  return { id };
}

async function deleteScenario(id) {
  const db = getDb();
  await db.query('DELETE FROM agent_train_scenario WHERE id = ?', [id]);
  return { id };
}

// ==================== 题库 CRUD（补 get/update/delete + import/export） ====================

async function getQuestion(id) {
  const db = getDb();
  const rows = await db.query('SELECT * FROM agent_train_question WHERE id = ?', [id]);
  const r = rows && rows.length ? rows[0] : null;
  if (!r) return null;
  let opts = null;
  try {
    if (r.options_json == null) opts = null;
    else if (Array.isArray(r.options_json)) opts = r.options_json;
    else if (typeof r.options_json === 'string') opts = JSON.parse(r.options_json);
  } catch (_e) { opts = null; }
  return { ...r, options: opts };
}

async function updateQuestion(id, patch) {
  const db = getDb();
  const rows = await db.query('SELECT id FROM agent_train_question WHERE id = ?', [id]);
  if (!rows || !rows.length) throw new Error('题目不存在');
  const sqls = []; const params = [];
  const allowed = ['title', 'scenario_id', 'question_type', 'point_value', 'answer',
                   'source_required', 'difficulty', 'status'];
  for (const k of allowed) {
    if (patch[k] !== undefined) { sqls.push(`${k} = ?`); params.push(patch[k]); }
  }
  if (patch.options_json !== undefined) {
    sqls.push('options_json = ?');
    params.push(patch.options_json ? JSON.stringify(patch.options_json) : null);
  } else if (patch.options !== undefined) {
    sqls.push('options_json = ?');
    params.push(patch.options ? JSON.stringify(patch.options) : null);
  }
  if (!sqls.length) return { id };
  sqls.push('update_time = NOW()');
  params.push(id);
  await db.query(`UPDATE agent_train_question SET ${sqls.join(', ')} WHERE id = ?`, params);
  return { id };
}

async function deleteQuestion(id) {
  const db = getDb();
  await db.query('DELETE FROM agent_train_question WHERE id = ?', [id]);
  return { id };
}

/** 批量导入 JSON 题目数组 */
async function importQuestions(jsonArr, { by = '' } = {}) {
  const db = getDb();
  if (!Array.isArray(jsonArr)) throw new Error('JSON 根节点必须是数组');
  let ok = 0, fail = 0;
  for (const item of jsonArr) {
    try {
      await createQuestion({ ...item, created_by: item.created_by || by });
      ok++;
    } catch (e) { fail++; }
  }
  return { imported: ok, failed: fail, total: jsonArr.length };
}

/** 导出（带 answer） */
async function exportQuestions({ scenarioId, status } = {}) {
  const db = getDb();
  const wh = []; const params = [];
  if (scenarioId) { wh.push('scenario_id = ?'); params.push(scenarioId); }
  if (status) { wh.push('status = ?'); params.push(status); }
  const rows = await db.query(
    `SELECT id, question_code, scenario_id, question_type, title, options_json,
            answer, point_value, source_required, difficulty, status, created_by, create_time
     FROM agent_train_question ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id`,
    params,
  );
  return (rows || []).map((r) => ({
    id: r.id, question_code: r.question_code, scenario_id: r.scenario_id,
    question_type: r.question_type, title: r.title,
    options: (() => { try { return r.options_json == null ? null : Array.isArray(r.options_json) ? r.options_json : JSON.parse(r.options_json); } catch { return null; } })(),
    answer: r.answer, point_value: r.point_value, source_required: r.source_required,
    difficulty: r.difficulty, status: r.status, created_by: r.created_by, create_time: r.create_time,
  }));
}

// ==================== runbook 真实文件上传 ====================
const fs = require('node:fs');
const path = require('node:path');
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'runbooks');

function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
  return UPLOAD_DIR;
}

/** base64 上传：前端读 File → base64 → 后端落盘 + 写元数据 */
async function uploadRunbook({ fileName, base64, scenarioId, title, desc, uploadedBy = '' }) {
  const db = getDb();
  if (!fileName || !base64) throw new Error('fileName / base64 必填');
  const buf = Buffer.from(base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  const dir = ensureUploadDir();
  const safeName = Date.now() + '-' + String(Math.random()).slice(2, 8) + path.extname(fileName);
  const fullPath = path.join(dir, safeName);
  fs.writeFileSync(fullPath, buf);
  const size = buf.length;
  await db.query(
    `INSERT INTO agent_train_runbook (scenario_id, title, description, file_name, stored_name, file_size, uploaded_by, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
    [scenarioId || null, title || fileName, desc || '', fileName, safeName, size, uploadedBy],
  );
  const rows = await db.query('SELECT LAST_INSERT_ID() as id');
  return { id: rows?.[0]?.id, stored_name: safeName, file_size: size };
}

function getRunbookUrl(storedName) {
  return `/api/agent/v1/train/runbooks/file/${storedName}`;
}

async function listRunbooks({ scenarioId } = {}) {
  const db = getDb();
  const wh = []; const params = [];
  if (scenarioId) { wh.push('scenario_id = ?'); params.push(scenarioId); }
  const rows = await db.query(
    `SELECT * FROM agent_train_runbook ${wh.length ? 'WHERE ' + wh.join(' AND ') : ''} ORDER BY id DESC`,
    params,
  );
  return (rows || []).map((r) => ({ ...r, url: getRunbookUrl(r.stored_name) }));
}

async function deleteRunbook(id) {
  const db = getDb();
  const rows = await db.query('SELECT stored_name FROM agent_train_runbook WHERE id = ?', [id]);
  if (!rows || !rows.length) throw new Error('runbook 不存在');
  try { fs.unlinkSync(path.join(ensureUploadDir(), rows?.[0]?.stored_name)); } catch (_e) { /* ignore */ }
  await db.query('DELETE FROM agent_train_runbook WHERE id = ?', [id]);
  return { id };
}

module.exports = {
  // 课程
  listCourses, getCourse, createCourse, updateCourse, deleteCourse,
  // 情景
  listScenarios, getScenario, createScenario, updateScenario, deleteScenario,
  // 题库
  listQuestions, getQuestion, createQuestion, updateQuestion, deleteQuestion,
  reviewQuestion, importQuestions, exportQuestions,
  // runbook 真实文件上传（落盘 + DB 元数据）
  uploadRunbook, getRunbookUrl, listRunbooks, deleteRunbook,
  // 会话
  listSessions, getSession, startSession, answerStep, finishSession,
  // 评分
  reviewScore,
};
