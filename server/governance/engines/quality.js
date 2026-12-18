/**
 * S5 质量引擎
 *
 * 复用 engines/rules.js 的 evaluateRule，但需要：
 *   1. 从 dg_business_rule 加载规则 + 解析 JSON 配置
 *   2. 加载 dg_asset 上 entity_code 匹配的全部资产作为 records
 *   3. cross_source 规则：从 dg_asset 预拉取 field 的 distinct 集合做外部值
 *   4. 聚合评分：100 - Σ(weight × (fail/total) × 100)，权重从 dg_business_rule.weight
 *   5. 写 dg_quality_result（issues_json 留痕）
 *   6. 逐条更新 dg_asset.quality_status（pass/fail）
 *   7. 写 dg_lineage（quality 任务节点 → asset）
 */
const { randomUUID } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { evaluateRule } = require('./rules');
const { writeEdges } = require('./lineage');
const {
  ASSET_FIELDS,
  buildAssetFilter,
  isRuleCompatibleWithEntity,
} = require('./assets');

function makeBatchId() {
  return `Q${Date.now().toString(36)}${randomUUID().slice(0, 6)}`.toUpperCase();
}

function nextRunAt(job, from) {
  if (job.status !== 1 || Number(job.interval_min) <= 0) return null;
  return formatNow(new Date(from.getTime() + Number(job.interval_min) * 60 * 1000));
}

function parseRuleConfig(row) {
  const raw = row.rule_config;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function normalizeCrossSourceConfig(config, defaultEntity) {
  const localField = String(
    config.localField ?? config.local_field ?? config.field ?? '',
  ).trim();
  const sourceEntity =
    config.sourceEntity ??
    config.source_entity ??
    config.referenceEntity ??
    config.reference_entity ??
    defaultEntity;
  const sourceField = String(
    config.sourceField ??
      config.source_field ??
      config.referenceField ??
      config.reference_field ??
      config.field ??
      '',
  ).trim();
  return { localField, sourceEntity, sourceField };
}

/**
 * 为 cross_source 规则构造 externalValues；显式值优先，否则查询治理资产引用列。
 */
async function buildCrossSourceExternalValues(rule, entityCode) {
  const config = parseRuleConfig(rule);
  if (Array.isArray(config.externalValues) && config.externalValues.length > 0) {
    return config.externalValues;
  }
  const { sourceEntity, sourceField } = normalizeCrossSourceConfig(config, entityCode);
  if (!sourceEntity || !ASSET_FIELDS.includes(sourceField)) return [];
  const filter = buildAssetFilter(sourceEntity);
  const rows = await query(
    `SELECT DISTINCT \`${sourceField}\` AS val FROM dg_asset
      WHERE deleted = 0 AND ${filter.clause}
        AND \`${sourceField}\` IS NOT NULL AND \`${sourceField}\` != ''`,
    filter.params,
  );
  return rows.map((row) => row.val).filter((value) => value !== undefined && value !== null);
}

function qualityScore(total, weightedDeduction) {
  if (total === 0) return 0;
  return Math.max(0, Math.round((100 - weightedDeduction) * 100) / 100);
}

function issueGuidance(rule, config, item, entityCode) {
  let expected;
  let suggestion;
  if (rule.rule_type === 'required') {
    expected = '非空值';
    suggestion = `请补充 ${item.field}`;
  } else if (rule.rule_type === 'unique') {
    expected = '任务资产范围内唯一';
    suggestion = '请修改重复值，确保同名字段组合唯一';
  } else if (rule.rule_type === 'range') {
    expected = { min: config.min ?? null, max: config.max ?? null };
    suggestion = '请将数值调整到规则允许的范围内';
  } else if (rule.rule_type === 'regex') {
    expected = config.pattern;
    suggestion = '请按编码规范修正字段格式';
  } else if (rule.rule_type === 'enum') {
    expected = Array.isArray(config.values) ? config.values : [];
    suggestion = '请改为规则允许的取值之一';
  } else if (rule.rule_type === 'cross_source') {
    const reference = normalizeCrossSourceConfig(config, entityCode);
    expected = `存在于 ${reference.sourceEntity}.${reference.sourceField}`;
    suggestion = '请修正引用编码，或先在来源实体中登记对应资产';
  } else if (rule.rule_type === 'timeliness') {
    expected = `距上次更新不超过 ${config.maxAgeMinutes ?? config.max_age_minutes ?? '?'} 分钟`;
    suggestion = '请重新采集或同步该资产，确保数据在时效阈值内';
  } else if (rule.rule_type === 'accessibility') {
    expected = '关键字段可读取且非占位值';
    suggestion = '请补齐缺失字段或修复占位值，确保数据可访问';
  }
  return { expected, actual: item.value ?? null, suggestion };
}

/**
 * 主入口：执行质量任务
 * @returns {Promise<{
 *   batchId, score, total, passCount, failCount, changedStatusCount,
 *   issues: Array, ruleResults: Array
 * }>}
 */
async function runQualityJob(jobId) {
  const batchId = makeBatchId();
  const startedAt = new Date();
  const startedMs = Date.now();

  const jobs = await query('SELECT * FROM dg_quality_job WHERE id = ? AND deleted = 0', [jobId]);
  const job = jobs[0];
  if (!job) throw new Error('质量任务不存在');

  let ruleIds = [];
  if (typeof job.rule_ids === 'string') {
    try {
      ruleIds = JSON.parse(job.rule_ids);
    } catch {
      ruleIds = [];
    }
  } else if (Array.isArray(job.rule_ids)) {
    ruleIds = job.rule_ids;
  }
  if (!Array.isArray(ruleIds) || ruleIds.length === 0) {
    throw new Error('任务未配置规则');
  }

  const rules = await query(
    `SELECT * FROM dg_business_rule WHERE id IN (${ruleIds.map(() => '?').join(',')}) AND deleted = 0 AND status = 1`,
    ruleIds,
  );
  if (rules.length === 0) throw new Error('引用的规则均不存在或已停用');
  const incompatible = rules.find(
    (rule) => !isRuleCompatibleWithEntity(rule.target_entity, job.entity_code),
  );
  if (incompatible) {
    throw new Error(`规则 ${incompatible.rule_code || incompatible.id} 与任务实体 ${job.entity_code} 不兼容`);
  }

  const filter = buildAssetFilter(job.entity_code);
  const entityCode = filter.entityCode;
  const assets = await query(
    `SELECT ${ASSET_FIELDS.join(', ')}
       FROM dg_asset
      WHERE deleted = 0 AND ${filter.clause}
      ORDER BY id ASC`,
    filter.params,
  );
  const total = assets.length;

  // 没有资产不代表数据合格：总分为 0，同时保留逐规则空统计。
  if (total === 0) {
    const emptyRuleResults = rules.map((rule) => ({
      ruleId: rule.id,
      ruleCode: rule.rule_code,
      ruleName: rule.rule_name,
      ruleType: rule.rule_type,
      weight: Number(rule.weight || 1),
      total: 0,
      pass: 0,
      fail: 0,
      skipped: false,
      score: 0,
    }));
    await withTransaction(async (conn) => {
      const finishedAt = new Date();
      const endTime = formatNow(finishedAt);
      await conn.execute(
        `INSERT INTO dg_quality_result
           (job_id, batch_id, entity_code, total_count, pass_count, fail_count, score,
            issues_json, rule_results_json, start_time, end_time, create_time)
         VALUES (?, ?, ?, 0, 0, 0, 0.00, NULL, ?, ?, ?, ?)`,
        [jobId, batchId, entityCode, JSON.stringify(emptyRuleResults), formatNow(startedAt), endTime, endTime],
      );
      await conn.execute(
        `UPDATE dg_quality_job
            SET last_run_at = ?, last_status = 'success', last_score = 0,
                next_run_at = ?, update_time = ?
          WHERE id = ?`,
        [endTime, nextRunAt(job, finishedAt), endTime, jobId],
      );
    });
    return {
      jobId: Number(jobId),
      batchId,
      score: 0,
      total: 0,
      passCount: 0,
      failCount: 0,
      changedStatusCount: 0,
      issues: [],
      ruleResults: emptyRuleResults,
      coveredRuleCount: 0,
      skippedRuleCount: 0,
      message: '未找到符合任务实体条件的资产，质量评分按 0 分处理',
      costMs: Date.now() - startedMs,
    };
  }

  // 每条规则执行
  const ruleResults = [];
  const issues = [];
  // assetIndex -> assetId 映射
  const assetIdOfIndex = assets.map((a) => a.id);
  // assetId -> 是否有违规
  const assetHasIssue = new Map();

  let weightedDeduction = 0;
  let coveredRuleCount = 0;
  let skippedRuleCount = 0;

  for (const rule of rules) {
    const config = parseRuleConfig(rule);

    // cross_source 支持本地字段与来源实体字段分别配置。
    if (rule.rule_type === 'cross_source') {
      const reference = normalizeCrossSourceConfig(config, entityCode);
      const externalValues = await buildCrossSourceExternalValues(rule, entityCode);
      config.field = reference.localField;
      config.externalValues = externalValues;
    }

    const ruleForEngine = {
      ruleType: rule.rule_type,
      ruleConfig: config,
    };

    const result = evaluateRule(ruleForEngine, assets);
    ruleResults.push({
      ruleId: rule.id,
      ruleCode: rule.rule_code,
      ruleName: rule.rule_name,
      ruleType: rule.rule_type,
      weight: Number(rule.weight || 1),
      total: result.total,
      pass: result.pass,
      fail: result.fail,
      skipped: result.skipped,
      score: result.score,
    });

    if (result.skipped) {
      skippedRuleCount += 1;
      continue;
    }
    coveredRuleCount += 1;

    const weight = Number(rule.weight || 1);
    const violationRate = total === 0 ? 0 : result.fail / total;
    weightedDeduction += weight * violationRate * 100;

    // 明细：assetId 映射、补充 message
    for (const item of result.issues) {
      const assetId = assetIdOfIndex[item.index];
      assetHasIssue.set(assetId, true);
      issues.push({
        assetId,
        assetCode: assets[item.index]?.asset_code || null,
        assetName: assets[item.index]?.asset_name || null,
        ruleId: rule.id,
        ruleCode: rule.rule_code,
        ruleName: rule.rule_name,
        ruleType: rule.rule_type,
        field: item.field,
        value: item.value,
        ...issueGuidance(rule, config, item, entityCode),
        message: item.message,
      });
    }
  }

  // 聚合评分：0-100 下限保护
  const score = qualityScore(total, weightedDeduction);

  // 统计：被至少一条规则覆盖到的资产（覆盖到但无违规 = pass；有违规 = fail）
  // 覆盖判定：某 asset 未被任何规则 issue 命中，且该 asset 存在于 total 中
  const allAssetIds = new Set(assetIdOfIndex);
  let passCount = 0;
  let failCount = 0;
  for (const id of allAssetIds) {
    if (assetHasIssue.get(id)) failCount += 1;
    else passCount += 1;
  }

  // 写库
  const lineageEdges = [];
  let changedStatusCount = 0;

  await withTransaction(async (conn) => {
    const finishedAt = new Date();
    const endTime = formatNow(finishedAt);
    // 1. dg_quality_result
    await conn.execute(
      `INSERT INTO dg_quality_result
         (job_id, batch_id, entity_code, total_count, pass_count, fail_count, score,
          issues_json, rule_results_json, start_time, end_time, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        jobId,
        batchId,
        entityCode,
        total,
        passCount,
        failCount,
        score,
        issues.length > 0 ? JSON.stringify(issues) : null,
        JSON.stringify(ruleResults),
        formatNow(startedAt),
        endTime,
        endTime,
      ],
    );

    // 2. 更新 asset quality_status：有违规 fail，无违规 pass；规则全跳过则 unchecked
    for (const asset of assets) {
      const covered = coveredRuleCount > 0;
      const finalStatus = covered ? (assetHasIssue.get(asset.id) ? 'fail' : 'pass') : 'unchecked';

      if (asset.quality_status !== finalStatus) {
        changedStatusCount += 1;
        await conn.execute(
          'UPDATE dg_asset SET quality_status = ?, update_time = NOW() WHERE id = ?',
          [finalStatus, asset.id],
        );
      }

      lineageEdges.push({
        jobType: 'quality',
        upstreamType: 'quality',
        upstreamId: String(jobId),
        downstreamType: 'asset',
        downstreamId: String(asset.id),
      });
    }

    // 3. 血缘
    if (lineageEdges.length > 0) {
      await writeEdges(conn, batchId, lineageEdges);
    }

    // 4. 写任务运行状态与下一次到期时间
    await conn.execute(
      `UPDATE dg_quality_job
          SET last_run_at = ?, last_status = ?, last_score = ?, next_run_at = ?, update_time = ?
        WHERE id = ?`,
      [
        endTime,
        'success',
        score,
        nextRunAt(job, finishedAt),
        endTime,
        jobId,
      ],
    );
  });

  return {
    jobId: Number(jobId),
    batchId,
    score,
    total,
    passCount,
    failCount,
    changedStatusCount,
    issues,
    ruleResults,
    coveredRuleCount,
    skippedRuleCount,
    message: '完成',
    costMs: Date.now() - startedMs,
  };
}

function formatNow(date = new Date()) {
  const pad = (v) => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

module.exports = {
  runQualityJob,
  parseRuleConfig,
  normalizeCrossSourceConfig,
  qualityScore,
  issueGuidance,
};
