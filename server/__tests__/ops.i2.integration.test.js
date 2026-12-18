/**
 * I2 诊断与预测真实 MySQL 集成验收。
 * 仅允许 OPS_TEST_DB=1 且库名以 _test 结尾；覆盖迁移、拓扑质量、RCA、影响面、
 * 容量/部件预测、服务映射、证据链、空间聚合与评估指标。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runOpsMigrations, listSqlFiles } = require('../ops/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const { closePool: closeGovernancePool } = require('../governance/db.js');
const { formatNow } = require('../ops/common/utils.js');

const enabled = process.env.OPS_TEST_DB === '1';
const DC = 'DC-I2';
const CAB = 'CAB-I2';
const SW = 'I2-SW-1';
const SRV1 = 'I2-SRV-1';
const SRV2 = 'I2-SRV-2';
const CABASSET = 'I2-CAB-1';
const ORPHAN = 'I2-ORPHAN-1';
const state = { server: null, baseUrl: '', swAlertId: null };

const pad = (value) => String(value).padStart(2, '0');
const dateOnly = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayStart = (offset) => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return `${dateOnly(date)} 00:00:00`;
};

async function api(path, options = {}) {
  const { method = 'GET', role = 'admin', body, user = 'i2-tester' } = options;
  const headers = { 'X-DG-User': user, 'X-DG-Role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${state.baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 保留原文诊断 */ }
  return { status: response.status, body: json, text };
}

async function cleanup() {
  await query("DELETE FROM ops_alert_notify_log WHERE alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'I2-%')");
  await query("DELETE FROM ops_alert_event WHERE alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'I2-%')");
  await query("DELETE FROM ops_alert WHERE asset_id LIKE 'I2-%'");
  await query("UPDATE ops_anomaly SET status = 'closed', deleted = 1 WHERE asset_id LIKE 'I2-%'");
  await query('DELETE FROM ops_capacity_forecast WHERE asset_id LIKE ?', ['I2-%']);
  await query('DELETE FROM ops_part_failure_forecast WHERE asset_id LIKE ?', ['I2-%']);
  await query('DELETE FROM ops_rca_result');
  await query('DELETE FROM ops_diagnosis_run');
  await query('DELETE FROM ops_impact_run');
  await query('DELETE FROM ops_topology_quality');
  await query("DELETE FROM ops_service_map WHERE service_code LIKE 'SVC-I2-%'");
  await query("DELETE FROM ops_metric_rollup WHERE asset_id LIKE 'I2-%'");
  await query("DELETE FROM ops_metric_latest WHERE asset_id LIKE 'I2-%'");
  await query("DELETE FROM ops_metric_snapshot WHERE asset_id LIKE 'I2-%'");
  await query("DELETE FROM ops_storage_disk_event WHERE asset_id LIKE 'I2-%'");
  await query(
    `DELETE FROM ops_topology_rel
      WHERE src_id LIKE 'I2-%' OR dst_id LIKE 'I2-%'`,
  );
  await query("DELETE FROM ops_network_link WHERE a_asset_id LIKE 'I2-%' OR b_asset_id LIKE 'I2-%'");
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'I2-%'");
  await query(
    "DELETE FROM ops_scene_eval_sample WHERE dataset_id IN (SELECT id FROM ops_scene_dataset WHERE dataset_code LIKE 'DS-I2-%')",
  );
  await query("DELETE FROM ops_scene_dataset WHERE dataset_code LIKE 'DS-I2-%'");
}

async function seedAsset(assetId, name, assetType, domainCode) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_asset_ref
       (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code, cabinet_code,
        status, sync_time, create_time, update_time, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE asset_name = VALUES(asset_name), asset_type = VALUES(asset_type),
       domain_code = VALUES(domain_code), datacenter_code = VALUES(datacenter_code),
       cabinet_code = VALUES(cabinet_code), deleted = 0, update_time = VALUES(update_time)`,
    [assetId, assetId, name, assetType, domainCode, DC, CAB, now, now, now],
  );
}

async function seedTopology(srcId, dstId, relType) {
  const now = formatNow();
  await query(
    `INSERT INTO ops_topology_rel
       (src_type, src_id, dst_type, dst_id, rel_type, source, create_time, update_time,
        create_by, update_by, deleted)
     VALUES ('device', ?, 'device', ?, ?, 'manual', ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE update_time = VALUES(update_time), deleted = 0`,
    [srcId, dstId, relType, now, now],
  );
}

async function seedDailySeries(assetId, metricCode, days, valueAt) {
  const now = formatNow();
  for (let index = 0; index < days; index += 1) {
    const value = valueAt(index);
    const bucket = dayStart(index - days + 1);
    await query(
      `INSERT INTO ops_metric_rollup
         (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value, avg_value,
          \`last_value\`, sample_count, create_time)
       VALUES (?, ?, ?, 300, ?, ?, ?, ?, 3, ?)
       ON DUPLICATE KEY UPDATE avg_value = VALUES(avg_value)`,
      [assetId, metricCode, bucket, value - 0.1, value + 0.1, value, value, now],
    );
  }
}

async function seedAlert(assetId, level, levelMinutesAgo) {
  const rules = await query("SELECT id FROM ops_alert_rule WHERE rule_code = 'AI-BASELINE' LIMIT 1");
  const now = new Date();
  const first = formatNow(new Date(now.getTime() - levelMinutesAgo * 60000));
  const last = formatNow(now);
  const result = await query(
    `INSERT INTO ops_alert
       (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
        rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
        auto_clear, create_time, update_time, create_by, update_by, deleted)
     VALUES (?, SHA2(?, 256), ?, ?, 'device', '', 'device', ?, 'cpu_usage', ?,
             '95', '85', 0, ?, ?, 1, ?, ?, 'system', 'system', 0)`,
    [
      `AL-I2-${assetId}-${Date.now()}`,
      `${assetId}-${Date.now()}`,
      assetId,
      `i2 ${assetId}`,
      rules[0]?.id || null,
      level,
      first,
      last,
      last,
      last,
    ],
  );
  return result.insertId;
}

async function seedDataset(datasetCode, sceneCode) {
  const now = formatNow();
  const windowStart = '2026-01-01 00:00:00';
  await query(
    `INSERT INTO ops_scene_dataset
       (dataset_code, dataset_name, scene_code, version, window_start, window_end,
        required_positive, required_negative, positive_count, negative_count, sample_count,
        label_definition, source_type, source_ref, confidence, status, owner_name,
        create_time, update_time, create_by, update_by, deleted)
     VALUES (?, ?, ?, 99, ?, ?, 1, 1, 1, 1, 1, 'I2 集成验收口径', 'history',
             'i2-integration', 1, 'frozen', 'i2-tester', ?, ?, 'system', 'system', 0)
     ON DUPLICATE KEY UPDATE status = 'frozen', window_start = VALUES(window_start),
       window_end = VALUES(window_end), update_time = VALUES(update_time), deleted = 0`,
    [datasetCode, `I2 ${sceneCode} 评估集`, sceneCode, windowStart, now, now, now],
  );
  const rows = await query(
    'SELECT id FROM ops_scene_dataset WHERE dataset_code = ? AND deleted = 0 ORDER BY version DESC LIMIT 1',
    [datasetCode],
  );
  return rows[0].id;
}

async function seedSample(datasetId, sampleKey, sampleTime, label, assetId, evidence) {
  await query(
    `INSERT INTO ops_scene_eval_sample
       (dataset_id, sample_key, sample_time, label, asset_id, feature_values, evidence_json,
        create_time, create_by)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'i2-tester')
     ON DUPLICATE KEY UPDATE sample_time = VALUES(sample_time), label = VALUES(label),
       asset_id = VALUES(asset_id), evidence_json = VALUES(evidence_json),
       create_time = VALUES(create_time)`,
    [datasetId, sampleKey, sampleTime, label, assetId, JSON.stringify(evidence), formatNow()],
  );
}

async function seedEvaluation() {
  const now = formatNow();
  const nowDate = new Date();

  const rcaDataset = await seedDataset('DS-I2-03', 'S-03');
  await seedSample(rcaDataset, 'rca-1', now, 1, SRV1, { rootAssetId: SW });

  const impactDataset = await seedDataset('DS-I2-04', 'S-04');
  await seedSample(impactDataset, 'impact-1', now, 1, SW, {
    services: ['SVC-I2-A', 'SVC-I2-B'],
  });

  const capacityDataset = await seedDataset('DS-I2-05', 'S-05');
  const cross = new Date(nowDate.getTime() + 86 * 24 * 60 * 60 * 1000);
  await seedSample(capacityDataset, 'capacity-1', now, 1, SRV1, {
    metricCode: 'disk_usage',
    crossDate: dateOnly(cross),
    threshold: 85,
  });

  const partDataset = await seedDataset('DS-I2-06', 'S-06');
  const failure = new Date(nowDate.getTime() + 10 * 24 * 60 * 60 * 1000);
  await seedSample(partDataset, 'part-pos', now, 1, SRV1, {
    partType: 'disk',
    metricCode: 'disk_health',
    failureDate: dateOnly(failure),
  });
  await seedSample(partDataset, 'part-neg', now, 0, SRV2, {
    partType: 'disk',
    metricCode: 'disk_health',
  });
}

describe.skipIf(!enabled)('I2 诊断与预测真实库验收', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行 I2 集成测试: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';
    process.env.OPS_SNAPSHOT_MODE = 'latest';
    process.env.OPS_DIAGNOSIS_RCA_DEPTH = '3';
    process.env.OPS_DIAGNOSIS_RCA_WINDOW_SEC = '900';
    process.env.OPS_DIAGNOSIS_CAPACITY_MIN_DAYS = '7';

    const logger = { info() {}, warn() {}, error() {} };
    state.migrations = await runOpsMigrations(logger);
    state.secondMigration = await runOpsMigrations(logger);
    state.versions = await query('SELECT version, status FROM ops_schema_version ORDER BY version');
    await cleanup();

    await seedAsset(SW, 'i2 核心交换机', 'device', 'network');
    await seedAsset(SRV1, 'i2 业务服务器 1', 'device', 'device');
    await seedAsset(SRV2, 'i2 业务服务器 2', 'device', 'device');
    await seedAsset(CABASSET, 'i2 机柜 1', 'cabinet', 'device');
    await seedAsset(ORPHAN, 'i2 孤立设备', 'device', 'device');

    await seedTopology(SRV1, SW, 'depend');
    await seedTopology(SRV2, SW, 'depend');
    await seedTopology(CABASSET, SRV1, 'contain');
    await seedTopology(CABASSET, SRV2, 'contain');
    await seedTopology(SRV1, SW, 'connect');

    const seededAt = formatNow();
    for (const entry of [
      { code: 'SVC-I2-A', name: 'i2 交易服务', assetId: SRV1, tenant: 't-i2-1', criticality: 'critical' },
      { code: 'SVC-I2-B', name: 'i2 报表服务', assetId: SRV2, tenant: 't-i2-2', criticality: 'high' },
    ]) {
      await query(
        `INSERT INTO ops_service_map
           (service_code, service_name, asset_id, tenant_code, criticality, status, owner_name,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, 1, 'i2-tester', ?, ?, 'system', 'system', 0)
         ON DUPLICATE KEY UPDATE criticality = VALUES(criticality), status = 1, deleted = 0`,
        [entry.code, entry.name, entry.assetId, entry.tenant, entry.criticality, seededAt, seededAt],
      );
    }

    await seedDailySeries(SRV1, 'disk_usage', 40, (index) => 60 + 0.2 * index);
    await seedDailySeries(SRV1, 'disk_health', 20, (index) => 90 - index);
    await seedDailySeries(SRV2, 'disk_health', 20, () => 95);

    state.swAlertId = await seedAlert(SW, 'critical', 3);
    await seedAlert(SRV1, 'warning', 2);

    await seedEvaluation();

    const app = createApp({ skipMock: true });
    await new Promise((resolve, reject) => {
      state.server = app.listen(0, '127.0.0.1', resolve);
      state.server.on('error', reject);
    });
    state.baseUrl = `http://127.0.0.1:${state.server.address().port}/api/ops/v1`;
  }, 180000);

  afterAll(async () => {
    if (state.server) await new Promise((resolve) => state.server.close(resolve));
    await cleanup().catch(() => {});
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });

  it('迁移 012 幂等且 I2 表齐全', async () => {
    expect(state.secondMigration).toEqual([]);
    expect(
      state.versions.some((row) => row.version === '012_i2_diagnosis' && row.status === 'success'),
    ).toBe(true);
    expect(state.versions).toHaveLength(listSqlFiles().length);
    expect(state.versions.every((row) => row.status === 'success')).toBe(true);
    const tables = await query(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN ('ops_diagnosis_run','ops_rca_result','ops_impact_run',
            'ops_capacity_forecast','ops_part_failure_forecast','ops_topology_quality')`,
    );
    expect(tables).toHaveLength(6);
  });

  it('viewer 可读诊断汇总但不可执行检查与预测', async () => {
    expect((await api('/diagnosis/summary', { role: 'viewer' })).status).toBe(200);
    expect((await api('/diagnosis/topology-quality', { role: 'viewer' })).status).toBe(200);
    const denied = await api('/diagnosis/topology-quality/check', { method: 'POST', role: 'viewer' });
    expect(denied.status).toBe(403);
    const deniedForecast = await api('/diagnosis/capacity/forecast', {
      method: 'POST',
      role: 'viewer',
      body: { assetId: SRV1, metricCode: 'disk_usage' },
    });
    expect(deniedForecast.status).toBe(403);
    const deniedMap = await api('/diagnosis/service-map', {
      method: 'POST',
      role: 'viewer',
      body: { serviceCode: 'SVC-I2-X', serviceName: 'x', assetId: SRV1 },
    });
    expect(deniedMap.status).toBe(403);
  });

  it('拓扑质量检查输出覆盖率、孤儿与环路并落库', async () => {
    const result = await api('/diagnosis/topology-quality/check', { method: 'POST' });
    expect(result.status).toBe(200);
    expect(result.body.data.assetCount).toBeGreaterThanOrEqual(5);
    expect(result.body.data.orphanCount).toBeGreaterThanOrEqual(1);
    expect(result.body.data.score).toBeGreaterThan(0);
    expect(result.body.data.score).toBeLessThanOrEqual(1);
    expect(['ok', 'warning', 'critical']).toContain(result.body.data.status);
    const latest = await api('/diagnosis/topology-quality', { role: 'viewer' });
    expect(latest.body.data.persisted).toBe(true);
    expect(latest.body.data.snapshotTime).toBeTruthy();
  });

  it('RCA 沿依赖上溯命中交换机根因并保留证据链', async () => {
    const result = await api('/diagnosis/rca/run', {
      method: 'POST',
      body: { alertId: state.swAlertId },
    });
    expect(result.status).toBe(200);
    const data = result.body.data;
    expect(data.status).toBe('success');
    expect(data.candidates.length).toBeGreaterThanOrEqual(2);
    expect(data.candidates.slice(0, 3).map((item) => item.assetId)).toContain(SW);
    expect(data.evidenceCompleteRate).toBe(1);
    const top = data.candidates[0];
    expect(top.path.length).toBeGreaterThan(0);
    expect(Array.isArray(top.signals)).toBe(true);
    expect(top.topology.connected).toBeGreaterThan(0);
    const runs = await query("SELECT COUNT(*) AS total FROM ops_rca_result WHERE run_id = (SELECT id FROM ops_diagnosis_run WHERE run_no = ?)", [data.runNo]);
    expect(Number(runs[0].total)).toBe(data.candidates.length);
    const readOnly = await api(`/diagnosis/rca?alertId=${state.swAlertId}`, { role: 'viewer' });
    expect(readOnly.status).toBe(200);
    expect(readOnly.body.data.candidates.length).toBeGreaterThan(0);
  });

  it('影响分析映射业务服务与租户，等级取最高关键度', async () => {
    const result = await api('/diagnosis/impact/run', {
      method: 'POST',
      body: { assetId: SW },
    });
    expect(result.status).toBe(200);
    const data = result.body.data;
    expect(data.affectedCount).toBeGreaterThanOrEqual(3);
    expect(data.serviceCount).toBe(2);
    expect(data.tenantCount).toBe(2);
    expect(data.level).toBe('critical');
    expect(data.services.every((item) => item.path.length > 0)).toBe(true);
    expect(data.evidenceCompleteRate).toBe(1);
  });

  it('容量预测给出穿越日期、置信区间与模型证据', async () => {
    const result = await api('/diagnosis/capacity/forecast', {
      method: 'POST',
      body: { assetId: SRV1, metricCode: 'disk_usage', threshold: 85, horizonDays: 180 },
    });
    expect(result.status).toBe(200);
    expect(result.body.data.status).toBe('success');
    const item = result.body.data.list[0];
    expect(item.status).not.toBe('insufficient');
    expect(item.daysToCross).toBeGreaterThan(30);
    expect(item.crossDate).toBeTruthy();
    expect(item.ciLow).not.toBeNull();
    expect(item.evidence.algorithm).toBeTruthy();
    expect(item.r2).toBeCloseTo(1, 2);
    const list = await api(`/diagnosis/capacity?assetId=${SRV1}`, { role: 'viewer' });
    expect(list.body.data.list.length).toBeGreaterThanOrEqual(1);
  });

  it('部件预测识别磁盘劣化趋势并保留证据', async () => {
    const result = await api('/diagnosis/part-failure/predict', {
      method: 'POST',
      body: { assetId: SRV1 },
    });
    expect(result.status).toBe(200);
    const disk = result.body.data.list.find((item) => item.partType === 'disk' && item.metricCode === 'disk_health');
    expect(disk).toBeTruthy();
    expect(disk.status).not.toBe('insufficient');
    expect(disk.riskScore).toBeGreaterThan(0.6);
    expect(disk.etaDays).toBeGreaterThan(0);
    expect(disk.evidence.sampleCount).toBe(20);
    const list = await api(`/diagnosis/part-failure?assetId=${SRV1}`, { role: 'viewer' });
    expect(list.body.data.list.length).toBeGreaterThanOrEqual(1);
  });

  it('服务映射可新增、查询与软删除', async () => {
    const created = await api('/diagnosis/service-map', {
      method: 'POST',
      body: {
        serviceCode: 'SVC-I2-TMP',
        serviceName: '临时服务',
        assetId: SRV2,
        tenantCode: 't-i2-9',
        criticality: 'medium',
      },
    });
    expect(created.status).toBe(200);
    const list = await api('/diagnosis/service-map?serviceCode=SVC-I2-TMP', { role: 'viewer' });
    expect(list.body.data.list).toHaveLength(1);
    const id = list.body.data.list[0].id;
    const deleted = await api(`/diagnosis/service-map/${id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    const after = await api('/diagnosis/service-map?serviceCode=SVC-I2-TMP', { role: 'viewer' });
    expect(after.body.data.list).toHaveLength(0);
  });

  it('告警证据链包含 RCA 与影响面', async () => {
    const evidence = await api(`/alerts/${state.swAlertId}/evidence`, { role: 'viewer' });
    expect(evidence.status).toBe(200);
    expect(evidence.body.data.rca).toBeTruthy();
    expect(evidence.body.data.rca.top3.length).toBeGreaterThan(0);
    expect(evidence.body.data.impact).toBeTruthy();
    expect(evidence.body.data.impact.serviceCount).toBeGreaterThanOrEqual(1);
    expect(evidence.body.data.impact.level).toBe('critical');
  });

  it('3D 空间聚合返回告警簇、容量压力与影响机柜', async () => {
    const overlay = await api(`/diagnosis/space-overlay?datacenterCode=${DC}`, { role: 'viewer' });
    expect(overlay.status).toBe(200);
    const cluster = overlay.body.data.clusters.find((item) => item.cabinetCode === CAB);
    expect(cluster).toBeTruthy();
    expect(cluster.alertCount).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(overlay.body.data.capacity)).toBe(true);
    expect(overlay.body.data.capacity.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(overlay.body.data.impacted)).toBe(true);
    expect(overlay.body.data.impacted.length).toBeGreaterThanOrEqual(1);
  });

  it('冻结评估集驱动 I2 验收指标且证据完整', async () => {
    const result = await api('/diagnosis/evaluate', { method: 'POST', body: {} });
    expect(result.status).toBe(200);
    const data = result.body.data;
    expect(data.rca.metric).toBe(1);
    expect(data.rca.pass).toBe(true);
    expect(data.impact.metric).toBe(1);
    expect(data.impact.pass).toBe(true);
    expect(data.capacity.metric).toBe(1);
    expect(data.capacity.pass).toBe(true);
    expect(data.part.metric).toBe(1);
    expect(data.part.pass).toBe(true);
    expect(data.evidence.metric).toBe(1);
    expect(data.evidence.pass).toBe(true);
    expect(data.passed).toBe(true);
    expect(data.datasets.length).toBe(4);
    const summary = await api('/diagnosis/summary', { role: 'viewer' });
    expect(summary.body.data.evaluation).toBeTruthy();
    expect(summary.body.data.evaluation.passed).toBe(true);
  });

  it('无样本时评估明确返回 insufficient 而非通过', async () => {
    const original = await query(
      `SELECT id, status FROM ops_scene_dataset
        WHERE deleted = 0 AND scene_code IN ('S-03', 'S-04', 'S-05', 'S-06')`,
    );
    await query(
      `UPDATE ops_scene_dataset SET status = 'archived'
        WHERE deleted = 0 AND scene_code IN ('S-03', 'S-04', 'S-05', 'S-06')`,
    );
    const result = await api('/diagnosis/evaluate', { method: 'POST', body: {} });
    expect(result.status).toBe(200);
    expect(result.body.data.rca.insufficient).toBe(true);
    expect(result.body.data.rca.pass).toBe(false);
    expect(result.body.data.passed).toBe(false);
    for (const row of original) {
      await query('UPDATE ops_scene_dataset SET status = ? WHERE id = ?', [row.status, row.id]);
    }
  });
});
