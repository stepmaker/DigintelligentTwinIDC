/**
 * P0-1 运维性能压测脚本
 *
 * 用法（在 3d-datacenter 下执行）：
 *   node scripts/bench-ops.mjs
 *   node scripts/bench-ops.mjs --assets=1000 --metrics=20 --iterations=30
 *   node scripts/bench-ops.mjs --ops-db=itop_ops_bench_test --no-fail
 *
 * 做什么：
 *   1. 在独立 *_test 库中建表（运维迁移）并灌入 N 台资产 × M 个指标；
 *   2. 启动真实 Express 应用（跳过 mock），压测资产/最新值/趋势/3D 状态/拓扑接口；
 *   3. 单批写入 2 万点位，验证 G-04「2 万点/批 ≤ 5 分钟」；
 *   4. 输出 P50/P95/P99、错误率与达标判定到 report/perf-<ts>.{json,md}。
 *
 * 安全：库名必须以 _test 结尾，且默认只使用 itop_ops_bench_test。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const result = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const body = item.slice(2);
    const index = body.indexOf('=');
    if (index >= 0) result[body.slice(0, index)] = body.slice(index + 1);
    else result[body] = true;
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
const OPS_DB = String(args['ops-db'] || process.env.OPS_DB_NAME || 'itop_ops_bench_test');
if (!OPS_DB.endsWith('_test')) {
  console.error(`拒绝执行：压测库名必须以 _test 结尾（当前 ${OPS_DB}）`);
  process.exit(2);
}

const ASSETS = Math.max(10, Number(args.assets) || 1000);
const METRICS = Math.max(1, Number(args.metrics) || 20);
const TREND_ASSETS = Math.min(ASSETS, Math.max(1, Number(args['trend-assets']) || 100));
const TREND_POINTS = Math.max(2, Number(args['trend-points']) || 24);
const ITERATIONS = Math.max(1, Number(args.iterations) || 20);
const NO_FAIL = Boolean(args['no-fail']);

const RESULT_DIR = path.join(ROOT, 'testdata', 'acceptance-10', 'report');
const TIMESTAMP = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const DATACENTER = 'DC-BENCH';
const METRIC_PREFIX = 'bench_metric_';

Object.assign(process.env, {
  NODE_ENV: 'test',
  OPS_DB_HOST: process.env.OPS_DB_HOST || '127.0.0.1',
  OPS_DB_PORT: process.env.OPS_DB_PORT || '13306',
  OPS_DB_USER: process.env.OPS_DB_USER || 'itop',
  OPS_DB_PASSWORD: process.env.OPS_DB_PASSWORD || 'itop_pass',
  OPS_DB_NAME: OPS_DB,
  // 权限校验会读取治理库；未显式配置时复用运维库连接，避免回退到容器内主机名
  DG_DB_HOST: process.env.DG_DB_HOST || process.env.OPS_DB_HOST || '127.0.0.1',
  DG_DB_PORT: process.env.DG_DB_PORT || process.env.OPS_DB_PORT || '13306',
  DG_DB_USER: process.env.DG_DB_USER || process.env.OPS_DB_USER || 'itop',
  DG_DB_PASSWORD: process.env.DG_DB_PASSWORD || process.env.OPS_DB_PASSWORD || 'itop_pass',
  DG_DB_NAME: process.env.DG_DB_NAME || 'itop_dg_test',
  OPS_ENABLE_SCHEDULER: 'false',
  OPS_EVENT_DETECTOR_ENABLED: 'false',
  OPS_SNAPSHOT_MODE: 'history',
  OPS_SECRET_KEY: process.env.OPS_SECRET_KEY || '',
});

const { runOpsMigrations } = require('../server/ops/migrate.js');
const { query, closeOpsPool } = require('../server/ops/db.js');
const { closePool: closeGovernancePool } = require('../server/governance/db.js');
const { createApp } = require('../server/create-app.js');
const metricStore = require('../server/ops/engines/store.js');

const assetId = (index) => `bench-asset-${String(index).padStart(4, '0')}`;

function chunk(rows, size) {
  const list = [];
  for (let index = 0; index < rows.length; index += size) {
    list.push(rows.slice(index, index + size));
  }
  return list;
}

function formatTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function cleanup() {
  await query("DELETE FROM ops_metric_snapshot WHERE asset_id LIKE 'bench-asset-%'").catch(() => {});
  await query("DELETE FROM ops_metric_latest WHERE asset_id LIKE 'bench-asset-%'").catch(() => {});
  await query("DELETE FROM ops_metric_rollup WHERE asset_id LIKE 'bench-asset-%'").catch(() => {});
  await query("DELETE FROM ops_asset_ref WHERE asset_id LIKE 'bench-asset-%'").catch(() => {});
  await query("DELETE FROM ops_network_link WHERE a_asset_id LIKE 'bench-asset-%' OR b_asset_id LIKE 'bench-asset-%'").catch(() => {});
  await query("DELETE FROM ops_alert WHERE asset_id LIKE 'bench-asset-%'").catch(() => {});
}

async function seed() {
  const now = formatTime(new Date());
  const assets = [];
  for (let index = 0; index < ASSETS; index += 1) {
    const id = assetId(index);
    assets.push([
      id,
      id,
      `压测设备${index}`,
      'device',
      'Server',
      'device',
      DATACENTER,
      `R-${String(index % 100).padStart(2, '0')}`,
      'in_service',
      now,
      now,
      now,
    ]);
  }
  for (const part of chunk(assets, 500)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_asset_ref
         (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
          datacenter_code, cabinet_code, status, sync_time, create_time, update_time)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE asset_name = VALUES(asset_name), deleted = 0`,
      part.flat(),
    );
  }

  const latest = [];
  for (let index = 0; index < ASSETS; index += 1) {
    for (let m = 0; m < METRICS; m += 1) {
      latest.push([
        assetId(index),
        `${METRIC_PREFIX}${m}`,
        now,
        (index * 7 + m * 3) % 100,
        null,
        1,
        null,
        null,
        now,
      ]);
    }
  }
  for (const part of chunk(latest, 500)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_metric_latest
         (asset_id, metric_code, collect_time, value_num, value_text, quality, source_id, task_id, update_time)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE value_num = VALUES(value_num), update_time = VALUES(update_time)`,
      part.flat(),
    );
  }

  // 趋势查询数据：只给 TREND_ASSETS 台设备生成历史快照，控制灌数时间
  const snapshots = [];
  const nowMs = Date.now();
  for (let index = 0; index < TREND_ASSETS; index += 1) {
    for (let m = 0; m < METRICS; m += 1) {
      for (let p = 0; p < TREND_POINTS; p += 1) {
        const at = new Date(nowMs - p * 5 * 60 * 1000);
        snapshots.push([
          assetId(index),
          `${METRIC_PREFIX}${m}`,
          formatTime(at),
          40 + ((index + m + p) % 50),
          null,
          1,
          null,
          null,
          now,
        ]);
      }
    }
  }
  for (const part of chunk(snapshots, 500)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_metric_snapshot
         (asset_id, metric_code, collect_time, value_num, value_text, quality, source_id, task_id, create_time)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE value_num = VALUES(value_num)`,
      part.flat(),
    );
  }

  // 趋势查询走 5 分钟聚合表（生产口径），与快照同档位
  const rollups = [];
  for (let index = 0; index < TREND_ASSETS; index += 1) {
    for (let m = 0; m < METRICS; m += 1) {
      for (let p = 0; p < TREND_POINTS; p += 1) {
        const bucket = new Date(
          Math.floor(nowMs / 300000) * 300000 - p * 5 * 60 * 1000,
        );
        const value = 40 + ((index + m + p) % 50);
        rollups.push([
          assetId(index),
          `${METRIC_PREFIX}${m}`,
          formatTime(bucket),
          300,
          value - 2,
          value + 2,
          value,
          value,
          3,
          now,
        ]);
      }
    }
  }
  for (const part of chunk(rollups, 500)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_metric_rollup
         (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value, avg_value,
          \`last_value\`, sample_count, create_time)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE avg_value = VALUES(avg_value)`,
      part.flat(),
    );
  }

  // 3D 状态与拓扑：少量活跃告警 + 链路，避免空表失真
  const alerts = [];
  for (let index = 0; index < 50; index += 1) {
    alerts.push([
      `BENCH-AL-${index}`,
      `bench-fp-${index}`.padEnd(64, '0'),
      assetId(index),
      `压测设备${index}`,
      'device',
      '',
      'device',
      1,
      `${METRIC_PREFIX}0`,
      index % 5 === 0 ? 'critical' : 'warning',
      0,
      now,
      now,
      now,
      now,
    ]);
  }
  for (const part of chunk(alerts, 50)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_alert
         (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
          rule_id, metric_code, level, status, first_time, last_time, create_time, update_time)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE last_time = VALUES(last_time)`,
      part.flat(),
    );
  }

  const links = [];
  for (let index = 0; index < 200; index += 1) {
    links.push([
      assetId(index),
      assetId(index + 1),
      `bench-link-${index}`,
      'fiber',
      'up',
      now,
      now,
      now,
    ]);
  }
  for (const part of chunk(links, 100)) {
    const holders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    await query(
      `INSERT INTO ops_network_link
         (a_asset_id, b_asset_id, link_key, link_type, status, create_time, update_time, deleted)
       VALUES ${holders}
       ON DUPLICATE KEY UPDATE status = VALUES(status)`,
      part.flat(),
    ).catch(() => {});
  }

  return {
    assets: ASSETS,
    latest: ASSETS * METRICS,
    snapshots: snapshots.length,
    rollups: rollups.length,
    alerts: alerts.length,
  };
}

function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 100) / 100;
}

async function measure(baseUrl, caseDef) {
  const durations = [];
  let errors = 0;
  for (let i = 0; i < caseDef.iterations; i += 1) {
    const started = Date.now();
    try {
      const response = await fetch(`${baseUrl}${caseDef.path}`, {
        headers: { 'x-dg-user': 'bench', 'x-dg-role': 'admin' },
      });
      await response.arrayBuffer();
      if (!response.ok) errors += 1;
    } catch {
      errors += 1;
    }
    durations.push(Date.now() - started);
  }
  const p95 = percentile(durations, 95);
  const result = {
    name: caseDef.name,
    path: caseDef.path,
    iterations: durations.length,
    p50: percentile(durations, 50),
    p95,
    p99: percentile(durations, 99),
    max: durations.length ? Math.max(...durations) : null,
    errorRate: durations.length ? Math.round((errors / durations.length) * 10000) / 10000 : 0,
    thresholdP95: caseDef.thresholdP95 ?? null,
    pass: caseDef.thresholdP95 === undefined || caseDef.thresholdP95 === null ? null : p95 !== null && p95 < caseDef.thresholdP95 && errors === 0,
  };
  return result;
}

async function main() {
  fs.mkdirSync(RESULT_DIR, { recursive: true });
  console.log(`[bench] 数据库 ${OPS_DB}，资产 ${ASSETS}，指标/资产 ${METRICS}`);
  await runOpsMigrations({ info() {}, warn() {}, error() {} });
  await cleanup();
  const seeded = await seed();
  console.log('[bench] 数据就绪:', seeded);

  const server = await listen(createApp({ skipMock: true }));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/ops/v1`;
  const results = [];
  try {
    const ids = Array.from({ length: 50 }, (_, index) => assetId(index)).join(',');
    const from = encodeURIComponent(formatTime(new Date(Date.now() - 6 * 3600 * 1000)));
    const to = encodeURIComponent(formatTime(new Date()));

    const cases = [
      {
        name: '资产分页查询（1000 台）',
        path: '/assets?page=1&pageSize=200',
        thresholdP95: 500,
      },
      { name: '最新值批量（50 台 × 20 指标）', path: `/metrics/latest?assetIds=${ids}` },
      {
        name: '趋势查询（6 小时 / 5 分钟粒度）',
        path: `/metrics/query?assetId=${assetId(0)}&metricCode=${METRIC_PREFIX}0&from=${from}&to=${to}&step=300`,
        thresholdP95: 2000,
      },
      {
        name: '3D 状态（单机房 1000 台）',
        path: `/twin/status?datacenterId=${DATACENTER}`,
        thresholdP95: 3000,
      },
      { name: '拓扑链路查询', path: `/topology/links?assetId=${assetId(0)}` },
    ];

    // 预热，避免首次连接池建立拉高 P95
    for (const item of cases) {
      await fetch(`${baseUrl}${item.path}`, {
        headers: { 'x-dg-user': 'bench', 'x-dg-role': 'admin' },
      })
        .then((response) => response.arrayBuffer())
        .catch(() => {});
    }

    // 数据命中校验：趋势查询必须返回真实点位，避免空结果被误判为“很快”
    const trendCase = cases.find((item) => item.path.includes('/metrics/query'));
    const probe = await fetch(`${baseUrl}${trendCase.path}`, {
      headers: { 'x-dg-user': 'bench', 'x-dg-role': 'admin' },
    });
    const probePayload = await probe.json();
    const pointCount = probePayload?.data?.points?.length || 0;
    console.log(`[bench] 趋势查询命中 ${pointCount} 点`);
    if (pointCount === 0) throw new Error('趋势查询返回 0 点，压测数据未命中');

    for (const item of cases) {
      const result = await measure(baseUrl, { ...item, iterations: ITERATIONS });
      results.push(result);
      console.log(
        `[bench] ${result.name}: P50=${result.p50}ms P95=${result.p95}ms P99=${result.p99}ms 错误率=${result.errorRate}`,
      );
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // G-04：2 万点/批写入
  const points = [];
  const now = formatTime(new Date());
  for (let index = 0; index < 1000; index += 1) {
    for (let m = 0; m < 20; m += 1) {
      points.push({
        assetId: assetId(index),
        metricCode: `${METRIC_PREFIX}${m}`,
        collectTime: now,
        valueNum: (index + m) % 100,
      });
    }
  }
  const writeStarted = Date.now();
  const writeResult = await metricStore.writeBatch(points, { now: new Date() });
  const writeMs = Date.now() - writeStarted;
  results.push({
    name: '批量写入 2 万点位（G-04）',
    path: '(metricStore.writeBatch)',
    iterations: 1,
    p50: writeMs,
    p95: writeMs,
    p99: writeMs,
    max: writeMs,
    errorRate: 0,
    thresholdP95: 300000,
    pass: writeMs <= 300000 && Number(writeResult.written || 0) >= points.length,
    written: Number(writeResult.written || 0),
  });
  console.log(`[bench] 写入 ${writeResult.written} 点，耗时 ${writeMs}ms`);

  const failed = results.filter((item) => item.pass === false);
  const report = {
    timestamp: new Date().toISOString(),
    env: {
      node: process.version,
      platform: process.platform,
      opsDb: OPS_DB,
      assets: ASSETS,
      metricsPerAsset: METRICS,
      trendAssets: TREND_ASSETS,
      trendPoints: TREND_POINTS,
      iterations: ITERATIONS,
      poolSize: process.env.OPS_DB_POOL_SIZE || '10',
      snapshotMode: 'history',
    },
    seeded,
    results,
    failed: failed.map((item) => item.name),
    pass: failed.length === 0,
  };

  const jsonFile = path.join(RESULT_DIR, `perf-${TIMESTAMP}.json`);
  fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const lines = [
    '# 运维性能压测报告（P0-1）',
    '',
    `- 时间：${report.timestamp}`,
    `- 库：${OPS_DB}（数据隔离，${
      report.seeded.assets
    } 资产 / ${report.seeded.latest} 最新值 / ${report.seeded.snapshots} 快照）`,
    `- 环境：Node ${process.version} / ${process.platform} / 并发 1 / 每用例 ${ITERATIONS} 次`,
    '',
    '| 用例 | P50 | P95 | P99 | 错误率 | 阈值(P95) | 判定 |',
    '|---|---|---|---|---|---|---|',
    ...results.map(
      (item) =>
        `| ${item.name} | ${item.p50}ms | ${item.p95}ms | ${item.p99}ms | ${(
          item.errorRate * 100
        ).toFixed(2)}% | ${item.thresholdP95 ? `${item.thresholdP95}ms` : '-'} | ${
          item.pass === null ? '记录' : item.pass ? '达标' : '未达标'
        } |`,
    ),
    '',
    `- 结论：${report.pass ? '全部阈值达标' : `未达标项：${report.failed.join('、')}`}`,
    '- 口径：固定本机环境与数据档位，P95 用于与 §5.1 G-01/G-04/G-05 和 OC-11 对比；不替代生产压测。',
  ];
  const mdFile = path.join(RESULT_DIR, `perf-${TIMESTAMP}.md`);
  fs.writeFileSync(mdFile, `${lines.join('\n')}\n`, 'utf8');
  console.log(`[bench] 报告：${path.relative(ROOT, jsonFile)} / ${path.relative(ROOT, mdFile)}`);

  await cleanup().catch(() => {});
  await closeOpsPool().catch(() => {});
  await closeGovernancePool().catch(() => {});

  if (!report.pass && !NO_FAIL) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error('[bench] 失败:', error);
  await closeOpsPool().catch(() => {});
  process.exitCode = 1;
});
