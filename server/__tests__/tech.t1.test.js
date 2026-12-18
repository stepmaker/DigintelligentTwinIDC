/** T1 技术台账：CSV 解析、入参校验、依赖边构造与机检单元测试（不依赖 MySQL）。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  ASSET_IMPORT_COLUMNS,
  parseCsv,
  buildImportTemplateCsv,
  validateAssetPayload,
  validateVersionPayload,
  validateArtifactPayload,
  validateImportRecords,
  VERSION_TRANSITIONS,
} = require('../tech/modules/assets.js');
const {
  buildDependencyEdges,
  normalizeDepth,
  countDependencyIssues,
  JOB_TYPE,
  COMPONENT,
} = require('../tech/engines/dependency.js');
const {
  checkAssetMappings,
  checkDependencyEdges,
  runConsistencyCheck,
} = require('../tech/engines/consistency.js');

const BASE_ASSET = {
  assetCode: 'DEMO-TECH-IMG-001',
  assetName: '3d-datacenter 镜像',
  category: 'delivery',
  providerType: 'self_dev',
  criticality: 1,
  owner: 'engineer',
};

const SHA = 'a'.repeat(64);

describe('T1 CSV 解析与模板', () => {
  it('去除 BOM、支持引号内逗号与 CRLF', () => {
    const text = '\uFEFFasset_code,asset_name\r\nA-1,"带,逗号的名称"\r\n';
    const parsed = parseCsv(text);
    expect(parsed.headers).toEqual(['asset_code', 'asset_name']);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].values.asset_name).toBe('带,逗号的名称');
  });

  it('模板表头与导入列完全一致且带 BOM', () => {
    const csv = buildImportTemplateCsv();
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const [header] = csv.replace('\uFEFF', '').split('\r\n');
    expect(header.split(',')).toEqual([...ASSET_IMPORT_COLUMNS]);
  });

  it('空文件与仅空行返回空记录', () => {
    expect(parseCsv('\uFEFF\r\n\r\n').records).toEqual([]);
    expect(parseCsv('').headers).toEqual([]);
  });
});

describe('T1 资产入参校验', () => {
  it('必填字段与枚举校验', () => {
    expect(validateAssetPayload(BASE_ASSET).assetCode).toBe('DEMO-TECH-IMG-001');
    expect(() => validateAssetPayload({ ...BASE_ASSET, assetName: '' })).toThrow(/资产名称/);
    expect(() => validateAssetPayload({ ...BASE_ASSET, category: 'vm' })).toThrow(/资产分类/);
    expect(() => validateAssetPayload({ ...BASE_ASSET, criticality: 9 })).toThrow(/关键度/);
  });

  it('资产编码格式与版本号禁止 latest', () => {
    expect(() => validateAssetPayload({ ...BASE_ASSET, assetCode: 'a b' })).toThrow(/资产编码/);
    expect(() =>
      validateAssetPayload({ ...BASE_ASSET, currentVersion: 'latest' }),
    ).toThrow(/latest/);
    expect(
      validateAssetPayload({ ...BASE_ASSET, currentVersion: '1.2.0' }).currentVersion,
    ).toBe('1.2.0');
  });

  it('编辑模式只校验出现的字段，允许清空可选映射', () => {
    expect(validateAssetPayload({ owner: 'ops' }, { partial: true })).toEqual({
      owner: 'ops',
    });
    expect(
      validateAssetPayload({ dgAssetId: '' }, { partial: true }),
    ).toEqual({ dgAssetId: null });
    expect(() => validateAssetPayload({}, { partial: true })).not.toThrow();
    expect(() =>
      validateAssetPayload({ assetName: '' }, { partial: true }),
    ).toThrow(/资产名称/);
  });

  it('信创标记与风险等级取值受限', () => {
    expect(validateAssetPayload({ ...BASE_ASSET, xinchuangFlag: true }).xinchuangFlag).toBe(1);
    expect(() =>
      validateAssetPayload({ ...BASE_ASSET, xinchuangFlag: 'maybe' }),
    ).toThrow(/信创标记/);
    expect(() => validateAssetPayload({ ...BASE_ASSET, riskLevel: 4 })).toThrow(/风险等级/);
  });
});

describe('T1 版本与制品校验', () => {
  it('版本号格式、日期顺序与重复 latest 拒绝', () => {
    expect(() => validateVersionPayload({ version: 'latest' })).toThrow(/latest/);
    expect(() => validateVersionPayload({ version: 'v1' })).toThrow(/版本号格式/);
    expect(() =>
      validateVersionPayload({
        version: '1.0.0',
        releaseDate: '2026-12-10',
        eolDate: '2026-01-01',
      }),
    ).toThrow(/停止维护日期/);
    const ok = validateVersionPayload({
      version: '1.1.0',
      releaseDate: '2026-12-01',
      imageDigest: `sha256:${SHA}`,
      artifactChecksum: SHA.toUpperCase(),
      artifacts: [
        { artifactType: 'image', uri: 'registry.local/app:1.1.0', sha256: SHA },
      ],
    });
    expect(ok.imageDigest).toBe(`sha256:${SHA}`);
    expect(ok.artifactChecksum).toBe(SHA);
    expect(ok.artifacts[0].signatureStatus).toBe('unsigned');
  });

  it('摘要必须为小写 64 位十六进制，镜像 digest 带 sha256: 前缀', () => {
    expect(() =>
      validateArtifactPayload({ artifactType: 'image', uri: 'x', sha256: 'abc' }),
    ).toThrow(/sha256/);
    expect(() =>
      validateVersionPayload({ version: '1.0.0', imageDigest: SHA }),
    ).toThrow(/digest/);
  });

  it('制品地址禁止公网 URL，类型受白名单约束', () => {
    expect(() =>
      validateArtifactPayload({
        artifactType: 'image',
        uri: 'https://registry.example.com/app:1.0.0',
        sha256: SHA,
      }),
    ).toThrow(/公网/);
    expect(() =>
      validateArtifactPayload({ artifactType: 'zip', uri: 'oss://a', sha256: SHA }),
    ).toThrow(/制品类型/);
  });

  it('版本状态只允许 draft→verified/deprecated', () => {
    expect(VERSION_TRANSITIONS.draft).toEqual(['verified', 'deprecated']);
    expect(VERSION_TRANSITIONS.deprecated).toEqual([]);
  });
});

describe('T1 CSV 行校验', () => {
  const record = (rowNo, overrides = {}) => ({
    rowNo,
    values: {
      asset_code: `DEMO-TECH-IMP-${rowNo}`,
      asset_name: `导入资产 ${rowNo}`,
      category: 'software',
      sub_type: 'runtime',
      provider_type: 'open_source',
      license_code: '',
      current_version: '1.0.0',
      criticality: '2',
      xinchuang_flag: '0',
      risk_level: '3',
      owner: 'engineer',
      department: '',
      dg_asset_id: '',
      ops_device_id: '',
      description: '',
      ...overrides,
    },
  });

  it('合法行进入待写入集合，缺少必填逐行报错', () => {
    const result = validateImportRecords(
      [record(2), record(3, { asset_name: '', criticality: 'x' })],
      {},
    );
    expect(result.total).toBe(2);
    expect(result.validCount).toBe(1);
    expect(result.invalidCount).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors.every((item) => item.rowNo === 3)).toBe(true);
    expect(result.errors.map((item) => item.errorCode)).toContain('IMP_FIELD');
  });

  it('已存在编码、文件内重复与无效映射均拦截', () => {
    const result = validateImportRecords(
      [
        record(2, { asset_code: 'DEMO-TECH-OLD-001' }),
        record(3, { asset_code: 'DEMO-TECH-OLD-001' }),
        record(4, { dg_asset_id: '999', ops_device_id: '888' }),
      ],
      {
        existingCodes: new Set(['DEMO-TECH-OLD-001']),
        dgAssetIds: new Set([1]),
        opsDeviceIds: new Set([2]),
      },
    );
    expect(result.validCount).toBe(0);
    const codes = result.errors.map((item) => item.errorCode);
    expect(codes).toContain('IMP_DUPLICATE_KEY');
    expect(codes).toContain('IMP_DUPLICATE_IN_FILE');
    expect(codes.filter((code) => code === 'IMP_MAPPING')).toHaveLength(2);
  });
});

describe('T1 依赖边构造', () => {
  it('同一上游的去重并保持幂等输入', () => {
    const edges = buildDependencyEdges(1, [2, 3, 2, '4']);
    expect(edges).toHaveLength(3);
    expect(edges.map((edge) => edge.downstreamId)).toEqual(['2', '3', '4']);
    expect(edges[0]).toMatchObject({
      upstreamType: COMPONENT,
      downstreamType: COMPONENT,
      jobType: JOB_TYPE,
    });
  });

  it('自依赖与非法 id 直接拒绝', () => {
    expect(() => buildDependencyEdges(1, [1])).toThrow(/自身/);
    expect(() => buildDependencyEdges('x', [2])).toThrow(/upstreamVersionId/);
    expect(() => buildDependencyEdges(1, [0])).toThrow(/downstreamVersionId/);
  });

  it('层级上限固定 5 并向下取整', () => {
    expect(normalizeDepth(9)).toBe(5);
    expect(normalizeDepth(0)).toBe(1);
    expect(normalizeDepth('abc')).toBe(3);
    expect(normalizeDepth(2.8)).toBe(2);
  });

  it('孤儿边统计按 job_type 与 component 过滤', async () => {
    const calls = [];
    const fakeQuery = async (sql, params) => {
      calls.push({ sql, params });
      return [{ total: calls.length === 1 ? 1 : 2 }];
    };
    const issues = await countDependencyIssues(fakeQuery);
    expect(issues).toMatchObject({
      jobType: JOB_TYPE,
      nodeType: COMPONENT,
      invalidTypeEdges: 1,
      orphanEdges: 2,
      totalIssues: 3,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].sql).toContain('job_type');
    expect(calls[0].params).toEqual([JOB_TYPE, COMPONENT, COMPONENT]);
  });
});

describe('T1 机检 T1/T8', () => {
  it('映射失效条数决定 pass/fail', async () => {
    const failQuery = async () => [{ total: 1 }];
    const failed = await checkAssetMappings(failQuery);
    expect(failed.status).toBe('fail');
    expect(failed.failureCount).toBe(2);
    expect(failed.evidence).toMatchObject({ dgAssetOrphans: 1, opsDeviceOrphans: 1 });

    const passQuery = async () => [{ total: 0 }];
    const passed = await checkAssetMappings(passQuery);
    expect(passed.status).toBe('pass');
    expect(passed.failureCount).toBe(0);
  });

  it('依赖异常汇总到证据', async () => {
    let index = 0;
    const fakeQuery = async () => {
      index += 1;
      return [{ total: index === 1 ? 0 : 3 }];
    };
    const result = await checkDependencyEdges(fakeQuery);
    expect(result.status).toBe('fail');
    expect(result.failureCount).toBe(3);
    expect(result.evidence).toMatchObject({ invalidTypeEdges: 0, orphanEdges: 3 });
  });

  it('机检汇总：T1 fail，其余按证据判定', async () => {
    let index = 0;
    const fakeQuery = async () => {
      index += 1;
      return [{ total: index === 1 ? 1 : 0 }];
    };
    const result = await runConsistencyCheck({ queryFn: fakeQuery });
    const statusOf = Object.fromEntries(
      result.items.map((item) => [item.code, item.status]),
    );
    expect(statusOf.T1).toBe('fail');
    expect(statusOf.T4).toBe('pass');
    expect(statusOf.T5).toBe('pass');
    expect(statusOf.T6).toBe('pass');
    expect(statusOf.T8).toBe('pass');
    // T4 起 T1–T12 全量落地：仅 T1 注入失败 + T11(期望 9) / T12(deny=0) fail
    expect(result.summary).toMatchObject({ total: 12, pass: 9, fail: 3, notReady: 0 });
  });

  it('查询异常不得判为 pass', async () => {
    const brokenQuery = async () => {
      throw new Error('db down');
    };
    const result = await runConsistencyCheck({ queryFn: brokenQuery });
    const t1 = result.items.find((item) => item.code === 'T1');
    expect(t1.status).toBe('fail');
    expect(t1.detail).toContain('db down');
  });
});
