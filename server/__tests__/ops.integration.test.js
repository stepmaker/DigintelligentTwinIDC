/**
 * 智慧运维真实库集成测试（P2 步骤 2.5）
 *
 * 门控：OPS_TEST_DB=1，且 OPS_DB_NAME 必须以 _test 结尾（严禁指向生产 itop_ops）。
 * 覆盖：
 *   1. 迁移幂等（重复执行不重复落结构）；
 *   2. 全链路：模板/采集源/任务 → 采集写指标 → 趋势查询 → 告警评估 → 报表接口；
 *   3. 告警风暴去重（同一规则同一资产多轮评估只保留一条活跃告警）；
 *   4. 权限隔离（缺身份 401 / viewer 越权 403）；
 *   5. 大数据量 CSV 导出（≥1 万行，校验行数与耗时）；
 *   6. 异常恢复（采集失败保留最近值，恢复后告警自动清除）。
 */
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runOpsMigrations, listSqlFiles } = require('../ops/migrate.js');
const { query, closeOpsPool } = require('../ops/db.js');
const metricStore = require('../ops/engines/metric-store.js');
const { runAlertEvaluation } = require('../ops/engines/alert.js');
const { aggregateAlerts } = require('../ops/engines/perception.js');
const { runTaskById } = require('../ops/engines/scheduler.js');
const { closePool: closeGovernancePool } = require('../governance/db.js');
const { formatNow } = require('../ops/common/utils.js');

const enabled = process.env.OPS_TEST_DB === '1';

const ASSET_ID = 'it-asset-01';
const METRIC_CODE = 'it_cpu_usage';
const BULK_TOTAL = 10001;
const BULK_DAY = '2026-01-01';

const state = {
  baseUrl: '',
  server: null,
  mock: null,
  scenario: { fail: false, value: 95 },
  migration: { first: [], second: [], versions: [] },
  ids: {},
};

function silentLogger() {
  return { info() {}, warn() {}, error() {} };
}

/** 监听随机端口并返回实际 http.Server（express app.listen 返回 Server） */
async function listen(instance) {
  return new Promise((resolve, reject) => {
    const server = instance.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function api(path, options = {}) {
  const { method = 'GET', user = 'it-admin', role = 'admin', body } = options;
  const headers = {};
  if (user) headers['x-dg-user'] = user;
  if (role) headers['x-dg-role'] = role;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${state.baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

async function truncateAll() {
  const tables = [
    'ops_oper_log',
    'ops_self_monitor_alert',
    'ops_db_slow_query',
    'ops_alert_notify_log',
    'ops_alert_event',
    'ops_alert_group',
    'ops_alert',
    'ops_rule_state',
    'ops_alert_rule_scope',
    'ops_alert_rule',
    'ops_metric_rollup',
    'ops_metric_latest',
    'ops_metric_snapshot',
    'ops_collect_log',
    'ops_collect_task',
    'ops_collect_source',
    'ops_metric_template',
    'ops_device_fault',
    'ops_device_spare_part',
    'ops_device_fault_spare',
    'ops_donghuan_point',
    'ops_donghuan_power',
    'ops_donghuan_battery',
    'ops_storage_pool',
    'ops_storage_disk',
    'ops_storage_io',
    'ops_storage_disk_event',
    'ops_network_node',
    'ops_network_port',
    'ops_network_link',
    'ops_network_backup',
    'ops_network_config_change',
    'ops_security_event',
    'ops_security_baseline',
    'ops_security_baseline_def',
    'ops_security_workorder',
    'ops_compute_node',
    'ops_compute_vm',
    'ops_compute_quota',
    'ops_compute_quota_request',
    'ops_topology_rel',
    'ops_itop_ticket_rel',
    'ops_twin_sync_log',
    'ops_credential',
    'ops_notify_channel',
    'ops_asset_ref',
  ];
  for (const table of tables) {
    await query(`TRUNCATE TABLE ${table}`);
  }
}

describe.skipIf(!enabled)('智慧运维真实库集成（P2 步骤 2.5）', () => {
  beforeAll(async () => {
    const dbName = String(process.env.OPS_DB_NAME || '');
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `OPS_TEST_DB=1 时 OPS_DB_NAME 必须以 _test 结尾，当前为 "${dbName}"，禁止在生产库执行集成测试`,
      );
    }
    process.env.OPS_ENABLED = 'true';
    process.env.OPS_SNAPSHOT_MODE = 'latest';
    process.env.OPS_ENABLE_SCHEDULER = 'false';

    const logger = silentLogger();
    state.migration.first = await runOpsMigrations(logger);
    state.migration.second = await runOpsMigrations(logger);
    state.migration.versions = await query(
      'SELECT version, status FROM ops_schema_version ORDER BY version',
    );

    await truncateAll();

    state.mock = http.createServer((req, res) => {
      if (state.scenario.fail) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('collector failure');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ cpu_usage: state.scenario.value }));
    });
    const mockServer = await listen(state.mock);
    state.mockPort = mockServer.address().port;

    state.server = await listen(createApp({ skipMock: true }));
    state.baseUrl = `http://127.0.0.1:${state.server.address().port}/api/ops/v1`;
  }, 120000);

  afterAll(async () => {
    if (state.server) {
      await new Promise((resolve) => state.server.close(() => resolve()));
    }
    if (state.mock) {
      await new Promise((resolve) => state.mock.close(() => resolve()));
    }
    await closeOpsPool().catch(() => {});
    await closeGovernancePool().catch(() => {});
  });

  it('迁移可重复执行，版本记录完整且全部成功', async () => {
    expect(Array.isArray(state.migration.second)).toBe(true);
    expect(state.migration.second).toEqual([]);
    expect(state.migration.versions).toHaveLength(listSqlFiles().length);
    expect(state.migration.versions.every((row) => row.status === 'success')).toBe(true);
  });

  it('全链路：采集源/任务 → 指标 → 趋势 → 告警 → 报表', async () => {
    // 1. 指标模板
    const template = await api('/metrics/templates', {
      method: 'POST',
      body: {
        metricCode: METRIC_CODE,
        metricName: '集成测试 CPU 使用率',
        domainCode: 'device',
        dataType: 'number',
        unit: '%',
      },
    });
    expect(template.status).toBe(201);
    state.ids.template = template.body.data.id;

    // 2. 采集源（回环地址需显式允许，映射 cpu_usage → METRIC_CODE）
    const source = await api('/collect/sources', {
      method: 'POST',
      body: {
        sourceCode: 'it_src_http',
        sourceName: '集成测试 HTTP 采集源',
        domainCode: 'device',
        protocol: 'http',
        assetId: ASSET_ID,
        host: '127.0.0.1',
        port: state.mockPort,
        configJson: {
          allowLoopback: true,
          path: '/metrics',
          mapping: { [METRIC_CODE]: 'cpu_usage' },
        },
      },
    });
    expect(source.status).toBe(201);
    state.ids.source = source.body.data.id;

    // 3. 采集任务
    const task = await api('/collect/tasks', {
      method: 'POST',
      body: {
        taskCode: 'it_task_http',
        taskName: '集成测试采集任务',
        sourceId: state.ids.source,
        adapter: 'http',
        intervalMin: 5,
        metricCodes: [METRIC_CODE],
        status: 1,
      },
    });
    expect(task.status).toBe(201);
    state.ids.task = task.body.data.id;

    // 4. 执行采集并落入指标
    const runResult = await runTaskById(state.ids.task, silentLogger());
    expect(runResult.status).toBe('success');
    expect(runResult.successCount).toBe(1);

    const logs = await api(`/collect/logs?taskId=${state.ids.task}`);
    expect(logs.status).toBe(200);
    expect(logs.body.data.total).toBeGreaterThanOrEqual(1);
    expect(logs.body.data.list[0].status).toBe('success');

    // 5. 聚合落库 + 趋势/最新值查询
    const rollup = await metricStore.aggregateRollup();
    expect(rollup.mode).toBe('latest');

    const latest = await api(
      `/metrics/latest?assetIds=${ASSET_ID}&metricCodes=${METRIC_CODE}`,
    );
    expect(latest.status).toBe(200);
    expect(latest.body.data.list).toHaveLength(1);
    expect(Number(latest.body.data.list[0].valueNum)).toBe(95);

    const from = formatNow(new Date(Date.now() - 30 * 60 * 1000));
    const to = formatNow(new Date(Date.now() + 5 * 60 * 1000));
    const trend = await api(
      `/metrics/query?assetId=${ASSET_ID}&metricCode=${METRIC_CODE}` +
        `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    expect(trend.status).toBe(200);
    expect(trend.body.data.points.length).toBeGreaterThanOrEqual(1);
    expect(Number(trend.body.data.points.at(-1).last)).toBe(95);

    // 6. 告警规则 + 评估
    const rule = await api('/alert/rules', {
      method: 'POST',
      body: {
        ruleCode: 'it_cpu_high',
        ruleName: '集成测试 CPU 使用率过高',
        domainCode: 'device',
        metricCode: METRIC_CODE,
        operator: 'gt',
        threshold: 80,
        durationSec: 0,
        level: 'warning',
        silenceSec: 0,
        notifyChannels: ['log'],
        autoTicket: 0,
        autoClear: 1,
      },
    });
    expect(rule.status).toBe(201);
    state.ids.rule = rule.body.data.id;

    const evaluation = await runAlertEvaluation();
    expect(evaluation.evaluated).toBeGreaterThanOrEqual(1);

    const alerts = await api(`/alerts?status=0&assetId=${ASSET_ID}`);
    expect(alerts.status).toBe(200);
    expect(alerts.body.data.total).toBe(1);
    const alert = alerts.body.data.list[0];
    expect(alert.level).toBe('warning');
    expect(alert.ruleCode).toBe('it_cpu_high');
    state.ids.alert = alert.id;

    // 7. 报表接口
    const day = String(alert.firstTime).slice(0, 10);
    const daily = await api(`/reports/daily?day=${day}`);
    expect(daily.status).toBe(200);
    expect(daily.body.data.activeAlertCount).toBeGreaterThanOrEqual(1);
    expect(daily.body.data.collectStats.length).toBeGreaterThanOrEqual(1);

    const summary = await api('/reports/alerts-summary');
    expect(summary.status).toBe(200);
    expect(summary.body.data.domainAgg.some((row) => row.domain_code === 'device')).toBe(true);

    const capacity = await api('/reports/capacity');
    expect(capacity.status).toBe(200);
    expect(capacity.body.data).toHaveProperty('storage');
    expect(capacity.body.data).toHaveProperty('network');
    expect(capacity.body.data).toHaveProperty('compute');
    expect(capacity.body.data).toHaveProperty('alerts');
  }, 60000);

  it('告警风暴去重：多轮评估只保留一条活跃告警', async () => {
    for (let i = 0; i < 3; i += 1) {
      await runAlertEvaluation();
    }

    const active = await query(
      'SELECT COUNT(*) AS cnt FROM ops_alert WHERE asset_id = ? AND status IN (0, 1) AND deleted = 0',
      [ASSET_ID],
    );
    expect(Number(active[0].cnt)).toBe(1);

    const created = await query(
      "SELECT COUNT(*) AS cnt FROM ops_alert_event WHERE alert_id = ? AND event_type = 'create'",
      [state.ids.alert],
    );
    expect(Number(created[0].cnt)).toBe(1);

    const ruleState = await query(
      "SELECT state, match_count FROM ops_rule_state WHERE rule_id = ? AND asset_id = ? AND object_type = 'device'",
      [state.ids.rule, ASSET_ID],
    );
    expect(ruleState).toHaveLength(1);
    expect(ruleState[0].state).toBe('firing');
    expect(Number(ruleState[0].match_count)).toBeGreaterThanOrEqual(4);
  }, 30000);

  it('权限隔离：缺身份 401，viewer 越权 403', async () => {
    const anonymous = await api('/reports/daily', { user: '', role: '' });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.errorCode).toBe('OPS-4010');

    const viewerRead = await api('/reports/daily', { user: 'it-viewer', role: 'viewer' });
    expect(viewerRead.status).toBe(200);

    const viewerWrite = await api('/alert/rules', {
      method: 'POST',
      user: 'it-viewer',
      role: 'viewer',
      body: {
        ruleCode: 'it_viewer_forbidden',
        ruleName: '越权规则',
        domainCode: 'device',
        metricCode: METRIC_CODE,
        operator: 'gt',
        threshold: 1,
        level: 'info',
      },
    });
    expect(viewerWrite.status).toBe(403);
    expect(viewerWrite.body.errorCode).toBe('OPS-4030');

    const viewerExport = await api('/reports/export?type=alerts', {
      user: 'it-viewer',
      role: 'viewer',
    });
    expect(viewerExport.status).toBe(403);

    const unknownRole = await api('/reports/daily', { user: 'it-ghost', role: 'ghost' });
    expect(unknownRole.status).toBe(403);
    expect(unknownRole.body.errorCode).toBe('OPS-4030');
  }, 30000);

  it(`CSV 导出支持大数据量（${BULK_TOTAL} 行）`, async () => {
    const columns =
      'alert_no, fingerprint, asset_id, object_type, object_key, domain_code, rule_id, ' +
      'metric_code, level, status, first_time, last_time, create_time, update_time';
    const placeholders = `(${Array(14).fill('?').join(', ')})`;
    const chunkSize = 500;

    for (let start = 0; start < BULK_TOTAL; start += chunkSize) {
      const end = Math.min(start + chunkSize, BULK_TOTAL);
      const values = [];
      const params = [];
      for (let i = start; i < end; i += 1) {
        values.push(placeholders);
        const alertNo = `BULK${String(i).padStart(8, '0')}`;
        params.push(
          alertNo,
          createHash('sha256').update(alertNo).digest('hex'),
          'bulk-asset',
          'device',
          '',
          'device',
          state.ids.rule,
          METRIC_CODE,
          'warning',
          2,
          `${BULK_DAY} 10:00:00`,
          `${BULK_DAY} 10:00:00`,
          `${BULK_DAY} 10:00:00`,
          `${BULK_DAY} 10:00:00`,
        );
      }
      await query(`INSERT INTO ops_alert (${columns}) VALUES ${values.join(', ')}`, params);
    }

    const startedAt = Date.now();
    const exported = await api(
      `/reports/export?type=alerts&from=${encodeURIComponent(`${BULK_DAY} 00:00:00`)}` +
        `&to=${encodeURIComponent(`${BULK_DAY} 23:59:59`)}`,
    );
    const costMs = Date.now() - startedAt;

    expect(exported.status).toBe(200);
    expect(String(exported.headers.get('content-type'))).toContain('text/csv');
    const lines = exported.text.split('\n');
    expect(lines).toHaveLength(BULK_TOTAL + 1);
    expect(lines[0]).toBe(
      'alert_no,asset_id,domain_code,level,metric_code,status,alert_value,threshold,first_time,last_time,ack_time,clear_time,ticket_id',
    );
    expect(lines[1].startsWith('BULK')).toBe(true);
    expect(exported.text).toContain('BULK00000000');
    expect(costMs).toBeLessThan(20000);
    console.info(`[ops-integration] 导出 ${BULK_TOTAL} 行耗时 ${costMs}ms`);
  }, 120000);

  it('异常恢复：采集失败保留最近值，恢复后自动清除告警', async () => {
    state.scenario.fail = true;
    const failed = await runTaskById(state.ids.task, silentLogger());
    expect(failed.status).toBe('failed');

    const kept = await query(
      'SELECT value_num FROM ops_metric_latest WHERE asset_id = ? AND metric_code = ?',
      [ASSET_ID, METRIC_CODE],
    );
    expect(kept).toHaveLength(1);
    expect(Number(kept[0].value_num)).toBe(95);

    const latestLog = await query(
      'SELECT status FROM ops_collect_log WHERE task_id = ? ORDER BY id DESC LIMIT 1',
      [state.ids.task],
    );
    expect(latestLog[0].status).toBe('failed');

    state.scenario.fail = false;
    state.scenario.value = 50;
    const recovered = await runTaskById(state.ids.task, silentLogger());
    expect(recovered.status).toBe('success');

    const updated = await query(
      'SELECT value_num FROM ops_metric_latest WHERE asset_id = ? AND metric_code = ?',
      [ASSET_ID, METRIC_CODE],
    );
    expect(Number(updated[0].value_num)).toBe(50);

    await runAlertEvaluation();

    const clearedAlerts = await api(`/alerts?status=2&assetId=${ASSET_ID}`);
    expect(clearedAlerts.status).toBe(200);
    expect(clearedAlerts.body.data.total).toBe(1);
    expect(clearedAlerts.body.data.list[0].clearTime).toBeTruthy();

    const ruleState = await query(
      "SELECT id FROM ops_rule_state WHERE rule_id = ? AND asset_id = ? AND object_type = 'device'",
      [state.ids.rule, ASSET_ID],
    );
    expect(ruleState).toHaveLength(0);
  }, 60000);

  it('采集源连续失败触发 absence 告警，恢复后自动清除', async () => {
    state.scenario.fail = true;
    for (let i = 0; i < 5; i += 1) {
      const failed = await runTaskById(state.ids.task, silentLogger());
      expect(failed.status).toBe('failed');
    }

    const active = await query(
      `SELECT id, status, level, metric_code FROM ops_alert
        WHERE asset_id = ? AND metric_code = 'absence' AND status IN (0, 1) AND deleted = 0`,
      [ASSET_ID],
    );
    expect(active).toHaveLength(1);
    expect(active[0].level).toBe('critical');

    state.scenario.fail = false;
    const recovered = await runTaskById(state.ids.task, silentLogger());
    expect(recovered.status).toBe('success');

    const cleared = await query('SELECT status, clear_time FROM ops_alert WHERE id = ?', [
      active[0].id,
    ]);
    expect(Number(cleared[0].status)).toBe(2);
    expect(cleared[0].clear_time).toBeTruthy();
  }, 60000);

  it('备件关联：台账 CRUD、故障登记与库存扣减', async () => {
    const created = await api('/device/spare-parts', {
      method: 'POST',
      body: {
        spareNo: 'SP-PSU-750',
        spareName: '750W 电源模块',
        model: 'R750',
        quantity: 5,
        minQuantity: 3,
        location: 'A-01-03',
      },
    });
    expect(created.status).toBe(201);
    const spareId = created.body.data.id;

    const list = await api('/device/spare-parts?keyword=SP-PSU');
    expect(list.status).toBe(200);
    expect(list.body.data.total).toBe(1);
    expect(list.body.data.lowStockCount).toBe(0);

    const fault = await query(
      `INSERT INTO ops_device_fault
         (fault_no, asset_id, asset_name, domain_code, fault_type, level, description,
          discover_time, status, create_time, update_time, deleted)
       VALUES ('FL-IT-001', 'dev-asset-01', '测试服务器', 'device', 'hardware', 'warning',
               '电源模块告警', ?, 'open', ?, ?, 0)`,
      [formatNow(), formatNow(), formatNow()],
    );
    const faultId = fault.insertId;

    const use = await api(`/device/faults/${faultId}/spare-parts`, {
      method: 'POST',
      body: { spareId, quantity: 2 },
    });
    expect(use.status).toBe(201);
    expect(use.body.data.remaining).toBe(3);

    const afterUse = await api('/device/spare-parts?lowStock=1');
    expect(afterUse.body.data.lowStockCount).toBe(1);

    const adjust = await api(`/device/faults/${faultId}/spare-parts`, {
      method: 'POST',
      body: { spareId, quantity: 3 },
    });
    expect(adjust.body.data.remaining).toBe(2);

    const used = await api(`/device/faults/${faultId}/spare-parts`);
    expect(used.status).toBe(200);
    expect(used.body.data).toHaveLength(1);
    expect(used.body.data[0].quantity).toBe(3);

    const overdraw = await api(`/device/faults/${faultId}/spare-parts`, {
      method: 'POST',
      body: { spareId, quantity: 99 },
    });
    expect(overdraw.status).toBe(409);
  }, 30000);

  it('动环：电池寿命预测与 PUE 汇总', async () => {
    const battery = await api('/donghuan/batteries', {
      method: 'POST',
      body: {
        assetId: 'dh-asset-01',
        batteryCode: 'BAT-01',
        batteryName: 'UPS 电池组',
        installTime: '2022-01-01',
        designLifeYears: 5,
        cycleCount: 800,
        capacityRate: 65,
        internalResistance: 60,
      },
    });
    expect(battery.status).toBe(201);
    const data = battery.body.data;
    expect(data.healthScore).toBeGreaterThanOrEqual(0);
    expect(data.healthScore).toBeLessThan(80);
    expect(['warning', 'critical']).toContain(data.status);
    expect(data.remainingDays).toBeGreaterThanOrEqual(0);

    const list = await api('/donghuan/batteries?assetId=dh-asset-01');
    expect(list.status).toBe(200);
    expect(list.body.data.total).toBe(1);
    expect(list.body.data.summary[data.status]).toBe(1);

    const now = formatNow();
    for (const [code, name, value] of [
      ['it_load_total', 'IT负载总功率', 80],
      ['cooling_power', '制冷系统总功率', 20],
    ]) {
      await query(
        `INSERT INTO ops_donghuan_point
           (asset_id, point_code, point_name, point_type, unit, value_num, collect_time,
            status, create_time, update_time, deleted)
         VALUES (?, ?, ?, 'power', 'kW', ?, ?, 1, ?, ?, 0)`,
        ['dh-asset-01', code, name, value, now, now, now],
      );
    }

    const pue = await api('/donghuan/pue?assetId=dh-asset-01');
    expect(pue.status).toBe(200);
    expect(pue.body.data.overall.totalPowerKw).toBe(100);
    expect(pue.body.data.overall.itPowerKw).toBe(80);
    expect(pue.body.data.overall.pue).toBe(1.25);
    expect(pue.body.data.list).toHaveLength(1);
  }, 30000);

  it('存储坏盘事件与网络配置变更审计', async () => {
    const event = await api('/storage/disk-events', {
      method: 'POST',
      body: {
        assetId: 'stor-asset-01',
        slot: '0:1',
        diskKey: 'disk-0-1',
        eventType: 'bad_disk',
        severity: 'major',
        progress: 10,
        description: 'SMART 预测故障',
      },
    });
    expect(event.status).toBe(201);
    const eventId = event.body.data.id;

    const opened = await api('/storage/disk-events?assetId=stor-asset-01');
    expect(opened.body.data.total).toBe(1);
    expect(opened.body.data.summary.openCount).toBe(1);
    expect(opened.body.data.summary.badDiskCount).toBe(1);

    const closed = await api(`/storage/disk-events/${eventId}`, {
      method: 'PUT',
      body: { progress: 100, status: 'closed' },
    });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('closed');
    expect(closed.body.data.progress).toBe(100);

    const now = formatNow();
    const insertBackup = async (version, backupTime) => {
      const result = await query(
        `INSERT INTO ops_network_backup
           (asset_id, backup_time, version, content_md5, file_path, size_bytes, status, create_time)
         VALUES ('sw-it-01', ?, ?, NULL, '/backup/sw-it-01.cfg', 1024, 'success', ?)`,
        [backupTime, version, now],
      );
      return result.insertId;
    };
    await insertBackup('v1', '2026-11-20 10:00:00');
    const latestBackupId = await insertBackup('v2', '2026-11-21 10:00:00');

    const audited = await api(`/network/backups/${latestBackupId}/audit`, { method: 'POST' });
    expect(audited.status).toBe(201);
    expect(audited.body.data.versionFrom).toBe('v1');
    expect(audited.body.data.versionTo).toBe('v2');
    expect(audited.body.data.status).toBe('recorded');

    const changes = await api('/network/config-changes?assetId=sw-it-01&status=recorded');
    expect(changes.body.data.total).toBe(1);

    const reviewed = await api(`/network/config-changes/${audited.body.data.id}/review`, {
      method: 'POST',
      body: { status: 'reviewed' },
    });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data.status).toBe('reviewed');

    const manual = await api('/network/config-changes', {
      method: 'POST',
      body: {
        assetId: 'sw-it-01',
        versionFrom: 'v2',
        versionTo: 'v3',
        riskLevel: 'major',
        diffSummary: '新增 ACL 规则',
      },
    });
    expect(manual.status).toBe(201);

    const risky = await api('/network/config-changes?assetId=sw-it-01&riskLevel=major');
    expect(risky.body.data.summary.highRiskCount).toBe(1);
  }, 30000);

  it('安全基线检查/工单与算力配额/算力视图', async () => {
    const baseline = await query(
      `INSERT INTO ops_security_baseline
         (asset_id, baseline_code, baseline_name, check_result, risk_level, detail,
          check_time, create_time, update_time, deleted)
       VALUES ('sec-asset-01', 'CIS-1.1', 'SSH 访问控制', 'unknown', NULL, NULL, NULL, ?, ?, 0)`,
      [formatNow(), formatNow()],
    );
    const baselineId = baseline.insertId;

    const checked = await api(`/security/baselines/${baselineId}/check`, {
      method: 'POST',
      body: { checkResult: 'fail', detail: '允许密码登录' },
    });
    expect(checked.status).toBe(200);
    expect(checked.body.data.checkResult).toBe('fail');
    expect(checked.body.data.riskLevel).toBe('major');

    const order = await api(`/security/baselines/${baselineId}/workorder`, {
      method: 'POST',
      body: { assignee: 'sec-ops', dueTime: '2026-12-31 18:00:00' },
    });
    expect(order.status).toBe(201);
    expect(order.body.data.status).toBe('open');
    expect(order.body.data.baselineId).toBe(baselineId);
    const workorderId = order.body.data.id;

    const duplicate = await api(`/security/baselines/${baselineId}/workorder`, {
      method: 'POST',
      body: {},
    });
    expect(duplicate.status).toBe(409);

    const done = await api(`/security/workorders/${workorderId}`, {
      method: 'PUT',
      body: { status: 'done', remediation: '已禁用密码登录，仅保留密钥认证' },
    });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('done');

    const orders = await api('/security/workorders?assetId=sec-asset-01');
    expect(orders.body.data.total).toBe(1);
    expect(orders.body.data.summary.openCount).toBe(0);

    const quota = await api('/compute/quotas', {
      method: 'POST',
      body: { assetId: 'cmp-asset-01', quotaCode: 'vcpu', quotaValue: 100, usedValue: 120, unit: 'core' },
    });
    expect(quota.status).toBe(201);
    expect(quota.body.data.usageRate).toBe(120);
    const quotaId = quota.body.data.id;

    const overview = await api('/compute/overview');
    expect(overview.status).toBe(200);
    expect(overview.body.data.quotas.overQuotaCount).toBe(1);
    expect(overview.body.data.quotas.topUsage[0].quotaCode).toBe('vcpu');

    const adjusted = await api(`/compute/quotas/${quotaId}`, {
      method: 'PUT',
      body: { usedValue: 80 },
    });
    expect(adjusted.status).toBe(200);
    expect(adjusted.body.data.usageRate).toBe(80);

    const afterAdjust = await api('/compute/overview');
    expect(afterAdjust.body.data.quotas.overQuotaCount).toBe(0);

    const removed = await api(`/compute/quotas/${quotaId}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    const afterRemove = await api('/compute/overview');
    expect(afterRemove.body.data.quotas.total).toBe(0);
  }, 30000);

  it('基线定义管理与配额审批流', async () => {
    const created = await api('/security/baseline-defs', {
      method: 'POST',
      body: {
        defCode: 'CIS-SSH-01',
        defName: '禁止 SSH 密码登录',
        category: 'os',
        riskLevel: 'major',
        checkMethod: 'script',
        standard: '等保 2.0 身份鉴别',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe(1);
    const defId = created.body.data.id;

    const duplicated = await api('/security/baseline-defs', {
      method: 'POST',
      body: { defCode: 'CIS-SSH-01', defName: '重复定义' },
    });
    expect(duplicated.status).toBe(409);

    const defList = await api('/security/baseline-defs?keyword=CIS-SSH-01');
    expect(defList.body.data.total).toBe(1);
    expect(defList.body.data.enabledCount).toBe(1);

    const disabled = await api(`/security/baseline-defs/${defId}`, {
      method: 'PUT',
      body: { status: 0 },
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.data.status).toBe(0);

    const disabledApply = await api(`/security/baseline-defs/${defId}/apply`, {
      method: 'POST',
      body: { assetIds: ['sec-apply-01'] },
    });
    expect(disabledApply.status).toBe(409);

    await api(`/security/baseline-defs/${defId}`, {
      method: 'PUT',
      body: { status: 1 },
    });
    const applied = await api(`/security/baseline-defs/${defId}/apply`, {
      method: 'POST',
      body: { assetIds: ['sec-apply-01', 'sec-apply-02'] },
    });
    expect(applied.status).toBe(200);
    expect(applied.body.data.applied).toBe(2);

    const appliedBaselines = await api('/security/baselines?keyword=CIS-SSH-01');
    expect(appliedBaselines.body.data.total).toBe(2);
    expect(appliedBaselines.body.data.list[0].checkResult).toBe('unknown');

    const request = await api('/compute/quota-requests', {
      method: 'POST',
      body: {
        assetId: 'cmp-asset-02',
        quotaCode: 'vcpu',
        requestedValue: 64,
        unit: 'core',
        reason: '业务扩容',
      },
    });
    expect(request.status).toBe(201);
    expect(request.body.data.status).toBe('pending');
    const requestId = request.body.data.id;

    const duplicateRequest = await api('/compute/quota-requests', {
      method: 'POST',
      body: { assetId: 'cmp-asset-02', quotaCode: 'vcpu', requestedValue: 128 },
    });
    expect(duplicateRequest.status).toBe(409);

    const pendingList = await api('/compute/quota-requests?status=pending');
    expect(pendingList.body.data.total).toBe(1);
    expect(pendingList.body.data.summary.pendingCount).toBe(1);

    const approved = await api(`/compute/quota-requests/${requestId}/review`, {
      method: 'POST',
      body: { action: 'approve', comment: '同意扩容' },
    });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');

    const effective = await api('/compute/quotas?assetId=cmp-asset-02&quotaCode=vcpu');
    expect(effective.body.data.list[0].quotaValue).toBe(64);

    const approvedAgain = await api(`/compute/quota-requests/${requestId}/review`, {
      method: 'POST',
      body: { action: 'approve' },
    });
    expect(approvedAgain.status).toBe(409);

    const rejectRequest = await api('/compute/quota-requests', {
      method: 'POST',
      body: {
        assetId: 'cmp-asset-03',
        quotaCode: 'memory_gb',
        requestedValue: 256,
        unit: 'GB',
      },
    });
    const rejected = await api(
      `/compute/quota-requests/${rejectRequest.body.data.id}/review`,
      { method: 'POST', body: { action: 'reject', comment: '预算不足' } },
    );
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe('rejected');

    const noQuota = await api('/compute/quotas?assetId=cmp-asset-03');
    expect(noQuota.body.data.total).toBe(0);
  }, 30000);

  it('P0-4 告警驱动 3D 状态：critical 命中与清除恢复', async () => {
    const datacenter = 'DC-TWIN-A';
    const assetId = 'twin-asset-01';
    const now = formatNow();
    await query(
      `INSERT INTO ops_asset_ref
         (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code,
          status, sync_time, create_time, update_time)
       VALUES (?, ?, '孪生设备', 'device', 'device', ?, 'in_service', ?, ?, ?)`,
      [assetId, assetId, datacenter, now, now, now],
    );
    const inserted = await query(
      `INSERT INTO ops_alert
         (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
          rule_id, metric_code, level, status, auto_clear, first_time, last_time, create_time,
          update_time, deleted)
       VALUES ('TWIN-AL-01', ?, ?, '孪生设备', 'device', '', 'device', ?, 'twin_metric',
               'critical', 0, 1, ?, ?, ?, ?, 0)`,
      [
        createHash('sha256').update(assetId).digest('hex'),
        assetId,
        state.ids.rule,
        now,
        now,
        now,
        now,
      ],
    );

    try {
      const hot = await api(`/twin/status?datacenterId=${datacenter}`);
      expect(hot.status).toBe(200);
      const hotItem = hot.body.data.list.find((item) => item.assetId === assetId);
      expect(hotItem.status).toBe('critical');
      expect(hotItem.alertCount).toBe(1);
      expect(hot.body.data.summary.critical).toBe(1);

      await query('UPDATE ops_alert SET status = 2, clear_time = ? WHERE id = ?', [
        now,
        inserted.insertId,
      ]);
      // domain 维度生成新的缓存 key，避免命中 15s 缓存
      const cleared = await api(`/twin/status?datacenterId=${datacenter}&domain=device`);
      const clearedItem = cleared.body.data.list.find((item) => item.assetId === assetId);
      expect(clearedItem.status).toBe('normal');
      expect(clearedItem.alertCount).toBe(0);
    } finally {
      await query('DELETE FROM ops_alert WHERE asset_id = ?', [assetId]).catch(() => {});
      await query('DELETE FROM ops_asset_ref WHERE asset_id = ?', [assetId]).catch(() => {});
    }
  }, 30000);

  it('P2-2 告警风暴：1000 条同机柜告警收敛为 1 条根告警', async () => {
    const total = 1000;
    const cabinet = 'IT-STORM-R01';
    const now = formatNow();
    const assetRows = [];
    const alertRows = [];
    for (let i = 0; i < total; i += 1) {
      const assetId = `storm-asset-${String(i).padStart(4, '0')}`;
      assetRows.push([assetId, `SA-${i}`, `风暴资产${i}`, 'device', cabinet, now, now, now]);
      alertRows.push([
        `STORM${String(i).padStart(6, '0')}`,
        createHash('sha256').update(`storm-${i}`).digest('hex'),
        assetId,
        `风暴资产${i}`,
        'device',
        '',
        'device',
        state.ids.rule,
        'storm_metric',
        'warning',
        0,
        1,
        now,
        now,
        now,
        now,
      ]);
    }

    const insertChunks = async (table, columns, rows, size = 200) => {
      for (let offset = 0; offset < rows.length; offset += size) {
        const part = rows.slice(offset, offset + size);
        const holders = part.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
        await query(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${holders}`,
          part.flat(),
        );
      }
    };

    try {
      await insertChunks(
        'ops_asset_ref',
        [
          'asset_id',
          'asset_code',
          'asset_name',
          'domain_code',
          'cabinet_code',
          'sync_time',
          'create_time',
          'update_time',
        ],
        assetRows,
      );
      await insertChunks(
        'ops_alert',
        [
          'alert_no',
          'fingerprint',
          'asset_id',
          'asset_name',
          'object_type',
          'object_key',
          'domain_code',
          'rule_id',
          'metric_code',
          'level',
          'status',
          'auto_clear',
          'first_time',
          'last_time',
          'create_time',
          'update_time',
        ],
        alertRows,
      );

      const result = await aggregateAlerts({ now: new Date(), windowSec: 600, limit: 5000 });
      expect(result.scanned).toBe(total);
      expect(result.suppressed).toBe(total - 1);

      const groups = await query(
        'SELECT * FROM ops_alert_group WHERE group_key = ? AND status = 0',
        [cabinet],
      );
      expect(groups).toHaveLength(1);
      expect(Number(groups[0].member_count)).toBe(total);

      const rootId = Number(groups[0].root_alert_id);
      const roots = await query(
        `SELECT COUNT(*) AS c FROM ops_alert
          WHERE asset_id LIKE 'storm-asset-%' AND parent_alert_id IS NULL AND status IN (0, 1)`,
      );
      expect(Number(roots[0].c)).toBe(1);

      const children = await query(
        'SELECT COUNT(*) AS c FROM ops_alert WHERE parent_alert_id = ?',
        [rootId],
      );
      expect(Number(children[0].c)).toBe(total - 1);

      const suppressed = await query(
        `SELECT COUNT(*) AS c FROM ops_alert_event
          WHERE event_type = 'suppress'
            AND alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'storm-asset-%')`,
      );
      expect(Number(suppressed[0].c)).toBe(total - 1);
    } finally {
      await query(
        `DELETE FROM ops_alert_event
          WHERE alert_id IN (SELECT id FROM ops_alert WHERE asset_id LIKE 'storm-asset-%')`,
      ).catch(() => {});
      await query("DELETE FROM ops_alert WHERE asset_id LIKE 'storm-asset-%'").catch(() => {});
      await query('DELETE FROM ops_alert_group WHERE group_key = ?', [cabinet]).catch(() => {});
      await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'storm-asset-%'").catch(() => {});
    }
  }, 180000);

  it('P2-4 自监控：慢查询越线生成告警，恢复后自动清除', async () => {
    const now = formatNow();
    const rows = [];
    for (let i = 0; i < 12; i += 1) rows.push([`SELFTEST-${i}`, 1200, now]);
    const holders = rows.map(() => '(?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_db_slow_query (sql_text, cost_ms, create_time) VALUES ${holders}`,
      rows.flat(),
    );

    try {
      const run = await api('/self-monitor/run', { method: 'POST' });
      expect(run.status).toBe(200);
      const codes = run.body.data.breaches.map((item) => item.metricCode);
      expect(codes).toContain('slow_query');
      expect(run.body.data.metrics.slowQueryCount).toBeGreaterThanOrEqual(12);

      const active = await api('/self-monitor/alerts?status=active');
      expect(active.status).toBe(200);
      expect(active.body.data.list.some((item) => item.metricCode === 'slow_query')).toBe(true);

      await query("DELETE FROM ops_db_slow_query WHERE sql_text LIKE 'SELFTEST-%'");
      await api('/self-monitor/run', { method: 'POST' });

      const cleared = await query(
        "SELECT status, clear_time FROM ops_self_monitor_alert WHERE metric_code = 'slow_query' ORDER BY id DESC LIMIT 1",
      );
      expect(cleared).toHaveLength(1);
      expect(Number(cleared[0].status)).toBe(1);
      expect(cleared[0].clear_time).toBeTruthy();

      const overview = await api('/self-monitor');
      expect(overview.status).toBe(200);
      expect(overview.body.data.metrics).toHaveProperty('schedulerDelaySec');
      expect(overview.body.data.metrics).toHaveProperty('collectFailureRate');
      expect(overview.body.data.metrics).toHaveProperty('executeFailureRate');
    } finally {
      await query("DELETE FROM ops_db_slow_query WHERE sql_text LIKE 'SELFTEST-%'").catch(() => {});
      await query("DELETE FROM ops_self_monitor_alert WHERE metric_code = 'slow_query'").catch(
        () => {},
      );
    }
  }, 60000);
});
