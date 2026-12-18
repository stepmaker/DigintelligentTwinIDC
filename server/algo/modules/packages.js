/**
 * 算法包与运行时契约（方案 4.2～4.5 / A1-F6～F7）
 *
 *   POST /packages                 登记算法包 + manifest 校验（结构 + 语义）
 *   GET  /packages                 包列表（算法/校验状态/关键字）
 *   POST /packages/:packageNo/verify  依赖校验和、SBOM、契约探活（5s 超时）
 *
 * 约定：
 *   - 平台不托管模型文件，仅登记 package_uri 与校验和；
 *   - manifest 校验不通过时登记直接拒绝，不落库；
 *   - 校验失败置 verify_status=failed 并保留逐项原因，后续门禁必须 blocked。
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { paging, formatNow, ensure, parseId, normalizeKeyword } = require('../../ops/common/utils');
const { getAlgoConfig } = require('../config');
const {
  parseManifest,
  validateManifest,
  validateManifestSemantics,
  summarizeManifest,
  computeRequirementsChecksum,
  kindFromModelType,
} = require('../engines/manifest');
const { parseIncludeDemo } = require('./overview');

const VERIFY_STATUS = ['unverified', 'verified', 'failed'];
const PACKAGE_NO_PATTERN = /^[A-Za-z0-9_.-]{4,64}$/;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function buildPackageNo(model) {
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `PKG-${model.model_code}-${suffix}`.slice(0, 64);
}

/** 仅允许 http(s) 且禁止直接指向公网 IPv4，避免契约探活被用作 SSRF 跳板 */
function isAllowedRuntimeUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return false;
  const host = parsed.hostname;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return true;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (first === 0) return false;
  if (first === 10 || first === 127) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 169 && second === 254) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  return false;
}

function buildHealthzUrl(baseUrl) {
  const value = String(baseUrl || '').trim();
  if (!value) return null;
  if (/\/healthz\/?$/.test(value)) return value;
  return `${value.replace(/\/+$/, '')}/healthz`;
}

/**
 * 契约探活：5s 超时，失败降级为校验结论而非抛异常
 * @param {string} baseUrl
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @param {Function} [options.fetchImpl]
 * @param {string} [options.expectedAlgoCode]
 */
async function checkRuntimeReachable(baseUrl, options = {}) {
  const timeoutMs = options.timeoutMs || getAlgoConfig().runtime.timeoutMs;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const healthzUrl = buildHealthzUrl(baseUrl);
  if (!healthzUrl) {
    return { result: 'fail', message: '未提供 runtime_url，无法探活运行时契约' };
  }
  if (!isAllowedRuntimeUrl(healthzUrl)) {
    return { result: 'fail', message: 'runtime_url 仅允许内网 http(s) 地址' };
  }
  if (typeof fetchImpl !== 'function') {
    return { result: 'fail', message: '运行时探活不可用：缺少 fetch 实现' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(healthzUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return { result: 'fail', message: `探活返回 HTTP ${response.status}` };
    }
    let body = null;
    try {
      body = await response.json();
    } catch {
      return { result: 'fail', message: '探活响应不是合法 JSON' };
    }
    if (options.expectedAlgoCode && body?.algo_code && body.algo_code !== options.expectedAlgoCode) {
      return {
        result: 'fail',
        message: `探活返回的 algo_code=${body.algo_code} 与登记的 ${options.expectedAlgoCode} 不一致`,
      };
    }
    return { result: 'pass', message: '运行时契约可达', detail: { url: healthzUrl } };
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { result: 'fail', message: `探活超时（${timeoutMs}ms）` };
    }
    return { result: 'fail', message: `探活失败：${error.message}` };
  } finally {
    clearTimeout(timer);
  }
}

function checkRequirements(packageRow, manifest) {
  const requirements = manifest?.requirements;
  if (typeof requirements !== 'string' || requirements.trim().length === 0) {
    return { result: 'fail', message: 'manifest 缺少 requirements 依赖清单' };
  }
  const expected = computeRequirementsChecksum(requirements);
  if (!packageRow.requirements_checksum) {
    return { result: 'fail', message: '登记时未生成依赖清单校验和' };
  }
  if (String(packageRow.requirements_checksum).toLowerCase() !== expected) {
    return { result: 'fail', message: '依赖清单校验和与登记值不一致，疑似被篡改' };
  }
  return { result: 'pass', message: '依赖清单校验和一致', detail: { checksum: expected } };
}

function checkSbom(packageRow, manifest) {
  const sbom = parseJson(packageRow.sbom_json);
  if (sbom && Array.isArray(sbom.components) && sbom.components.length > 0) {
    return {
      result: 'pass',
      message: `SBOM 已登记 ${sbom.components.length} 个组件`,
      detail: { components: sbom.components.length },
    };
  }
  const licenses = manifest?.compliance?.licenses;
  if (Array.isArray(licenses) && licenses.length > 0) {
    return {
      result: 'pass',
      message: 'SBOM 未展开，但已声明许可证清单',
      detail: { licenses },
    };
  }
  return { result: 'fail', message: 'SBOM 缺失：需提供组件清单或许可证声明' };
}

const packageMapper = (row) => ({
  id: row.id,
  packageNo: row.package_no,
  modelId: row.model_id,
  modelCode: row.model_code,
  modelName: row.model_name,
  sceneCode: row.scene_code,
  modelVersion: row.model_version,
  packageUri: row.package_uri,
  runtimeType: row.runtime_type,
  entrypoint: row.entrypoint,
  requirementsChecksum: row.requirements_checksum,
  verifyStatus: row.verify_status,
  verifyTime: row.verify_time,
  verifyDetail: parseJson(row.verify_detail),
  manifest: summarizeManifest(parseJson(row.manifest_json)),
  createTime: row.create_time,
  createBy: row.create_by,
});

function createPackagesRouter() {
  const router = express.Router();

  router.get(
    '/packages',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const where = ['p.deleted = 0', 'm.deleted = 0'];
      const params = [];
      if (req.query.verifyStatus) {
        ensure(
          VERIFY_STATUS.includes(req.query.verifyStatus),
          `verifyStatus 必须为 ${VERIFY_STATUS.join('/')}`,
        );
        where.push('p.verify_status = ?');
        params.push(req.query.verifyStatus);
      }
      if (req.query.modelId) {
        where.push('p.model_id = ?');
        params.push(parseId(req.query.modelId));
      }
      if (req.query.sceneCode) {
        where.push('m.scene_code = ?');
        params.push(req.query.sceneCode);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(p.package_no LIKE ? OR m.model_code LIKE ? OR m.model_name LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      if (!includeDemo) {
        where.push("LEFT(m.model_code, 5) <> 'demo_' AND LEFT(m.model_code, 5) <> 'demo-'");
      }
      const clause = where.join(' AND ');

      const [countRows, rows] = await Promise.all([
        query(
          `SELECT COUNT(*) AS total
             FROM algo_package p
             JOIN ops_model m ON m.id = p.model_id
            WHERE ${clause}`,
          params,
        ),
        query(
          `SELECT p.*, m.model_code, m.model_name, m.scene_code
             FROM algo_package p
             JOIN ops_model m ON m.id = p.model_id
            WHERE ${clause}
            ORDER BY p.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);

      success(
        res,
        {
          list: rows.map(packageMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/packages',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const modelId = parseId(body.modelId);
      const modelRows = await query(
        'SELECT * FROM ops_model WHERE id = ? AND deleted = 0',
        [modelId],
      );
      if (!modelRows[0]) {
        throw new OpsError('OPS-4042', '模型未在智慧运维登记，请先完成模型版本注册', 404);
      }
      const model = modelRows[0];
      const manifest = parseManifest(body.manifest);
      const expectedKind = kindFromModelType(model.model_type);
      const structural = validateManifest(manifest, {
        expectedAlgoCode: model.model_code,
        expectedVersion: model.version,
        expectedKind,
      });
      const semantic = await validateManifestSemantics(manifest, {
        sceneCode: model.scene_code,
      });
      const errors = [...structural.errors, ...semantic.errors];
      if (errors.length > 0) {
        throw new OpsError('OPS-4001', 'manifest 校验未通过', 400, { errors });
      }

      const packageNo = body.packageNo || buildPackageNo(model);
      ensure(PACKAGE_NO_PATTERN.test(packageNo), 'packageNo 必须为 4～64 位字母数字或 _.-');

      const duplicated = await query(
        'SELECT id FROM algo_package WHERE package_no = ? AND deleted = 0',
        [packageNo],
      );
      if (duplicated[0]) {
        throw new OpsError('OPS-4090', `算法包编号已存在：${packageNo}`, 409);
      }

      const compliance = manifest.compliance && typeof manifest.compliance === 'object'
        ? manifest.compliance
        : null;
      let sbom = body.sbom ?? null;
      if (!sbom && compliance?.sbom) {
        sbom = typeof compliance.sbom === 'string'
          ? { ref: compliance.sbom, licenses: compliance.licenses || [] }
          : compliance.sbom;
      }
      ensure(
        sbom === null || (typeof sbom === 'object' && !Array.isArray(sbom)),
        'sbom 必须为 JSON 对象',
      );

      const now = formatNow();
      const result = await query(
        `INSERT INTO algo_package
           (package_no, model_id, model_version, package_uri, manifest_json, runtime_type,
            entrypoint, requirements_checksum, sbom_json, signature, verify_status,
            verify_detail, verify_time, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', NULL, NULL, ?, ?, ?, ?, 0)`,
        [
          packageNo,
          modelId,
          model.version,
          body.packageUri || null,
          JSON.stringify(manifest),
          manifest.runtime_type,
          manifest.entrypoint,
          computeRequirementsChecksum(manifest.requirements),
          sbom ? JSON.stringify(sbom) : null,
          body.signature || null,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      success(
        res,
        {
          id: result.insertId,
          packageNo,
          verifyStatus: 'unverified',
          manifest: summarizeManifest(manifest),
        },
        req,
      );
    }),
  );

  router.post(
    '/packages/:packageNo/verify',
    requireOpsPerm('algo:execute'),
    asyncHandler(async (req, res) => {
      const rows = await query(
        `SELECT p.*, m.model_code, m.scene_code, m.model_type, m.version AS current_version
           FROM algo_package p
           JOIN ops_model m ON m.id = p.model_id AND m.deleted = 0
          WHERE p.package_no = ? AND p.deleted = 0`,
        [req.params.packageNo],
      );
      const packageRow = rows[0];
      if (!packageRow) {
        throw new OpsError('OPS-4041', '算法包不存在', 404);
      }

      const manifest = parseJson(packageRow.manifest_json) || {};
      const structural = validateManifest(manifest, {
        expectedAlgoCode: packageRow.model_code,
        expectedVersion: packageRow.model_version,
        expectedKind: kindFromModelType(packageRow.model_type),
      });
      const semantic = await validateManifestSemantics(manifest, {
        sceneCode: packageRow.scene_code,
      });
      const manifestErrors = [...structural.errors, ...semantic.errors];

      const checks = [
        {
          key: 'manifest',
          name: 'manifest 结构与语义',
          result: manifestErrors.length === 0 ? 'pass' : 'fail',
          message:
            manifestErrors.length === 0
              ? '字段完整，特征与数据集可解析'
              : manifestErrors.map((item) => `${item.field}: ${item.message}`).join('；'),
        },
        { key: 'requirements', name: '依赖清单校验和', ...checkRequirements(packageRow, manifest) },
        { key: 'sbom', name: 'SBOM 完整性', ...checkSbom(packageRow, manifest) },
      ];

      if (packageRow.runtime_type === 'builtin') {
        checks.push({
          key: 'runtime',
          name: '运行时契约探活',
          result: 'skipped',
          message: '内置引擎随平台部署，无需外部探活',
        });
      } else {
        const runtimeUrl =
          (req.body || {}).healthzUrl
          || manifest.healthz_url
          || manifest.runtime_url
          || null;
        const runtime = await checkRuntimeReachable(runtimeUrl, {
          expectedAlgoCode: packageRow.model_code,
        });
        checks.push({ key: 'runtime', name: '运行时契约探活', ...runtime });
      }

      const verifyStatus = checks.some((check) => check.result === 'fail')
        ? 'failed'
        : 'verified';
      const now = formatNow();
      const verifyDetail = { verifiedAt: now, checks };

      await query(
        `UPDATE algo_package
            SET verify_status = ?, verify_detail = ?, verify_time = ?,
                update_time = ?, update_by = ?
          WHERE id = ? AND deleted = 0`,
        [verifyStatus, JSON.stringify(verifyDetail), now, now, req.ctx.operator, packageRow.id],
      );

      success(
        res,
        {
          packageNo: packageRow.package_no,
          verifyStatus,
          verifyTime: now,
          checks,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createPackagesRouter,
  checkRuntimeReachable,
  isAllowedRuntimeUrl,
  buildHealthzUrl,
  checkRequirements,
  checkSbom,
  buildPackageNo,
};
