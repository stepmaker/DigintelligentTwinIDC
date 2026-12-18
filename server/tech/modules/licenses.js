/**
 * T3 许可证策略维护（方案 §10.4）
 *
 *   GET  /licenses/rules          全部策略（种子 028 初始化 deny/review/allow）
 *   POST /licenses/rules          新增 SPDX 策略
 *   PUT  /licenses/rules/:code    调整传播类型 / 策略 / 风险等级 / 备注
 *
 * policy：allow / review / deny；deny 为硬阻断，review 进人工评审。
 * 策略变更同步影响准入门禁（LIC-001）、基线纳管（T6）与漏洞例外判定。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { formatNow, normalizeKeyword, ensure } = require('../../ops/common/utils');

const POLICIES = ['allow', 'review', 'deny'];
const TRANSMISSIONS = ['strong', 'weak', 'none'];
const LICENSE_CODE_PATTERN = /^[A-Za-z0-9_.+-]{1,64}$/;

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function mapRule(row) {
  return {
    licenseCode: row.license_code,
    transmissionType: row.transmission_type,
    policy: row.policy,
    riskLevel: Number(row.risk_level),
    note: row.note,
    updateTime: row.update_time,
  };
}

function validateRuleBody(body = {}, { partial = false } = {}) {
  const payload = {};
  if (!partial || body.policy !== undefined) {
    ensure(hasValue(body.policy), 'policy 不能为空');
    ensure(POLICIES.includes(String(body.policy)), `policy 取值非法，允许：${POLICIES.join('/')}`);
    payload.policy = String(body.policy);
  }
  if (!partial || body.transmissionType !== undefined) {
    const tt = hasValue(body.transmissionType) ? String(body.transmissionType) : 'none';
    ensure(TRANSMISSIONS.includes(tt), `transmissionType 取值非法，允许：${TRANSMISSIONS.join('/')}`);
    payload.transmissionType = tt;
  }
  if (!partial || body.riskLevel !== undefined) {
    const rl = Number(body.riskLevel ?? 3);
    ensure([1, 2, 3].includes(rl), 'riskLevel 必须为 1/2/3');
    payload.riskLevel = rl;
  }
  if (body.note !== undefined) {
    payload.note = hasValue(body.note) ? String(body.note).trim().slice(0, 255) : null;
  }
  return payload;
}

function createLicensesRouter() {
  const router = express.Router();

  router.get(
    '/licenses/rules',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const where = ['1=1'];
      const params = [];
      if (hasValue(req.query.policy)) {
        ensure(POLICIES.includes(String(req.query.policy)), 'policy 取值非法');
        where.push('policy = ?');
        params.push(String(req.query.policy));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(license_code LIKE ? OR note LIKE ?)');
        params.push(keyword, keyword);
      }
      const rows = await query(
        `SELECT * FROM tech_license_rule WHERE ${where.join(' AND ')} ORDER BY policy ASC, license_code ASC`,
        params,
      );
      const summary = { allow: 0, review: 0, deny: 0, total: rows.length };
      for (const row of rows) summary[row.policy] = (summary[row.policy] || 0) + 1;
      success(res, { list: rows.map(mapRule), summary }, req);
    }),
  );

  router.post(
    '/licenses/rules',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const code = hasValue(req.body?.licenseCode) ? String(req.body.licenseCode).trim() : '';
      ensure(LICENSE_CODE_PATTERN.test(code), 'licenseCode 格式非法（1-64 位字母/数字/._+-）');
      const existing = await query(
        'SELECT license_code FROM tech_license_rule WHERE license_code = ? LIMIT 1',
        [code],
      );
      if (existing[0]) {
        throw new OpsError('OPS-4091', `许可证策略已存在：${code}`, 409);
      }
      const payload = validateRuleBody(req.body || {});
      const now = formatNow();
      await query(
        `INSERT INTO tech_license_rule (license_code, transmission_type, policy, risk_level, note, update_time)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [code, payload.transmissionType, payload.policy, payload.riskLevel, payload.note ?? null, now],
      );
      const rows = await query('SELECT * FROM tech_license_rule WHERE license_code = ? LIMIT 1', [code]);
      success(res, { rule: mapRule(rows[0]) }, req);
    }),
  );

  router.put(
    '/licenses/rules/:code',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const code = decodeURIComponent(String(req.params.code || ''));
      ensure(LICENSE_CODE_PATTERN.test(code), 'licenseCode 格式非法');
      const existing = await query(
        'SELECT * FROM tech_license_rule WHERE license_code = ? LIMIT 1',
        [code],
      );
      if (!existing[0]) throw new OpsError('OPS-4040', `许可证策略不存在：${code}`, 404);
      const payload = validateRuleBody(req.body || {}, { partial: true });
      ensure(Object.keys(payload).length > 0, '没有可更新的字段');
      const sets = [];
      const params = [];
      if (payload.policy !== undefined) { sets.push('policy = ?'); params.push(payload.policy); }
      if (payload.transmissionType !== undefined) { sets.push('transmission_type = ?'); params.push(payload.transmissionType); }
      if (payload.riskLevel !== undefined) { sets.push('risk_level = ?'); params.push(payload.riskLevel); }
      if (payload.note !== undefined) { sets.push('note = ?'); params.push(payload.note); }
      sets.push('update_time = ?');
      params.push(formatNow());
      params.push(code);
      await query(`UPDATE tech_license_rule SET ${sets.join(', ')} WHERE license_code = ?`, params);
      const rows = await query('SELECT * FROM tech_license_rule WHERE license_code = ? LIMIT 1', [code]);
      success(res, { rule: mapRule(rows[0]) }, req);
    }),
  );

  return router;
}

module.exports = {
  createLicensesRouter,
  mapRule,
  validateRuleBody,
  POLICIES,
  TRANSMISSIONS,
  LICENSE_CODE_PATTERN,
};
