/**
 * 指标存储门面（P2-1）
 *
 * 验证 OPS_METRIC_STORE 能真正切换读写实现，而不只是健康检查展示。
 * 未部署 VictoriaMetrics 时不做真实写入，仅校验选择与降级契约。
 */
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const store = require('../ops/engines/store.js');
const mysqlStore = require('../ops/engines/metric-store.js');
const vmStore = require('../ops/engines/vm-metric-store.js');

const ORIGINAL = process.env.OPS_METRIC_STORE;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.OPS_METRIC_STORE;
  else process.env.OPS_METRIC_STORE = ORIGINAL;
});

describe('指标存储选择', () => {
  it('默认使用 MySQL 实现', () => {
    delete process.env.OPS_METRIC_STORE;
    expect(store.resolveStoreName()).toBe('mysql');
    expect(store.getStore()).toBe(mysqlStore);
  });

  it('OPS_METRIC_STORE=vm 时切换到 VictoriaMetrics 实现', () => {
    process.env.OPS_METRIC_STORE = 'vm';
    expect(store.resolveStoreName()).toBe('vm');
    expect(store.getStore()).toBe(vmStore);
  });

  it('未知取值回退 MySQL，避免配置拼写导致写入丢失', () => {
    process.env.OPS_METRIC_STORE = 'victoria';
    expect(store.resolveStoreName()).toBe('mysql');
    expect(store.getStore()).toBe(mysqlStore);
  });

  it('门面透传的函数签名与底层一致', () => {
    expect(typeof store.writeBatch).toBe('function');
    expect(typeof store.queryMetrics).toBe('function');
    expect(typeof store.latestValues).toBe('function');
    expect(typeof store.aggregateRollup).toBe('function');
  });
});
