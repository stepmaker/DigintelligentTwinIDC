/**
 * T4 信创适配矩阵（方案 §10.5）
 *
 *   GET  /xinchuang       适配记录列表 + CPU 架构 × 操作系统汇总
 *   POST /xinchuang       登记/更新适配结论（同资产同架构同 OS 幂等）
 *
 * 证据口径：状态为 adapted / partial 必须提供 64 位十六进制校验和，
 * 否则拒绝登记（与机检 T9 保持一致，禁止默认判定为已适配）。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, ensure } = require('../../ops/common/utils');

const CPU_ARCHS = ['x86', 'arm', 'loongarch', 'sw'];
const CRYPTO_TYPES = ['gm', 'standard'];
const XC_STATUS = ['adapted', 'partial', 'not_adapted', 'unknown'];
const NEEDS_EVIDENCE = ['adapted', 'partial'];
const CHECKSUM_PATTERN = /^[0-9a-fA-F]{64}$/;

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function isValidChecksum(value) {
  return CHECKSUM_PATTERN.test(String(value || ''));
}

function mapXinchuang(row) {
  const needsEvidence = NEEDS_EVIDENCE.includes(row.status);
  const evidenceValid = isValidChecksum(row.evidence_checksum);
  return {
    id: Number(row.id),
    assetId: Number(row.asset_id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    cpuArch: row.cpu_arch,
    os: row.os,
    crypto: row.crypto,
    status: row.status,
    evidenceChecksum: row.evidence_checksum,
    evidenceValid: needsEvidence ? evidenceValid : true,
    reportRef: row.report_ref,
    verifiedBy: row.verified_by,
    verifiedAt: row.verified_at,
    createTime: row.create_time,
    updateTime: row.update_time,
  };
}

function createXinchuangRouter() {
  const router = express.Router();

  router.get(
    '/xinchuang',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 50);
      const where = ['x.deleted = 0'];
      const params = [];
      if (hasValue(req.query.assetId)) {
        where.push('x.asset_id = ?');
        params.push(String(req.query.assetId));
      }
      if (hasValue(req.query.status)) {
        ensure(XC_STATUS.includes(String(req.query.status)), `status 取值非法，允许：${XC_STATUS.join('/')}`);
        where.push('x.status = ?');
        params.push(String(req.query.status));
      }
      if (hasValue(req.query.cpuArch)) {
        where.push('x.cpu_arch = ?');
        params.push(String(req.query.cpuArch));
      }
      if (hasValue(req.query.os)) {
        where.push('x.os = ?');
        params.push(String(req.query.os));
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count, matrixRows] = await Promise.all([
        query(
          `SELECT x.*, a.asset_code AS asset_code, a.asset_name AS asset_name
             FROM tech_xinchuang x
             LEFT JOIN tech_asset a ON a.id = x.asset_id
             ${whereSql}
            ORDER BY x.cpu_arch ASC, x.os ASC, x.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(
          `SELECT COUNT(*) AS total FROM tech_xinchuang x ${whereSql}`,
          params,
        ),
        query(
          `SELECT cpu_arch, os, status, COUNT(*) AS total
             FROM tech_xinchuang
            WHERE deleted = 0
            GROUP BY cpu_arch, os, status`,
        ),
      ]);
      const summary = {};
      for (const row of matrixRows) {
        const arch = row.cpu_arch;
        summary[arch] = summary[arch] || { total: 0, byOs: {} };
        summary[arch].total += Number(row.total || 0);
        const os = summary[arch].byOs[row.os] || { total: 0, byStatus: {} };
        os.total += Number(row.total || 0);
        os.byStatus[row.status] = Number(row.total || 0);
        summary[arch].byOs[row.os] = os;
      }
      success(
        res,
        {
          list: rows.map(mapXinchuang),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
          summary,
          cpuArchs: CPU_ARCHS,
          cryptoTypes: CRYPTO_TYPES,
          statuses: XC_STATUS,
        },
        req,
      );
    }),
  );

  router.post(
    '/xinchuang',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(hasValue(body.assetId), 'assetId 不能为空');
      ensure(CPU_ARCHS.includes(String(body.cpuArch)), `cpuArch 取值非法，允许：${CPU_ARCHS.join('/')}`);
      ensure(hasValue(body.os), 'os 不能为空');
      ensure(CRYPTO_TYPES.includes(String(body.crypto)), `crypto 取值非法，允许：${CRYPTO_TYPES.join('/')}`);
      ensure(XC_STATUS.includes(String(body.status)), `status 取值非法，允许：${XC_STATUS.join('/')}`);

      const status = String(body.status);
      const checksum = hasValue(body.evidenceChecksum) ? String(body.evidenceChecksum).trim() : null;
      if (NEEDS_EVIDENCE.includes(status)) {
        if (!isValidChecksum(checksum)) {
          throw new OpsError('OPS-4001', `状态 ${status} 必须提供 64 位十六进制证据校验和`, 400);
        }
      } else if (checksum && !isValidChecksum(checksum)) {
        throw new OpsError('OPS-4001', 'evidenceChecksum 必须为 64 位十六进制', 400);
      }

      const assetId = Number(body.assetId);
      const assetRows = await query('SELECT id FROM tech_asset WHERE id = ? AND deleted = 0 LIMIT 1', [assetId]);
      if (!assetRows[0]) throw new OpsError('OPS-4040', `资产不存在：${assetId}`, 404);

      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      const cpuArch = String(body.cpuArch);
      const os = String(body.os).trim().slice(0, 32);
      const crypto = String(body.crypto);
      await query(
        `INSERT INTO tech_xinchuang
           (asset_id, cpu_arch, os, crypto, status, evidence_checksum, report_ref,
            verified_by, verified_at, create_time, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON DUPLICATE KEY UPDATE
           crypto = VALUES(crypto),
           status = VALUES(status),
           evidence_checksum = VALUES(evidence_checksum),
           report_ref = VALUES(report_ref),
           verified_by = VALUES(verified_by),
           verified_at = VALUES(verified_at),
           update_time = VALUES(update_time)`,
        [
          assetId, cpuArch, os, crypto, status, checksum,
          hasValue(body.reportRef) ? String(body.reportRef).trim().slice(0, 255) : null,
          operator, now, now, now,
        ],
      );
      const rows = await query(
        `SELECT x.*, a.asset_code AS asset_code, a.asset_name AS asset_name
           FROM tech_xinchuang x LEFT JOIN tech_asset a ON a.id = x.asset_id
          WHERE x.asset_id = ? AND x.cpu_arch = ? AND x.os = ? AND x.deleted = 0
          LIMIT 1`,
        [assetId, cpuArch, os],
      );
      success(res, { record: mapXinchuang(rows[0] || {}), note: '适配记录已保存' }, req);
    }),
  );

  return router;
}

module.exports = {
  createXinchuangRouter,
  mapXinchuang,
  isValidChecksum,
  CPU_ARCHS,
  CRYPTO_TYPES,
  XC_STATUS,
};
