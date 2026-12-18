/**
 * T3 扫描批次（方案 §10.4）
 *
 *   POST   /scans/import    校验证据校验和/体积/时效 → 落库 → 生成漏洞行与许可证风险
 *   GET    /scans           批次列表（筛选：targetType / scanner / 关键字 / 时间）
 *   GET    /scans/:no       批次详情（SBOM 摘要、许可证、CVE、关联漏洞与资产）
 *
 * 平台不执行扫描；evidence_checksum = sha256(剔除校验和字段后的规范化 JSON)，
 * 损坏/超限/未来时间/重复批次全部拒绝并留痕（审计中间件自动记录）。
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, normalizeKeyword, ensure } = require('../../ops/common/utils');
const { getTechConfig } = require('../config');
const { validateScanImport, computeScanEvidenceChecksum } = require('../engines/sbom');
const { summarizeCves, normalizeCveRows, resolveLicensePolicy } = require('../engines/risk');

const SCAN_NO_PATTERN = /^SCAN-[A-Za-z0-9._-]{3,64}$/;

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function parseJson(value) {
  if (value === null || value === undefined) return null;
  return value;
}

function mapScan(row) {
  return {
    id: Number(row.id),
    scanNo: row.scan_no,
    targetType: row.target_type,
    targetRef: row.target_ref,
    targetDigest: row.target_digest,
    scanner: row.scanner,
    scannerVersion: row.scanner_version,
    ruleVersion: row.rule_version,
    scanTime: row.scan_time,
    sbom: parseJson(row.sbom_json),
    licenses: parseJson(row.license_json),
    cves: parseJson(row.cve_json),
    evidenceChecksum: row.evidence_checksum,
    source: row.source,
    importedBy: row.imported_by,
    createTime: row.create_time,
  };
}

/** 按 target_digest 反查资产（匹配 image_digest 或 artifact sha256） */
async function resolveAssetIdByDigest(targetDigest, queryFn = query) {
  if (!hasValue(targetDigest)) return null;
  const rows = await queryFn(
    `SELECT v.asset_id AS assetId
       FROM tech_asset_version v
       LEFT JOIN tech_artifact a ON a.asset_version_id = v.id
      WHERE v.image_digest = ? OR a.sha256 = ?
      LIMIT 1`,
    [targetDigest, targetDigest],
  );
  return rows[0]?.assetId ? Number(rows[0].assetId) : null;
}

/**
 * 导入扫描批次（依赖可注入，便于单测）。
 * @returns {Promise<{scan:object, insertedVulns:number, vulnSummary:object, license:object}>}
 */
async function importScan(payload, deps = {}) {
  const queryFn = deps.query || query;
  const txn = deps.withTransaction || withTransaction;
  const operator = deps.operator || 'system';
  const config = deps.config || getTechConfig();

  const validation = validateScanImport(payload, { config });
  if (!validation.valid) {
    throw new OpsError(
      'OPS-4001',
      `扫描导入校验失败：${validation.errors.join('；')}`,
      400,
      { errors: validation.errors },
    );
  }
  const p = validation.parsed;

  // 重复批次：scan_no 已存在且未删除 → 409 TECH-4091
  const dup = await queryFn(
    'SELECT id FROM tech_scan WHERE scan_no = ? AND deleted = 0 LIMIT 1',
    [p.scanNo],
  );
  if (dup[0]) {
    throw new OpsError(
      'OPS-4091',
      `扫描批次已存在：${p.scanNo}（禁止重复导入）`,
      409,
      { scanNo: p.scanNo },
    );
  }

  const assetId = await resolveAssetIdByDigest(p.targetDigest, queryFn);
  const cveRows = normalizeCveRows(p.cves);
  const vulnSummary = summarizeCves(p.cves);
  const licenseCodes = Array.isArray(p.licenses)
    ? p.licenses.map((item) => (typeof item === 'string' ? item : item?.licenseCode || item?.spdxId || '')).filter(Boolean)
    : [];
  const license = await resolveLicensePolicy(licenseCodes, queryFn);

  const now = formatNow();
  const scanTime = formatNow(p.scanTime);

  let scanId;
  let insertedVulns = 0;
  await txn(async (conn) => {
    const [scanResult] = await conn.execute(
      `INSERT INTO tech_scan
         (scan_no, target_type, target_ref, target_digest, scanner, scanner_version, rule_version,
          scan_time, sbom_json, license_json, cve_json, evidence_checksum, source, imported_by, create_time, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        p.scanNo,
        p.targetType,
        p.targetRef,
        p.targetDigest ?? null,
        p.scanner,
        p.scannerVersion ?? null,
        p.ruleVersion ?? null,
        scanTime,
        p.sbom ? JSON.stringify(p.sbom) : null,
        p.licenses ? JSON.stringify(p.licenses) : null,
        p.cves ? JSON.stringify(p.cves) : null,
        p.evidenceChecksum,
        p.source || 'import',
        operator,
        now,
      ],
    );
    scanId = Number(scanResult.insertId);

    for (const row of cveRows) {
      const [r] = await conn.execute(
        `INSERT IGNORE INTO tech_vulnerability
           (scan_id, asset_id, cve_id, severity, component, component_version, fixed_version,
            status, create_time, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, 0)`,
        [
          scanId,
          assetId,
          row.cveId,
          row.severity,
          row.component,
          row.componentVersion,
          row.fixedVersion,
          now,
          now,
        ],
      );
      if (r.affectedRows > 0) insertedVulns += 1;
    }
  });

  const rows = await queryFn('SELECT * FROM tech_scan WHERE id = ? LIMIT 1', [scanId]);
  return {
    scan: mapScan(rows[0]),
    assetId,
    insertedVulns,
    vulnSummary,
    license,
  };
}

async function loadScan(scanNo, queryFn = query) {
  ensure(SCAN_NO_PATTERN.test(String(scanNo || '')), 'scanNo 格式非法');
  const rows = await queryFn(
    'SELECT * FROM tech_scan WHERE scan_no = ? AND deleted = 0 LIMIT 1',
    [scanNo],
  );
  if (!rows[0]) throw new OpsError('OPS-4040', `扫描批次不存在：${scanNo}`, 404);
  return rows[0];
}

function createScansRouter() {
  const router = express.Router();

  router.get(
    '/scans',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['deleted = 0'];
      const params = [];
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(scan_no LIKE ? OR target_ref LIKE ? OR scanner LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      if (hasValue(req.query.targetType)) {
        where.push('target_type = ?');
        params.push(String(req.query.targetType));
      }
      if (hasValue(req.query.scanner)) {
        where.push('scanner = ?');
        params.push(String(req.query.scanner));
      }
      if (hasValue(req.query.startDate)) {
        where.push('scan_time >= ?');
        params.push(String(req.query.startDate));
      }
      if (hasValue(req.query.endDate)) {
        where.push('scan_time <= ?');
        params.push(String(req.query.endDate));
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT * FROM tech_scan ${whereSql} ORDER BY scan_time DESC, id DESC LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(`SELECT COUNT(*) AS total FROM tech_scan ${whereSql}`, params),
      ]);
      success(
        res,
        {
          list: rows.map(mapScan).map((item) => {
            const { sbom, licenses, cves, ...rest } = item;
            return {
              ...rest,
              sbomSummary: sbom ? { componentCount: Array.isArray(sbom.components) ? sbom.components.length : null } : null,
              vulnSummary: summarizeCves(cves),
              licenseCount: Array.isArray(licenses) ? licenses.length : 0,
            };
          }),
          total: Number(count[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/scans/:no',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const row = await loadScan(req.params.no);
      const mapped = mapScan(row);
      const vulnRows = await query(
        `SELECT id, cve_id, severity, component, component_version, fixed_version, status,
                ticket_id, handled_by, handled_at, evidence
           FROM tech_vulnerability
          WHERE scan_id = ? AND deleted = 0
          ORDER BY FIELD(severity,'critical','high','medium','low'), id ASC`,
        [row.id],
      );
      const licenseCodes = Array.isArray(mapped.licenses)
        ? mapped.licenses.map((item) => (typeof item === 'string' ? item : item?.licenseCode || item?.spdxId || '')).filter(Boolean)
        : [];
      const license = await resolveLicensePolicy(licenseCodes, query);
      success(
        res,
        {
          scan: mapped,
          vulnerabilities: vulnRows.map((v) => ({
            id: Number(v.id),
            cveId: v.cve_id,
            severity: v.severity,
            component: v.component,
            componentVersion: v.component_version,
            fixedVersion: v.fixed_version,
            status: v.status,
            ticketId: v.ticket_id,
            handledBy: v.handled_by,
            handledAt: v.handled_at,
            evidence: v.evidence,
          })),
          vulnSummary: summarizeCves(mapped.cves),
          license,
        },
        req,
      );
    }),
  );

  router.post(
    '/scans/import',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const operator = req.ctx?.operator || 'system';
      const result = await importScan(req.body || {}, { operator });
      success(
        res,
        {
          ...result,
          nextAction: result.insertedVulns > 0
            ? `已生成 ${result.insertedVulns} 条漏洞记录，请在漏洞列表处置`
            : '导入完成，无新增漏洞',
        },
        req,
      );
    }),
  );

  // 校验和计算辅助：前端/导入方可先取期望校验和再上传（只读，不鉴权之外的写）
  router.post(
    '/scans/checksum',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const checksum = computeScanEvidenceChecksum(req.body || {});
      success(res, { evidenceChecksum: checksum }, req);
    }),
  );

  return router;
}

module.exports = {
  createScansRouter,
  importScan,
  mapScan,
  resolveAssetIdByDigest,
  loadScan,
  SCAN_NO_PATTERN,
};
