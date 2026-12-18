/**
 * P2 网络链路与治理联动验收（步骤 2.1 / 2.3）
 *
 * 覆盖：
 *   - computeLinkKey 顺序无关、确定性、SHA-256 格式；
 *   - 治理元数据上报在无 GOV_BASE_URL 时的降级落库；
 *   - 空血缘数据时不触发上报；
 *   - VictoriaMetrics 配置读取（步骤 2.4 接线）。
 */
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { computeLinkKey } = require('../ops/modules/network.js');
const {
  buildLineageItems,
  callGovernanceRegister,
  registerOpsMetadata,
} = require('../ops/linkage/dg.js');
const { getVmConfig } = require('../ops/engines/vm-metric-store.js');

describe('网络链路唯一键', () => {
  it('SHA-256 十六进制 64 位', () => {
    expect(computeLinkKey('sw1', '1', 'sw2', '2')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('A/B 端互换后链路键不变', () => {
    expect(computeLinkKey('sw1', '1', 'sw2', '2')).toBe(
      computeLinkKey('sw2', '2', 'sw1', '1'),
    );
  });

  it('端口不同则链路键不同', () => {
    expect(computeLinkKey('sw1', '1', 'sw2', '2')).not.toBe(
      computeLinkKey('sw1', '1', 'sw2', '3'),
    );
  });

  it('端口缺省时按空串参与排序', () => {
    expect(computeLinkKey('sw1', '', 'sw2', '')).toBe(
      computeLinkKey('sw2', null, 'sw1', undefined),
    );
  });
});

describe('治理元数据血缘构建', () => {
  const rowsBySql = (sql) => {
    if (sql.includes('FROM ops_collect_task')) {
      return [
        {
          id: 1,
          task_code: 'task_cpu',
          task_name: 'CPU 采集',
          metric_codes: '["cpu_usage"]',
          adapter: 'snmp',
          interval_min: 1,
        },
      ];
    }
    if (sql.includes('FROM ops_metric_template')) {
      return [
        {
          metric_code: 'cpu_usage',
          metric_name: 'CPU 使用率',
          domain_code: 'device',
          data_type: 'number',
          unit: '%',
          oid: '1.3.6.1',
          point_addr: null,
        },
      ];
    }
    if (sql.includes('FROM ops_alert_rule')) {
      return [
        {
          rule_code: 'rule_cpu_high',
          rule_name: 'CPU 过高',
          metric_code: 'cpu_usage',
          domain_code: 'device',
          operator: 'gt',
          threshold: '85',
          level: 'major',
          status: 1,
        },
      ];
    }
    return [];
  };

  const makePool = () => ({
    query: async (sql) => [rowsBySql(sql), []],
  });

  let originalGovUrl;

  beforeEach(() => {
    originalGovUrl = process.env.GOV_BASE_URL;
    delete process.env.GOV_BASE_URL;
  });

  afterEach(() => {
    if (originalGovUrl === undefined) delete process.env.GOV_BASE_URL;
    else process.env.GOV_BASE_URL = originalGovUrl;
  });

  it('产出 指标 / 采集 / 告警规则 三类血缘项', async () => {
    const items = await buildLineageItems(makePool());
    const types = items.map((item) => item.type);
    expect(types).toContain('metric_def');
    expect(types.filter((type) => type === 'lineage')).toHaveLength(2);
    expect(items.find((item) => item.type === 'lineage')?.sourceDomain).toBe('ops');
  });

  it('未配置治理地址时返回 no-gov-base-url', async () => {
    const result = await callGovernanceRegister([{ type: 'lineage', code: 'x' }]);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('no-gov-base-url');
  });

  it('上报失败时降级写入 ops_collect_log 并保留条目数', async () => {
    const written = [];
    const pool = {
      query: async (sql, params) => {
        if (sql.includes('INSERT INTO ops_collect_log')) {
          written.push(params);
          return [{ affectedRows: 1 }, []];
        }
        return [rowsBySql(sql), []];
      },
    };

    const result = await registerOpsMetadata(pool, {});

    expect(result.ok).toBe(false);
    expect(result.registered).toBe(3);
    expect(result.result.reason).toBe('no-gov-base-url');
    expect(written).toHaveLength(1);
    expect(written[0][0]).toContain('no-gov-base-url');
    expect(JSON.parse(written[0][1]).itemCount).toBe(3);
  });

  it('血缘为空时直接返回注册成功且不写库', async () => {
    let insertCount = 0;
    const pool = {
      query: async (sql) => {
        if (sql.includes('INSERT INTO ops_collect_log')) insertCount += 1;
        return [[], []];
      },
    };

    const result = await registerOpsMetadata(pool, {});

    expect(result).toEqual({ ok: true, registered: 0 });
    expect(insertCount).toBe(0);
  });
});

describe('VictoriaMetrics 配置读取', () => {
  const saved = {
    url: process.env.OPS_VM_URL,
    timeout: process.env.OPS_VM_TIMEOUT_MS,
    maxPoints: process.env.OPS_VM_MAX_POINTS,
  };

  afterEach(() => {
    for (const [key, value] of [
      ['OPS_VM_URL', saved.url],
      ['OPS_VM_TIMEOUT_MS', saved.timeout],
      ['OPS_VM_MAX_POINTS', saved.maxPoints],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('未配置时使用容器内默认地址与超时', () => {
    delete process.env.OPS_VM_URL;
    delete process.env.OPS_VM_TIMEOUT_MS;
    delete process.env.OPS_VM_MAX_POINTS;

    const config = getVmConfig();
    expect(config.url).toBe('http://victoriametrics:8428');
    expect(config.timeoutMs).toBe(10000);
    expect(config.maxPoints).toBe(5000);
  });

  it('环境变量可覆盖地址与超时', () => {
    process.env.OPS_VM_URL = 'http://vm.test:8428';
    process.env.OPS_VM_TIMEOUT_MS = '3000';
    process.env.OPS_VM_MAX_POINTS = '1000';

    const config = getVmConfig();
    expect(config.url).toBe('http://vm.test:8428');
    expect(config.timeoutMs).toBe(3000);
    expect(config.maxPoints).toBe(1000);
  });
});
