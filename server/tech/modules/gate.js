/**
 * 门禁规则管理（T2）
 *
 *   GET    /gate-rules                     全部启用/停用规则（按维度排序）
 *   GET    /gate-rules/:code               规则详情
 *   PUT    /gate-rules/:code               更新阈值/比较符/必需/权重/启用（禁止改 rule_code）
 *   POST   /gate-rules                     新增规则（rule_code 唯一）
 *
 * 约定：
 *   - 规则只做准入引擎的数据源，任何修改都立即影响下一次预检；
 *   - 写操作 resource = tech-gate-rules，由统一审计中间件留痕。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { formatNow, ensure } = require('../../ops/common/utils');
const { SUPPORTED_OPS } = require('../engines/gate');

const RULE_CODE_PATTERN = /^[A-Z]{2,8}-\d{3}$/;
const DIMENSIONS = ['security', 'license', 'xinchuang', 'ops', 'compliance', 'performance'];

function validateRulePayload(body = {}, { partial = false } = {}) {
  const result = {};
  if (!partial) {
    ensure(Boolean(body.ruleCode), 'ruleCode 不能为空');
    ensure(RULE_CODE_PATTERN.test(String(body.ruleCode)), 'ruleCode 格式非法（示例 LIC-001）');
    ensure(Boolean(body.ruleName), 'ruleName 不能为空');
    ensure(DIMENSIONS.includes(String(body.dimension)), 'dimension 必须为 6 维之一');
    ensure(Boolean(body.field), 'field 不能为空');
    ensure(SUPPORTED_OPS.has(String(body.operator)), `operator 非法（${[...SUPPORTED_OPS].join('/')}）`);
    result.ruleCode = String(body.ruleCode).trim();
    result.ruleName = String(body.ruleName).trim().slice(0, 128);
    result.dimension = String(body.dimension);
    result.field = String(body.field).trim().slice(0, 64);
    result.operator = String(body.operator);
  } else {
    if (body.ruleCode !== undefined) throw new OpsError('OPS-4001', '禁止修改 ruleCode', 400);
    if (body.ruleName !== undefined) result.ruleName = String(body.ruleName).trim().slice(0, 128);
    if (body.dimension !== undefined) {
      ensure(DIMENSIONS.includes(String(body.dimension)), 'dimension 非法');
      result.dimension = String(body.dimension);
    }
    if (body.field !== undefined) result.field = String(body.field).trim().slice(0, 64);
    if (body.operator !== undefined) {
      ensure(SUPPORTED_OPS.has(String(body.operator)), 'operator 非法');
      result.operator = String(body.operator);
    }
  }
  if (body.threshold !== undefined && body.threshold !== null) {
    result.threshold = String(body.threshold).trim().slice(0, 128);
  }
  if (body.required !== undefined) result.required = body.required ? 1 : 0;
  if (body.weight !== undefined) {
    const num = Number(body.weight);
    ensure(Number.isInteger(num) && num >= 0 && num <= 100, 'weight 必须为 0-100 整数');
    result.weight = num;
  }
  if (body.enabled !== undefined) result.enabled = body.enabled ? 1 : 0;
  if (body.description !== undefined && body.description !== null) {
    result.description = String(body.description).trim().slice(0, 512);
  }
  return result;
}

function createGateRulesRouter() {
  const router = express.Router();

  router.get(
    '/gate-rules',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const rows = await query(
        `SELECT id, rule_code, rule_name, dimension, \`field\`, operator, threshold,
                required, weight, enabled, description, create_by, create_time,
                update_by, update_time
           FROM tech_gate_rule
          ORDER BY dimension ASC, id ASC`,
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            id: Number(row.id),
            ruleCode: row.rule_code,
            ruleName: row.rule_name,
            dimension: row.dimension,
            field: row.field,
            operator: row.operator,
            threshold: row.threshold,
            required: Number(row.required) === 1,
            weight: Number(row.weight),
            enabled: Number(row.enabled) === 1,
            description: row.description,
            createBy: row.create_by,
            createTime: row.create_time,
            updateBy: row.update_by,
            updateTime: row.update_time,
          })),
          total: rows.length,
          supportedOps: [...SUPPORTED_OPS],
          dimensions: DIMENSIONS,
        },
        req,
      );
    }),
  );

  router.get(
    '/gate-rules/:code',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const rows = await query('SELECT * FROM tech_gate_rule WHERE rule_code = ? LIMIT 1', [
        req.params.code,
      ]);
      if (!rows[0]) throw new OpsError('OPS-4040', `门禁规则不存在：${req.params.code}`, 404);
      success(res, { rule: rows[0] }, req);
    }),
  );

  router.post(
    '/gate-rules',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const payload = validateRulePayload(req.body || {});
      const existed = await query(
        'SELECT id FROM tech_gate_rule WHERE rule_code = ? LIMIT 1',
        [payload.ruleCode],
      );
      if (existed[0]) {
        throw new OpsError('OPS-4091', `ruleCode 已存在：${payload.ruleCode}`, 409);
      }
      const now = formatNow();
      const operator = req.ctx?.operator || 'system';
      const result = await query(
        `INSERT INTO tech_gate_rule
           (rule_code, rule_name, dimension, \`field\`, operator, threshold,
            required, weight, enabled, description,
            create_by, create_time, update_by, update_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          payload.ruleCode,
          payload.ruleName,
          payload.dimension,
          payload.field,
          payload.operator,
          payload.threshold ?? null,
          payload.required ?? 1,
          payload.weight ?? 0,
          payload.enabled ?? 1,
          payload.description ?? null,
          operator, now, operator, now,
        ],
      );
      const rows = await query('SELECT * FROM tech_gate_rule WHERE id = ?', [result.insertId]);
      success(res, { rule: rows[0] }, req);
    }),
  );

  router.put(
    '/gate-rules/:code',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const existed = await query('SELECT id FROM tech_gate_rule WHERE rule_code = ? LIMIT 1', [
        req.params.code,
      ]);
      if (!existed[0]) throw new OpsError('OPS-4040', `规则不存在：${req.params.code}`, 404);
      const payload = validateRulePayload(req.body || {}, { partial: true });
      if (Object.keys(payload).length === 0) {
        throw new OpsError('OPS-4001', '没有可更新的字段', 400);
      }
      const mapping = {
        ruleName: 'rule_name',
        dimension: 'dimension',
        field: '`field`',
        operator: 'operator',
        threshold: 'threshold',
        required: 'required',
        weight: 'weight',
        enabled: 'enabled',
        description: 'description',
      };
      const sets = [];
      const params = [];
      for (const [key, column] of Object.entries(mapping)) {
        if (payload[key] === undefined) continue;
        sets.push(`${column} = ?`);
        params.push(payload[key]);
      }
      sets.push('update_by = ?', 'update_time = ?');
      params.push(req.ctx?.operator || 'system', formatNow(), req.params.code);
      await query(`UPDATE tech_gate_rule SET ${sets.join(', ')} WHERE rule_code = ?`, params);
      const rows = await query('SELECT * FROM tech_gate_rule WHERE rule_code = ?', [req.params.code]);
      success(res, { rule: rows[0] }, req);
    }),
  );

  return router;
}

module.exports = { createGateRulesRouter, validateRulePayload };
