/** T0 技术治理：配置、状态机、机检空态与审计口径单元测试（不依赖 MySQL）。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { getTechConfig, describeTechConfig } = require('../tech/config.js');
const {
  LIFECYCLE_TRANSITIONS,
  VULN_TRANSITIONS,
  CHECK_RESULTS,
  assertLifecycleTransition,
  assertVulnTransition,
  assertChangeExecuteTransition,
  assertEnum,
  ASSET_CATEGORIES,
} = require('../tech/engines/state-machine.js');
const {
  CONSISTENCY_META,
  runConsistencyCheck,
  summarize,
} = require('../tech/engines/consistency.js');
const { buildAuditWhere } = require('../tech/modules/audit.js');
const { formatNow } = require('../ops/common/utils.js');

describe('T0 技术治理配置', () => {
  it('缺省值符合方案 2.5', () => {
    const config = getTechConfig({});
    expect(config.enabled).toBe(true);
    expect(config.scan.maxBytes).toBe(65536);
    expect(config.scan.validDays).toBe(90);
    expect(config.export.maxRows).toBe(20000);
    expect(config.overview.cacheSec).toBe(15);
    expect(config.dependency.nodeType).toBe('component');
    expect(config.dependency.jobType).toBe('tech-dependency');
  });

  it('数据库配置复用运维库口径', () => {
    const config = getTechConfig({
      OPS_DB_HOST: 'db-host',
      OPS_DB_NAME: 'itop_ops',
      OPS_DB_USER: 'itop',
    });
    expect(config.db.host).toBe('db-host');
    expect(config.db.database).toBe('itop_ops');
  });

  it('环境变量可覆盖默认值，TECH_ENABLED=false 关闭模块', () => {
    const config = getTechConfig({
      TECH_ENABLED: 'false',
      TECH_SCAN_VALID_DAYS: '30',
      TECH_EXPORT_MAX_ROWS: '500',
      TECH_OVERVIEW_CACHE_SEC: '5',
    });
    expect(config.enabled).toBe(false);
    expect(config.scan.validDays).toBe(30);
    expect(config.export.maxRows).toBe(500);
    expect(config.overview.cacheSec).toBe(5);
  });

  it('脱敏输出不包含明文口令', () => {
    const described = describeTechConfig(
      getTechConfig({ OPS_DB_PASSWORD: 'secret' }),
    );
    expect(described.db.password).toBe('***');
  });
});

describe('T0 状态机口径', () => {
  it('资产生命周期仅允许白名单边', () => {
    expect(LIFECYCLE_TRANSITIONS.retired).toEqual([]);
    expect(assertLifecycleTransition('draft', 'approved')).toBe('approved');
    expect(assertLifecycleTransition('in_use', 'deprecated')).toBe('deprecated');
    expect(() => assertLifecycleTransition('draft', 'in_use')).toThrow(/不允许/);
    expect(() => assertLifecycleTransition('retired', 'draft')).toThrow(/不允许/);
  });

  it('漏洞处置支持 accepted 但必须闭环到 closed', () => {
    expect(VULN_TRANSITIONS.open).toContain('accepted');
    expect(assertVulnTransition('open', 'mitigating')).toBe('mitigating');
    expect(assertVulnTransition('accepted', 'closed')).toBe('closed');
    expect(() => assertVulnTransition('closed', 'open')).toThrow(/不允许/);
  });

  it('变更执行不可跳过 pending', () => {
    expect(assertChangeExecuteTransition('pending', 'success')).toBe('success');
    expect(() => assertChangeExecuteTransition('rolled_back', 'success')).toThrow(
      /不允许/,
    );
  });

  it('枚举校验与预检结论固定三值', () => {
    expect(CHECK_RESULTS).toEqual(['pass', 'blocked', 'insufficient']);
    expect(ASSET_CATEGORIES).toContain('delivery');
    expect(() => assertEnum('unknown', ASSET_CATEGORIES, 'category')).toThrow(
      /category/,
    );
  });
});

describe('T0/T1 一致性机检', () => {
  it('已实现项 T1/T4/T5/T6/T8/T11/T12 走真实查询，其余 not_ready，不出现伪造 pass', async () => {
    // 精确匹配表名而非泛化关键字，避免 dependency/lineage 查询误命中
    const seq = async (sql) => {
      if (/FROM\s+tech_gate_rule\b/i.test(sql)) return [{ total: 9 }];
      if (/FROM\s+tech_license_rule\b/i.test(sql)) return [{ total: 3 }];
      return [{ total: 0 }];
    };
    const result = await runConsistencyCheck({ queryFn: seq });
    expect(result.items).toHaveLength(12);
    expect(result.items.map((item) => item.code)).toEqual([
      'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
    ]);
    const statusOf = Object.fromEntries(
      result.items.map((item) => [item.code, item.status]),
    );
    // T4 起 T1–T12 全量落地：空库查询均返回 0 → 全部 pass
    for (const code of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12']) {
      expect(statusOf[code]).toBe('pass');
    }
    expect(result.summary).toMatchObject({
      total: 12, pass: 12, fail: 0, notReady: 0, ok: true,
    });
  });

  it('每个检查项都标注计划阶段与修复建议', () => {
    for (const meta of CONSISTENCY_META) {
      expect(meta.phase).toMatch(/^T[1-4]$/);
      expect(meta.suggestion.length).toBeGreaterThan(0);
    }
  });

  it('汇总统计区分通过/失败/未实现', () => {
    expect(
      summarize([{ status: 'pass' }, { status: 'fail' }, { status: 'not_ready' }]),
    ).toMatchObject({ total: 3, pass: 1, fail: 1, notReady: 1, ok: false });
    expect(summarize([{ status: 'pass' }]).ok).toBe(true);
    expect(summarize([]).ok).toBe(false);
  });
});

describe('T0 审计检索口径', () => {
  it('默认只检索 tech 前缀资源', () => {
    const { whereSql, params } = buildAuditWhere({});
    expect(whereSql).toContain("resource LIKE 'tech%'");
    expect(params).toEqual([]);
  });

  it('非法 result / 时间格式直接拒绝', () => {
    expect(() => buildAuditWhere({ result: 'ok' })).toThrow(/result/);
    expect(() => buildAuditWhere({ startTime: '2026/12/10' })).toThrow(/startTime/);
    expect(() => buildAuditWhere({ endTime: '2026-12-10T10:00:00' })).toThrow(/endTime/);
  });

  it('日期结束时间按次日零点开区间', () => {
    const { whereSql, params } = buildAuditWhere({
      startTime: '2026-12-01',
      endTime: '2026-12-10',
    });
    expect(whereSql).toContain('create_time >= ?');
    expect(whereSql).toContain('create_time < ?');
    expect(params).toEqual(['2026-12-01 00:00:00', '2026-12-11 00:00:00']);
  });
});

describe('T0 时间格式', () => {
  it('统一 YYYY-MM-DD HH:mm:ss（Asia/Shanghai 本地时区）', () => {
    const text = formatNow(new Date(2026, 11, 10, 9, 5, 3));
    expect(text).toBe('2026-12-10 09:05:03');
  });
});
