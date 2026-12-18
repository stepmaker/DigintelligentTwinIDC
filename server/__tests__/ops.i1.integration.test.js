/**
 * I1 感知增强真实 MySQL 集成验收。
 * 仅允许 OPS_TEST_DB=1 且库名以 _test 结尾；覆盖迁移、基线、异常、灰度、告警、
 * 聚合、日志、证据与回退。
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
const ASSET = 'I1-ASSET-1';
const METRIC = 'cpu_usage';
const CABINET = 'CAB-I1';
const DC = 'DC-I1';
const state = { server: null, baseUrl: '', alertId: null, anomalyId: null };

async function api(path, options = {}) {
  const { method = 'GET', role = 'admin', body, user = 'i1-tester' } = options;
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
  await query("DELETE FROM ops_alert_notify_log WHERE alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'I1-%')");
  await query("DELETE FROM ops_alert_event WHERE alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'I1-%')");
  await query("DELETE FROM ops_alert WHERE asset_id LIKE 'I1-%'");
  await query("UPDATE ops_alert_group SET status = 1 WHERE group_key IN (?, ?)", [CABINET, 'CAB-AGG']);
  await query("DELETE FROM ops_alert_group WHERE group_key IN (?, ?)", [CABINET, 'CAB-AGG']);
  await query("UPDATE ops_anomaly SET status = 'closed', deleted = 1 WHERE asset_id LIKE 'I1-%'");
  await query("DELETE FROM ops_ai_baseline WHERE asset_id LIKE 'I1-%'");
  await query("DELETE FROM ops_log_event WHERE asset_id LIKE 'I1-%' OR host LIKE 'srv-i1%'");
  await query("DELETE FROM ops_log_template WHERE sample_text LIKE '%srv-i1%' OR sample_text LIKE '%i1 test%'");
  await query("DELETE FROM ops_perception_run WHERE detail LIKE '%I1-%' OR run_type IN ('baseline', 'anomaly', 'aggregate', 'log')");
  await query("DELETE FROM ops_metric_latest WHERE asset_id LIKE 'I1-%'");
  await query("DELETE FROM ops_metric_rollup WHERE asset_id LIKE 'I1-%'");
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'I1-%'");
  await query("DELETE FROM ops_ai_rollout WHERE scope_type = 'datacenter' AND scope_value = ?", [DC]);
  await query(
    `UPDATE ops_ai_rollout SET mode = 'shadow', min_confidence = 0.6, update_time = ?
      WHERE scope_type = 'global' AND scope_value = ''`,
    [formatNow()],
  );
}

async function seedAsset(assetId, cabinet, name = `i1-test ${assetId}`, datacenter = DC) {
  await query(
    `INSERT INTO ops_asset_ref
       (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code, cabinet_code,
        status, sync_time, create_time, update_time, deleted)
     VALUES (?, ?, ?, 'device', 'device', ?, ?, 'active', ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE asset_name = VALUES(asset_name), cabinet_code = VALUES(cabinet_code),
       datacenter_code = VALUES(datacenter_code), deleted = 0, update_time = VALUES(update_time)`,
    [assetId, assetId, name, datacenter, cabinet, formatNow(), formatNow(), formatNow()],
  );
}

async function seedRollup(points) {
  const chunkSize = 300;
  for (let start = 0; start < points.length; start += chunkSize) {
    const chunk = points.slice(start, start + chunkSize);
    const values = chunk.map(() => '(?, ?, ?, 300, ?, ?, ?, ?, 3, ?)').join(', ');
    const params = [];
    for (const point of chunk) {
      params.push(ASSET, METRIC, formatNow(point.time), point.value - 0.2, point.value + 0.2, point.value, point.value, formatNow());
    }
    await query(
      `INSERT INTO ops_metric_rollup
         (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value, avg_value,
          \`last_value\`, sample_count, create_time)
       VALUES ${values}
       ON DUPLICATE KEY UPDATE avg_value = VALUES(avg_value)`,
      params,
    );
  }
}

describe.skipIf(!enabled)('I1 感知增强真实库验收', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) throw new Error(`禁止在非测试库执行 I1 集成测试: ${dbName}`);
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_ENABLE_SCHEDULER = 'false';
    process.env.OPS_SNAPSHOT_MODE = 'latest';
    process.env.OPS_AI_ENABLED = 'true';
    process.env.OPS_AI_BASELINE_MIN_SAMPLES = '5';
    process.env.OPS_AI_ANOMALY_MIN_CONFIDENCE = '0.3';
    process.env.OPS_AI_ANOMALY_MIN_DURATION_SEC = '0';
    process.env.OPS_AI_AGGREGATE_WINDOW_SEC = '300';
    process.env.OPS_AI_LOG_DEDUP_SEC = '60';

    const logger = { info() {}, warn() {}, error() {} };
    state.migrations = await runOpsMigrations(logger);
    state.secondMigration = await runOpsMigrations(logger);
    state.versions = await query('SELECT version, status FROM ops_schema_version ORDER BY version');
    await cleanup();

    await seedAsset(ASSET, CABINET, 'srv-i1');
    await seedAsset('I1-ASSET-2', 'CAB-AGG');
    await seedAsset('I1-ASSET-3', 'CAB-AGG');

    const now = Date.now();
    const points = [];
    for (let index = 0; index < 2800; index += 1) {
      const value = 50 + ((index % 3) - 1) * 0.2;
      points.push({ time: new Date(now - (2800 - index) * 5 * 60000), value });
    }
    await seedRollup(points);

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

  it('迁移 011 幂等且所有脚本成功', async () => {
    expect(
      state.versions.some((row) => row.version === '011_i1_perception' && row.status === 'success'),
    ).toBe(true);
    expect(state.secondMigration).toEqual([]);
    expect(state.versions).toHaveLength(listSqlFiles().length);
    expect(state.versions.every((row) => row.status === 'success')).toBe(true);
    const tables = await query(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN ('ops_ai_baseline','ops_anomaly','ops_ai_rollout','ops_log_template','ops_log_event','ops_perception_run')`,
    );
    expect(tables).toHaveLength(6);
  });

  it('默认灰度为 shadow，且 AI 承接规则不参与规则评估', async () => {
    const rollout = await api('/perception/rollout', { role: 'viewer' });
    expect(rollout.status).toBe(200);
    expect(rollout.body.data.global.mode).toBe('shadow');
    const rules = await query("SELECT status FROM ops_alert_rule WHERE rule_code = 'AI-BASELINE'");
    expect(Number(rules[0].status)).toBe(0);
  });

  it('viewer 可读取感知数据但不可触发计算', async () => {
    expect((await api('/perception/summary', { role: 'viewer' })).status).toBe(200);
    const denied = await api('/perception/baselines/compute', { method: 'POST', role: 'viewer', body: { assetId: ASSET } });
    expect(denied.status).toBe(403);
    const deniedScan = await api('/perception/anomalies/scan', { method: 'POST', role: 'viewer' });
    expect(deniedScan.status).toBe(403);
  });

  it('按时段计算动态基线并落库 3σ 边界', async () => {
    const computed = await api('/perception/baselines/compute', {
      method: 'POST',
      body: { assetId: ASSET, metricCode: METRIC, days: 10, granularity: 'hour' },
    });
    expect(computed.status).toBe(200);
    expect(computed.body.data.series).toBe(1);
    expect(computed.body.data.buckets).toBeGreaterThan(1);
    const list = await api(`/perception/baselines?assetId=${ASSET}&metricCode=${METRIC}&pageSize=500`);
    expect(list.status).toBe(200);
    const all = list.body.data.list.find((item) => item.bucketKey === 'all');
    expect(all).toBeTruthy();
    expect(all.median).toBeCloseTo(50, 1);
    expect(all.upper).toBeGreaterThan(all.median);
    expect(all.lower).toBeLessThan(all.median);
    expect(all.confidence).toBeGreaterThan(0);
  });

  it('shadow 模式产出异常但不生成告警', async () => {
    await query(
      `INSERT INTO ops_metric_latest (asset_id, metric_code, collect_time, value_num, value_text, quality, update_time)
       VALUES (?, ?, ?, 500, '500', 1, ?)
       ON DUPLICATE KEY UPDATE collect_time = VALUES(collect_time), value_num = VALUES(value_num),
         update_time = VALUES(update_time)`,
      [ASSET, METRIC, formatNow(), formatNow()],
    );
    const scan = await api('/perception/anomalies/scan', { method: 'POST' });
    expect(scan.status).toBe(200);
    expect(scan.body.data.mode).toBe('shadow');
    expect(scan.body.data.produced).toBeGreaterThanOrEqual(1);
    const anomalies = await api(`/perception/anomalies?assetId=${ASSET}&active=1`);
    expect(anomalies.body.data.list.length).toBe(1);
    state.anomalyId = anomalies.body.data.list[0].id;
    expect(anomalies.body.data.list[0].runMode).toBe('shadow');
    expect(anomalies.body.data.list[0].severity).toBe('critical');
    expect(anomalies.body.data.list[0].detectLatencyMs).toBeLessThanOrEqual(60000);
    const alerts = await query("SELECT COUNT(*) AS total FROM ops_alert WHERE asset_id = ? AND deleted = 0", [ASSET]);
    expect(Number(alerts[0].total)).toBe(0);
  });

  it('切换 on 后异常升级为告警并可读取证据', async () => {
    const changed = await api('/perception/rollout', {
      method: 'PUT',
      body: { scopeType: 'global', mode: 'on', minConfidence: 0.3 },
    });
    expect(changed.status).toBe(200);
    const scan = await api('/perception/anomalies/scan', { method: 'POST' });
    expect(scan.status).toBe(200);
    expect(scan.body.data.mode).toBe('on');
    const alerts = await query(
      "SELECT id, level FROM ops_alert WHERE asset_id = ? AND status IN (0, 1) AND deleted = 0",
      [ASSET],
    );
    expect(alerts.length).toBe(1);
    state.alertId = alerts[0].id;
    const anomaly = await query('SELECT alert_id, run_mode FROM ops_anomaly WHERE id = ?', [state.anomalyId]);
    expect(Number(anomaly[0].alert_id)).toBe(state.alertId);
    expect(anomaly[0].run_mode).toBe('on');

    const evidence = await api(`/alerts/${state.alertId}/evidence`, { role: 'viewer' });
    expect(evidence.status).toBe(200);
    expect(evidence.body.data.baseline.median).toBeCloseTo(50, 1);
    expect(evidence.body.data.threshold.source).toBe('rule');
    expect(Array.isArray(evidence.body.data.neighbors)).toBe(true);
    expect(evidence.body.data.anomalies.length).toBeGreaterThanOrEqual(1);
    expect(evidence.body.data.rollout.mode).toBe('on');
  });

  it('同拓扑活跃告警收敛为根告警并静默子告警', async () => {
    const rules = await query("SELECT id FROM ops_alert_rule WHERE rule_code = 'AI-BASELINE' LIMIT 1");
    const now = formatNow();
    const earlier = formatNow(new Date(Date.now() - 120000));
    for (const [assetId, firstTime] of [['I1-ASSET-2', earlier], ['I1-ASSET-3', now]]) {
      await query(
        `INSERT INTO ops_alert
           (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
            rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time,
            auto_clear, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, SHA2(?, 256), ?, ?, 'device', '', 'device', ?, ?, 'major', '90', '80', 0, ?, ?, 1, ?, ?, 'system', 'system', 0)`,
        [`AGG-${assetId}`, assetId, assetId, `i1-test ${assetId}`, rules[0].id, METRIC, firstTime, now, now, now],
      );
    }
    const result = await api('/perception/alerts/aggregate', { method: 'POST', body: { windowSec: 300 } });
    expect(result.status).toBe(200);
    expect(result.body.data.groups).toBeGreaterThanOrEqual(1);
    expect(result.body.data.suppressed).toBeGreaterThanOrEqual(1);
    const children = await query(
      "SELECT id, parent_alert_id, group_key FROM ops_alert WHERE asset_id = 'I1-ASSET-3' AND deleted = 0",
    );
    expect(children[0].parent_alert_id).not.toBeNull();
    expect(children[0].group_key).toBe('CAB-AGG');
    const events = await query(
      "SELECT COUNT(*) AS total FROM ops_alert_event WHERE alert_id = ? AND event_type = 'suppress'",
      [children[0].id],
    );
    expect(Number(events[0].total)).toBe(1);
  });

  it('日志模板归并、CI 关联与重复抑制', async () => {
    const lines = [
      'Nov 26 10:00:01 srv-i1 kernel[1]: Link down detected on eth0',
      'Nov 26 10:00:01 srv-i1 kernel[1]: Link down detected on eth0',
      'Nov 26 10:01:00 srv-i1 nginx[2]: upstream timeout 100ms',
    ];
    const ingested = await api('/perception/logs/ingest', { method: 'POST', body: { lines, sourceType: 'syslog' } });
    expect(ingested.status).toBe(200);
    expect(ingested.body.data.received).toBe(3);
    expect(ingested.body.data.inserted).toBe(2);
    expect(ingested.body.data.duplicated).toBe(1);
    const logs = await api('/perception/logs?keyword=timeout');
    expect(logs.body.data.list.length).toBeGreaterThanOrEqual(1);
    const templates = await api('/perception/log-templates?pageSize=50');
    expect(templates.body.data.total).toBeGreaterThanOrEqual(2);
    const linked = await query(
      "SELECT COUNT(*) AS total FROM ops_log_event WHERE host = 'srv-i1' AND asset_id = ?",
      [ASSET],
    );
    expect(Number(linked[0].total)).toBe(2);
  });

  it('按机房 off 后完全回退，规则链路不受影响', async () => {
    const override = await api('/perception/rollout', {
      method: 'PUT',
      body: { scopeType: 'datacenter', scopeValue: DC, mode: 'off' },
    });
    expect(override.status).toBe(200);
    const scan = await api('/perception/anomalies/scan', { method: 'POST' });
    expect(scan.body.data.mode).toBe('on');
    expect(scan.body.data.produced).toBe(0);
    expect(scan.body.data.skippedOff).toBeGreaterThanOrEqual(1);

    const globalOff = await api('/perception/rollout', {
      method: 'PUT',
      body: { scopeType: 'global', mode: 'off' },
    });
    expect(globalOff.status).toBe(200);
    const offScan = await api('/perception/anomalies/scan', { method: 'POST' });
    expect(offScan.body.data.produced).toBe(0);
    expect(offScan.body.data.skippedOff).toBeGreaterThanOrEqual(1);

    const health = await api('/health', { user: '', role: '' });
    expect(health.status).toBe(200);
    expect(health.body.data).toMatchObject({ service: 'ok', db: 'ok' });
  });

  it('汇总给出感知 SLA 与回退状态', async () => {
    const summary = await api('/perception/summary', { role: 'viewer' });
    expect(summary.status).toBe(200);
    expect(summary.body.data.detection.slaMs).toBe(60000);
    expect(summary.body.data.detection.withinSla).toBe(true);
    expect(summary.body.data.anomalies.total).toBeGreaterThanOrEqual(1);
    expect(summary.body.data.rollout.global.mode).toBe('off');
    expect(summary.body.data.recentRuns.length).toBeGreaterThan(0);
  });

  it('恢复 shadow 后不重复生成活跃告警', async () => {
    const restore = await api('/perception/rollout', {
      method: 'PUT',
      body: { scopeType: 'global', mode: 'shadow', minConfidence: 0.6 },
    });
    expect(restore.status).toBe(200);
    const alerts = await query(
      "SELECT COUNT(*) AS total FROM ops_alert WHERE asset_id = ? AND status IN (0, 1) AND deleted = 0",
      [ASSET],
    );
    expect(Number(alerts[0].total)).toBe(1);
  });
});
