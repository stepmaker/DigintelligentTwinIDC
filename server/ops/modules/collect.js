/**
 * 采集管理：数据源 / 采集任务 / 采集日志
 *
 * 覆盖方案步骤 0.5：
 *   - 列表分页与 domain/protocol/status/keyword 过滤；
 *   - 写操作由 index.js 统一记入 ops_oper_log；
 *   - 逻辑删除，source_code / task_code 唯一；
 *   - 连通性测试先返回占位结构，P1 接真实适配器；
 *   - 批量从 dg_asset 生成采集源（默认停用）。
 */
const express = require('express');
const { query, withOpsTransaction, getGovernanceSchema } = require('../db');
const { OpsError, success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { getAdapter } = require('../engines/adapters/base');
const { runTaskById } = require('../engines/scheduler');
const { encryptSecret, maskCredential } = require('../linkage/credential');
const {
  formatNow,
  paging,
  ensure,
  parseId,
  toJsonOrNull,
  buildUpdateSets,
  normalizeKeyword,
} = require('../common/utils');

const CODE_RE = /^[A-Za-z][A-Za-z0-9_-]{1,63}$/;
const DOMAINS = ['device', 'donghuan', 'storage', 'network', 'security', 'compute'];
const PROTOCOLS = ['http', 'snmp', 'modbus', 'ssh'];
const CREDENTIAL_TYPES = ['snmp', 'modbus', 'http', 'ssh', 'webhook', 'smtp', 'token'];

const sourceMapper = (row) => ({
  id: row.id,
  sourceCode: row.source_code,
  sourceName: row.source_name,
  domainCode: row.domain_code,
  protocol: row.protocol,
  assetId: row.asset_id,
  host: row.host,
  port: row.port,
  configJson: row.config_json,
  credentialRef: row.credential_ref,
  status: row.status,
  lastTestTime: row.last_test_time,
  lastTestResult: row.last_test_result,
  createTime: row.create_time,
  updateTime: row.update_time,
  createBy: row.create_by,
  updateBy: row.update_by,
});

const taskMapper = (row) => ({
  id: row.id,
  taskCode: row.task_code,
  taskName: row.task_name,
  sourceId: row.source_id,
  adapter: row.adapter,
  intervalMin: row.interval_min,
  metricCodes: row.metric_codes,
  timeoutMs: row.timeout_ms,
  retryTimes: row.retry_times,
  status: row.status,
  lastRunAt: row.last_run_at,
  lastStatus: row.last_status,
  lastError: row.last_error,
  nextRunAt: row.next_run_at,
  createTime: row.create_time,
  updateTime: row.update_time,
});

const logMapper = (row) => ({
  id: row.id,
  taskId: row.task_id,
  sourceId: row.source_id,
  batchNo: row.batch_no,
  startTime: row.start_time,
  endTime: row.end_time,
  costMs: row.cost_ms,
  successCount: row.success_count,
  failCount: row.fail_count,
  status: row.status,
  errorSummary: row.error_summary,
  detailJson: row.detail_json,
  createTime: row.create_time,
});

function ensureDomain(domainCode) {
  ensure(DOMAINS.includes(domainCode), `domainCode 非法，可选值: ${DOMAINS.join('/')}`);
}

function ensureProtocol(protocol) {
  ensure(PROTOCOLS.includes(protocol), `protocol 非法，可选值: ${PROTOCOLS.join('/')}`);
}

function ensureStatus(status) {
  ensure([0, 1].includes(Number(status)), 'status 仅支持 0/1');
}

async function findSource(id) {
  const rows = await query(
    'SELECT * FROM ops_collect_source WHERE id = ? AND deleted = 0',
    [id],
  );
  return rows[0] || null;
}

function pagedResult(rows, total, page, pageSize, mapper) {
  return { list: rows.map(mapper), total: Number(total || 0), page, pageSize };
}

function createCollectRouter() {
  const router = express.Router();

  // ==================== 数据源 ====================
  router.get(
    '/sources',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];

      if (req.query.domain) {
        where.push('domain_code = ?');
        params.push(req.query.domain);
      }
      if (req.query.protocol) {
        where.push('protocol = ?');
        params.push(req.query.protocol);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(source_code LIKE ? OR source_name LIKE ? OR host LIKE ?)');
        params.push(keyword, keyword, keyword);
      }

      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_collect_source WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_collect_source WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(res, pagedResult(rows, countRows[0]?.total, page, pageSize, sourceMapper), req);
    }),
  );

  router.get(
    '/sources/:id',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const row = await findSource(parseId(req.params.id));
      ensure(row, '采集源不存在');
      success(res, sourceMapper(row), req);
    }),
  );

  router.post(
    '/sources',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const sourceCode = String(body.sourceCode || '').trim();
      const sourceName = String(body.sourceName || '').trim();
      ensure(CODE_RE.test(sourceCode), 'sourceCode 需字母开头，2~64 位字母数字下划线中划线');
      ensure(sourceName, 'sourceName 必填');
      ensureDomain(body.domainCode);
      ensureProtocol(body.protocol);
      if (body.status !== undefined) ensureStatus(body.status);

      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_collect_source
           (source_code, source_name, domain_code, protocol, asset_id, host, port,
            config_json, credential_ref, status, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          sourceCode,
          sourceName,
          body.domainCode,
          body.protocol,
          body.assetId ? String(body.assetId) : null,
          body.host || null,
          body.port ? Number(body.port) : null,
          toJsonOrNull(body.configJson),
          body.credentialRef || null,
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const row = await findSource(result.insertId);
      res.status(201).json({ success: true, data: sourceMapper(row), traceId: req.traceId });
    }),
  );

  router.put(
    '/sources/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findSource(id);
      ensure(current, '采集源不存在');
      const body = req.body || {};
      if (body.domainCode !== undefined) ensureDomain(body.domainCode);
      if (body.protocol !== undefined) ensureProtocol(body.protocol);
      if (body.status !== undefined) ensureStatus(body.status);
      if (body.sourceCode !== undefined) {
        ensure(CODE_RE.test(String(body.sourceCode).trim()), 'sourceCode 格式非法');
      }

      const payload = { ...body };
      if (payload.configJson !== undefined) payload.configJson = toJsonOrNull(payload.configJson);
      const { sets, params } = buildUpdateSets(payload, {
        sourceCode: 'source_code',
        sourceName: 'source_name',
        domainCode: 'domain_code',
        protocol: 'protocol',
        assetId: 'asset_id',
        host: 'host',
        port: 'port',
        configJson: 'config_json',
        credentialRef: 'credential_ref',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);

      await query(`UPDATE ops_collect_source SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      success(res, sourceMapper(await findSource(id)), req);
    }),
  );

  router.delete(
    '/sources/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findSource(id);
      ensure(current, '采集源不存在');
      await query(
        'UPDATE ops_collect_source SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  router.post(
    '/sources/:id/test',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const current = await findSource(id);
      ensure(current, '采集源不存在');
      const now = formatNow();

      if (!['http', 'https'].includes(current.protocol)) {
        success(
          res,
          {
            supported: false,
            protocol: current.protocol,
            result: 'unsupported',
            message: '该协议适配器将在 P1 接入',
          },
          req,
        );
        return;
      }

      let testResult;
      try {
        testResult = await getAdapter(current.protocol).test(current);
      } catch (error) {
        testResult = { ok: false, status: 'fail', error: error.message };
      }

      await query(
        `UPDATE ops_collect_source
            SET last_test_time = ?, last_test_result = ?, update_time = ?
          WHERE id = ?`,
        [now, testResult.ok ? 'ok' : 'fail', now, id],
      );

      success(
        res,
        {
          supported: true,
          protocol: current.protocol,
          result: testResult.ok ? 'ok' : 'fail',
          costMs: testResult.costMs,
          sampleKeys: testResult.sampleKeys,
          error: testResult.error,
        },
        req,
      );
    }),
  );

  router.post(
    '/sources/bulk-from-assets',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const domainCode = body.domainCode || 'device';
      ensureDomain(domainCode);
      const protocol = body.protocol || 'http';
      ensureProtocol(protocol);
      const status = body.status === undefined ? 0 : Number(body.status);
      ensureStatus(status);

      const where = ['deleted = 0', "entity_type = 'device'"];
      const params = [];
      if (body.datacenterCode) {
        where.push('datacenter_code = ?');
        params.push(body.datacenterCode);
      }
      if (body.cabinetCode) {
        where.push('cabinet_code = ?');
        params.push(body.cabinetCode);
      }

      const governanceSchema = getGovernanceSchema();
      const assets = await query(
        `SELECT external_id, asset_code, asset_name, management_ip, datacenter_code, cabinet_code
           FROM \`${governanceSchema}\`.dg_asset
          WHERE ${where.join(' AND ')}`,
        params,
      );
      ensure(assets.length > 0, '未在 dg_asset 找到匹配资产，请先完成治理采集');

      const created = [];
      const skipped = [];
      await withOpsTransaction(async (conn) => {
        for (const asset of assets) {
          const assetId = asset.external_id || asset.asset_code;
          if (!assetId) {
            skipped.push({ assetName: asset.asset_name, reason: '缺少 external_id/asset_code' });
            continue;
          }
          const sourceCode = `asset_${String(assetId).replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 64);
          const now = formatNow();
          const [result] = await conn.execute(
            `INSERT IGNORE INTO ops_collect_source
               (source_code, source_name, domain_code, protocol, asset_id, host, port,
                config_json, credential_ref, status, create_time, update_time, create_by, update_by, deleted)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 0)`,
            [
              sourceCode,
              asset.asset_name || assetId,
              domainCode,
              protocol,
              String(assetId).slice(0, 128),
              asset.management_ip || null,
              status,
              now,
              now,
              req.ctx.operator,
              req.ctx.operator,
            ],
          );
          if (result.affectedRows > 0) created.push(sourceCode);
          else skipped.push({ assetId: String(assetId), reason: '已存在同名采集源' });
        }
      });

      success(res, { createdCount: created.length, skippedCount: skipped.length, created, skipped }, req);
    }),
  );

  // ==================== 采集任务 ====================
  router.get(
    '/tasks',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.sourceId) {
        where.push('source_id = ?');
        params.push(Number(req.query.sourceId));
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(task_code LIKE ? OR task_name LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_collect_task WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_collect_task WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(res, pagedResult(rows, countRows[0]?.total, page, pageSize, taskMapper), req);
    }),
  );

  router.post(
    '/tasks',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const taskCode = String(body.taskCode || '').trim();
      ensure(CODE_RE.test(taskCode), 'taskCode 需字母开头，2~64 位字母数字下划线中划线');
      ensure(String(body.taskName || '').trim(), 'taskName 必填');
      ensure(body.sourceId !== undefined, 'sourceId 必填');
      const source = await findSource(parseId(body.sourceId));
      ensure(source, '采集源不存在');
      ensureProtocol(body.adapter || source.protocol);
      if (body.status !== undefined) ensureStatus(body.status);

      const now = formatNow();
      const intervalMin = Number(body.intervalMin || 5);
      ensure(intervalMin > 0, 'intervalMin 必须大于 0');
      const result = await query(
        `INSERT INTO ops_collect_task
           (task_code, task_name, source_id, adapter, interval_min, metric_codes,
            timeout_ms, retry_times, status, next_run_at, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          taskCode,
          String(body.taskName).trim(),
          Number(body.sourceId),
          body.adapter || source.protocol,
          intervalMin,
          toJsonOrNull(body.metricCodes),
          Number(body.timeoutMs || 10000),
          Number(body.retryTimes === undefined ? 1 : body.retryTimes),
          body.status === undefined ? 1 : Number(body.status),
          now,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query('SELECT * FROM ops_collect_task WHERE id = ?', [result.insertId]);
      res.status(201).json({ success: true, data: taskMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.get(
    '/tasks/:id',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const rows = await query(
        'SELECT * FROM ops_collect_task WHERE id = ? AND deleted = 0',
        [parseId(req.params.id)],
      );
      ensure(rows[0], '采集任务不存在');
      success(res, taskMapper(rows[0]), req);
    }),
  );

  router.put(
    '/tasks/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM ops_collect_task WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows[0], '采集任务不存在');
      const body = req.body || {};
      if (body.status !== undefined) ensureStatus(body.status);
      if (body.adapter !== undefined) ensureProtocol(body.adapter);
      if (body.sourceId !== undefined) {
        const source = await findSource(parseId(body.sourceId));
        ensure(source, '采集源不存在');
      }
      if (body.intervalMin !== undefined) {
        ensure(Number(body.intervalMin) > 0, 'intervalMin 必须大于 0');
      }

      const payload = { ...body };
      if (payload.metricCodes !== undefined) payload.metricCodes = toJsonOrNull(payload.metricCodes);
      const { sets, params } = buildUpdateSets(payload, {
        taskCode: 'task_code',
        taskName: 'task_name',
        sourceId: 'source_id',
        adapter: 'adapter',
        intervalMin: 'interval_min',
        metricCodes: 'metric_codes',
        timeoutMs: 'timeout_ms',
        retryTimes: 'retry_times',
        status: 'status',
      });
      ensure(sets.length > 0, '没有可更新字段');
      sets.push('update_time = ?', 'update_by = ?');
      params.push(formatNow(), req.ctx.operator);

      await query(`UPDATE ops_collect_task SET ${sets.join(', ')} WHERE id = ? AND deleted = 0`, [
        ...params,
        id,
      ]);
      const updated = await query('SELECT * FROM ops_collect_task WHERE id = ?', [id]);
      success(res, taskMapper(updated[0]), req);
    }),
  );

  router.delete(
    '/tasks/:id',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT id FROM ops_collect_task WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows[0], '采集任务不存在');
      await query(
        'UPDATE ops_collect_task SET deleted = 1, update_time = ?, update_by = ? WHERE id = ?',
        [formatNow(), req.ctx.operator, id],
      );
      success(res, { id }, req);
    }),
  );

  router.post(
    '/tasks/:id/run',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT id, task_code FROM ops_collect_task WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows[0], '采集任务不存在');
      runTaskById(id).catch((error) => {
        console.error(`[ops-collect] 手动触发任务 ${id} 失败:`, error.message);
      });
      success(res, { queued: true, taskId: id }, req);
    }),
  );

  // ==================== 采集日志 ====================
  router.get(
    '/logs',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['1 = 1'];
      const params = [];
      if (req.query.taskId) {
        where.push('task_id = ?');
        params.push(Number(req.query.taskId));
      }
      if (req.query.sourceId) {
        where.push('source_id = ?');
        params.push(Number(req.query.sourceId));
      }
      if (req.query.status) {
        where.push('status = ?');
        params.push(req.query.status);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_collect_log WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT * FROM ops_collect_log WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(res, pagedResult(rows, countRows[0]?.total, page, pageSize, logMapper), req);
    }),
  );

  // ==================== 协议凭据（仅元数据） ====================
  router.get(
    '/credentials',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.type) {
        where.push('credential_type = ?');
        params.push(String(req.query.type));
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status));
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('credential_ref LIKE ?');
        params.push(keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_credential WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT credential_ref, credential_type, key_version, status, create_time, update_time
           FROM ops_credential
          WHERE ${clause}
          ORDER BY id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(maskCredential),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/credentials',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const credentialRef = String(body.credentialRef || '').trim();
      ensure(CODE_RE.test(credentialRef), 'credentialRef 需字母开头，2~64 位字母数字下划线中划线');
      ensure(
        CREDENTIAL_TYPES.includes(body.credentialType),
        `credentialType 非法，可选值: ${CREDENTIAL_TYPES.join('/')}`,
      );
      const secret = body.secret === undefined ? body.value : body.secret;
      ensure(
        secret !== undefined && secret !== null && String(secret).length > 0,
        'secret 必填（仅入参，落库为密文）',
      );
      const status = body.status === undefined ? 1 : Number(body.status);
      ensureStatus(status);

      const existing = await query(
        'SELECT id FROM ops_credential WHERE credential_ref = ? AND deleted = 0',
        [credentialRef],
      );
      if (existing.length > 0) {
        throw new OpsError('OPS-4090', 'credentialRef 已存在', 409);
      }

      // 缺少主密钥时在此抛出 OPS-5031，禁止任何明文落库
      const { cipherText, iv, keyVersion } = encryptSecret(secret);
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_credential
           (credential_ref, credential_type, cipher_text, iv, key_version, status,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          credentialRef,
          body.credentialType,
          cipherText,
          iv,
          keyVersion,
          status,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query(
        `SELECT credential_ref, credential_type, key_version, status, create_time, update_time
           FROM ops_credential WHERE id = ?`,
        [result.insertId],
      );
      res.status(201).json({
        success: true,
        data: maskCredential(rows[0]),
        traceId: req.traceId,
      });
    }),
  );

  return router;
}

module.exports = { createCollectRouter, DOMAINS, PROTOCOLS, CREDENTIAL_TYPES };
