/**
 * 准入门禁（方案 5.3 / 10.4 A2-F1～F4、F7、F8）
 *
 *   GET    /gate-rules              规则列表（默认仅最新版本，可含历史）
 *   POST   /gate-rules              新增规则；同 rule_code 自动升版本并停用旧版本
 *   PUT    /gate-rules/:id          语义字段变化时自动生成新版本；启停/备注原地更新
 *   GET    /gate-runs               门禁执行记录（算法/结果/时间）
 *   GET    /gate-runs/:id           门禁明细（逐项规则 + 溯源校验 + 阻断原因）
 *   GET    /gate-runs/export        明细导出（CSV，UTF-8 BOM）
 *   POST   /gate-runs               执行门禁：四元组校验 → 规则匹配 → pass/blocked/insufficient
 *
 * 约束：
 *   - 判定全部委托 engines/gate.js 纯函数，路由只负责取数与落库；
 *   - 数据集冻结复用智慧运维接口，本模块只读取 status/checksum，不自建冻结逻辑；
 *   - 门禁 pass → gated；blocked → developing 并记录通知；insufficient 不改变生命周期；
 *   - 幂等：POST /gate-runs 支持 Idempotency-Key，重复请求返回首次结果。
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const {
  paging,
  formatNow,
  ensure,
  parseId,
  toJsonOrNull,
  normalizeKeyword,
} = require('../../ops/common/utils');
const { getAlgoConfig } = require('../config');
const { GATE_TYPES, GATE_RESULTS, GATE_OPERATORS } = require('../constants');
const { canTransition } = require('../engines/state-machine');
const gateEngine = require('../engines/gate');
const { loadAssetRow } = require('./assets');
const { parseIncludeDemo } = require('./overview');
const { withIdempotency } = require('./idempotency');

const RULE_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,48}$/;
const METRIC_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,64}$/;
const COMMIT_SHA_PATTERN = /^[a-f0-9]{40}$/i;
const BLOCKED_REASON_LIMIT = 1024;
const MAX_CSV_ROWS = 5000;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function truncate(text, limit) {
  const value = String(text || '');
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function buildGateRunNo() {
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `GR-${stamp}-${suffix}`;
}

function buildRuleCode(gateType) {
  return `G-${String(gateType).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

function demoByModelClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND ${column} NOT IN (
             SELECT id FROM ops_model
              WHERE LEFT(model_code, 5) IN ('demo_', 'demo-')
           )`;
}

const ruleMapper = (row, latest) => ({
  id: row.id,
  ruleCode: row.rule_code,
  ruleName: row.rule_name,
  gateType: row.gate_type,
  metricCode: row.metric_code,
  compareOp: row.compare_op,
  thresholdValue: row.threshold_value === null ? null : Number(row.threshold_value),
  scopeType: row.scope_type,
  scopeValue: row.scope_value,
  requiredFlag: Number(row.required_flag),
  version: Number(row.version),
  status: Number(row.status),
  note: row.note,
  createBy: row.create_by,
  createTime: row.create_time,
  updateBy: row.update_by,
  updateTime: row.update_time,
  latest: latest === undefined ? true : latest,
});

/* ---------------------------------------------------------------------------
 * 规则参数校验与版本化
 * ------------------------------------------------------------------------- */

function normalizeRulePayload(body = {}, existing = null) {
  const pickValue = (key, column) => (body[key] !== undefined ? body[key] : existing?.[column]);

  const gateType = String(pickValue('gateType', 'gate_type') || '');
  ensure(GATE_TYPES.includes(gateType), `gateType 必须为 ${GATE_TYPES.join('/')}`);

  const metricCode = String(pickValue('metricCode', 'metric_code') || '').trim();
  ensure(METRIC_CODE_PATTERN.test(metricCode), 'metricCode 必填且只能包含字母、数字、下划线、点、横线');

  const compareOp = String(pickValue('compareOp', 'compare_op') || '>=');
  ensure(GATE_OPERATORS.includes(compareOp), `compareOp 必须为 ${GATE_OPERATORS.join('/')}`);

  let thresholdValue = pickValue('thresholdValue', 'threshold_value');
  if (compareOp === 'exists') {
    thresholdValue = null;
  } else {
    ensure(
      thresholdValue !== null
        && thresholdValue !== undefined
        && thresholdValue !== ''
        && Number.isFinite(Number(thresholdValue)),
      'thresholdValue 必须为数字',
    );
    thresholdValue = Number(thresholdValue);
  }

  const scopeType = String(pickValue('scopeType', 'scope_type') || 'global');
  ensure(gateEngine.SCOPE_TYPES.includes(scopeType), `scopeType 必须为 ${gateEngine.SCOPE_TYPES.join('/')}`);
  let scopeValue = scopeType === 'global' ? null : String(pickValue('scopeValue', 'scope_value') || '').trim();
  if (scopeType !== 'global') {
    ensure(Boolean(scopeValue), '非全局规则的 scopeValue 必填');
    ensure(scopeValue.length <= 64, 'scopeValue 不超过 64 字符');
    if (scopeType === 'risk') {
      ensure(['1', '2', '3'].includes(scopeValue), 'risk 作用域取值必须为 1/2/3');
    }
  } else {
    scopeValue = null;
  }

  const requiredRaw = pickValue('requiredFlag', 'required_flag');
  const requiredFlag = requiredRaw === undefined || requiredRaw === null
    ? 1
    : Number(requiredRaw ? 1 : 0);

  const ruleName = String(pickValue('ruleName', 'rule_name') || '').trim();
  ensure(ruleName.length > 0 && ruleName.length <= 128, 'ruleName 必填且不超过 128 字符');

  const note = pickValue('note', 'note');
  ensure(
    note === null || note === undefined || String(note).length <= 255,
    'note 不超过 255 字符',
  );

  return {
    gateType,
    metricCode,
    compareOp,
    thresholdValue,
    scopeType,
    scopeValue,
    requiredFlag,
    ruleName,
    note: note ? String(note) : null,
  };
}

async function insertRuleVersion(fields, operator, options = {}) {
  const existing = await query(
    `SELECT * FROM algo_gate_rule
      WHERE rule_code = ? AND deleted = 0
      ORDER BY version DESC, id DESC LIMIT 1`,
    [fields.ruleCode],
  );
  const previous = existing[0];
  const version = previous ? Number(previous.version) + 1 : 1;
  const status = options.status === undefined
    ? (previous ? Number(previous.status) : 1)
    : Number(options.status ? 1 : 0);
  const now = formatNow();

  if (previous) {
    await query(
      `UPDATE algo_gate_rule
          SET status = 0, update_time = ?, update_by = ?
        WHERE rule_code = ? AND deleted = 0 AND status = 1`,
      [now, operator, fields.ruleCode],
    );
  }

  const result = await query(
    `INSERT INTO algo_gate_rule
       (rule_code, rule_name, gate_type, metric_code, compare_op, threshold_value,
        scope_type, scope_value, required_flag, version, status, note,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      fields.ruleCode,
      fields.ruleName,
      fields.gateType,
      fields.metricCode,
      fields.compareOp,
      fields.thresholdValue,
      fields.scopeType,
      fields.scopeValue,
      fields.requiredFlag,
      version,
      status,
      fields.note,
      now,
      now,
      operator,
      operator,
    ],
  );

  return {
    id: result.insertId,
    ruleCode: fields.ruleCode,
    version,
    status,
    previousVersion: previous ? Number(previous.version) : null,
    versioned: Boolean(previous),
  };
}

/* ---------------------------------------------------------------------------
 * 门禁取数：数据集 / 评估 / 算法包 / 特征版本集
 * ------------------------------------------------------------------------- */

function sbomComplete(pkg) {
  const sbom = parseJson(pkg?.sbom_json);
  const components = sbom?.components;
  if (!Array.isArray(components) || components.length === 0) return false;
  return components.every((item) => item && item.name && item.version);
}

function buildMetrics({ evalRow, pkg }) {
  const metrics = {};
  const manifest = parseJson(pkg?.manifest_json) || {};
  const manifestMetrics = manifest.metrics && typeof manifest.metrics === 'object'
    ? manifest.metrics
    : {};
  for (const [key, value] of Object.entries(manifestMetrics)) {
    metrics[key] = value;
  }
  if (evalRow) {
    // 评估记录是权威快照：字段为空即视为缺失，不回落到自报指标
    metrics.accuracy = evalRow.accuracy === null ? null : Number(evalRow.accuracy);
    metrics.recall = evalRow.recall === null ? null : Number(evalRow.recall);
    metrics.false_positive_rate = evalRow.false_positive_rate === null
      ? null
      : Number(evalRow.false_positive_rate);
    // ops_model_eval.latency_ms 即 P95 口径的推理时延
    metrics.p95_latency_ms = evalRow.latency_ms === null ? null : Number(evalRow.latency_ms);
    metrics.latency_ms = metrics.p95_latency_ms;
  }
  if (pkg) {
    metrics.sbom_complete = sbomComplete(pkg);
  }
  return metrics;
}

/**
 * 溯源四元组校验（数据集 checksum / 特征版本集 / commit / 包 checksum）+ 评估记录
 * @returns {{ checks: Array, complete: boolean, blockedReasons: Array }}
 */
function buildTraceability({ dataset, features, commitSha, pkg, evalRow }) {
  const checks = [];
  const reasons = [];
  const push = (key, name, ok, message, suggestion) => {
    checks.push({ key, name, status: ok ? 'ok' : 'missing', message });
    if (!ok) {
      reasons.push({
        ruleCode: null,
        ruleName: name,
        gateType: null,
        message,
        suggestion,
      });
    }
  };

  if (!dataset) {
    push('dataset', '数据集冻结与校验和', false, '未选择冻结数据集，无法判定离线指标',
      '在智慧运维「场景数据」中选择并冻结评估集');
  } else if (dataset.status !== 'frozen') {
    push('dataset', '数据集冻结与校验和', false,
      `数据集 ${dataset.dataset_code} v${dataset.version} 状态为 ${dataset.status}，必须先冻结`,
      '调用数据集冻结接口完成冻结后再执行门禁');
  } else if (!dataset.checksum) {
    push('dataset', '数据集冻结与校验和', false,
      `数据集 ${dataset.dataset_code} 缺少冻结 checksum`,
      '重新冻结数据集以生成 checksum');
  } else {
    push('dataset', '数据集冻结与校验和', true,
      `数据集 ${dataset.dataset_code} v${dataset.version} 已冻结，checksum=${String(dataset.checksum).slice(0, 12)}…`);
  }

  const featureList = Array.isArray(features) ? features.filter((item) => item?.code) : [];
  push(
    'features',
    '特征版本集',
    featureList.length > 0,
    featureList.length > 0
      ? `已锁定 ${featureList.length} 个特征版本`
      : '缺少特征版本集，无法锁定输入口径',
    '为模型补齐特征并确认启用版本',
  );

  const sha = String(commitSha || '').trim();
  push(
    'commit',
    '代码提交号',
    COMMIT_SHA_PATTERN.test(sha),
    COMMIT_SHA_PATTERN.test(sha)
      ? `提交号 ${sha.slice(0, 8)} 已登记`
      : '缺少 40 位代码提交号',
    '在算法资产详情中登记 commitSha（40 位十六进制）',
  );

  if (!pkg) {
    push('package', '算法包校验和', false, '未登记算法包，缺少包校验和',
      '在「算法包与环境基线」登记算法包并完成校验');
  } else if (pkg.verify_status !== 'verified') {
    push('package', '算法包校验和', false,
      `算法包 ${pkg.package_no} 校验状态为 ${pkg.verify_status}，必须先通过校验`,
      '执行算法包校验，校验通过后再跑门禁');
  } else if (!pkg.requirements_checksum && !pkg.signature) {
    push('package', '算法包校验和', false,
      `算法包 ${pkg.package_no} 缺少依赖校验和`,
      '重新登记算法包以生成依赖清单校验和');
  } else {
    push('package', '算法包校验和', true,
      `算法包 ${pkg.package_no} 校验和已登记`);
  }

  push(
    'evaluation',
    '冻结评估记录',
    Boolean(evalRow),
    evalRow
      ? `已登记评估 ${evalRow.eval_no}（样本 ${evalRow.sample_count} 条）`
      : '该数据集上缺少冻结评估记录',
    '在冻结数据集上登记评估结果（acc/recall/fpr/latency）',
  );

  return {
    checks,
    complete: checks.every((check) => check.status === 'ok'),
    blockedReasons: reasons,
  };
}

/** 生命周期联动目标（纯函数）：pass→gated，blocked→developing */
function resolveLifecycleTarget(current, result) {
  if (result === 'pass') {
    if (current === 'gated') return { target: 'gated', changed: false, steps: [] };
    if (canTransition(current, 'gated')) {
      return { target: 'gated', changed: true, steps: [current, 'gated'] };
    }
    if (canTransition(current, 'developing') && canTransition('developing', 'gated')) {
      return { target: 'gated', changed: true, steps: [current, 'developing', 'gated'] };
    }
    return {
      target: current,
      changed: false,
      steps: [],
      note: `当前生命周期 ${current} 不允许流转到 gated，请先完成必要流转`,
    };
  }
  if (result === 'blocked') {
    if (current === 'developing') return { target: 'developing', changed: false, steps: [] };
    if (canTransition(current, 'developing')) {
      return { target: 'developing', changed: true, steps: [current, 'developing'] };
    }
    return {
      target: current,
      changed: false,
      steps: [],
      note: `当前生命周期 ${current} 不允许回流 developing`,
    };
  }
  return { target: current, changed: false, steps: [] };
}

async function loadGateContext({ algoCode, datasetId, modelVersion, packageNo, commitSha, featureVersions }) {
  const asset = await loadAssetRow(algoCode);
  ensure(
    !modelVersion || String(modelVersion) === String(asset.version),
    `模型版本与台账不一致：当前为 ${asset.version}`,
  );
  ensure(asset.lifecycle_status !== 'retired', '算法已下线，禁止执行门禁');

  const datasetRows = await query(
    `SELECT id, dataset_code, dataset_name, version, scene_code, status, checksum, sample_count
       FROM ops_scene_dataset
      WHERE id = ? AND deleted = 0`,
    [datasetId],
  );
  const dataset = datasetRows[0] || null;
  ensure(dataset, '评估集不存在');

  const evalRows = await query(
    `SELECT * FROM ops_model_eval
      WHERE model_id = ? AND dataset_id = ?
      ORDER BY create_time DESC, id DESC LIMIT 1`,
    [asset.model_id, dataset.id],
  );
  const evalRow = evalRows[0] || null;

  const packageParams = [asset.model_id, asset.version];
  let packageSql = `SELECT * FROM algo_package
                     WHERE model_id = ? AND model_version = ? AND deleted = 0`;
  if (packageNo) {
    packageSql += ' AND package_no = ?';
    packageParams.push(packageNo);
  }
  packageSql += " ORDER BY (verify_status = 'verified') DESC, id DESC LIMIT 1";
  const packageRows = await query(packageSql, packageParams);
  const pkg = packageRows[0] || null;

  let features = [];
  if (Array.isArray(featureVersions) && featureVersions.length > 0) {
    features = featureVersions.map((item) => ({
      code: String(item?.code || ''),
      version: Number(item?.version),
    }));
    ensure(
      features.every((item) => item.code && Number.isInteger(item.version) && item.version > 0),
      'featureVersions 必须为 [{code, version}] 且版本为正整数',
    );
  } else if (pkg) {
    const manifest = parseJson(pkg.manifest_json) || {};
    features = (Array.isArray(manifest.features) ? manifest.features : []).map((item) => ({
      code: String(item.code),
      version: Number(item.version),
    }));
  } else {
    const codes = (parseJson(asset.feature_codes) || []).map((code) => String(code));
    if (codes.length > 0) {
      const rows = await query(
        `SELECT feature_code, MAX(version) AS version
           FROM ops_feature
          WHERE deleted = 0 AND status = 1
            AND feature_code IN (${codes.map(() => '?').join(', ')})
          GROUP BY feature_code`,
        codes,
      );
      features = rows.map((row) => ({
        code: row.feature_code,
        version: Number(row.version),
      }));
    }
  }

  const resolvedCommit = String(commitSha || asset.commit_sha || '').trim();
  return { asset, dataset, evalRow, pkg, features, commitSha: resolvedCommit };
}

async function loadGateRunDetail(id) {
  const expireHours = getAlgoConfig().gate.expireHours;
  const rows = await query(
    `SELECT gr.*, m.model_code, m.model_name, m.version AS current_version,
            a.risk_level, a.lifecycle_status, a.owner_name,
            d.dataset_code, d.dataset_name, d.version AS dataset_version
       FROM algo_gate_run gr
       JOIN ops_model m ON m.id = gr.model_id AND m.deleted = 0
       LEFT JOIN algo_asset a ON a.model_id = gr.model_id AND a.deleted = 0
       LEFT JOIN ops_scene_dataset d ON d.id = gr.dataset_id AND d.deleted = 0
      WHERE gr.id = ? AND gr.deleted = 0`,
    [id],
  );
  ensure(rows[0], '门禁记录不存在');
  const row = rows[0];
  const checks = parseJson(row.checks_json) || [];
  const evidence = parseJson(row.evidence_json) || {};
  const approvals = await query(
    `SELECT id, approval_no, conclusion, risk_level, expire_at, create_time, create_by
       FROM algo_approval
      WHERE gate_run_id = ? AND deleted = 0
      ORDER BY id DESC LIMIT 1`,
    [id],
  );
  const approvalRow = approvals[0];
  const expireAt = gateEngine.gateExpireAt(row.executed_at, expireHours);

  return {
    id: row.id,
    gateRunNo: row.gate_run_no,
    algoCode: row.model_code,
    modelId: row.model_id,
    modelName: row.model_name,
    modelVersion: row.model_version,
    currentVersion: row.current_version,
    riskLevel: row.risk_level === null ? null : Number(row.risk_level),
    lifecycleStatus: row.lifecycle_status,
    ownerName: row.owner_name,
    dataset: row.dataset_id
      ? {
          id: row.dataset_id,
          code: row.dataset_code,
          name: row.dataset_name,
          version: row.dataset_version === null ? null : Number(row.dataset_version),
          checksum: row.dataset_checksum,
        }
      : null,
    featureVersions: parseJson(row.feature_version_set) || [],
    commitSha: row.commit_sha,
    packageChecksum: row.package_checksum,
    result: row.result,
    checks,
    traceability: evidence.traceability || [],
    metrics: evidence.metrics || {},
    summary: evidence.summary || gateEngine.summarizeChecks(checks),
    blockedReasons: evidence.reasons || [],
    blockedReasonText: row.blocked_reasons,
    lifecycle: evidence.lifecycle || null,
    notification: evidence.notification || null,
    executedBy: row.executed_by,
    executedAt: row.executed_at,
    expireAt,
    expired: gateEngine.isGateExpired(row.executed_at, expireHours),
    approval: approvalRow
      ? {
          id: approvalRow.id,
          approvalNo: approvalRow.approval_no,
          conclusion: approvalRow.conclusion,
          riskLevel: Number(approvalRow.risk_level),
          expireAt: approvalRow.expire_at,
          createTime: approvalRow.create_time,
          createBy: approvalRow.create_by,
        }
      : null,
  };
}

/** CSV 明细导出：UTF-8 BOM，防止 Excel 打开中文乱码 */
function buildGateRunCsv(rows) {
  const header = [
    '门禁编号',
    '算法编码',
    '算法名称',
    '模型版本',
    '判定结果',
    '通过项',
    '阻断/缺失项',
    '阻断原因',
    '执行人',
    '执行时间',
    '有效期至',
  ];
  const cell = (value) => `"${String(value === null || value === undefined ? '' : value).replace(/"/g, '""')}"`;
  const lines = [header.map(cell).join(',')];
  for (const row of rows) {
    const summary = row.summary || {};
    lines.push(
      [
        row.gateRunNo,
        row.algoCode,
        row.modelName,
        row.modelVersion,
        row.result,
        summary.pass ?? 0,
        (summary.fail ?? 0) + (summary.missing ?? 0),
        row.blockedReasonText,
        row.executedBy,
        row.executedAt,
        row.expireAt,
      ].map(cell).join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function createGateRouter() {
  const router = express.Router();
  const expireHours = getAlgoConfig().gate.expireHours;

  /* ------------------------------ 规则维护 ------------------------------ */

  router.get(
    '/gate-rules',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.gateType) {
        ensure(GATE_TYPES.includes(req.query.gateType), 'gateType 非法');
        where.push('gate_type = ?');
        params.push(req.query.gateType);
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        where.push('status = ?');
        params.push(Number(req.query.status) ? 1 : 0);
      }
      const rows = await query(
        `SELECT * FROM algo_gate_rule
          WHERE ${where.join(' AND ')}
          ORDER BY gate_type ASC, rule_code ASC, version DESC, id DESC`,
        params,
      );
      const includeHistory = ['1', 'true', 'yes'].includes(
        String(req.query.includeHistory || '').toLowerCase(),
      );
      const seen = new Set();
      const list = [];
      for (const row of rows) {
        const latest = !seen.has(row.rule_code);
        if (latest) seen.add(row.rule_code);
        if (!includeHistory && !latest) continue;
        list.push(ruleMapper(row, latest));
      }
      success(res, { list, total: list.length }, req);
    }),
  );

  router.post(
    '/gate-rules',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const fields = normalizeRulePayload(body);
      const ruleCode = String(body.ruleCode || '').trim() || buildRuleCode(fields.gateType);
      ensure(RULE_CODE_PATTERN.test(ruleCode), 'ruleCode 只能包含字母、数字、下划线、点、横线（2–48 位）');
      const result = await insertRuleVersion(
        { ...fields, ruleCode },
        req.ctx.operator,
        { status: body.status },
      );
      success(res, result, req);
    }),
  );

  router.put(
    '/gate-rules/:id',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT * FROM algo_gate_rule WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows[0], '门禁规则不存在');
      const current = rows[0];
      const merged = normalizeRulePayload(req.body || {}, current);
      const changed = gateEngine.diffSemanticFields(
        ruleMapper(current),
        { ...merged, ruleCode: current.rule_code },
      );

      if (changed.length > 0) {
        // 语义变更必须升版本，旧版本置为停用但保留历史
        const result = await insertRuleVersion(
          { ...merged, ruleCode: current.rule_code },
          req.ctx.operator,
          { status: req.body?.status === undefined ? 1 : req.body.status },
        );
        success(
          res,
          {
            ...result,
            changedFields: changed,
            message: `规则 ${current.rule_code} 已生成新版本 v${result.version}，旧版本保留为停用状态`,
          },
          req,
        );
        return;
      }

      const now = formatNow();
      const status = req.body?.status === undefined ? Number(current.status) : (req.body.status ? 1 : 0);
      await query(
        `UPDATE algo_gate_rule
            SET rule_name = ?, note = ?, status = ?, update_time = ?, update_by = ?
          WHERE id = ? AND deleted = 0`,
        [merged.ruleName, merged.note, status, now, req.ctx.operator, id],
      );
      success(
        res,
        {
          id,
          ruleCode: current.rule_code,
          version: Number(current.version),
          status,
          changedFields: [],
          versioned: false,
          message: '规则已更新（未变更语义字段，不升版本）',
        },
        req,
      );
    }),
  );

  /* ------------------------------ 门禁执行记录 ------------------------------ */

  function buildRunWhere(req) {
    const includeDemo = parseIncludeDemo(req.query.includeDemo);
    const where = ['gr.deleted = 0'];
    const params = [];
    if (req.query.algoCode) {
      where.push('m.model_code = ?');
      params.push(String(req.query.algoCode));
    }
    if (req.query.result) {
      ensure(GATE_RESULTS.includes(req.query.result), 'result 非法');
      where.push('gr.result = ?');
      params.push(req.query.result);
    }
    if (req.query.datasetId) {
      where.push('gr.dataset_id = ?');
      params.push(parseId(req.query.datasetId));
    }
    const keyword = normalizeKeyword(req.query.keyword);
    if (keyword) {
      where.push('(gr.gate_run_no LIKE ? OR m.model_code LIKE ? OR m.model_name LIKE ?)');
      params.push(keyword, keyword, keyword);
    }
    if (req.query.from) {
      where.push('gr.executed_at >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      where.push('gr.executed_at <= ?');
      params.push(String(req.query.to));
    }
    return { clause: where.join(' AND ') + demoByModelClause('gr.model_id', includeDemo), params };
  }

  const RUN_SELECT = `SELECT gr.*, m.model_code, m.model_name
     FROM algo_gate_run gr
     JOIN ops_model m ON m.id = gr.model_id AND m.deleted = 0`;

  const runSummaryMapper = (row) => {
    const checks = parseJson(row.checks_json) || [];
    const evidence = parseJson(row.evidence_json) || {};
    return {
      id: row.id,
      gateRunNo: row.gate_run_no,
      algoCode: row.model_code,
      modelName: row.model_name,
      modelVersion: row.model_version,
      datasetId: row.dataset_id,
      result: row.result,
      summary: evidence.summary || gateEngine.summarizeChecks(checks),
      blockedReasonText: row.blocked_reasons,
      executedBy: row.executed_by,
      executedAt: row.executed_at,
      expireAt: gateEngine.gateExpireAt(row.executed_at, expireHours),
      expired: gateEngine.isGateExpired(row.executed_at, expireHours),
    };
  };

  router.get(
    '/gate-runs',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const { clause, params } = buildRunWhere(req);
      const [countRows, rows] = await Promise.all([
        query(
          `SELECT COUNT(*) AS total
             FROM algo_gate_run gr
             JOIN ops_model m ON m.id = gr.model_id AND m.deleted = 0
            WHERE ${clause}`,
          params,
        ),
        query(
          `${RUN_SELECT} WHERE ${clause}
            ORDER BY gr.executed_at DESC, gr.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);
      success(
        res,
        {
          list: rows.map(runSummaryMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // 导出必须先于 /gate-runs/:id 注册，避免被 :id 吞掉
  router.get(
    '/gate-runs/export',
    requireOpsPerm('algo:export'),
    asyncHandler(async (req, res) => {
      const { clause, params } = buildRunWhere(req);
      const rows = await query(
        `${RUN_SELECT} WHERE ${clause}
          ORDER BY gr.executed_at DESC, gr.id DESC
          LIMIT ?`,
        [...params, MAX_CSV_ROWS],
      );
      const csv = buildGateRunCsv(rows.map(runSummaryMapper));
      const stamp = formatNow().slice(0, 10).replace(/-/g, '');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="algo-gate-runs-${stamp}.csv"`,
      );
      res.send(csv);
    }),
  );

  router.get(
    '/gate-runs/:id',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const detail = await loadGateRunDetail(parseId(req.params.id));
      success(res, detail, req);
    }),
  );

  router.post(
    '/gate-runs',
    requireOpsPerm('algo:execute'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const algoCode = String(body.algoCode || body.modelCode || '').trim();
      ensure(Boolean(algoCode), 'algoCode 必填');
      const datasetId = parseId(body.datasetId);

      const { data, replayed } = await withIdempotency(req, 'gate-run', async () => {
        const context = await loadGateContext({
          algoCode,
          datasetId,
          modelVersion: body.modelVersion,
          packageNo: body.packageNo,
          commitSha: body.commitSha,
          featureVersions: body.featureVersions,
        });
        const { asset, dataset, evalRow, pkg, features, commitSha } = context;

        const rules = await query(
          `SELECT * FROM algo_gate_rule
            WHERE deleted = 0 AND status = 1
            ORDER BY gate_type ASC, rule_code ASC`,
        );

        const metrics = buildMetrics({ evalRow, pkg });
        const ruleContext = {
          algoCode: asset.algo_code,
          sceneCode: asset.scene_code,
          riskLevel: Number(asset.risk_level),
        };
        const decision = gateEngine.evaluateGate(rules, metrics, { context: ruleContext });
        const traceability = buildTraceability({
          dataset,
          features,
          commitSha,
          pkg,
          evalRow,
        });

        let result = decision.result;
        let reasons = decision.blockedReasons;
        if (!traceability.complete) {
          // 证据不全一律 insufficient：样本不足不允许显示为通过
          result = 'insufficient';
          reasons = [...traceability.blockedReasons, ...decision.blockedReasons];
        }
        const reasonText = reasons.length > 0
          ? truncate(reasons.map((reason) => reason.message).join('；'), BLOCKED_REASON_LIMIT)
          : null;

        const lifecyclePlan = resolveLifecycleTarget(asset.lifecycle_status, result);
        const now = formatNow();
        const notification = result === 'blocked'
          ? {
              target: asset.owner_name || '算法责任人',
              channel: 'inapp',
              message: `门禁阻断：${asset.algo_code} 已回流「开发中」，需处理：${reasonText || '见门禁明细'}`,
              at: now,
            }
          : null;

        const gateRunNo = buildGateRunNo();
        const evidence = {
          traceability: traceability.checks,
          metrics,
          summary: decision.summary,
          reasons,
          lifecycle: {
            previous: asset.lifecycle_status,
            current: lifecyclePlan.target,
            changed: lifecyclePlan.changed,
            steps: lifecyclePlan.steps,
            note: lifecyclePlan.note || null,
          },
          notification,
        };

        const runId = await withTransaction(async (conn) => {
          const [inserted] = await conn.execute(
            `INSERT INTO algo_gate_run
               (gate_run_no, model_id, model_version, dataset_id, dataset_checksum,
                feature_version_set, commit_sha, package_checksum, result, checks_json,
                blocked_reasons, evidence_json, executed_by, executed_at,
                create_time, update_time, create_by, update_by, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              gateRunNo,
              asset.model_id,
              asset.version,
              dataset.id,
              dataset.checksum || null,
              toJsonOrNull(features),
              commitSha || null,
              pkg ? (pkg.requirements_checksum || pkg.signature || null) : null,
              result,
              toJsonOrNull(decision.checks),
              reasonText,
              toJsonOrNull(evidence),
              req.ctx.operator,
              now,
              now,
              now,
              req.ctx.operator,
              req.ctx.operator,
            ],
          );
          if (lifecyclePlan.changed) {
            await conn.execute(
              `UPDATE algo_asset
                  SET lifecycle_status = ?, update_time = ?, update_by = ?
                WHERE id = ? AND deleted = 0`,
              [lifecyclePlan.target, now, req.ctx.operator, asset.id],
            );
          }
          return inserted.insertId;
        });

        return loadGateRunDetail(runId);
      });

      success(res, { ...data, replayed }, req);
    }),
  );

  return router;
}

module.exports = {
  createGateRouter,
  buildGateRunCsv,
  buildTraceability,
  buildMetrics,
  resolveLifecycleTarget,
  normalizeRulePayload,
  insertRuleVersion,
  loadGateRunDetail,
  BLOCKED_REASON_LIMIT,
};
