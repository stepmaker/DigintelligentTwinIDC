/**
 * T3 环境基线纳管（方案 §10.4，最小版）
 *
 *   POST /baselines   纳管预检：高危未闭环 / deny 许可证 / EOL / 缺制品摘要 → 硬阻断（TECH-4092）
 *                     全部通过或被生效例外覆盖 → 写入 tech_baseline（UNIQUE environment+asset_id）
 *   GET  /baselines   基线列表
 *   GET  /baselines/:id  基线详情
 *
 * 硬阻断返回 TECH-4092，详情列出每条阻断规则与处置入口；生效例外可豁免对应阻断。
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, parseId, ensure } = require('../../ops/common/utils');
const { ENVIRONMENTS } = require('../engines/state-machine');
const { resolveLicensePolicy } = require('../engines/risk');
const { findCoveringException } = require('./exceptions');

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function mapBaseline(row) {
  return {
    id: Number(row.id),
    environment: row.environment,
    assetId: Number(row.asset_id),
    assetCode: row.asset_code,
    assetName: row.asset_name,
    baselineVersion: row.baseline_version,
    enforced: Number(row.enforced) === 1,
    effectiveFrom: row.effective_from,
    changeNo: row.change_no,
    createBy: row.create_by,
    createTime: row.create_time,
    updateBy: row.update_by,
    updateTime: row.update_time,
  };
}

const BLOCKER_CODES = {
  HIGH_VULN: 'BASELINE-HIGH-VULN',
  DENY_LICENSE: 'BASELINE-DENY-LICENSE',
  EOL: 'BASELINE-EOL',
  MISSING_ARTIFACT: 'BASELINE-MISSING-ARTIFACT',
};

/**
 * 基线矩阵：环境 × 资产（纯函数，便于单测）。
 * 同一资产的 current_version 与基线版本不一致时标记 drift。
 */
function buildBaselineMatrix(rows = [], environments = ENVIRONMENTS) {
  const map = new Map();
  for (const row of rows) {
    const assetId = Number(row.asset_id);
    if (!map.has(assetId)) {
      map.set(assetId, {
        assetId,
        assetCode: row.asset_code,
        assetName: row.asset_name,
        criticality: Number(row.criticality || 3),
        lifecycleStatus: row.lifecycle_status,
        currentVersion: row.current_version || null,
        cells: Object.fromEntries(environments.map((env) => [env, null])),
        driftEnvironments: [],
      });
    }
    const item = map.get(assetId);
    if (!row.environment) continue;
    const drift = Boolean(item.currentVersion) && item.currentVersion !== row.baseline_version;
    item.cells[row.environment] = {
      baselineId: Number(row.baseline_id),
      baselineVersion: row.baseline_version,
      enforced: Number(row.enforced) === 1,
      effectiveFrom: row.effective_from,
      changeNo: row.change_no,
      drift,
    };
    if (drift) item.driftEnvironments.push(row.environment);
  }
  const list = [...map.values()];
  const summary = {
    totalAssets: list.length,
    baselined: list.filter((item) => Object.values(item.cells).some(Boolean)).length,
    drifted: list.filter((item) => item.driftEnvironments.length > 0).length,
    unbaselined: list.filter((item) => Object.values(item.cells).every((cell) => !cell)).length,
  };
  return { list, summary };
}

/**
 * 基线纳管预检（依赖可注入）。
 * @returns {Promise<{pass:boolean, blockers:Array<{code,message,evidence,waived,fixSuggestion}>}>}
 */
async function precheckBaseline(input, deps = {}) {
  const queryFn = deps.query || query;
  const assetId = Number(input.assetId);
  const version = String(input.baselineVersion || '');
  const environment = String(input.environment || '');

  const blockers = [];

  // 加载版本行（一次性取 eol / digest）
  const versionRows = await queryFn(
    `SELECT id, eol_date, image_digest, artifact_checksum
       FROM tech_asset_version
      WHERE asset_id = ? AND version = ?
      LIMIT 1`,
    [assetId, version],
  );
  const versionRow = versionRows[0];

  // 1. 高危/严重漏洞未闭环
  const vulnRows = await queryFn(
    `SELECT id, cve_id, severity, component, component_version, status
       FROM tech_vulnerability
      WHERE asset_id = ? AND deleted = 0
        AND severity IN ('critical','high')
        AND status IN ('open','mitigating')`,
    [assetId],
  );
  if (vulnRows.length > 0) {
    const waivedItems = [];
    const activeItems = [];
    for (const v of vulnRows) {
      // eslint-disable-next-line no-await-in-loop
      const covered = await findCoveringException(queryFn, {
        assetId,
        cveId: v.cve_id,
        version,
        baseline: `${environment}:${assetId}`,
      });
      if (covered) waivedItems.push({ ...v, waivedBy: covered });
      else activeItems.push(v);
    }
    if (activeItems.length > 0) {
      blockers.push({
        code: BLOCKER_CODES.HIGH_VULN,
        message: `资产存在 ${activeItems.length} 条未闭环高危/严重漏洞`,
        evidence: {
          count: activeItems.length,
          items: activeItems.map((v) => ({
            id: Number(v.id),
            cveId: v.cve_id,
            severity: v.severity,
            component: v.component,
            componentVersion: v.component_version,
            status: v.status,
          })),
        },
        waived: waivedItems.length,
        fixSuggestion: '在「漏洞列表」处置（建单+证据后关闭），或对该资产/CVE 申请生效例外',
      });
    }
  }

  // 2. deny 许可证组件
  const assetRows = await queryFn(
    `SELECT license_code FROM tech_asset WHERE id = ? LIMIT 1`,
    [assetId],
  );
  const scanRows = await queryFn(
    `SELECT s.license_json AS license_json
       FROM tech_scan s
       JOIN tech_vulnerability v ON v.scan_id = s.id
      WHERE v.asset_id = ? AND s.deleted = 0 AND s.license_json IS NOT NULL`,
    [assetId],
  );
  const licenseCodes = new Set();
  if (assetRows[0]?.license_code) licenseCodes.add(String(assetRows[0].license_code));
  for (const s of scanRows) {
    let parsed = s.license_json;
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { parsed = null; }
    }
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const code = typeof item === 'string' ? item : (item?.licenseCode || item?.spdxId || '');
        if (code) licenseCodes.add(String(code));
      }
    }
  }
  if (licenseCodes.size > 0) {
    const license = await resolveLicensePolicy([...licenseCodes], queryFn);
    if (license.policy === 'deny' && license.denyCodes.length > 0) {
      const activeCodes = [];
      for (const code of license.denyCodes) {
        // eslint-disable-next-line no-await-in-loop
        const covered = await findCoveringException(queryFn, {
          assetId,
          licenseCode: code,
          version,
          baseline: `${environment}:${assetId}`,
        });
        if (!covered) activeCodes.push(code);
      }
      if (activeCodes.length > 0) {
        blockers.push({
          code: BLOCKER_CODES.DENY_LICENSE,
          message: `资产涉及 ${activeCodes.length} 个 deny 许可证组件`,
          evidence: { denyCodes: activeCodes, policy: license.policy },
          fixSuggestion: '替换 deny 许可证组件，或对该许可证/资产申请生效例外',
        });
      }
    }
  }

  // 3. EOL（基线版本已过停止维护日期）
  if (versionRow && versionRow.eol_date) {
    const eol = new Date(versionRow.eol_date);
    if (!Number.isNaN(eol.getTime()) && eol.getTime() < Date.now()) {
      const covered = await findCoveringException(queryFn, {
        assetId,
        version,
        baseline: `${environment}:${assetId}`,
      });
      if (!covered) {
        blockers.push({
          code: BLOCKER_CODES.EOL,
          message: `基线版本 ${version} 已过停止维护日期（${versionRow.eol_date}）`,
          evidence: { eolDate: versionRow.eol_date, version },
          fixSuggestion: '升级到维护中版本，或申请生效例外后纳管',
        });
      }
    }
  }

  // 4. 缺制品摘要（版本无 image_digest / artifact_checksum / 制品记录）
  if (versionRow) {
    const artifactRows = await queryFn(
      `SELECT COUNT(*) AS cnt FROM tech_artifact WHERE asset_version_id = ?`,
      [versionRow.id],
    );
    const artifactCount = Number(artifactRows[0]?.cnt || 0);
    const hasDigest = hasValue(versionRow.image_digest) || hasValue(versionRow.artifact_checksum) || artifactCount > 0;
    if (!hasDigest) {
      const covered = await findCoveringException(queryFn, {
        assetId,
        version,
        baseline: `${environment}:${assetId}`,
      });
      if (!covered) {
        blockers.push({
          code: BLOCKER_CODES.MISSING_ARTIFACT,
          message: `基线版本 ${version} 缺少制品摘要（image_digest / artifact_checksum / 制品记录均为空）`,
          evidence: { version, artifactCount },
          fixSuggestion: '在「资产详情-版本」补录制品摘要或导入扫描批次',
        });
      }
    }
  }

  return { pass: blockers.length === 0, blockers };
}

function createBaselinesRouter() {
  const router = express.Router();

  router.get(
    '/baselines',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const where = ['1=1'];
      const params = [];
      if (hasValue(req.query.environment)) {
        ensure(ENVIRONMENTS.includes(String(req.query.environment)), 'environment 取值非法');
        where.push('b.environment = ?');
        params.push(String(req.query.environment));
      }
      if (hasValue(req.query.assetId)) {
        where.push('b.asset_id = ?');
        params.push(String(req.query.assetId));
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      const [rows, count] = await Promise.all([
        query(
          `SELECT b.*, a.asset_code AS asset_code, a.asset_name AS asset_name
             FROM tech_baseline b
             LEFT JOIN tech_asset a ON a.id = b.asset_id
             ${whereSql}
             ORDER BY b.update_time DESC, b.id DESC
             LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
        query(`SELECT COUNT(*) AS total FROM tech_baseline b ${whereSql}`, params),
      ]);
      success(
        res,
        { list: rows.map(mapBaseline), total: Number(count[0]?.total || 0), page, pageSize, environments: ENVIRONMENTS },
        req,
      );
    }),
  );

  // 基线矩阵：环境 × 资产，标出偏离（须注册在 /baselines/:id 之前）
  router.get(
    '/baselines/matrix',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 50);
      const where = ['a.deleted = 0'];
      const params = [];
      const joinEnv = [];
      if (hasValue(req.query.environment)) {
        ensure(ENVIRONMENTS.includes(String(req.query.environment)), 'environment 取值非法');
        joinEnv.push('AND b.environment = ?');
        params.push(String(req.query.environment));
      }
      if (hasValue(req.query.keyword)) {
        where.push('(a.asset_code LIKE ? OR a.asset_name LIKE ?)');
        const like = `%${String(req.query.keyword).trim()}%`;
        params.push(like, like);
      }
      const whereSql = `WHERE ${where.join(' AND ')}`;
      // 占位参数顺序：JOIN 环境条件在前，WHERE 条件在后，最后是分页
      const joinParams = joinEnv.length > 0 ? [params[0]] : [];
      const whereParams = joinEnv.length > 0 ? params.slice(1) : params;
      const rows = await query(
        `SELECT a.id AS asset_id, a.asset_code, a.asset_name, a.criticality,
                a.lifecycle_status, a.current_version,
                b.id AS baseline_id, b.environment, b.baseline_version, b.enforced,
                b.effective_from, b.change_no
           FROM tech_asset a
           LEFT JOIN tech_baseline b ON b.asset_id = a.id ${joinEnv.join(' ')}
           ${whereSql}
          ORDER BY a.criticality ASC, a.asset_code ASC
          LIMIT ? OFFSET ?`,
        [...joinParams, ...whereParams, pageSize, offset],
      );
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM tech_asset a ${whereSql}`,
        whereParams,
      );
      const matrix = buildBaselineMatrix(rows, ENVIRONMENTS);
      success(
        res,
        {
          ...matrix,
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
          environments: ENVIRONMENTS,
          filters: { environment: req.query.environment || null, keyword: req.query.keyword || null },
        },
        req,
      );
    }),
  );

  router.get(
    '/baselines/:id',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        `SELECT b.*, a.asset_code AS asset_code, a.asset_name AS asset_name
           FROM tech_baseline b LEFT JOIN tech_asset a ON a.id = b.asset_id
          WHERE b.id = ? LIMIT 1`,
        [id],
      );
      if (!rows[0]) throw new OpsError('OPS-4040', `基线不存在：${id}`, 404);
      success(res, { baseline: mapBaseline(rows[0]) }, req);
    }),
  );

  router.post(
    '/baselines',
    requireOpsPerm('tech:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(ENVIRONMENTS.includes(String(body.environment)), `environment 取值非法，允许：${ENVIRONMENTS.join('/')}`);
      ensure(hasValue(body.assetId), 'assetId 不能为空');
      ensure(hasValue(body.baselineVersion), 'baselineVersion 不能为空');
      const assetId = Number(body.assetId);
      const environment = String(body.environment);
      const baselineVersion = String(body.baselineVersion).trim().slice(0, 64);

      // 资产存在性
      const assetRows = await query('SELECT id FROM tech_asset WHERE id = ? AND deleted = 0 LIMIT 1', [assetId]);
      if (!assetRows[0]) throw new OpsError('OPS-4040', `资产不存在：${assetId}`, 404);
      // 版本存在性
      const versionRows = await query(
        'SELECT id FROM tech_asset_version WHERE asset_id = ? AND version = ? LIMIT 1',
        [assetId, baselineVersion],
      );
      if (!versionRows[0]) {
        throw new OpsError('OPS-4001', `资产 ${assetId} 不存在版本 ${baselineVersion}，请先登记版本`, 400);
      }

      // 预检硬阻断
      const precheck = await precheckBaseline({ assetId, baselineVersion, environment });
      if (!precheck.pass) {
        throw new OpsError(
          'OPS-4092',
          `基线纳管被硬阻断：${precheck.blockers.map((b) => b.message).join('；')}`,
          409,
          { blockers: precheck.blockers },
        );
      }

      // 唯一冲突（environment + asset_id）
      const dup = await query(
        'SELECT id FROM tech_baseline WHERE environment = ? AND asset_id = ? LIMIT 1',
        [environment, assetId],
      );
      if (dup[0]) {
        throw new OpsError(
          'OPS-4091',
          `环境 ${environment} 已存在资产 ${assetId} 的基线，禁止重复纳管`,
          409,
        );
      }

      const operator = req.ctx?.operator || 'system';
      const now = formatNow();
      const enforced = body.enforced === undefined ? 1 : (body.enforced ? 1 : 0);
      const changeNo = hasValue(body.changeNo) ? String(body.changeNo).trim().slice(0, 64) : null;
      const result = await query(
        `INSERT INTO tech_baseline
           (environment, asset_id, baseline_version, enforced, effective_from, change_no,
            create_by, create_time, update_by, update_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [environment, assetId, baselineVersion, enforced, now, changeNo, operator, now, operator, now],
      );
      const rows = await query(
        `SELECT b.*, a.asset_code AS asset_code, a.asset_name AS asset_name
           FROM tech_baseline b LEFT JOIN tech_asset a ON a.id = b.asset_id
          WHERE b.id = ? LIMIT 1`,
        [result.insertId],
      );
      success(
        res,
        { baseline: mapBaseline(rows[0]), precheck: { pass: true, blockers: [] }, note: '纳管成功' },
        req,
      );
    }),
  );

  // 预检（不写入）：页面在提交前可先探测阻断项
  router.post(
    '/baselines/precheck',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      ensure(ENVIRONMENTS.includes(String(body.environment)), 'environment 取值非法');
      ensure(hasValue(body.assetId), 'assetId 不能为空');
      ensure(hasValue(body.baselineVersion), 'baselineVersion 不能为空');
      const result = await precheckBaseline({
        assetId: Number(body.assetId),
        baselineVersion: String(body.baselineVersion),
        environment: String(body.environment),
      });
      success(res, result, req);
    }),
  );

  return router;
}

module.exports = {
  createBaselinesRouter,
  mapBaseline,
  buildBaselineMatrix,
  precheckBaseline,
  BLOCKER_CODES,
};
