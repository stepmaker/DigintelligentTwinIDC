/**
 * S2 采集引擎
 *
 * 流程：生成 batch_id → 写运行中日志 → 按类分页拉取 iTop → 归一化 upsert dg_asset
 *      → 自动注册 dg_metadata / dg_metadata_col → 写 dg_lineage → 更新水位与任务状态。
 * 幂等：dg_asset 按 (entity_type, external_id) upsert，重复采集不产生重复行。
 */
const { randomUUID } = require('node:crypto');
const { query, withTransaction } = require('../db');
const { AppError } = require('../middleware/errors');
const { fetchClassObjects } = require('../itop/client');
const mapperEngine = require('./mapper');
const DEFAULT_MAPPINGS = mapperEngine.DEFAULT_MAPPINGS;
const mapperNormalize = mapperEngine.normalize;

/** iTop 类 → 本地实体基线 */
const CLASS_META = Object.freeze({
  Rack: {
    entityCode: 'cabinet',
    entityName: '机柜',
    entityType: 'cabinet',
    fields: ['external_id', 'dc_external_id', 'name'],
  },
  Server: {
    entityCode: 'server',
    entityName: '服务器',
    entityType: 'device',
    fields: ['external_id', 'cabinet_external_id', 'name', 'serialnumber'],
  },
  NetworkDevice: {
    entityCode: 'network_device',
    entityName: '网络设备',
    entityType: 'device',
    fields: ['external_id', 'cabinet_external_id', 'name', 'serialnumber'],
  },
});

const SUPPORTED_CLASSES = Object.keys(CLASS_META);
const LINEAGE_CHUNK = 200;

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatNow() {
  return formatDateTime(new Date());
}

function addMinutes(date, minutes) {
  return formatDateTime(new Date(date.getTime() + minutes * 60 * 1000));
}

function makeBatchId() {
  return `B${Date.now().toString(36)}${randomUUID().slice(0, 8)}`.toUpperCase();
}

function toNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toText(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

/**
 * 从 dg_model_mapping 加载当前 itopClass 的最新版本映射。
 * 未配置时返回 null，由调用方回退到 DEFAULT_MAPPINGS。
 */
async function loadConfiguredMappings(itopClass) {
  const rows = await query(
    `SELECT local_field, itop_field, data_type, required, transform
       FROM dg_model_mapping
      WHERE itop_class = ? AND deleted = 0 AND status = 1
        AND version = (
          SELECT MAX(version) FROM dg_model_mapping
           WHERE itop_class = ? AND deleted = 0
        )`,
    [itopClass, itopClass],
  );
  if (rows.length === 0) return null;
  return rows.map((row) => ({
    local_field: row.local_field,
    itop_field: row.itop_field,
    data_type: row.data_type,
    required: row.required,
    transform: row.transform || 'none',
  }));
}

function toCamelCase(snakeCase) {
  return snakeCase.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
}

/**
 * 归一化单条 iTop 对象 → dg_asset 字段。
 * 底层使用 ./mapper.js 的 normalize 引擎；
 * 未传入 mappings 时回退到 DEFAULT_MAPPINGS（保持纯函数调用可用）。
 */
function normalizeAsset(itopClass, item, mappings) {
  const source = item?.fields || {};
  const usedMappings = mappings || DEFAULT_MAPPINGS[itopClass] || [];
  const { target } = mapperNormalize(source, usedMappings, itopClass);
  const camel = {};
  for (const [key, value] of Object.entries(target)) {
    camel[toCamelCase(key)] = value;
  }

  const externalId =
    camel.externalId || toText(source.external_id) || (item?.id ? String(item.id) : null);

  return {
    entityType: camel.entityType || CLASS_META[itopClass]?.entityType || 'device',
    externalId,
    itopClass,
    assetCode: camel.assetCode || toText(source.external_id),
    assetName: camel.assetName || toText(source.name),
    serialNumber: camel.serialNumber || toText(source.serialnumber),
    managementIp: camel.managementIp || toText(source.managementip),
    datacenterCode: camel.datacenterCode || toText(source.dc_external_id),
    cabinetCode: camel.cabinetCode || toText(source.cabinet_external_id),
    uStart: toNumber(camel.uStart),
    uEnd: toNumber(camel.uEnd),
    status: toText(camel.status),
    owner: toText(camel.owner),
    raw: source,
  };
}

/** 推断字段类型（用于 dg_metadata_col） */
function inferDataType(value) {
  if (value === undefined || value === null || value === '') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(text)) {
    return 'datetime';
  }
  if (/^-?\d+(\.\d+)?$/.test(text)) return 'number';
  return 'string';
}

function inferLength(value) {
  if (value === undefined || value === null) return null;
  const text = String(value);
  return text.length > 0 ? Math.min(512, Math.max(16, text.length)) : null;
}

/**
 * 字段识别：基线字段优先，再合并样本中出现的其余字段。
 * 返回 [{ colCode, colName, dataType, length }]
 */
function discoverColumns(itopClass, items) {
  const meta = CLASS_META[itopClass];
  const baseline = meta?.fields || [];
  const extra = new Set();
  for (const item of items) {
    for (const key of Object.keys(item.fields || {})) {
      if (!baseline.includes(key)) extra.add(key);
    }
  }
  const codes = [...baseline, ...[...extra].sort()];

  return codes.map((code) => {
    const sample = items.find(
      (item) => item.fields?.[code] !== undefined && item.fields?.[code] !== null,
    );
    const value = sample?.fields?.[code];
    const fieldLabel = String(code)
      .split('_')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
    return {
      colCode: code,
      colName: fieldLabel,
      dataType: inferDataType(value),
      length: inferDataType(value) === 'string' ? inferLength(value) : null,
    };
  });
}

async function upsertAsset(conn, asset, now, operator) {
  const [result] = await conn.execute(
    `INSERT INTO dg_asset
       (entity_type, external_id, itop_class, asset_code, asset_name, serial_number,
        management_ip, datacenter_code, cabinet_code, u_start, u_end, status, owner,
        raw_json, last_sync_time,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       id = LAST_INSERT_ID(id),
       itop_class = COALESCE(VALUES(itop_class), itop_class),
       asset_code = COALESCE(VALUES(asset_code), asset_code),
       asset_name = COALESCE(VALUES(asset_name), asset_name),
       serial_number = COALESCE(VALUES(serial_number), serial_number),
       management_ip = COALESCE(VALUES(management_ip), management_ip),
       datacenter_code = COALESCE(VALUES(datacenter_code), datacenter_code),
       cabinet_code = COALESCE(VALUES(cabinet_code), cabinet_code),
       u_start = COALESCE(VALUES(u_start), u_start),
       u_end = COALESCE(VALUES(u_end), u_end),
       status = COALESCE(VALUES(status), status),
       owner = COALESCE(VALUES(owner), owner),
       raw_json = VALUES(raw_json),
       last_sync_time = VALUES(last_sync_time),
       update_time = VALUES(update_time),
       update_by = VALUES(update_by)`,
    [
      asset.entityType,
      asset.externalId,
      asset.itopClass,
      asset.assetCode,
      asset.assetName,
      asset.serialNumber,
      asset.managementIp,
      asset.datacenterCode,
      asset.cabinetCode,
      asset.uStart,
      asset.uEnd,
      asset.status,
      asset.owner,
      JSON.stringify(asset.raw || {}),
      now,
      now,
      now,
      operator,
      operator,
    ],
  );
  return result.insertId;
}

async function ensureMetadata(conn, sourceId, itopClass, items, now, operator) {
  const meta = CLASS_META[itopClass];
  if (!meta) return null;

  const existing = await conn.execute(
    'SELECT * FROM dg_metadata WHERE source_id = ? AND entity_code = ? AND deleted = 0',
    [sourceId, meta.entityCode],
  );
  let metadataId = existing[0][0]?.id;
  if (!metadataId) {
    const [result] = await conn.execute(
      `INSERT INTO dg_metadata
         (source_id, entity_code, entity_name, itop_class, last_sync_time,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        sourceId,
        meta.entityCode,
        meta.entityName,
        itopClass,
        now,
        now,
        now,
        operator,
        operator,
      ],
    );
    metadataId = result.insertId;
  } else {
    await conn.execute(
      'UPDATE dg_metadata SET last_sync_time = ?, update_time = ? WHERE id = ?',
      [now, now, metadataId],
    );
  }

  const columns = discoverColumns(itopClass, items);
  for (const column of columns) {
    await conn.execute(
      `INSERT INTO dg_metadata_col
         (metadata_id, col_code, col_name, data_type, length, nullable, is_unique, is_pk,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         col_name = VALUES(col_name),
         data_type = VALUES(data_type),
         length = VALUES(length),
         update_time = VALUES(update_time),
         update_by = VALUES(update_by)`,
      [
        metadataId,
        column.colCode,
        column.colName,
        column.dataType,
        column.length,
        now,
        now,
        operator,
        operator,
      ],
    );
  }

  return metadataId;
}

async function insertLineage(conn, rows) {
  if (rows.length === 0) return;
  for (let index = 0; index < rows.length; index += LINEAGE_CHUNK) {
    const chunk = rows.slice(index, index + LINEAGE_CHUNK);
    const placeholders = chunk
      .map(() => '(?, ?, ?, ?, ?, ?, ?)')
      .join(', ');
    const params = [];
    for (const row of chunk) {
      params.push(
        row.batchId,
        row.jobType,
        row.upstreamType,
        row.upstreamId,
        row.downstreamType,
        row.downstreamId,
        row.now,
      );
    }
    await conn.execute(
      `INSERT INTO dg_lineage
         (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
       VALUES ${placeholders}`,
      params,
    );
  }
}

/**
 * 提取本批次资产引用的机房编码。
 * iTop 侧没有独立的机房对象，机房由机柜/设备上的 dc_external_id 归一而来。
 */
function extractDatacenterCodes(assets) {
  const codes = new Set();
  for (const asset of assets) {
    const code = asset?.datacenterCode ? String(asset.datacenterCode).trim() : '';
    if (code) codes.add(code);
  }
  return [...codes];
}

/**
 * 按引用编码注册机房资产：已存在则只刷新同步时间，不覆盖导入的名称。
 * @returns {Promise<number>} 新注册/命中的机房数量
 */
async function upsertDerivedDatacenters(conn, codes, payload) {
  if (codes.length === 0) return 0;
  const { batchId, sourceId, operator, syncedAt } = payload;
  const assetIds = [];
  for (const code of codes) {
    const [result] = await conn.execute(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, raw_json, last_sync_time,
          create_time, update_time, create_by, update_by, deleted)
       VALUES ('datacenter', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         last_sync_time = VALUES(last_sync_time),
         update_time = VALUES(update_time),
         update_by = VALUES(update_by)`,
      [
        code,
        code,
        code,
        JSON.stringify({ derivedFrom: 'collect', batchId }),
        syncedAt,
        syncedAt,
        syncedAt,
        operator,
        operator,
      ],
    );
    if (result.insertId) assetIds.push(result.insertId);
  }

  await insertLineage(
    conn,
    assetIds.map((assetId) => ({
      batchId,
      jobType: 'collect',
      upstreamType: 'source',
      upstreamId: String(sourceId),
      downstreamType: 'asset',
      downstreamId: String(assetId),
      now: syncedAt,
    })),
  );
  return assetIds.length;
}

function parseWatermark(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) || {};
    } catch {
      return {};
    }
  }
  return value;
}

/**
 * 执行采集任务。
 * @returns {Promise<{batchId:string,logId:number,totalCount:number,successCount:number,failedCount:number,costMs:number,mode:string}>}
 */
async function runCollectTask(taskId, options = {}) {
  const triggerType = options.triggerType === 'schedule' ? 'schedule' : 'manual';
  const operator = options.operator || 'system';
  const startedAt = Date.now();
  const now = formatNow();

  const tasks = await query(
    'SELECT * FROM dg_collect_task WHERE id = ? AND deleted = 0',
    [taskId],
  );
  const task = tasks[0];
  if (!task) throw new AppError('DG-4003', '采集任务不存在', 404);

  const sources = await query(
    'SELECT * FROM dg_metadata_source WHERE id = ? AND deleted = 0',
    [task.source_id],
  );
  const source = sources[0];
  if (!source) throw new AppError('DG-4003', '数据源不存在', 404);
  if (source.source_type !== 'itop') {
    throw new AppError('DG-4001', '当前仅支持采集 itop 类型数据源', 400);
  }
  if (source.status !== 1) {
    throw new AppError('DG-4001', '数据源已停用，无法采集', 400);
  }

  const batchId = makeBatchId();
  const logInsert = await query(
    `INSERT INTO dg_collect_log
       (task_id, batch_id, trigger_type, run_status, total_count, success_count, failed_count,
        start_time, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, 'running', 0, 0, 0, ?, ?, ?, ?, ?, 0)`,
    [taskId, batchId, triggerType, now, now, now, operator, operator],
  );
  const logId = logInsert.insertId;

  await query(
    `UPDATE dg_collect_task
       SET last_run_at = ?, last_status = 'running', last_error = NULL, update_time = ?
     WHERE id = ?`,
    [now, now, taskId],
  );

  const classes = String(task.target_classes || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => SUPPORTED_CLASSES.includes(item));
  const watermark = parseWatermark(task.watermark_json);
  const nextWatermark = { ...watermark };

  let totalCount = 0;
  let successCount = 0;
  let failedCount = 0;
  let datacenterCount = 0;
  let mode = 'full';
  const collectedAssets = [];

  try {
    if (classes.length === 0) {
      throw new AppError('DG-4001', '采集任务未配置有效的 iTop 类', 400);
    }

    for (const itopClass of classes) {
      const configuredMappings = await loadConfiguredMappings(itopClass);
      const result = await fetchClassObjects(source, itopClass, {
        watermarkId:
          task.collect_mode === 'incremental' ? watermark[itopClass] : null,
      });
      if (result.mode !== 'incremental') mode = result.mode;

      totalCount += result.items.length;
      if (result.items.length === 0) continue;

      const assets = [];
      for (const item of result.items) {
        const asset = normalizeAsset(itopClass, item, configuredMappings);
        if (!asset.externalId) {
          failedCount += 1;
          continue;
        }
        assets.push(asset);
      }

      const syncedAt = formatNow();
      const metadataId = await withTransaction(async (conn) => {
        const assetIds = [];
        for (const asset of assets) {
          assetIds.push(await upsertAsset(conn, asset, syncedAt, operator));
        }
        const metaId = await ensureMetadata(
          conn,
          source.id,
          itopClass,
          result.items,
          syncedAt,
          operator,
        );
        const lineageRows = [];
        if (metaId) {
          lineageRows.push({
            batchId,
            jobType: 'collect',
            upstreamType: 'source',
            upstreamId: String(source.id),
            downstreamType: 'metadata',
            downstreamId: String(metaId),
            now: syncedAt,
          });
          for (const assetId of assetIds) {
            if (!assetId) continue;
            lineageRows.push({
              batchId,
              jobType: 'collect',
              upstreamType: 'metadata',
              upstreamId: String(metaId),
              downstreamType: 'asset',
              downstreamId: String(assetId),
              now: syncedAt,
            });
          }
        }
        await insertLineage(conn, lineageRows);
        return metaId;
      });

      if (!metadataId) failedCount += assets.length;
      successCount += assets.length;
      collectedAssets.push(...assets);
      if (result.maxId) nextWatermark[itopClass] = result.maxId;
    }

    const datacenterCodes = extractDatacenterCodes(collectedAssets);
    if (datacenterCodes.length > 0) {
      const syncedAt = formatNow();
      datacenterCount = await withTransaction((conn) =>
        upsertDerivedDatacenters(conn, datacenterCodes, {
          batchId,
          sourceId: source.id,
          operator,
          syncedAt,
        }),
      );
    }

    const costMs = Date.now() - startedAt;
    const endTime = formatNow();
    await query(
      `UPDATE dg_collect_log
         SET run_status = 'success', total_count = ?, success_count = ?, failed_count = ?,
             cost_ms = ?, end_time = ?, update_time = ?
       WHERE id = ?`,
      [totalCount, successCount, failedCount, costMs, endTime, endTime, logId],
    );
    await query(
      `UPDATE dg_collect_task
         SET last_run_at = ?, last_status = 'success', last_error = NULL,
             watermark_json = ?, next_run_at = ?, update_time = ?
       WHERE id = ?`,
      [
        endTime,
        JSON.stringify(nextWatermark),
        task.status === 1 ? addMinutes(new Date(), task.interval_min || 60) : null,
        endTime,
        taskId,
      ],
    );

    return {
      batchId,
      logId,
      totalCount,
      successCount,
      failedCount,
      datacenterCount,
      costMs,
      mode,
    };
  } catch (error) {
    const costMs = Date.now() - startedAt;
    const endTime = formatNow();
    const message = String(error.message || error).slice(0, 1024);

    await query(
      `UPDATE dg_collect_log
         SET run_status = 'failed', total_count = ?, success_count = ?, failed_count = ?,
             cost_ms = ?, error_message = ?, end_time = ?, update_time = ?
       WHERE id = ?`,
      [totalCount, successCount, failedCount, costMs, message, endTime, endTime, logId],
    );
    await query(
      `UPDATE dg_collect_task
         SET last_run_at = ?, last_status = 'failed', last_error = ?,
             next_run_at = ?, update_time = ?
       WHERE id = ?`,
      [
        endTime,
        message,
        task.status === 1 ? addMinutes(new Date(), task.interval_min || 60) : null,
        endTime,
        taskId,
      ],
    );

    if (error instanceof AppError) {
      error.details = { ...(error.details || {}), batchId, logId };
      throw error;
    }
    throw new AppError('DG-5002', `采集失败: ${message}`, 502, {
      batchId,
      logId,
    });
  }
}

module.exports = {
  CLASS_META,
  SUPPORTED_CLASSES,
  normalizeAsset,
  extractDatacenterCodes,
  loadConfiguredMappings,
  inferDataType,
  discoverColumns,
  parseWatermark,
  runCollectTask,
};
