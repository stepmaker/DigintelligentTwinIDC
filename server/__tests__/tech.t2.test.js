/**
 * T2 准入申报：规则评估 + iTop 工单 + 自评拒绝 + 评分门禁
 * 不依赖 MySQL：规则从 fixtures 构造，许可证查询走 module 级 mock。
 */
import { createRequire } from 'node:module';
import { describe, expect, it, beforeEach, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  SUPPORTED_OPS,
  compare,
  evaluate,
  buildFixSuggestion,
} = require('../tech/engines/gate.js');
const { createTicket, configured } = require('../tech/engines/ticket.js');

const SAMPLE_RULES = [
  { id: 1, ruleCode: 'SEC-001', ruleName: 'Critical 未闭环', dimension: 'security', field: 'cve_critical_open', operator: 'lte', threshold: '0', required: true, weight: 0, enabled: true, description: null },
  { id: 2, ruleCode: 'SEC-002', ruleName: 'High 未闭环上限',  dimension: 'security', field: 'cve_high_open',     operator: 'lte', threshold: '2', required: true, weight: 0, enabled: true, description: null },
  { id: 3, ruleCode: 'LIC-001', ruleName: 'deny 许可证硬阻断', dimension: 'license', field: 'license_policy', operator: 'ne', threshold: 'deny',   required: true, weight: 0, enabled: true, description: null },
  { id: 4, ruleCode: 'LIC-002', ruleName: 'review 许可证',    dimension: 'license', field: 'license_policy', operator: 'ne', threshold: 'review', required: false, weight: 0, enabled: true, description: null },
  { id: 5, ruleCode: 'XC-001', ruleName: '信创适配覆盖',      dimension: 'xinchuang', field: 'xinchuang_flag', operator: 'eq', threshold: '1', required: false, weight: 15, enabled: true, description: null },
  { id: 6, ruleCode: 'OPS-001', ruleName: 'SBOM 摘要必需',    dimension: 'ops',       field: 'sbom_present',   operator: 'eq', threshold: '1', required: true, weight: 20, enabled: true, description: null },
  { id: 7, ruleCode: 'OPS-002', ruleName: '制品签名已验证',   dimension: 'ops',       field: 'signature_status', operator: 'eq', threshold: 'verified', required: false, weight: 15, enabled: true, description: null },
  { id: 8, ruleCode: 'CMP-001', ruleName: '90 天内 EOL 硬阻断', dimension: 'compliance', field: 'eol_days', operator: 'gte', threshold: '90', required: true, weight: 0, enabled: true, description: null },
  { id: 9, ruleCode: 'PERF-001', ruleName: '365 天内 EOL 警告', dimension: 'performance', field: 'eol_days', operator: 'gte', threshold: '365', required: false, weight: 10, enabled: true, description: null },
];

/**
 * 构造许可证查询 mock：传入 LICENSE_MAP 返回 policy，未命中返回 unknown。
 * 用于 resolveLicensePolicy 在 evaluate 内部的查询。
 */
const LICENSE_MAP = new Map([
  ['MIT', 'allow'],
  ['Apache-2.0', 'allow'],
  ['BSD-3-Clause', 'allow'],
  ['MPL-2.0', 'review'],
  ['LGPL-2.1', 'review'],
  ['GPL-2.0-only', 'deny'],
  ['AGPL-3.0-only', 'deny'],
  ['SSPL', 'deny'],
]);

function makeLicenseQuery(extra = {}) {
  const map = new Map([...LICENSE_MAP, ...Object.entries(extra).map(([k, v]) => [k, v])]);
  return async (_sql, params = []) => {
    const codes = Array.isArray(params) ? params : [];
    return codes
      .filter((c) => map.has(String(c)))
      .map((c) => ({ license_code: String(c), policy: map.get(String(c)) }));
  };
}

const emptyRule = async () => SAMPLE_RULES;
const noDenyLicenseRules = async () => SAMPLE_RULES.filter((r) => r.ruleCode !== 'LIC-001');

describe('T2 规则评估引擎', () => {
  describe('操作符矩阵', () => {
    it('SUPPORTED_OPS 覆盖 10 种', () => {
      expect([...SUPPORTED_OPS].sort()).toEqual([
        'eq', 'exists', 'gt', 'gte', 'in', 'lt', 'lte', 'missing', 'ne', 'not_in',
      ].sort());
    });
    it('eq/ne/gt/gte/lt/lte 数值比较（阈值为字符串，actual 为数字）', () => {
      expect(compare('eq', 3, '3')).toBe(true);
      expect(compare('eq', 3, '4')).toBe(false);
      expect(compare('ne', 3, '4')).toBe(true);
      expect(compare('gt', 5, '3')).toBe(true);
      expect(compare('gt', 3, '3')).toBe(false);
      expect(compare('gte', 3, '3')).toBe(true);
      expect(compare('lt', 2, '3')).toBe(true);
      expect(compare('lt', 3, '3')).toBe(false);
      expect(compare('lte', 3, '3')).toBe(true);
    });
    it('eq/ne 字符串回退（无法数值化时）', () => {
      expect(compare('eq', 'verified', 'verified')).toBe(true);
      expect(compare('eq', 'verified', 'unsigned')).toBe(false);
      expect(compare('ne', 'deny', 'allow')).toBe(true);
    });
    it('in / not_in / exists / missing', () => {
      expect(compare('in', 'a', 'a,b,c')).toBe(true);
      expect(compare('not_in', 'x', 'a,b,c')).toBe(true);
      expect(compare('exists', 'non-empty', null)).toBe(true);
      expect(compare('exists', '', null)).toBe(false);
      expect(compare('missing', null, null)).toBe(true);
      expect(compare('missing', 0, null)).toBe(true);
    });
  });

  describe('三结论矩阵', () => {
    const basePass = {
      category: 'software', providerType: 'open_source', xinchuangFlag: 0,
      sbomPresent: 1, signatureStatus: 'verified', eolDays: 900,
      licenseCodes: ['MIT', 'Apache-2.0'],
      vulnerabilitySummary: { criticalOpen: 0, highOpen: 0, totalOpen: 0 },
    };
    const baseOpt = () => ({ queryFn: makeLicenseQuery(), rules: SAMPLE_RULES });

    it('全部满足 → pass', async () => {
      // xinchuangFlag=1 让 XC-001 也 pass，9 条全部通过
      const res = await evaluate({ ...basePass, xinchuangFlag: 1 }, baseOpt());
      expect(res.result).toBe('pass');
      expect(res.summary).toMatchObject({ blocked: 0, insufficient: 0, passed: 9 });
      expect(res.license).toMatchObject({ policy: 'allow', denyCodes: [], reviewCodes: [] });
    });

    it('SBOM 字段未提供 → insufficient', async () => {
      // 不传 sbomPresent → toBool(undefined)=null → insufficient
      const { sbomPresent, ...noSbom } = basePass;
      const res = await evaluate(noSbom, baseOpt());
      expect(res.result).toBe('insufficient');
      const sbomItem = res.items.find((i) => i.ruleCode === 'OPS-001');
      expect(sbomItem?.required).toBe(true);
      expect(sbomItem?.kind).toBe('insufficient');
    });

    it('SBOM 明确为 0 → blocked', async () => {
      const res = await evaluate({ ...basePass, sbomPresent: 0 }, baseOpt());
      expect(res.result).toBe('blocked');
      const sbomItem = res.items.find((i) => i.ruleCode === 'OPS-001');
      expect(sbomItem?.kind).toBe('blocked');
    });

    it('deny 许可证（GPL-2.0-only）→ blocked', async () => {
      const res = await evaluate(
        { ...basePass, licenseCodes: ['MIT', 'GPL-2.0-only', 'AGPL-3.0-only'] },
        baseOpt(),
      );
      expect(res.license.policy).toBe('deny');
      expect(res.result).toBe('blocked');
      const lic = res.items.find((i) => i.ruleCode === 'LIC-001');
      expect(lic?.kind).toBe('blocked');
      expect(res.license.denyCodes).toEqual(['GPL-2.0-only', 'AGPL-3.0-only']);
    });

    it('Critical 未闭环 → blocked', async () => {
      const res = await evaluate(
        { ...basePass, vulnerabilitySummary: { criticalOpen: 2, highOpen: 0, totalOpen: 2 } },
        baseOpt(),
      );
      expect(res.result).toBe('blocked');
      const sec = res.items.find((i) => i.ruleCode === 'SEC-001');
      expect(sec?.kind).toBe('blocked');
    });

    it('90 天内 EOL → blocked', async () => {
      const res = await evaluate({ ...basePass, eolDays: 30 }, baseOpt());
      expect(res.result).toBe('blocked');
      expect(res.items.find((i) => i.ruleCode === 'CMP-001')?.kind).toBe('blocked');
    });

    it('High 未闭环 > 2 → blocked', async () => {
      const res = await evaluate(
        { ...basePass, vulnerabilitySummary: { criticalOpen: 0, highOpen: 5, totalOpen: 5 } },
        baseOpt(),
      );
      expect(res.result).toBe('blocked');
      expect(res.summary.blocked).toBeGreaterThanOrEqual(1);
    });

    it('非必需规则 review/XC/perf 不阻断，进入 manualIssues', async () => {
      const res = await evaluate(
        {
          ...basePass,
          licenseCodes: ['MPL-2.0'], // review
          xinchuangFlag: 0,
          eolDays: 200,
        },
        baseOpt(),
      );
      expect(res.result).toBe('pass');
      expect(res.manualIssues.length).toBeGreaterThanOrEqual(2);
    });

    it('必需规则字段为 null → insufficient', async () => {
      const res = await evaluate({ category: 'software', providerType: 'open_source' }, baseOpt());
      expect(res.result).toBe('insufficient');
      expect(res.summary.insufficient).toBeGreaterThanOrEqual(1);
    });

    it('deny 许可证命中 LIC-001 threshold → block，LIC-002 不影响', async () => {
      const res = await evaluate(
        { ...basePass, licenseCodes: ['GPL-2.0-only'] },
        baseOpt(),
      );
      expect(res.license.policy).toBe('deny');
      expect(res.result).toBe('blocked');
      const licBlock = res.items.find((i) => i.ruleCode === 'LIC-001');
      expect(licBlock?.kind).toBe('blocked');
    });
  });

  it('每条阻断规则都有修复建议', () => {
    const codes = ['SEC-001', 'SEC-002', 'LIC-001', 'LIC-002', 'CMP-001', 'OPS-001'];
    for (const code of codes) {
      expect(buildFixSuggestion({ rule_code: code, ruleCode: code })).toBeTruthy();
    }
  });
});

describe('T2 iTop 工单降级', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('未配置时 configured=false，createTicket 返回 not_configured 降级', async () => {
    const ticket = require('../tech/engines/ticket.js');
    expect(ticket.configured()).toBe(false);
    const res = await ticket.createTicket({ title: 'test' });
    expect(res).toMatchObject({ success: false, reason: 'not_configured' });
  });
});
