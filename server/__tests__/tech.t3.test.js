/**
 * T3 供应链：扫描导入校验 / 重复批次 / 风险定级 / 漏洞闭环证据 / 例外失效 / 基线硬阻断 / T4-T6
 * 不依赖 MySQL：查询函数全部注入，引擎与模块纯函数可直接单测。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  validateScanImport,
  computeScanEvidenceChecksum,
  SCAN_NO_PATTERN,
} = require('../tech/engines/sbom.js');
const { mapSeverity, summarizeCves, normalizeCveRows } = require('../tech/engines/risk.js');
const { importScan } = require('../tech/modules/scans.js');
const { validateVulnHandle } = require('../tech/modules/vulnerabilities.js');
const { mapException, hasActiveException, findCoveringException } = require('../tech/modules/exceptions.js');
const { precheckBaseline, BLOCKER_CODES } = require('../tech/modules/baselines.js');
const {
  checkSbomDigestMatch,
  checkHighRiskVulnInBaseline,
  checkDenyLicenseInBaseline,
} = require('../tech/engines/consistency.js');

const HEX64 = '0'.repeat(64);

function validPayload(overrides = {}) {
  const base = {
    scanNo: 'SCAN-20261210-0001',
    targetType: 'image',
    targetRef: 'registry.local/app:1.0.0',
    targetDigest: `sha256:${HEX64}`,
    scanner: 'trivy',
    scannerVersion: '0.50.0',
    ruleVersion: '2026.12',
    scanTime: '2026-12-01T08:00:00Z',
    sbom: { components: [{ name: 'libc', version: '2.31' }] },
    licenses: [{ licenseCode: 'MIT' }, { licenseCode: 'Apache-2.0' }],
    cves: [
      { cveId: 'CVE-2024-1234', severity: 'high', component: 'openssl', componentVersion: '1.1.1' },
    ],
  };
  const merged = { ...base, ...overrides };
  // 仅当调用方未显式覆盖 evidenceChecksum 时才计算正确值
  if (merged.evidenceChecksum === undefined) {
    merged.evidenceChecksum = computeScanEvidenceChecksum(merged);
  }
  return merged;
}

describe('T3 扫描导入校验', () => {
  it('合法载荷通过校验并返回解析结果', () => {
    const result = validateScanImport(validPayload());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.parsed.scanNo).toBe('SCAN-20261210-0001');
    expect(result.parsed.targetType).toBe('image');
    expect(result.parsed.evidenceChecksum).toHaveLength(64);
  });

  it('缺少必填字段 → 400 错误明确', () => {
    const payload = validPayload();
    delete payload.scanNo;
    const result = validateScanImport(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('scanNo'))).toBe(true);
  });

  it('损坏 evidenceChecksum → 拒绝并提示内容损坏', () => {
    const payload = validPayload({ evidenceChecksum: 'a'.repeat(64) });
    const result = validateScanImport(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('校验失败'))).toBe(true);
  });

  it('非 64 位 hex 校验和 → 拒绝', () => {
    const payload = validPayload({ evidenceChecksum: 'not-a-checksum' });
    const result = validateScanImport(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('64 位十六进制'))).toBe(true);
  });

  it('scanTime 为未来时间 → 拒绝', () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const payload = validPayload({ scanTime: future });
    const result = validateScanImport(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('未来时间'))).toBe(true);
  });

  it('单段 JSON 体积超过 maxBytes → 拒绝', () => {
    const big = 'x'.repeat(200);
    const payload = validPayload({ sbom: big });
    const result = validateScanImport(payload, {
      config: { scan: { maxBytes: 50, maxBatchBytes: 5 * 1024 * 1024 } },
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('sbom') && e.includes('超过上限'))).toBe(true);
  });

  it('scanNo 格式非法 → 拒绝', () => {
    expect(SCAN_NO_PATTERN.test('BADNO')).toBe(false);
    const payload = validPayload({ scanNo: 'BADNO' });
    const result = validateScanImport(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('scanNo'))).toBe(true);
  });
});

describe('T3 重复批次 409', () => {
  it('scan_no 已存在 → TECH-4091，且未落库', async () => {
    const fakeQuery = async (sql) => {
      if (/FROM\s+tech_scan\s+WHERE\s+scan_no/i.test(sql)) return [{ id: 99 }];
      return [];
    };
    const fakeTxn = async () => {
      throw new Error('事务不应执行');
    };
    await expect(
      importScan(validPayload(), { query: fakeQuery, withTransaction: fakeTxn }),
    ).rejects.toMatchObject({ errorCode: 'OPS-4091', status: 409 });
  });
});

describe('T3 风险定级', () => {
  it('字符串 severity 直出（大小写归一）', () => {
    expect(mapSeverity('Critical')).toBe('critical');
    expect(mapSeverity('HIGH')).toBe('high');
    expect(mapSeverity('medium')).toBe('medium');
    expect(mapSeverity('low')).toBe('low');
  });
  it('CVSS 分数映射四档', () => {
    expect(mapSeverity(9.8)).toBe('critical');
    expect(mapSeverity(7.5)).toBe('high');
    expect(mapSeverity(4.2)).toBe('medium');
    expect(mapSeverity(2.0)).toBe('low');
  });
  it('未知降级为 medium，别名兼容', () => {
    expect(mapSeverity('moderate')).toBe('medium');
    expect(mapSeverity('info')).toBe('low');
    expect(mapSeverity('')).toBe('medium');
  });
  it('summarizeCves 汇总各档数量', () => {
    const summary = summarizeCves([
      { severity: 'critical' },
      { cvss: 8 },
      { severity: 'medium' },
      { severity: 'low' },
    ]);
    expect(summary).toMatchObject({ critical: 1, high: 1, medium: 1, low: 1, total: 4 });
  });
  it('normalizeCveRows 规整并过滤空 cveId', () => {
    const rows = normalizeCveRows([
      { cve_id: 'CVE-1', severity: 'high', component: 'a', component_version: '1' },
      { id: '', severity: 'low' },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cveId: 'CVE-1', severity: 'high', component: 'a' });
  });
});

describe('T3 漏洞闭环证据（TECH-4093）', () => {
  it('closed 缺 evidence 或 ticketId → 拒绝', () => {
    const row = { id: 1, status: 'fixed', cve_id: 'CVE-1' };
    expect(() => validateVulnHandle(row, { status: 'closed', evidence: '已修复' })).toThrow(/工单号/);
    expect(() => validateVulnHandle(row, { status: 'closed', ticketId: 'T-1' })).toThrow(/处置证据/);
  });
  it('closed 证据齐全 → 通过', () => {
    const fields = validateVulnHandle(
      { id: 1, status: 'fixed' },
      { status: 'closed', evidence: 'PR #12 已合并', ticketId: 'ITOP-100' },
      'engineer',
    );
    expect(fields.target).toBe('closed');
    expect(fields.handledBy).toBe('engineer');
  });
  it('accepted 必须带工单号', () => {
    expect(() => validateVulnHandle({ id: 1, status: 'open' }, { status: 'accepted' })).toThrow(/工单号/);
    expect(() =>
      validateVulnHandle({ id: 1, status: 'open' }, { status: 'accepted', ticketId: 'ITOP-200' }),
    ).not.toThrow();
  });
  it('非法流转 → 409', () => {
    expect(() => validateVulnHandle({ id: 1, status: 'closed' }, { status: 'open' })).toThrow(/不允许/);
  });
});

describe('T3 例外到期失效', () => {
  it('已审批但 expire_at 已过 → effectiveStatus=expired, active=false', () => {
    const mapped = mapException({
      id: 1,
      exception_no: 'EXC-20260101-0001',
      scope_type: 'asset',
      scope_ref: '1',
      reason: 'r',
      risk_level: 2,
      approver: 'admin',
      approved_at: '2026-01-01 00:00:00',
      expire_at: '2020-01-01 00:00:00',
      status: 'active',
      create_by: 'engineer',
      create_time: '2026-01-01 00:00:00',
      update_by: 'engineer',
      update_time: '2026-01-01 00:00:00',
    });
    expect(mapped.effectiveStatus).toBe('expired');
    expect(mapped.active).toBe(false);
  });
  it('已审批且未到期 → active=true', () => {
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const mapped = mapException({
      id: 2,
      exception_no: 'EXC-20261210-0002',
      scope_type: 'asset',
      scope_ref: '1',
      reason: 'r',
      risk_level: 2,
      approver: 'admin',
      approved_at: '2026-12-10 00:00:00',
      expire_at: future,
      status: 'active',
    });
    expect(mapped.active).toBe(true);
    expect(mapped.effectiveStatus).toBe('active');
  });
  it('revoked / 未审批 → 不生效', () => {
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    expect(mapException({ status: 'revoked', approved_at: 'x', expire_at: future }).active).toBe(false);
    expect(mapException({ status: 'active', approved_at: null, expire_at: future }).active).toBe(false);
  });
  it('hasActiveException 仅命中生效例外', async () => {
    const fake = async (sql, params) => {
      // 仅当查询条件含 expire_at > NOW() 且 scope 匹配时返回
      if (/expire_at > NOW\(\)/i.test(sql) && params[1] === '1') return [{ id: 1 }];
      return [];
    };
    expect(await hasActiveException(fake, 'asset', '1')).toBe(true);
    expect(await hasActiveException(fake, 'asset', '2')).toBe(false);
  });
});

describe('T3 基线纳管硬阻断矩阵', () => {
  function makeQuery(state = {}) {
    return async (sql, params = []) => {
      if (/FROM\s+tech_asset_version\s+v\s/i.test(sql) || /FROM\s+tech_asset_version$/m.test(sql)) {
        return state.version ? [state.version] : [{ id: 1, eol_date: '2099-01-01', image_digest: 'sha256:abc', artifact_checksum: 'abc' }];
      }
      if (/FROM\s+tech_vulnerability/i.test(sql)) {
        return state.vulns || [];
      }
      if (/FROM\s+tech_asset\s+WHERE/i.test(sql) || /FROM\s+tech_asset\s+a\s/i.test(sql)) {
        return state.asset ? [state.asset] : [{ license_code: 'MIT' }];
      }
      if (/FROM\s+tech_scan\s+s/i.test(sql)) {
        return state.scans || [];
      }
      if (/tech_license_rule/i.test(sql)) {
        return state.licenseRules || [{ license_code: 'MIT', policy: 'allow' }];
      }
      if (/FROM\s+tech_artifact/i.test(sql)) {
        return [{ cnt: state.artifactCount ?? 1 }];
      }
      if (/tech_exception/i.test(sql)) {
        return state.exception ? [state.exception] : [];
      }
      return [];
    };
  }

  const input = { assetId: 1, baselineVersion: '1.0.0', environment: 'prod' };

  it('全部合规 → pass', async () => {
    const res = await precheckBaseline(input, { query: makeQuery() });
    expect(res.pass).toBe(true);
    expect(res.blockers).toHaveLength(0);
  });

  it('未闭环高危漏洞 → blocked HIGH_VULN', async () => {
    const res = await precheckBaseline(input, {
      query: makeQuery({
        vulns: [{ id: 10, cve_id: 'CVE-2024-0001', severity: 'critical', component: 'openssl', component_version: '1.1.1', status: 'open' }],
      }),
    });
    expect(res.pass).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain(BLOCKER_CODES.HIGH_VULN);
    expect(res.blockers[0].fixSuggestion).toBeTruthy();
  });

  it('未闭环高危漏洞 + 生效例外 → 豁免 pass', async () => {
    const q = async (sql, params = []) => {
      if (/FROM\s+tech_asset_version/i.test(sql)) return [{ id: 1, eol_date: '2099-01-01', image_digest: 'sha256:abc', artifact_checksum: 'abc' }];
      if (/FROM\s+tech_vulnerability/i.test(sql)) {
        return [{ id: 10, cve_id: 'CVE-2024-0001', severity: 'high', component: 'x', component_version: '1', status: 'open' }];
      }
      if (/FROM\s+tech_asset\s/i.test(sql)) return [{ license_code: 'MIT' }];
      if (/FROM\s+tech_scan/i.test(sql)) return [];
      if (/tech_license_rule/i.test(sql)) return [{ license_code: 'MIT', policy: 'allow' }];
      if (/FROM\s+tech_artifact/i.test(sql)) return [{ cnt: 1 }];
      if (/tech_exception/i.test(sql)) {
        // 资产级例外生效
        if (params[1] === '1') return [{ id: 5 }];
        return [];
      }
      return [];
    };
    const res = await precheckBaseline(input, { query: q });
    expect(res.pass).toBe(true);
  });

  it('deny 许可证 → blocked DENY_LICENSE', async () => {
    const res = await precheckBaseline(input, {
      query: makeQuery({
        asset: { license_code: 'GPL-2.0-only' },
        licenseRules: [{ license_code: 'GPL-2.0-only', policy: 'deny' }],
      }),
    });
    expect(res.pass).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain(BLOCKER_CODES.DENY_LICENSE);
  });

  it('版本 EOL → blocked EOL', async () => {
    const res = await precheckBaseline(input, {
      query: makeQuery({ version: { id: 1, eol_date: '2020-01-01', image_digest: 'sha256:abc', artifact_checksum: 'abc' } }),
    });
    expect(res.pass).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain(BLOCKER_CODES.EOL);
  });

  it('缺制品摘要 → blocked MISSING_ARTIFACT', async () => {
    const res = await precheckBaseline(input, {
      query: makeQuery({
        version: { id: 1, eol_date: '2099-01-01', image_digest: null, artifact_checksum: null },
        artifactCount: 0,
      }),
    });
    expect(res.pass).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain(BLOCKER_CODES.MISSING_ARTIFACT);
  });

  it('findCoveringException 命中漏洞级例外', async () => {
    const q = async (sql, params = []) => {
      if (/tech_exception/i.test(sql) && params[1] === 'CVE-2024-0001') return [{ id: 1 }];
      return [];
    };
    const covered = await findCoveringException(q, { assetId: 1, cveId: 'CVE-2024-0001', version: '1.0.0', baseline: 'prod:1' });
    expect(covered).toMatchObject({ scopeType: 'vulnerability', scopeRef: 'CVE-2024-0001' });
  });
});

describe('T3 机检 T4/T5/T6', () => {
  it('T4 摘要一致性：0 不匹配 → pass，N → fail', async () => {
    expect((await checkSbomDigestMatch(async () => [{ total: 0 }])).status).toBe('pass');
    const failed = await checkSbomDigestMatch(async () => [{ total: 3 }]);
    expect(failed.status).toBe('fail');
    expect(failed.failureCount).toBe(3);
  });
  it('T5 未闭环高危不在基线：0 → pass，1 → fail', async () => {
    expect((await checkHighRiskVulnInBaseline(async () => [{ total: 0 }])).status).toBe('pass');
    expect((await checkHighRiskVulnInBaseline(async () => [{ total: 1 }])).status).toBe('fail');
  });
  it('T6 deny 许可不在基线：0 → pass，1 → fail', async () => {
    expect((await checkDenyLicenseInBaseline(async () => [{ total: 0 }])).status).toBe('pass');
    expect((await checkDenyLicenseInBaseline(async () => [{ total: 1 }])).status).toBe('fail');
  });
});
