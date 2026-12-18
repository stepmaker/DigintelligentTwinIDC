/**
 * HTTP 采集适配器与 MetricStore 纯函数单测（无数据库、无外网）
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const http = require('../ops/engines/adapters/http.js');
const store = require('../ops/engines/metric-store.js');

const TEMPLATES = [
  { metric_code: 'cpu_usage', data_type: 'number' },
  { metric_code: 'temperature', data_type: 'number' },
  { metric_code: 'hostname', data_type: 'string' },
];

const SOURCE = { id: 1, asset_id: 'device-01', host: '10.0.0.8', port: 9101, config_json: null };

describe('HTTP 适配器安全约束', () => {
  it('禁止云元数据地址', async () => {
    await expect(
      http.assertSafeTarget('http://169.254.169.254/latest/meta-data', {}),
    ).rejects.toThrow(/链路本地|元数据/);
  });

  it('拒绝公网地址', async () => {
    await expect(http.assertSafeTarget('http://8.8.8.8/metrics', {})).rejects.toThrow(
      /私网范围/,
    );
  });

  it('允许私网地址', async () => {
    const result = await http.assertSafeTarget('http://10.1.2.3:9100/metrics', {});
    expect(result.host).toBe('10.1.2.3');
  });

  it('回环地址默认禁止，显式 allowLoopback 放行', async () => {
    await expect(http.assertSafeTarget('http://127.0.0.1:9101/metrics', {})).rejects.toThrow(
      /回环地址/,
    );
    const result = await http.assertSafeTarget('http://127.0.0.1:9101/metrics', {
      allowLoopback: true,
    });
    expect(result.addresses).toContain('127.0.0.1');
  });

  it('非 http/https 协议拒绝，重定向由 fetch 层拦截', async () => {
    await expect(http.assertSafeTarget('ftp://10.0.0.1/a', {})).rejects.toThrow(/http\/https/);
  });

  it('域名解析到公网 IP 时拒绝', async () => {
    const lookup = async () => [{ address: '203.0.113.9', family: 4 }];
    await expect(
      http.assertSafeTarget('http://example.internal/metrics', {}, lookup),
    ).rejects.toThrow(/私网范围/);
  });
});

describe('HTTP 适配器地址与映射', () => {
  it('拼装 URL：host 带或不带 scheme、端口去重', () => {
    expect(http.buildUrl({ host: '10.0.0.8', port: 9101 }, { path: '/metrics' })).toBe(
      'http://10.0.0.8:9101/metrics',
    );
    expect(http.buildUrl({ host: 'http://10.0.0.8:9101', port: 9101 }, {})).toBe(
      'http://10.0.0.8:9101/metrics',
    );
    expect(http.buildUrl({ host: '10.0.0.8' }, { url: 'http://10.0.0.9/x' })).toBe(
      'http://10.0.0.9/x',
    );
  });

  it('映射支持“指标→路径”和“字段→指标”两种写法', () => {
    expect(http.resolveMetricPath({ cpu_usage: 'cpu' }, 'cpu_usage')).toBe('cpu');
    expect(http.resolveMetricPath({ cpu: 'cpu_usage' }, 'cpu_usage')).toBe('cpu');
    expect(http.resolveMetricPath({}, 'temperature')).toBe('temperature');
  });

  it('提取点位：对象、数组、data 数组', () => {
    const config = { mapping: { cpu_usage: 'cpu', temperature: 'env.temp' } };
    const now = new Date('2026-11-25T10:00:00');

    const single = http.extractPoints(
      SOURCE,
      {},
      TEMPLATES,
      { cpu: 12.5, env: { temp: 24 }, hostname: 'node-a' },
      config,
      now,
    );
    expect(single.map((p) => [p.metricCode, p.valueNum, p.valueText, p.quality])).toEqual([
      ['cpu_usage', 12.5, null, 1],
      ['temperature', 24, null, 1],
      ['hostname', null, 'node-a', 1],
    ]);

    const multiple = http.extractPoints(
      SOURCE,
      {},
      TEMPLATES,
      [{ assetId: 'a1', cpu: 1 }, { asset_id: 'a2', cpu: 2 }],
      config,
      now,
    );
    expect(multiple.map((p) => p.assetId)).toEqual(['a1', 'a2']);

    const wrapped = http.extractPoints(SOURCE, {}, TEMPLATES, { data: [{ cpu: 3 }] }, config, now);
    expect(wrapped).toHaveLength(1);
  });

  it('数值字段非法时 quality=0，缺失字段跳过', () => {
    const points = http.extractPoints(
      SOURCE,
      {},
      TEMPLATES,
      { cpu_usage: 'N/A', temperature: 30 },
      { mapping: {} },
      new Date(),
    );
    const cpu = points.find((p) => p.metricCode === 'cpu_usage');
    expect(cpu.quality).toBe(0);
    expect(points.find((p) => p.metricCode === 'hostname')).toBeUndefined();
  });
});

describe('MetricStore 纯函数', () => {
  it('step 解析支持秒与 5m/1h/1d', () => {
    expect(store.parseStep(undefined)).toBe(300);
    expect(store.parseStep('300')).toBe(300);
    expect(store.parseStep('5m')).toBe(300);
    expect(store.parseStep('1h')).toBe(3600);
    expect(store.parseStep('1d')).toBe(86400);
    expect(store.parseStep('bad')).toBe(300);
  });

  it('点位去重、字段归一与空值质量标记', () => {
    const rows = store.normalizePoints([
      { assetId: 'a', metricCode: 'cpu', collectTime: '2026-11-25 10:00:00', valueNum: 1 },
      { assetId: 'a', metricCode: 'cpu', collectTime: '2026-11-25 10:00:00', valueNum: 2 },
      { assetId: '', metricCode: 'cpu', valueNum: 3 },
      { assetId: 'a', metricCode: 'note', valueText: 'x' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].valueNum).toBe(2);
    expect(rows[1].quality).toBe(1);
  });

  it('300s 行合并为 1h 桶并加权平均', () => {
    const merged = store.mergeRollupRows(
      [
        {
          bucket_time: '2026-11-25 10:00:00',
          min_value: 1,
          max_value: 3,
          avg_value: 2,
          last_value: 3,
          sample_count: 10,
        },
        {
          bucket_time: '2026-11-25 10:05:00',
          min_value: 2,
          max_value: 6,
          avg_value: 4,
          last_value: 6,
          sample_count: 10,
        },
      ],
      3600,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].min_value).toBe(1);
    expect(merged[0].max_value).toBe(6);
    expect(merged[0].avg_value).toBe(3);
    expect(merged[0].sample_count).toBe(20);
  });
});
