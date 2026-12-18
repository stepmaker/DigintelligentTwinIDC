/**
 * S5 清洗引擎
 *
 * 规则类型：trim / upper / lower / ip_normalize / default_value / regex_replace / enum_map
 * 执行：按 sort_no 作用于 dg_asset 指定字段；更新 dg_lineage（clean → asset）
 * 支持 dry-run：仅返回变更计划，不落库。
 */
const { randomUUID } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { writeEdges } = require('./lineage');
const { CLEAN_FIELDS, buildAssetFilter, cleanFieldsOf, normalizeEntityCode } = require('./assets');

const RULE_TYPES = [
  'trim',
  'upper',
  'lower',
  'ip_normalize',
  'default_value',
  'regex_replace',
  'enum_map',
  'truncate',
  'replace',
];

const IPV4_RE = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function makeBatchId() {
  return `C${Date.now().toString(36)}${randomUUID().slice(0, 6)}`.toUpperCase();
}

/** 对单条 asset 应用全部规则，返回 {updated, changes:[{ruleId,field,before,after}]} */
function applyRules(asset, rules) {
  const changes = [];
  let updated = { ...asset };

  for (const rule of rules) {
    if (!rule || rule.status !== 1) continue;
    const field = rule.target_field;
    if (!field || !(field in updated)) continue;
    const before = updated[field];
    const after = applyRule(rule.rule_type, before, rule.params_json || {});
    if (after !== before) {
      updated[field] = after;
      changes.push({
        ruleId: rule.id,
        ruleType: rule.rule_type,
        field,
        before,
        after,
      });
    }
  }

  return { updated, changes };
}

function applyRule(ruleType, value, params) {
  if (value === undefined || value === null) {
    if (ruleType === 'default_value' && params.value !== undefined) return params.value;
    return value;
  }
  const text = String(value);

  switch (ruleType) {
    case 'trim':
      return text.trim();
    case 'upper':
      return text.trim().toUpperCase();
    case 'lower':
      return text.trim().toLowerCase();
    case 'ip_normalize': {
      const trimmed = text.trim();
      const parts = trimmed.split('.');
      if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part))) return trimmed;
      const cleaned = parts
        .map((part) => part.replace(/^0+(\d+)$/, '$1').replace(/^0+$/, '0'))
        .join('.');
      return IPV4_RE.test(cleaned) ? cleaned : trimmed;
    }
    case 'default_value':
      return text === '' ? params.value : text;
    case 'regex_replace': {
      if (!params.pattern) return text;
      try {
        const re = new RegExp(params.pattern, params.flags || 'g');
        return text.replace(re, params.replacement ?? '');
      } catch {
        return text;
      }
    }
    case 'enum_map': {
      const mapping = params.mapping || {};
      return Object.prototype.hasOwnProperty.call(mapping, text) ? mapping[text] : text;
    }
    case 'truncate': {
      const maxLength = Number(params.maxLength);
      if (!Number.isFinite(maxLength) || maxLength <= 0) return text;
      return text.length > maxLength ? text.slice(0, maxLength) : text;
    }
    case 'replace': {
      const from = params.from;
      if (typeof from !== 'string' || from === '') return text;
      return text.split(from).join(params.to ?? '');
    }
    default:
      return value;
  }
}

/**
 * 校验规则字段合法。
 * @param {object} rule 规则行（snake_case）
 * @param {string} [entityCode] 任务实体；传入时校验字段是否适用于该实体
 */
function validateRule(rule, entityCode) {
  const issues = [];
  if (!rule.rule_type || !RULE_TYPES.includes(rule.rule_type)) {
    issues.push(`rule_type 需为 ${RULE_TYPES.join('|')}`);
  }
  if (!rule.target_field || !/^[a-z][a-z0-9_]{0,63}$/.test(String(rule.target_field))) {
    issues.push('target_field 需为小写字母开头的编码');
  }
  if (rule.rule_type === 'regex_replace') {
    if (!rule.params_json?.pattern) issues.push('regex_replace 需要 params.pattern');
    else {
      try {
        // eslint-disable-next-line no-new
        new RegExp(rule.params_json.pattern);
      } catch {
        issues.push('regex_replace.pattern 非法正则');
      }
    }
  }
  if (rule.target_field) {
    let allowed = CLEAN_FIELDS;
    if (entityCode) {
      try {
        allowed = cleanFieldsOf(entityCode);
      } catch {
        issues.push(`不支持的资产实体: ${entityCode}`);
      }
    }
    if (!allowed.includes(rule.target_field)) {
      issues.push(
        `target_field ${rule.target_field} 不适用于实体 ${entityCode || '未知'}，可用字段: ${allowed.join('|')}`,
      );
    }
  }
  if (rule.rule_type === 'default_value') {
    const params = rule.params_json;
    if (
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      !Object.prototype.hasOwnProperty.call(params, 'value') ||
      params.value === null
    ) {
      issues.push('default_value 需要非空的 params.value');
    }
  }
  if (rule.rule_type === 'enum_map') {
    const mapping = rule.params_json?.mapping;
    if (
      !mapping ||
      typeof mapping !== 'object' ||
      Array.isArray(mapping) ||
      Object.keys(mapping).length === 0
    ) {
      issues.push('enum_map 需要非空对象 params.mapping');
    }
  }
  if (rule.rule_type === 'truncate') {
    const maxLength = Number(rule.params_json?.maxLength);
    if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > 512) {
      issues.push('truncate 需要 1-512 的整数 params.maxLength');
    }
  }
  if (rule.rule_type === 'replace') {
    const from = rule.params_json?.from;
    if (typeof from !== 'string' || from === '') {
      issues.push('replace 需要非空字符串 params.from');
    }
  }
  return issues;
}

/**
 * P0-2 清洗任务预检：一次性聚合全部非法规格，供调度器跳过执行并只输出一次日志。
 * @returns {Promise<{job:object|null, rules:Array, issues:string[]}>}
 */
async function validateCleanJob(jobId) {
  const jobs = await query('SELECT * FROM dg_clean_job WHERE id = ? AND deleted = 0', [jobId]);
  const job = jobs[0];
  if (!job) return { job: null, rules: [], issues: ['清洗任务不存在'] };

  const rules = await query(
    'SELECT * FROM dg_clean_rule WHERE job_id = ? AND deleted = 0 AND status = 1 ORDER BY sort_no ASC, id ASC',
    [jobId],
  );
  const issues = [];
  if (rules.length === 0) issues.push('任务未配置启用的清洗规则');

  let entitySupported = true;
  try {
    normalizeEntityCode(job.entity_code);
  } catch {
    entitySupported = false;
    issues.push(
      `不支持的资产实体: ${job.entity_code}，支持: ${['datacenter', 'cabinet', 'device', 'server', 'network_device', 'storage'].join('|')}`,
    );
  }

  if (entitySupported) {
    for (const rule of rules) {
      const ruleIssues = validateRule(rule, job.entity_code);
      if (ruleIssues.length > 0) {
        issues.push(
          `规则#${rule.id} ${rule.rule_type}/${rule.target_field}: ${ruleIssues.join('；')}`,
        );
      }
    }
  }

  return { job, rules, issues };
}

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function nextRunAt(job, from) {
  if (job.status !== 1 || Number(job.interval_min) <= 0) return null;
  return formatDateTime(new Date(from.getTime() + Number(job.interval_min) * 60 * 1000));
}

/** dry-run 与正式执行共用同一变更计划，确保预演明细和实际写入一致。 */
function planCleanChanges(assets, rules) {
  const plan = [];
  for (const asset of assets) {
    const { updated, changes } = applyRules(asset, rules);
    if (changes.length === 0) continue;
    plan.push({ asset, updated, changes });
  }
  return plan;
}

function publicChanges(plan) {
  return plan.map(({ asset, changes }) => ({
    assetId: asset.id,
    assetCode: asset.asset_code ?? null,
    assetName: asset.asset_name ?? null,
    changes: changes.map(({ field, before, after }) => ({ field, before, after })),
  }));
}

function countChangedFields(changes) {
  return changes.reduce((sum, item) => sum + item.changes.length, 0);
}

/**
 * 执行清洗任务。
 * @returns {Promise<{batchId,total,changed,message,costMs}>}
 */
async function runCleanJob(jobId, { dryRun = false, operator = 'system' } = {}) {
  const batchId = makeBatchId();
  const startedAt = new Date();
  const startedMs = Date.now();

  const { job, rules, issues } = await validateCleanJob(jobId);
  if (!job) throw new Error('清洗任务不存在');
  if (issues.length > 0) {
    throw new Error(`清洗规则配置非法（${issues.length} 条）: ${issues.join(' | ')}`);
  }

  const filter = buildAssetFilter(job.entity_code);
  const assets = await query(
    `SELECT id, entity_type, itop_class, ${CLEAN_FIELDS.join(', ')}
       FROM dg_asset
      WHERE deleted = 0 AND ${filter.clause}
      ORDER BY id ASC`,
    filter.params,
  );

  const plan = planCleanChanges(assets, rules);
  const changes = publicChanges(plan);
  let resultId = null;
  let endTime;

  if (!dryRun) {
    await withTransaction(async (conn) => {
      for (const item of plan) {
        const { asset, updated } = item;
        await conn.execute(
          `UPDATE dg_asset
              SET asset_code = COALESCE(?, asset_code),
                  asset_name = COALESCE(?, asset_name),
                  serial_number = COALESCE(?, serial_number),
                  management_ip = COALESCE(?, management_ip),
                  datacenter_code = COALESCE(?, datacenter_code),
                  cabinet_code = COALESCE(?, cabinet_code),
                  status = COALESCE(?, status),
                  owner = COALESCE(?, owner),
                  update_time = NOW()
            WHERE id = ?`,
          [
            ...CLEAN_FIELDS.map((field) => updated[field]),
            asset.id,
          ],
        );
      }

      const finishedAt = new Date();
      endTime = formatDateTime(finishedAt);
      const [inserted] = await conn.execute(
        `INSERT INTO dg_clean_result
           (job_id, batch_id, entity_code, total_count, changed_count, changes_json,
            operator, start_time, end_time, cost_ms, create_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          jobId,
          batchId,
          filter.entityCode,
          assets.length,
          changes.length,
          JSON.stringify(changes),
          String(operator || 'system').slice(0, 64),
          formatDateTime(startedAt),
          endTime,
          Date.now() - startedMs,
          endTime,
        ],
      );
      resultId = inserted.insertId;

      const lineageEdges = [];
      for (const { asset } of plan) {
        lineageEdges.push(
          {
            jobType: 'clean',
            upstreamType: 'asset',
            upstreamId: String(asset.id),
            downstreamType: 'clean',
            downstreamId: String(jobId),
          },
          {
            jobType: 'clean',
            upstreamType: 'clean',
            upstreamId: String(jobId),
            downstreamType: 'asset',
            downstreamId: String(asset.id),
          },
        );
      }
      await writeEdges(conn, batchId, lineageEdges);

      await conn.execute(
        `UPDATE dg_clean_job
            SET last_run_at = ?, last_status = 'success', next_run_at = ?, update_time = ?
          WHERE id = ?`,
        [endTime, nextRunAt(job, finishedAt), endTime, jobId],
      );
    });
  } else {
    endTime = formatDateTime(new Date());
  }

  return {
    resultId,
    jobId: Number(jobId),
    batchId,
    entityCode: filter.entityCode,
    total: assets.length,
    matchedCount: assets.length,
    changed: changes.length,
    changeCount: countChangedFields(changes),
    changes,
    message: dryRun ? 'dry-run 模式，未落库' : '完成',
    costMs: Date.now() - startedMs,
    dryRun,
    status: dryRun ? 'dry_run' : 'success',
    operator: String(operator || 'system'),
    startTime: formatDateTime(startedAt),
    endTime,
  };
}

module.exports = {
  RULE_TYPES,
  applyRule,
  applyRules,
  validateRule,
  validateCleanJob,
  planCleanChanges,
  publicChanges,
  countChangedFields,
  runCleanJob,
};
