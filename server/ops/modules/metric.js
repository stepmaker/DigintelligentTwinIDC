/**
 * 指标模板管理（步骤 0.5）
 *
 * metric_code 唯一，逻辑删除；删除后同名编码可重建。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { queryMetrics, latestValues } = require('../engines/store');
const {
  formatNow,
  paging,
  ensure,
  parseId,
  buildUpdateSets,
  normalizeKeyword,
} = require('../common/utils');

const CODE_RE = /^[A-Za-z][A-Za-z0-9_.-]{1,63}$/;
const DOMAINS = ['device', 'donghuan', 'storage', 'network', 'security', 'compute'];
const DATA_TYPES = ['number', 'string', 'boolean'];

const templateMapper = (row) => ({
  id: row.id,
  metricCode: row.metric_code,
  metricName: row.metric_name,
  domainCode: row.domain_code,
  dataType: row.data_type,
  unit: row.unit,
  valueRangeCode: row.value_range_code,
  oid: row.oid,
  pointAddr: row.point_addr,
  scale: row.scale === null ? null : Number(row.scale),
  status: row.status,
  createTime: row.create_time,
  updateTime: row.update_time,
});

async function findTemplate(id) {
  const rows = await query(
    'SELECT * FROM ops_metric_template WHERE id = ? AND deleted = 0',
    [id],
  );
  return rows[0] || null;
}

function createMetricRouter() {
  const router = express.Router();

  router.get(
    '/templates',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.domain) {
        where.push('domain_code = ?');
        params.push(req.query.domain);
      }
      if (req.query.dataType) {
        where.push('data_type = ?');
        params.push(req.query.dataType);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(metric_code LIKE ? OR metric_name LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_metric_template WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_metric_template WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(templateMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/templates/:id',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const row = await findTemplate(parseId(req.params.id));
      ensure(row, '指标模板不存在');
      success(res, templateMapper(row), req);
    }),
  );

  router.post(
    '/templates',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const metricCode = String(body.metricCode || '').trim();
      const metricName = String(body.metricName || '').trim();
      ensure(CODE_RE.test(metricCode), 'metricCode 需字母开头，2~64 位字母数字下划线点中划线');
      ensure(metricName, 'metricName 必填');
      ensure(DOMAINS.includes(body.domainCode), `domainCode 非法，可选值: ${DOMAINS.join('/')}`);
      ensure(DATA_TYPES.includes(body.dataType), `dataType 非法，可选值: ${DATA_TYPES.join('/')}`);
      if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');

      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_metric_template
           (metric_code, metric_name, domain_code, data_type, unit, value_range_code,
            oid, point_addr, scale, status, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          metricCode,
          metricName,
          body.domainCode,
          body.dataType,
          body.unit || null,
          body.valueRangeCode || null,
          body.oid || null,
          body.pointAddr || null,
          body.scale === undefined ? 1 : Number(body.scale),
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const row = await findTemplate(result.insertId);
      res.status(201).json({ success: true, data: templateMapper(row), traceId: req.traceId });
    }),
  );

  router.put(
    '/templates/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findTemplate(id);
      ensure(current, '指标模板不存在');
      const body = req.body || {};
      if (body.domainCode !== undefined) {
        ensure(DOMAINS.includes(body.domainCode), `domainCode 非法，可选值: ${DOMAINS.join('/')}`);
      }
      if (body.dataType !== undefined) {
        ensure(DATA_TYPES.includes(body.dataType), `dataType 非法，可选值: ${DATA_TYPES.join('/')}`);
      }
      if (body.status !== undefined) ensure([0, 1].includes(Number(body.status)), 'status 仅支持 0/1');

      const { sets, params } = buildUpdateSets(body, {
        metricCode: 'metric_code',
        metricName: 'metric_name',
        domainCode: 'domain_code',
        dataType: 'data_type',
        unit: 'unit',
        valueRangeCode: 'value_range_code',
        oid: 'oid',
        pointAddr: 'point_addr',
        scale: 'scale',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);

      await query(`UPDATE ops_metric_template SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      success(res, templateMapper(await findTemplate(id)), req);
    }),
  );

  router.delete(
    '/templates/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findTemplate(id);
      ensure(current, '指标模板不存在');
      await query(
        'UPDATE ops_metric_template SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  // ==================== 指标查询 ====================
  router.get(
    '/query',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const assetId = String(req.query.assetId || '').trim();
      const metricCode = String(req.query.metricCode || '').trim();
      ensure(assetId, 'assetId 必填');
      ensure(metricCode, 'metricCode 必填');
      const result = await queryMetrics({
        assetId,
        metricCode,
        from: req.query.from,
        to: req.query.to,
        step: req.query.step,
      });
      success(res, result, req);
    }),
  );

  router.get(
    '/latest',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const assetIds = String(req.query.assetIds || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      ensure(assetIds.length > 0, 'assetIds 必填，多个用英文逗号分隔');
      const metricCodes = String(req.query.metricCodes || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      success(res, { list: await latestValues({ assetIds, metricCodes }) }, req);
    }),
  );

  return router;
}

module.exports = { createMetricRouter, DOMAINS, DATA_TYPES };
