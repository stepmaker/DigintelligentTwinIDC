/**
 * MetricStore（MySQL 实现）
 *
 * 写入策略由 OPS_SNAPSHOT_MODE 决定：
 *   - history：写 ops_metric_snapshot（保留原始点位），供查询与回溯；
 *   - latest：只写 ops_metric_latest（唯一最新值），不落快照。
 *
 * 5 分钟聚合（ops_metric_rollup）：
 *   - history：从快照按桶重算（覆盖写，可重跑、幂等）；
 *   - latest：写时进入内存缓冲，调度器定期落库（增量合并）。
 *
 * 查询：按 step 优先读 rollup，缺失时回退快照聚合；latest 模式无历史快照，直接返回 rollup。
 */
const { query, withOpsTransaction } = require('../db');
const { getOpsConfig } = require('../config');
const { formatNow } = require('../common/utils');

const DEFAULT_STEP_SEC = 300;
const CHUNK_SIZE = 200;
const MAX_LATEST_IDS = 500;

/** 最新模式的内存聚合缓冲：key = asset|metric|bucket */
const rollupBuffer = new Map();

function parseStep(step) {
  if (step === undefined || step === null || step === '') return DEFAULT_STEP_SEC;
  if (typeof step === 'number') {
    return Number.isFinite(step) && step > 0 ? Math.floor(step) : DEFAULT_STEP_SEC;
  }
  const text = String(step).trim().toLowerCase();
  if (/^\d+$/.test(text)) return Math.max(1, Number(text));
  const match = text.match(/^(\d+)(s|m|h|d)$/);
  if (!match) return DEFAULT_STEP_SEC;
  const value = Number(match[1]);
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return Math.max(1, value * unit);
}

function toDateTime(value, fallback = new Date()) {
  if (!value) return formatNow(fallback);
  if (value instanceof Date) return formatNow(value);
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return text;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return formatNow(fallback);
  return formatNow(parsed);
}

function bucketStart(value, sizeSec) {
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  const ms = Math.floor(date.getTime() / 1000 / sizeSec) * sizeSec * 1000;
  return formatNow(new Date(ms));
}

/** 去重 + 基础校验；同一 (asset, metric, time) 保留最后一条 */
function normalizePoints(points) {
  const map = new Map();
  for (const point of points || []) {
    const assetId = String(point.assetId || point.asset_id || '').trim();
    const metricCode = String(point.metricCode || point.metric_code || '').trim();
    if (!assetId || !metricCode) continue;
    const collectTime = toDateTime(point.collectTime || point.collect_time);
    const valueNum =
      point.valueNum === null || point.valueNum === undefined
        ? null
        : Number.isFinite(Number(point.valueNum))
          ? Number(point.valueNum)
          : null;
    const valueText =
      point.valueText === undefined || point.valueText === null
        ? null
        : String(point.valueText).slice(0, 255);
    const quality = valueNum === null && valueText === null ? 0 : Number(point.quality ?? 1) ? 1 : 0;
    map.set(`${assetId}|${metricCode}|${collectTime}`, {
      assetId,
      metricCode,
      collectTime,
      valueNum,
      valueText,
      quality,
      sourceId: point.sourceId ?? null,
      taskId: point.taskId ?? null,
    });
  }
  return [...map.values()];
}

function chunks(rows, size = CHUNK_SIZE) {
  const result = [];
  for (let index = 0; index < rows.length; index += size) {
    result.push(rows.slice(index, index + size));
  }
  return result;
}

async function writeHistory(rows, now) {
  for (const part of chunks(rows)) {
    const placeholders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const row of part) {
      params.push(
        row.assetId,
        row.metricCode,
        row.collectTime,
        row.valueNum,
        row.valueText,
        row.quality,
        row.sourceId,
        row.taskId,
        now,
      );
    }
    await query(
      `INSERT INTO ops_metric_snapshot
         (asset_id, metric_code, collect_time, value_num, value_text, quality, source_id, task_id, create_time)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE
         value_num = VALUES(value_num),
         value_text = VALUES(value_text),
         quality = VALUES(quality)`,
      params,
    );
  }
}

async function writeLatest(rows, now) {
  for (const part of chunks(rows)) {
    const placeholders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params = [];
    for (const row of part) {
      params.push(
        row.assetId,
        row.metricCode,
        row.collectTime,
        row.valueNum,
        row.valueText,
        row.quality,
        row.sourceId,
        row.taskId,
        now,
      );
    }
    await query(
      `INSERT INTO ops_metric_latest
         (asset_id, metric_code, collect_time, value_num, value_text, quality, source_id, task_id, update_time)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE
         collect_time = VALUES(collect_time),
         value_num = VALUES(value_num),
         value_text = VALUES(value_text),
         quality = VALUES(quality),
         source_id = VALUES(source_id),
         task_id = VALUES(task_id),
         update_time = VALUES(update_time)`,
      params,
    );
  }
}

/** 写入一批标准化点位 */
async function writeBatch(points, options = {}) {
  const rows = normalizePoints(points);
  if (rows.length === 0) return { written: 0, mode: getOpsConfig().metric.snapshotMode };

  const { metric } = getOpsConfig();
  const now = formatNow(options.now instanceof Date ? options.now : undefined);
  if (metric.snapshotMode === 'latest') {
    await writeLatest(rows, now);
  } else {
    await writeHistory(rows, now);
  }
  bufferPoints(rows);
  return { written: rows.length, mode: metric.snapshotMode };
}

function bufferPoints(rows, bucketSize = DEFAULT_STEP_SEC) {
  const bucketSizeSec = bucketSize;
  for (const row of rows) {
    if (row.valueNum === null) continue;
    const bucket = bucketStart(row.collectTime, bucketSizeSec);
    const key = `${row.assetId}|${row.metricCode}|${bucket}`;
    const current = rollupBuffer.get(key);
    if (current) {
      current.min = Math.min(current.min, row.valueNum);
      current.max = Math.max(current.max, row.valueNum);
      current.sum += row.valueNum;
      current.count += 1;
      current.last = row.valueNum;
    } else {
      rollupBuffer.set(key, {
        assetId: row.assetId,
        metricCode: row.metricCode,
        bucket,
        min: row.valueNum,
        max: row.valueNum,
        sum: row.valueNum,
        count: 1,
        last: row.valueNum,
      });
    }
  }
}

/** 落库 latest 模式的增量聚合（同一桶多次落库按加权方式合并） */
async function flushLatestBuffer() {
  if (rollupBuffer.size === 0) return 0;
  const entries = [...rollupBuffer.values()];
  rollupBuffer.clear();
  const now = formatNow();

  await withOpsTransaction(async (conn) => {
    for (const entry of entries) {
      await conn.execute(
        `INSERT INTO ops_metric_rollup
           (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value, avg_value, \`last_value\`, sample_count, create_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           min_value = LEAST(min_value, VALUES(min_value)),
           max_value = GREATEST(max_value, VALUES(max_value)),
           avg_value = (COALESCE(avg_value, 0) * sample_count + VALUES(avg_value) * VALUES(sample_count))
                       / NULLIF(sample_count + VALUES(sample_count), 0),
           \`last_value\` = VALUES(\`last_value\`),
           sample_count = sample_count + VALUES(sample_count)`,
        [
          entry.assetId,
          entry.metricCode,
          entry.bucket,
          DEFAULT_STEP_SEC,
          entry.min,
          entry.max,
          entry.sum / entry.count,
          entry.last,
          entry.count,
          now,
        ],
      );
    }
  });
  return entries.length;
}

/** history 模式：从快照重算最近 N 个完整桶（覆盖写，可重跑） */
async function aggregateSnapshot(lookbackBuckets = 3, bucketSize = DEFAULT_STEP_SEC) {
  const nowMs = Date.now();
  const sizeMs = bucketSize * 1000;
  const endMs = Math.floor(nowMs / sizeMs) * sizeMs;
  const startMs = endMs - lookbackBuckets * sizeMs;
  const start = formatNow(new Date(startMs));
  const end = formatNow(new Date(endMs));

  await query(
    `INSERT INTO ops_metric_rollup
       (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value, avg_value, \`last_value\`, sample_count, create_time)
     SELECT asset_id,
            metric_code,
            FROM_UNIXTIME(FLOOR(UNIX_TIMESTAMP(collect_time) / ?) * ?) AS bucket_time,
            ?,
            MIN(value_num),
            MAX(value_num),
            AVG(value_num),
            SUBSTRING_INDEX(GROUP_CONCAT(value_num ORDER BY collect_time DESC), ',', 1),
            COUNT(*),
            ?
       FROM ops_metric_snapshot
      WHERE collect_time >= ? AND collect_time < ? AND value_num IS NOT NULL
      GROUP BY asset_id, metric_code, bucket_time
     ON DUPLICATE KEY UPDATE
       min_value = VALUES(min_value),
       max_value = VALUES(max_value),
       avg_value = VALUES(avg_value),
       \`last_value\` = VALUES(\`last_value\`),
       sample_count = VALUES(sample_count)`,
    [bucketSize, bucketSize, bucketSize, formatNow(), start, end],
  );
  return { start, end, bucketSize };
}

/** 调度器每轮调用：latest 落缓冲，history 重算最近桶 */
async function aggregateRollup() {
  const { metric } = getOpsConfig();
  if (metric.snapshotMode === 'latest') {
    return { mode: 'latest', buckets: await flushLatestBuffer() };
  }
  return { mode: 'history', ...(await aggregateSnapshot()) };
}

function mapRollupRow(row) {
  return {
    time: row.bucket_time,
    min: row.min_value === null ? null : Number(row.min_value),
    max: row.max_value === null ? null : Number(row.max_value),
    avg: row.avg_value === null ? null : Number(row.avg_value),
    last: row.last_value === null ? null : Number(row.last_value),
    count: Number(row.sample_count || 0),
  };
}

/** 把 bucket_size=300 的行合并成更大的 step 桶 */
function mergeRollupRows(rows, stepSec) {
  const groups = new Map();
  for (const row of rows) {
    const bucket = bucketStart(row.bucket_time, stepSec);
    const weight = Number(row.sample_count || 0);
    const current = groups.get(bucket);
    if (!current) {
      groups.set(bucket, {
        bucket_time: bucket,
        min_value: row.min_value,
        max_value: row.max_value,
        sum: Number(row.avg_value || 0) * weight,
        weight,
        last_value: row.last_value,
      });
    } else {
      current.min_value = Math.min(Number(current.min_value), Number(row.min_value));
      current.max_value = Math.max(Number(current.max_value), Number(row.max_value));
      current.sum += Number(row.avg_value || 0) * weight;
      current.weight += weight;
      current.last_value = row.last_value;
    }
  }
  return [...groups.values()]
    .sort((a, b) => String(a.bucket_time).localeCompare(String(b.bucket_time)))
    .map((item) => ({
      bucket_time: item.bucket_time,
      min_value: item.min_value,
      max_value: item.max_value,
      avg_value: item.weight ? item.sum / item.weight : null,
      last_value: item.last_value,
      sample_count: item.weight,
    }));
}

/** 快照回退聚合（仅 history 模式） */
async function querySnapshot(assetId, metricCode, from, to, stepSec) {
  return query(
    `SELECT FROM_UNIXTIME(FLOOR(UNIX_TIMESTAMP(collect_time) / ?) * ?) AS bucket_time,
            MIN(value_num) AS min_value,
            MAX(value_num) AS max_value,
            AVG(value_num) AS avg_value,
            SUBSTRING_INDEX(GROUP_CONCAT(value_num ORDER BY collect_time DESC), ',', 1) AS \`last_value\`,
            COUNT(*) AS sample_count
       FROM ops_metric_snapshot
      WHERE asset_id = ? AND metric_code = ?
        AND collect_time BETWEEN ? AND ? AND value_num IS NOT NULL
      GROUP BY bucket_time
      ORDER BY bucket_time`,
    [stepSec, stepSec, assetId, metricCode, from, to],
  );
}

/**
 * 指标查询
 * @param {object} params assetId 必填，metricCode 必填，from/to 可省略（默认近 6 小时），step 默认 300s
 * @returns {Promise<{step:number, mode:string, points:Array}>}
 */
async function queryMetrics({ assetId, metricCode, from, to, step } = {}) {
  const stepSec = parseStep(step);
  const end = toDateTime(to);
  const start = from ? toDateTime(from) : formatNow(new Date(Date.now() - 6 * 3600 * 1000));
  const { metric } = getOpsConfig();

  const readRollup = (bucketSize) =>
    query(
      `SELECT bucket_time, min_value, max_value, avg_value, \`last_value\`, sample_count
         FROM ops_metric_rollup
        WHERE asset_id = ? AND metric_code = ? AND bucket_size = ?
          AND bucket_time BETWEEN ? AND ?
        ORDER BY bucket_time`,
      [assetId, metricCode, bucketSize, start, end],
    );

  let rows = await readRollup(stepSec);
  if (rows.length === 0 && stepSec !== DEFAULT_STEP_SEC) {
    const baseRows = await readRollup(DEFAULT_STEP_SEC);
    rows = mergeRollupRows(baseRows, stepSec);
  }
  if (rows.length === 0 && metric.snapshotMode === 'history') {
    rows = await querySnapshot(assetId, metricCode, start, end, stepSec);
  }

  return {
    step: stepSec,
    mode: metric.snapshotMode,
    from: start,
    to: end,
    points: rows.map(mapRollupRow),
  };
}

/** 批量最新值：供列表页/3D 状态使用 */
async function latestValues({ assetIds = [], metricCodes = [] } = {}) {
  const ids = [...new Set(assetIds.map((id) => String(id).trim()).filter(Boolean))].slice(
    0,
    MAX_LATEST_IDS,
  );
  if (ids.length === 0) return [];
  const idHolders = ids.map(() => '?').join(', ');
  const params = [...ids];
  let metricClause = '';
  if (metricCodes.length > 0) {
    const codes = [...new Set(metricCodes.map((code) => String(code).trim()).filter(Boolean))];
    if (codes.length > 0) {
      metricClause = ` AND metric_code IN (${codes.map(() => '?').join(', ')})`;
      params.push(...codes);
    }
  }
  let rows = [];
  if (getOpsConfig().metric.snapshotMode === 'history') {
    // history 模式快照即事实来源；取每个 (asset, metric) 的最新一条
    rows = await query(
      `SELECT asset_id, metric_code, collect_time, value_num, value_text, quality
         FROM (
           SELECT asset_id, metric_code, collect_time, value_num, value_text, quality,
                  ROW_NUMBER() OVER (PARTITION BY asset_id, metric_code ORDER BY collect_time DESC) AS rn
             FROM ops_metric_snapshot
            WHERE asset_id IN (${idHolders})${metricClause}
         ) ranked
        WHERE ranked.rn = 1
        ORDER BY asset_id, metric_code`,
      params,
    );
  }
  if (rows.length === 0) {
    rows = await query(
      `SELECT asset_id, metric_code, collect_time, value_num, value_text, quality
         FROM ops_metric_latest
        WHERE asset_id IN (${idHolders})${metricClause}
        ORDER BY asset_id, metric_code`,
      params,
    );
  }
  return rows.map((row) => ({
    assetId: row.asset_id,
    metricCode: row.metric_code,
    collectTime: row.collect_time,
    valueNum: row.value_num === null ? null : Number(row.value_num),
    valueText: row.value_text,
    quality: row.quality,
  }));
}

module.exports = {
  writeBatch,
  aggregateRollup,
  flushLatestBuffer,
  queryMetrics,
  latestValues,
  parseStep,
  bucketStart,
  normalizePoints,
  mergeRollupRows,
  DEFAULT_STEP_SEC,
};
