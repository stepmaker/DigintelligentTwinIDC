/**
 * I1 感知增强编排（方案 I1-1～I1-6）
 *
 * 职责：
 *   - 计算并落库动态基线（时段分桶）；
 *   - 扫描最新指标，产出/恢复异常，按灰度决定是否生成告警；
 *   - 按时间窗 + 拓扑做告警父子收敛与静默；
 *   - 日志模板归并、CI 关联与去重；
 *   - 汇总告警证据（基线、阈值、邻接告警、相似案例、异常）。
 *
 * 安全边界：rollout=off 时完全不介入，规则基线主链路不受影响。
 */
const { createHash, randomUUID } = require('node:crypto');
const { query } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const baselineEngine = require('./baseline');
const anomalyEngine = require('./anomaly');
const logEngine = require('./log-ingest');
const diagnosisEngine = require('./diagnosis');
const { fingerprint, notify } = require('./alert');

const MODES = ['off', 'shadow', 'on'];
const MAX_SERIES_PER_COMPUTE = 50;
const MAX_POINTS_PER_SERIES = 5000;
const MAX_BASELINE_SCAN = 5000;
const MAX_LOG_LINES = 500;
const AI_RULE_CODE = 'AI-BASELINE';
const DEFAULT_NEIGHBOR_MINUTES = 15;
let lastBaselineRefreshAt = 0;

function toMs(value) {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value)));
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function makeNo(prefix) {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${prefix}${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${randomUUID().slice(0, 6)}`.slice(0, 40);
}

async function recordRun(runType, payload = {}) {
  try {
    await query(
      `INSERT INTO ops_perception_run
         (run_type, scanned, produced, suppressed, cost_ms, status, detail, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        runType,
        Number(payload.scanned || 0),
        Number(payload.produced || 0),
        Number(payload.suppressed || 0),
        Number(payload.costMs || 0),
        payload.status || 'success',
        payload.detail ? String(payload.detail).slice(0, 1024) : null,
        formatNow(),
      ],
    );
  } catch (error) {
    console.warn(`[ops-perception] 运行记录写入失败: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// 灰度
// ---------------------------------------------------------------------------

async function loadRollout() {
  const rows = await query(
    'SELECT scope_type, scope_value, mode, min_confidence FROM ops_ai_rollout WHERE deleted = 0',
  );
  const map = { global: { mode: 'off', minConfidence: 0.6 }, datacenters: new Map() };
  for (const row of rows) {
    const item = { mode: row.mode, minConfidence: Number(row.min_confidence) };
    if (row.scope_type === 'global') map.global = item;
    else if (row.scope_type === 'datacenter') map.datacenters.set(String(row.scope_value || ''), item);
  }
  return map;
}

function resolveRollout(rollout, asset = {}) {
  const override = asset.datacenterCode ? rollout.datacenters.get(String(asset.datacenterCode)) : null;
  const effective = override || rollout.global;
  return {
    mode: MODES.includes(effective.mode) ? effective.mode : 'off',
    minConfidence: Number(effective.minConfidence ?? 0.6),
    source: override ? 'datacenter' : 'global',
  };
}

async function setRollout({ scopeType = 'global', scopeValue = '', mode, minConfidence, operator = 'system' }) {
  if (!['global', 'datacenter'].includes(scopeType)) {
    throw new OpsError('OPS-4104', 'scopeType 仅支持 global/datacenter', 400);
  }
  if (!MODES.includes(mode)) throw new OpsError('OPS-4104', 'mode 仅支持 off/shadow/on', 400);
  if (scopeType === 'datacenter' && !String(scopeValue || '').trim()) {
    throw new OpsError('OPS-4104', '按机房灰度时必须提供 scopeValue', 400);
  }
  const confidence = clamp(Number(minConfidence ?? 0.6), 0, 1);
  const value = scopeType === 'global' ? '' : String(scopeValue).trim();
  const now = formatNow();
  await query(
    `INSERT INTO ops_ai_rollout
       (scope_type, scope_value, mode, min_confidence, description,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE mode = VALUES(mode), min_confidence = VALUES(min_confidence),
       update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0`,
    [scopeType, value, mode, confidence, '一键切换：off 回退规则基线', now, now, operator, operator],
  );
  return { scopeType, scopeValue: value, mode, minConfidence: confidence };
}

async function listRollout() {
  const rows = await query(
    'SELECT scope_type, scope_value, mode, min_confidence, description, update_time, update_by FROM ops_ai_rollout WHERE deleted = 0 ORDER BY scope_type, scope_value',
  );
  return rows.map((row) => ({
    scopeType: row.scope_type,
    scopeValue: row.scope_value,
    mode: row.mode,
    minConfidence: Number(row.min_confidence),
    description: row.description,
    updateTime: row.update_time,
    updateBy: row.update_by,
  }));
}

// ---------------------------------------------------------------------------
// 基线计算
// ---------------------------------------------------------------------------

function baselineOptions() {
  const { ai } = getOpsConfig();
  return {
    sigma: ai.baselineSigma,
    alpha: ai.baselineAlpha,
    minSamples: ai.baselineMinSamples,
  };
}

async function upsertBaseline(assetId, metricCode, granularity, item, windowDays) {
  const now = formatNow();
  const options = baselineOptions();
  await query(
    `INSERT INTO ops_ai_baseline
       (asset_id, metric_code, granularity, bucket_key, window_days, sample_count,
        median_value, ewma_value, mean_value, std_value, sigma, upper_bound, lower_bound,
        confidence, computed_at, status, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE
       window_days = VALUES(window_days), sample_count = VALUES(sample_count),
       median_value = VALUES(median_value), ewma_value = VALUES(ewma_value),
       mean_value = VALUES(mean_value), std_value = VALUES(std_value),
       sigma = VALUES(sigma), upper_bound = VALUES(upper_bound), lower_bound = VALUES(lower_bound),
       confidence = VALUES(confidence), computed_at = VALUES(computed_at),
       status = 1, update_time = VALUES(update_time), deleted = 0`,
    [
      assetId,
      metricCode,
      granularity,
      item.bucketKey,
      windowDays,
      item.sampleCount,
      item.median,
      item.ewma,
      item.mean,
      item.std,
      options.sigma,
      item.upper,
      item.lower,
      item.confidence,
      now,
      now,
      now,
    ],
  );
}

/**
 * 计算指定序列的动态基线。
 * @param {{assetId?: string, metricCode?: string, days?: number, granularity?: string}} params
 */
async function computeBaselinesFor(params = {}) {
  const startedAt = Date.now();
  if (!params.assetId && !params.metricCode) {
    throw new OpsError('OPS-4101', 'assetId 与 metricCode 至少提供一个，避免全量扫描', 400);
  }
  const days = clamp(Number(params.days || 30), 1, 90);
  const granularity = params.granularity || 'hour';
  if (!baselineEngine.GRANULARITIES.includes(granularity)) {
    throw new OpsError('OPS-4101', 'granularity 仅支持 hour/day/all', 400);
  }
  const since = formatNow(new Date(Date.now() - days * 86400000));
  const seriesWhere = ['bucket_size = 300', 'bucket_time >= ?'];
  const seriesParams = [since];
  if (params.assetId) {
    seriesWhere.push('asset_id = ?');
    seriesParams.push(String(params.assetId));
  }
  if (params.metricCode) {
    seriesWhere.push('metric_code = ?');
    seriesParams.push(String(params.metricCode));
  }
  const seriesRows = await query(
    `SELECT asset_id, metric_code, COUNT(*) AS points
       FROM ops_metric_rollup
      WHERE ${seriesWhere.join(' AND ')}
      GROUP BY asset_id, metric_code
      ORDER BY points DESC
      LIMIT ?`,
    [...seriesParams, MAX_SERIES_PER_COMPUTE],
  );

  let buckets = 0;
  for (const series of seriesRows) {
    const rows = await query(
      `SELECT bucket_time AS time, avg_value AS value
         FROM ops_metric_rollup
        WHERE bucket_size = 300 AND bucket_time >= ?
          AND asset_id = ? AND metric_code = ?
        ORDER BY bucket_time ASC
        LIMIT ?`,
      [since, series.asset_id, series.metric_code, MAX_POINTS_PER_SERIES],
    );
    const points = rows
      .filter((row) => row.value !== null)
      .map((row) => ({ time: row.time, value: Number(row.value) }));
    if (points.length === 0) continue;
    const result = baselineEngine.computeBaselines(points, { ...baselineOptions(), granularity });
    for (const item of result.buckets) {
      await upsertBaseline(series.asset_id, series.metric_code, granularity, item, days);
      buckets += 1;
    }
    if (granularity !== 'all' && result.fallback) {
      await upsertBaseline(series.asset_id, series.metric_code, granularity, result.fallback, days);
      buckets += 1;
    }
  }

  const result = {
    series: seriesRows.length,
    buckets,
    days,
    granularity,
    costMs: Date.now() - startedAt,
  };
  await recordRun('baseline', { scanned: seriesRows.length, produced: buckets, costMs: result.costMs });
  return result;
}

/** 定时刷新已登记基线；无基线时不做全量扫描 */
async function refreshBaselines() {
  const series = await query(
    `SELECT DISTINCT asset_id, metric_code
       FROM ops_ai_baseline
      WHERE deleted = 0 AND status = 1
      LIMIT ?`,
    [MAX_SERIES_PER_COMPUTE],
  );
  let refreshed = 0;
  for (const item of series) {
    try {
      await computeBaselinesFor({ assetId: item.asset_id, metricCode: item.metric_code, days: 30, granularity: 'hour' });
      refreshed += 1;
    } catch (error) {
      console.warn(`[ops-perception] 基线刷新失败 ${item.asset_id}/${item.metric_code}: ${error.message}`);
    }
  }
  lastBaselineRefreshAt = Date.now();
  return refreshed;
}

// ---------------------------------------------------------------------------
// 异常扫描
// ---------------------------------------------------------------------------

async function loadAssets() {
  const rows = await query(
    'SELECT asset_id, asset_name, datacenter_code, cabinet_code FROM ops_asset_ref WHERE deleted = 0',
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.asset_id, {
      assetId: row.asset_id,
      assetName: row.asset_name,
      datacenterCode: row.datacenter_code,
      cabinetCode: row.cabinet_code,
    });
  }
  return map;
}

async function loadLatestMetrics() {
  const { metric } = getOpsConfig();
  if (metric.snapshotMode === 'latest') {
    return query(
      'SELECT asset_id, metric_code, collect_time, value_num, value_text FROM ops_metric_latest',
    );
  }
  return query(
    `SELECT asset_id, metric_code, collect_time, value_num, value_text
       FROM (
         SELECT asset_id, metric_code, collect_time, value_num, value_text,
                ROW_NUMBER() OVER (PARTITION BY asset_id, metric_code ORDER BY collect_time DESC) AS rn
           FROM ops_metric_snapshot
          WHERE collect_time >= ?
       ) ranked
      WHERE ranked.rn = 1`,
    [formatNow(new Date(Date.now() - 24 * 3600 * 1000))],
  );
}

async function loadBaselineGroups() {
  const rows = await query(
    `SELECT asset_id, metric_code, granularity, bucket_key, sample_count, median_value, ewma_value,
            mean_value, std_value, sigma, upper_bound, lower_bound, confidence, computed_at
       FROM ops_ai_baseline
      WHERE deleted = 0 AND status = 1
      ORDER BY computed_at DESC
      LIMIT ?`,
    [MAX_BASELINE_SCAN],
  );
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.asset_id}|${row.metric_code}|${row.granularity}`;
    if (!groups.has(key)) groups.set(key, { granularity: row.granularity, list: [] });
    groups.get(key).list.push({
      bucketKey: row.bucket_key,
      sampleCount: Number(row.sample_count),
      median: row.median_value === null ? null : Number(row.median_value),
      ewma: row.ewma_value === null ? null : Number(row.ewma_value),
      mean: row.mean_value === null ? null : Number(row.mean_value),
      std: row.std_value === null ? null : Number(row.std_value),
      sigma: Number(row.sigma),
      upper: row.upper_bound === null ? null : Number(row.upper_bound),
      lower: row.lower_bound === null ? null : Number(row.lower_bound),
      confidence: Number(row.confidence),
      computedAt: row.computed_at,
    });
  }
  return groups;
}

async function ensureAiRule() {
  const rows = await query(
    'SELECT * FROM ops_alert_rule WHERE rule_code = ? AND deleted = 0 LIMIT 1',
    [AI_RULE_CODE],
  );
  if (rows[0]) return rows[0];
  const now = formatNow();
  await query(
    `INSERT INTO ops_alert_rule
       (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
        level, silence_sec, notify_channels, auto_ticket, auto_clear, status,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, '动态基线异常', 'device', '*', 'gt', 0, 0, 'warning', 300, JSON_ARRAY('log'), 0, 0, 0,
             ?, ?, 'system', 'system', 0)`,
    [AI_RULE_CODE, now, now],
  );
  const created = await query(
    'SELECT * FROM ops_alert_rule WHERE rule_code = ? AND deleted = 0 LIMIT 1',
    [AI_RULE_CODE],
  );
  return created[0];
}

async function linkAlert(anomaly, asset, rule, now) {
  const fp = fingerprint(asset.assetId, AI_RULE_CODE, 'anomaly', anomaly.metric_code);
  const active = await query(
    'SELECT * FROM ops_alert WHERE fingerprint = ? AND status IN (0, 1) AND deleted = 0 LIMIT 1',
    [fp],
  );
  const thresholdText = `${anomaly.lower ?? '-'} ~ ${anomaly.upper ?? '-'}`;
  if (active[0]) {
    await query(
      `UPDATE ops_alert SET last_time = ?, alert_value = ?, threshold = ?, level = ?, update_time = ?
        WHERE id = ?`,
      [formatNow(now), String(anomaly.observed_value), thresholdText, anomaly.severity, formatNow(now), active[0].id],
    );
    return active[0].id;
  }
  const alertNo = makeNo('AL');
  const result = await query(
    `INSERT INTO ops_alert
       (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
        rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
        group_key, auto_clear, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, 'anomaly', ?, 'device', ?, ?, ?, ?, ?, 0, ?, ?, NULL, 0, ?, ?, 'system', 'system', 0)`,
    [
      alertNo,
      fp,
      asset.assetId,
      asset.assetName || null,
      anomaly.metric_code,
      rule.id,
      anomaly.metric_code,
      anomaly.severity,
      String(anomaly.observed_value),
      thresholdText,
      formatNow(now),
      formatNow(now),
      formatNow(now),
      formatNow(now),
    ],
  );
  try {
    await query(
      `INSERT INTO ops_alert_event (alert_id, event_type, from_status, to_status, operator, detail, create_time)
       VALUES (?, 'create', NULL, 0, 'system', ?, ?)`,
      [result.insertId, `动态基线异常 ${anomaly.anomaly_no}`, formatNow(now)],
    );
    await notify(
      {
        id: result.insertId,
        alert_no: alertNo,
        asset_id: asset.assetId,
        asset_name: asset.assetName,
        level: anomaly.severity,
        metric_code: anomaly.metric_code,
        alert_value: String(anomaly.observed_value),
        threshold: thresholdText,
        first_time: formatNow(now),
        last_time: formatNow(now),
      },
      rule,
      'create',
    );
  } catch (error) {
    console.warn(`[ops-perception] 异常告警事件/通知失败: ${error.message}`);
  }
  return result.insertId;
}

async function closeAlertByAnomaly(assetId, metricCode, now) {
  const fp = fingerprint(assetId, AI_RULE_CODE, 'anomaly', metricCode);
  const active = await query(
    'SELECT id, status FROM ops_alert WHERE fingerprint = ? AND status IN (0, 1) AND deleted = 0 LIMIT 1',
    [fp],
  );
  if (!active[0]) return;
  await query(
    `UPDATE ops_alert SET status = 2, clear_time = ?, update_time = ? WHERE id = ? AND status IN (0, 1)`,
    [formatNow(now), formatNow(now), active[0].id],
  );
  await query(
    `INSERT INTO ops_alert_event (alert_id, event_type, from_status, to_status, operator, detail, create_time)
     VALUES (?, 'recovered', ?, 2, 'system', '动态基线异常恢复', ?)`,
    [active[0].id, active[0].status, formatNow(now)],
  );
}

async function upsertAnomaly(asset, metricCode, episode, evaluation, mode, now) {
  const evidence = anomalyEngine.buildEvidence(episode, {
    granularity: 'hour',
    baseline: {
      confidence: evaluation.confidence,
      sigma: baselineOptions().sigma,
      zScore: evaluation.zScore,
    },
  });
  const observed = Number(episode.peak.value);
  const anomalyNo = makeNo('AN');
  const nowText = formatNow(now);
  await query(
    `INSERT INTO ops_anomaly
       (anomaly_no, asset_id, asset_name, datacenter_code, metric_code, granularity, bucket_key,
        severity, observed_value, baseline_value, upper_bound, lower_bound, z_score, deviation_ratio,
        confidence, duration_sec, first_time, last_time, detect_latency_ms, evidence_json,
        status, run_mode, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, 'hour', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE
       severity = VALUES(severity), observed_value = VALUES(observed_value),
       baseline_value = VALUES(baseline_value), upper_bound = VALUES(upper_bound),
       lower_bound = VALUES(lower_bound), z_score = VALUES(z_score),
       deviation_ratio = VALUES(deviation_ratio), confidence = VALUES(confidence),
       duration_sec = GREATEST(duration_sec, TIMESTAMPDIFF(SECOND, first_time, VALUES(last_time))),
       last_time = VALUES(last_time),
       detect_latency_ms = VALUES(detect_latency_ms), evidence_json = VALUES(evidence_json),
       run_mode = VALUES(run_mode), status = 'open', update_time = VALUES(update_time)`,
    [
      anomalyNo,
      asset.assetId,
      asset.assetName || null,
      asset.datacenterCode || null,
      metricCode,
      episode.peak.bucketKey || 'all',
      episode.severity,
      observed,
      evaluation.baselineValue,
      evaluation.upper,
      evaluation.lower,
      evaluation.zScore,
      evaluation.deviationRatio,
      episode.confidence,
      episode.durationSec,
      episode.firstTime,
      episode.lastTime,
      episode.detectLatencyMs || 0,
      JSON.stringify(evidence),
      mode,
      nowText,
      nowText,
    ],
  );
  const rows = await query(
    `SELECT id, anomaly_no, duration_sec FROM ops_anomaly
      WHERE asset_id = ? AND metric_code = ? AND status IN ('open', 'acknowledged') AND deleted = 0
      LIMIT 1`,
    [asset.assetId, metricCode],
  );
  return rows[0] || null;
}

async function recoverAnomaly(assetId, metricCode, now) {
  const active = await query(
    `SELECT id, status FROM ops_anomaly
      WHERE asset_id = ? AND metric_code = ? AND status IN ('open', 'acknowledged') AND deleted = 0
      LIMIT 1`,
    [assetId, metricCode],
  );
  if (!active[0]) return false;
  await query(
    `UPDATE ops_anomaly
        SET status = 'recovered', recover_time = ?, update_time = ?
      WHERE id = ?`,
    [formatNow(now), formatNow(now), active[0].id],
  );
  return true;
}

/**
 * 扫描最新指标并产出异常。
 * @param {{now?: Date}} options
 */
async function scanAnomalies(options = {}) {
  const startedAt = Date.now();
  const now = options.now instanceof Date ? options.now : new Date();
  const { ai } = getOpsConfig();
  if (!ai.enabled) {
    await recordRun('anomaly', { status: 'skipped', detail: 'OPS_AI_ENABLED=false' });
    return { mode: 'off', scanned: 0, produced: 0, recovered: 0, skippedOff: 0, costMs: 0 };
  }

  const [rollout, assets, metrics, baselineGroups] = await Promise.all([
    loadRollout(),
    loadAssets(),
    loadLatestMetrics(),
    loadBaselineGroups(),
  ]);
  if (baselineGroups.size === 0) {
    const costMs = Date.now() - startedAt;
    await recordRun('anomaly', { status: 'skipped', detail: '尚无动态基线', costMs });
    return { mode: rollout.global.mode, scanned: 0, produced: 0, recovered: 0, skippedOff: 0, costMs };
  }

  const minDurationSec = ai.anomalyMinDurationSec;
  const gapSec = ai.anomalyGapSec;
  // 预索引基线，避免每条指标遍历全部基线造成 O(n²)
  const baselinesBySeries = new Map();
  for (const [key, group] of baselineGroups.entries()) {
    const seriesKey = key.slice(0, key.lastIndexOf('|'));
    if (!baselinesBySeries.has(seriesKey)) baselinesBySeries.set(seriesKey, []);
    baselinesBySeries.get(seriesKey).push(group);
  }
  let scanned = 0;
  let produced = 0;
  let recovered = 0;
  let skippedOff = 0;
  const rule = await ensureAiRule();

  for (const metric of metrics) {
    const asset = assets.get(metric.asset_id) || {
      assetId: metric.asset_id,
      assetName: null,
      datacenterCode: null,
      cabinetCode: null,
    };
    const effective = resolveRollout(rollout, asset);
    if (effective.mode === 'off') {
      skippedOff += 1;
      continue;
    }
    const value = metric.value_num === null ? null : Number(metric.value_num);
    if (!Number.isFinite(value)) continue;

    const groups = baselinesBySeries.get(`${metric.asset_id}|${metric.metric_code}`) || [];
    if (groups.length === 0) continue;
    scanned += 1;

    let matchedAny = false;
    for (const group of groups) {
      const collectedAt = metric.collect_time || formatNow(now);
      const key = baselineEngine.bucketKey(collectedAt, group.granularity);
      const selected = baselineEngine.selectBaseline(group.list, key);
      if (!selected) continue;
      const evaluation = baselineEngine.evaluateValue(value, selected, {
        sigma: selected.sigma,
        minSamples: ai.baselineMinSamples,
      });
      if (!evaluation.isAnomaly || evaluation.confidence < effective.minConfidence) continue;
      matchedAny = true;
      const point = { time: collectedAt, value, bucketKey: key, evaluation };
      const episodes = anomalyEngine.mergeEpisodes(
        [{ ...point, evaluation: { ...evaluation, isAnomaly: true } }],
        { gapSec, minDurationSec: 0 },
      );
      const episode = episodes[0] || {
        firstTime: collectedAt,
        lastTime: collectedAt,
        durationSec: 0,
        pointCount: 1,
        severity: evaluation.severity,
        confidence: evaluation.confidence,
        peak: {
          time: collectedAt,
          value,
          zScore: evaluation.zScore,
          severity: evaluation.severity,
          baselineValue: evaluation.baselineValue,
          upper: evaluation.upper,
          lower: evaluation.lower,
          bucketKey: key,
        },
        samples: [],
      };
      // 单点在线扫描只记录当前观测；持续时长由后续扫描按 first_time 累加
      episode.detectLatencyMs = Math.max(0, now.getTime() - toMs(collectedAt));
      const saved = await upsertAnomaly(asset, metric.metric_code, episode, evaluation, effective.mode, now);
      produced += 1;
      // on 模式也需持续达到阈值才升级为告警，避免瞬时毛刺制造噪音
      if (effective.mode === 'on' && saved && Number(saved.duration_sec) >= minDurationSec) {
        const alertId = await linkAlert(
          {
            anomaly_no: saved.anomaly_no,
            metric_code: metric.metric_code,
            observed_value: value,
            severity: evaluation.severity,
            upper: evaluation.upper,
            lower: evaluation.lower,
          },
          asset,
          rule,
          now,
        );
        await query('UPDATE ops_anomaly SET alert_id = ?, update_time = ? WHERE id = ?', [
          alertId,
          formatNow(now),
          saved.id,
        ]);
      }
    }
    if (!matchedAny) {
      if (await recoverAnomaly(asset.assetId, metric.metric_code, now)) recovered += 1;
      if (effective.mode === 'on') await closeAlertByAnomaly(asset.assetId, metric.metric_code, now);
    }
  }

  const costMs = Date.now() - startedAt;
  await recordRun('anomaly', {
    scanned,
    produced,
    suppressed: skippedOff,
    costMs,
    detail: `mode=${rollout.global.mode}, skippedOff=${skippedOff}`,
  });
  return { mode: rollout.global.mode, scanned, produced, recovered, skippedOff, costMs };
}

// ---------------------------------------------------------------------------
// 告警聚合（时间窗 + 拓扑 + 指纹）
// ---------------------------------------------------------------------------

const LEVEL_RANK = { info: 1, warning: 2, major: 3, critical: 4 };

function pickRoot(members) {
  return [...members].sort((a, b) => {
    const rank = (LEVEL_RANK[b.level] || 0) - (LEVEL_RANK[a.level] || 0);
    if (rank !== 0) return rank;
    return toMs(a.firstTime) - toMs(b.firstTime) || a.id - b.id;
  })[0];
}

/**
 * 同拓扑活跃告警收敛：保留一个根告警，其余挂父子关系并静默。
 * @param {{now?: Date, windowSec?: number}} options
 */
async function aggregateAlerts(options = {}) {
  const startedAt = Date.now();
  const now = options.now instanceof Date ? options.now : new Date();
  const windowSec = Number(options.windowSec || getOpsConfig().ai.aggregateWindowSec || 300);
  // P2-2 告警风暴：单轮收敛上限可配置，默认覆盖 1000 条同源告警场景
  const limit = Math.min(20000, Math.max(100, Number(options.limit) || 5000));
  const since = formatNow(new Date(now.getTime() - windowSec * 1000));
  const rows = await query(
    `SELECT a.id, a.alert_no, a.level, a.first_time, a.last_time, a.group_key, a.parent_alert_id,
            a.asset_id, f.cabinet_code, f.datacenter_code
       FROM ops_alert a
       LEFT JOIN ops_asset_ref f ON f.asset_id = a.asset_id AND f.deleted = 0
      WHERE a.deleted = 0 AND a.status IN (0, 1) AND a.parent_alert_id IS NULL
        AND a.last_time >= ?
      ORDER BY a.first_time ASC, a.id ASC
      LIMIT ?`,
    [since, limit],
  );

  const groups = new Map();
  for (const row of rows) {
    const cabinet = row.cabinet_code ? `cabinet:${row.cabinet_code}` : null;
    const datacenter = row.datacenter_code ? `datacenter:${row.datacenter_code}` : null;
    const key = cabinet || datacenter;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      id: row.id,
      alertNo: row.alert_no,
      level: row.level,
      firstTime: row.first_time,
      lastTime: row.last_time,
      assetId: row.asset_id,
    });
  }

  let suppressed = 0;
  let groupCount = 0;
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    groupCount += 1;
    const [type, ...rest] = key.split(':');
    const groupKey = rest.join(':').slice(0, 64);
    const root = pickRoot(members);
    const activeKey = `${type}:${groupKey}`;
    const existing = await query('SELECT * FROM ops_alert_group WHERE active_key = ? LIMIT 1', [activeKey]);
    const rootId = existing[0] && members.some((item) => item.id === existing[0].root_alert_id)
      ? existing[0].root_alert_id
      : root.id;
    const nowText = formatNow(now);
    if (existing[0]) {
      await query(
        `UPDATE ops_alert_group
            SET root_alert_id = ?, member_count = ?, last_time = ?, update_time = ?
          WHERE id = ?`,
        [rootId, members.length, nowText, nowText, existing[0].id],
      );
    } else {
      await query(
        `INSERT INTO ops_alert_group
           (group_key, group_type, root_alert_id, member_count, first_time, last_time, status, create_time, update_time)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [groupKey, type, rootId, members.length, nowText, nowText, nowText, nowText],
      );
    }
    await query('UPDATE ops_alert SET group_key = ?, update_time = ? WHERE id = ?', [groupKey, nowText, rootId]);
    for (const member of members) {
      if (member.id === rootId) continue;
      await query(
        'UPDATE ops_alert SET parent_alert_id = ?, group_key = ?, update_time = ? WHERE id = ?',
        [rootId, groupKey, nowText, member.id],
      );
      await query(
        `INSERT INTO ops_alert_event (alert_id, event_type, from_status, to_status, operator, detail, create_time)
         VALUES (?, 'suppress', NULL, NULL, 'system', ?, ?)`,
        [member.id, `拓扑聚合至根告警 #${rootId}（${type}:${groupKey}），子告警静默`, nowText],
      );
      suppressed += 1;
    }
  }

  const costMs = Date.now() - startedAt;
  await recordRun('aggregate', { scanned: rows.length, produced: groupCount, suppressed, costMs });
  return { scanned: rows.length, groups: groupCount, suppressed, costMs };
}

// ---------------------------------------------------------------------------
// 日志接入
// ---------------------------------------------------------------------------

async function loadLogAssets() {
  const rows = await query(
    `SELECT asset_id, asset_code, asset_name, datacenter_code
       FROM ops_asset_ref WHERE deleted = 0 LIMIT 5000`,
  );
  return rows.map((row) => ({
    assetId: row.asset_id,
    assetCode: row.asset_code,
    assetName: row.asset_name,
    datacenterCode: row.datacenter_code,
  }));
}

/**
 * 批量接入日志。相同 raw_hash 在去重窗口内只保留一条。
 * @param {{lines: string[], sourceType?: string, operator?: string, now?: Date}} payload
 */
async function ingestLogs(payload = {}) {
  const startedAt = Date.now();
  const lines = Array.isArray(payload.lines) ? payload.lines : [];
  if (lines.length === 0) throw new OpsError('OPS-4103', 'lines 不能为空', 400);
  if (lines.length > MAX_LOG_LINES) {
    throw new OpsError('OPS-4103', `单批最多 ${MAX_LOG_LINES} 行`, 400);
  }
  const sourceType = payload.sourceType || 'manual';
  const now = payload.now instanceof Date ? payload.now : new Date();
  const assets = await loadLogAssets();
  const dedupSec = Number(getOpsConfig().ai.logDedupSec || 60);
  let inserted = 0;
  let duplicated = 0;

  for (const line of lines) {
    let event;
    try {
      event = logEngine.buildLogEvent(line, { sourceType, assets, reference: now });
    } catch (error) {
      duplicated += 1;
      continue;
    }
    const since = formatNow(new Date(now.getTime() - dedupSec * 1000));
    const exists = await query(
      'SELECT id FROM ops_log_event WHERE raw_hash = ? AND collected_time >= ? LIMIT 1',
      [event.rawHash, since],
    );
    if (exists[0]) {
      duplicated += 1;
      continue;
    }

    const templateNow = formatNow(now);
    await query(
      `INSERT INTO ops_log_template
         (template_key, template_text, sample_text, category, keyword, level, match_count,
          first_time, last_time, status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 1, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         match_count = match_count + 1, last_time = VALUES(last_time),
         level = VALUES(level), keyword = VALUES(keyword), update_time = VALUES(update_time)`,
      [
        event.templateKey,
        event.template,
        event.message,
        sourceType,
        event.keyword,
        event.level,
        formatNow(event.eventTime),
        templateNow,
        templateNow,
        templateNow,
        payload.operator || 'system',
        payload.operator || 'system',
      ],
    );
    const templateRows = await query(
      'SELECT id FROM ops_log_template WHERE template_key = ? AND deleted = 0 LIMIT 1',
      [event.templateKey],
    );
    const eventNo = makeNo('LG');
    await query(
      `INSERT INTO ops_log_event
         (event_no, source_type, template_id, asset_id, datacenter_code, host, app_name, level,
          keyword, message, event_time, collected_time, raw_hash, evidence_json, create_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventNo,
        sourceType,
        templateRows[0]?.id || null,
        event.assetId,
        assets.find((asset) => asset.assetId === event.assetId)?.datacenterCode || null,
        event.host,
        event.app,
        event.level,
        event.keyword,
        event.message,
        formatNow(event.eventTime),
        formatNow(now),
        event.rawHash,
        JSON.stringify({ template: event.template, pid: event.pid }),
        formatNow(now),
      ],
    );
    inserted += 1;
  }

  const costMs = Date.now() - startedAt;
  await recordRun('log', { scanned: lines.length, produced: inserted, suppressed: duplicated, costMs });
  return { received: lines.length, inserted, duplicated, costMs };
}

// ---------------------------------------------------------------------------
// 证据与汇总
// ---------------------------------------------------------------------------

async function getAlertEvidence(alertId) {
  const alerts = await query(
    `SELECT a.*, r.rule_code, r.rule_name, r.operator, r.threshold AS rule_threshold
       FROM ops_alert a
       LEFT JOIN ops_alert_rule r ON r.id = a.rule_id
      WHERE a.id = ? AND a.deleted = 0`,
    [alertId],
  );
  const alert = alerts[0];
  if (!alert) throw new OpsError('OPS-4105', '告警不存在', 404);

  const [baselineRows, assetRows, rollout] = await Promise.all([
    query(
      `SELECT * FROM ops_ai_baseline
        WHERE asset_id = ? AND metric_code = ? AND deleted = 0
        ORDER BY FIELD(granularity, 'hour', 'day', 'all'), computed_at DESC
        LIMIT 3`,
      [alert.asset_id, alert.metric_code],
    ),
    query('SELECT datacenter_code FROM ops_asset_ref WHERE asset_id = ? AND deleted = 0 LIMIT 1', [alert.asset_id]),
    loadRollout(),
  ]);

  const windowStart = formatNow(new Date(toMs(alert.first_time) - DEFAULT_NEIGHBOR_MINUTES * 60000));
  const windowEnd = formatNow(new Date(toMs(alert.last_time) + DEFAULT_NEIGHBOR_MINUTES * 60000));
  const [neighbors, relatedAnomalies, similarCases, diagnosisEvidence] = await Promise.all([
    query(
      `SELECT id, alert_no, asset_id, level, status, first_time, last_time, group_key, parent_alert_id
         FROM ops_alert
        WHERE deleted = 0 AND id <> ? AND asset_id = ?
          AND last_time BETWEEN ? AND ?
        ORDER BY last_time DESC LIMIT 10`,
      [alert.id, alert.asset_id, windowStart, windowEnd],
    ),
    query(
      `SELECT anomaly_no, severity, observed_value, baseline_value, z_score, confidence,
              duration_sec, first_time, last_time, status, run_mode
         FROM ops_anomaly
        WHERE asset_id = ? AND metric_code = ? AND deleted = 0
        ORDER BY last_time DESC LIMIT 5`,
      [alert.asset_id, alert.metric_code],
    ),
    query(
      `SELECT id, knowledge_no, knowledge_type, title, keyword, LEFT(content, 240) AS snippet
         FROM ops_knowledge
        WHERE deleted = 0 AND status = 'published'
          AND (keyword LIKE ? OR title LIKE ? OR content LIKE ?)
        ORDER BY update_time DESC LIMIT 5`,
      [`%${alert.metric_code}%`, `%${alert.asset_name || alert.asset_id}%`, `%${alert.metric_code}%`],
    ),
    diagnosisEngine.evidenceForAlert(alert.id).catch(() => ({ rca: null, impact: null })),
  ]);

  const baseline = baselineRows[0]
    ? {
        granularity: baselineRows[0].granularity,
        bucketKey: baselineRows[0].bucket_key,
        median: Number(baselineRows[0].median_value),
        ewma: baselineRows[0].ewma_value === null ? null : Number(baselineRows[0].ewma_value),
        upper: baselineRows[0].upper_bound === null ? null : Number(baselineRows[0].upper_bound),
        lower: baselineRows[0].lower_bound === null ? null : Number(baselineRows[0].lower_bound),
        confidence: Number(baselineRows[0].confidence),
        sampleCount: Number(baselineRows[0].sample_count),
        computedAt: baselineRows[0].computed_at,
      }
    : null;

  const asset = { datacenterCode: assetRows[0]?.datacenter_code || null };
  return {
    alert: {
      id: alert.id,
      alertNo: alert.alert_no,
      assetId: alert.asset_id,
      assetName: alert.asset_name,
      metricCode: alert.metric_code,
      level: alert.level,
      alertValue: alert.alert_value,
      threshold: alert.threshold,
      status: alert.status,
      firstTime: alert.first_time,
      lastTime: alert.last_time,
      groupKey: alert.group_key,
      parentAlertId: alert.parent_alert_id,
    },
    baseline,
    threshold: {
      operator: alert.operator,
      value: alert.threshold ?? (alert.rule_threshold === null ? null : String(alert.rule_threshold)),
      source: alert.rule_code ? 'rule' : 'alert',
      ruleCode: alert.rule_code,
    },
    neighbors: neighbors.map((row) => ({
      id: row.id,
      alertNo: row.alert_no,
      level: row.level,
      status: row.status,
      firstTime: row.first_time,
      lastTime: row.last_time,
      relation: row.group_key && row.group_key === alert.group_key ? 'same_group' : 'same_asset',
    })),
    similarCases: similarCases.map((row) => ({
      id: row.id,
      knowledgeNo: row.knowledge_no,
      knowledgeType: row.knowledge_type,
      title: row.title,
      keyword: row.keyword,
      snippet: row.snippet,
    })),
    anomalies: relatedAnomalies.map((row) => ({
      anomalyNo: row.anomaly_no,
      severity: row.severity,
      observedValue: Number(row.observed_value),
      baselineValue: row.baseline_value === null ? null : Number(row.baseline_value),
      zScore: row.z_score === null ? null : Number(row.z_score),
      confidence: Number(row.confidence),
      durationSec: Number(row.duration_sec),
      firstTime: row.first_time,
      lastTime: row.last_time,
      status: row.status,
      runMode: row.run_mode,
    })),
    rollout: { mode: resolveRollout(rollout, asset).mode, source: resolveRollout(rollout, asset).source },
    rca: diagnosisEvidence.rca,
    impact: diagnosisEvidence.impact,
  };
}

async function getPerceptionSummary() {
  const dayAgo = formatNow(new Date(Date.now() - 86400000));
  const [anomalies, logEvents, baselines, runs, latencyRows] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total,
              SUM(status IN ('open', 'acknowledged')) AS active,
              SUM(severity = 'critical' AND status IN ('open', 'acknowledged')) AS critical
         FROM ops_anomaly WHERE deleted = 0`,
    ),
    query('SELECT COUNT(*) AS total FROM ops_log_event WHERE event_time >= ?', [dayAgo]),
    query('SELECT COUNT(*) AS total FROM ops_ai_baseline WHERE deleted = 0'),
    query(
      'SELECT run_type, scanned, produced, suppressed, cost_ms, status, create_time FROM ops_perception_run ORDER BY id DESC LIMIT 20',
    ),
    query(
      'SELECT MAX(detect_latency_ms) AS max_latency FROM ops_anomaly WHERE first_time >= ? AND deleted = 0',
      [dayAgo],
    ),
  ]);
  const maxLatency = Number(latencyRows[0]?.max_latency || 0);
  const rollout = await loadRollout();
  return {
    anomalies: {
      total: Number(anomalies[0]?.total || 0),
      active: Number(anomalies[0]?.active || 0),
      critical: Number(anomalies[0]?.critical || 0),
    },
    logEvents24h: Number(logEvents[0]?.total || 0),
    baselines: Number(baselines[0]?.total || 0),
    detection: { maxLatencyMs: maxLatency, withinSla: maxLatency === 0 || maxLatency <= 60000, slaMs: 60000 },
    rollout: { global: rollout.global, datacenters: [...rollout.datacenters.entries()] },
    recentRuns: runs.map((row) => ({
      runType: row.run_type,
      scanned: Number(row.scanned),
      produced: Number(row.produced),
      suppressed: Number(row.suppressed),
      costMs: Number(row.cost_ms),
      status: row.status,
      createTime: row.create_time,
    })),
  };
}

async function acknowledgeAnomaly(id, operator) {
  const rows = await query('SELECT id, status FROM ops_anomaly WHERE id = ? AND deleted = 0', [id]);
  if (!rows[0]) throw new OpsError('OPS-4105', '异常不存在', 404);
  if (!['open', 'acknowledged'].includes(rows[0].status)) {
    throw new OpsError('OPS-4106', '仅活跃异常可确认', 400);
  }
  await query(
    "UPDATE ops_anomaly SET status = 'acknowledged', update_time = ?, update_by = ? WHERE id = ?",
    [formatNow(), operator, id],
  );
  return { id, status: 'acknowledged' };
}

/** 一轮感知：异常扫描 + 告警聚合；基线按小时级周期刷新 */
async function runPerceptionCycle(options = {}) {
  const { ai } = getOpsConfig();
  if (!ai.enabled) return { skipped: true, reason: 'OPS_AI_ENABLED=false' };
  const now = options.now instanceof Date ? options.now : new Date();
  const results = {};
  try {
    if (Date.now() - lastBaselineRefreshAt >= ai.baselineRefreshHours * 3600000) {
      results.baselines = await refreshBaselines();
    }
  } catch (error) {
    results.baselineError = error.message;
  }
  try {
    results.anomalies = await scanAnomalies({ now });
  } catch (error) {
    results.anomalyError = error.message;
  }
  try {
    results.aggregation = await aggregateAlerts({ now });
  } catch (error) {
    results.aggregationError = error.message;
  }
  return results;
}

module.exports = {
  MODES,
  AI_RULE_CODE,
  loadRollout,
  resolveRollout,
  setRollout,
  listRollout,
  computeBaselinesFor,
  refreshBaselines,
  scanAnomalies,
  aggregateAlerts,
  ingestLogs,
  getAlertEvidence,
  getPerceptionSummary,
  acknowledgeAnomaly,
  runPerceptionCycle,
  recordRun,
  pickRoot,
};
