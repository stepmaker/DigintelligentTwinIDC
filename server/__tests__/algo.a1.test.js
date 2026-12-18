/** A1 算法治理：manifest 校验、状态机与算法包校验单元测试（不依赖 MySQL）。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  validateManifest,
  validateManifestSemantics,
  parseManifest,
  summarizeManifest,
  computeRequirementsChecksum,
  kindFromModelType,
  METRIC_CODES,
} = require('../algo/engines/manifest.js');
const {
  canTransition,
  nextStatuses,
  assertTransition,
} = require('../algo/engines/state-machine.js');
const {
  checkRuntimeReachable,
  isAllowedRuntimeUrl,
  buildHealthzUrl,
  checkRequirements,
  checkSbom,
} = require('../algo/modules/packages.js');

const CHECKSUM = 'a'.repeat(64);

function buildManifest(overrides = {}) {
  return {
    algo_code: 'MODEL-S-05',
    version: '1.2.0',
    kind: 'ml',
    runtime_type: 'external-http',
    entrypoint: 'POST /predict',
    env_baseline: 'py311-offline-v3',
    risk_level: 2,
    exec_mode: 'assist',
    features: [{ code: 'cpu_avg_15m', version: 2 }],
    datasets: [{ dataset_code: 'DS-S-05', version: 1, checksum: CHECKSUM }],
    metrics: { accuracy: 0.83, p95_latency_ms: 420 },
    requirements: 'numpy==1.26.4\npandas==2.2.2',
    ...overrides,
  };
}

function fakeQuery(rows = {}) {
  return async (sql) => {
    if (sql.includes('FROM ops_feature')) return rows.features || [];
    if (sql.includes('FROM ops_scene_dataset')) return rows.datasets || [];
    return [];
  };
}

const OPTIONS = {
  expectedAlgoCode: 'MODEL-S-05',
  expectedVersion: '1.2.0',
  expectedKind: 'ml',
};

describe('A1 manifest 结构校验', () => {
  it('完整 manifest 通过校验', () => {
    const result = validateManifest(buildManifest(), OPTIONS);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('必填项缺失时返回逐项错误', () => {
    const result = validateManifest({}, OPTIONS);
    expect(result.valid).toBe(false);
    const fields = result.errors.map((item) => item.field);
    expect(fields).toContain('algo_code');
    expect(fields).toContain('version');
    expect(fields).toContain('kind');
    expect(fields).toContain('runtime_type');
    expect(fields).toContain('entrypoint');
    expect(fields).toContain('features');
    expect(fields).toContain('datasets');
    expect(fields).toContain('metrics');
    expect(fields).toContain('requirements');
  });

  it('编码/版本/类别必须与 ops_model 一致', () => {
    const result = validateManifest(
      buildManifest({ algo_code: 'MODEL-X', version: '2.0.0', kind: 'rule' }),
      OPTIONS,
    );
    const fields = result.errors.map((item) => item.field);
    expect(fields).toContain('algo_code');
    expect(fields).toContain('version');
    expect(fields).toContain('kind');
  });

  it('非法枚举、非法入口与非法指标被拒绝', () => {
    const result = validateManifest(
      buildManifest({
        runtime_type: 'docker',
        entrypoint: 'predict',
        metrics: { magic_score: 1 },
      }),
      OPTIONS,
    );
    const fields = result.errors.map((item) => item.field);
    expect(fields).toContain('runtime_type');
    expect(fields).toContain('entrypoint');
    expect(fields).toContain('metrics.magic_score');
  });

  it('特征重复与数据集校验和格式错误被拒绝', () => {
    const result = validateManifest(
      buildManifest({
        features: [
          { code: 'cpu_avg_15m', version: 2 },
          { code: 'cpu_avg_15m', version: 2 },
        ],
        datasets: [{ dataset_code: 'DS-S-05', version: 1, checksum: '9f2c' }],
      }),
      OPTIONS,
    );
    const messages = result.errors.map((item) => item.message).join('；');
    expect(messages).toContain('特征编码重复');
    expect(messages).toContain('64 位十六进制');
  });

  it('一级风险必须可归因，且执行模式不得超过上限', () => {
    const result = validateManifest(
      buildManifest({ risk_level: 1, exec_mode: 'auto' }),
      OPTIONS,
    );
    const fields = result.errors.map((item) => item.field);
    expect(fields).toContain('exec_mode');
    expect(fields).toContain('explain');
  });

  it('一级风险声明归因接口后可通过', () => {
    const result = validateManifest(
      buildManifest({
        risk_level: 1,
        exec_mode: 'assist',
        explain_endpoint: 'POST /explain',
      }),
      OPTIONS,
    );
    expect(result.valid).toBe(true);
  });

  it('manifest 字符串解析与摘要', () => {
    const parsed = parseManifest(JSON.stringify(buildManifest()));
    expect(parsed.algo_code).toBe('MODEL-S-05');
    expect(summarizeManifest(parsed)).toMatchObject({
      algoCode: 'MODEL-S-05',
      featureCount: 1,
      datasetCount: 1,
    });
  });

  it('非法 JSON 抛 400 错误', () => {
    expect(() => parseManifest('{oops')).toThrowError(/合法 JSON/);
  });

  it('依赖清单校验和跨平台一致', () => {
    const lf = computeRequirementsChecksum('numpy==1.26.4\npandas==2.2.2');
    const crlf = computeRequirementsChecksum('numpy==1.26.4\r\npandas==2.2.2\r\n');
    expect(lf).toBe(crlf);
    expect(lf).toHaveLength(64);
  });

  it('kind 由 model_type 唯一映射', () => {
    expect(kindFromModelType('rule')).toBe('rule');
    expect(kindFromModelType('statistical')).toBe('ml');
    expect(kindFromModelType('ml')).toBe('ml');
    expect(kindFromModelType('external')).toBe('external');
    expect(kindFromModelType('unknown')).toBeNull();
  });

  it('指标白名单包含准确率与时延', () => {
    expect(METRIC_CODES).toContain('accuracy');
    expect(METRIC_CODES).toContain('p95_latency_ms');
  });
});

describe('A1 manifest 语义校验', () => {
  const manifest = buildManifest();

  it('特征存在且启用、数据集冻结且校验和一致时通过', async () => {
    const result = await validateManifestSemantics(manifest, {
      sceneCode: 'S-05',
      queryFn: fakeQuery({
        features: [
          { feature_code: 'cpu_avg_15m', version: 2, status: 1, scene_code: 'S-05' },
        ],
        datasets: [{ dataset_code: 'DS-S-05', version: 1, status: 'frozen', checksum: CHECKSUM }],
      }),
    });
    expect(result.valid).toBe(true);
  });

  it('特征未登记或停用时阻断', async () => {
    const missing = await validateManifestSemantics(manifest, {
      queryFn: fakeQuery({ datasets: [{ dataset_code: 'DS-S-05', version: 1, status: 'frozen', checksum: CHECKSUM }] }),
    });
    expect(missing.valid).toBe(false);
    expect(missing.errors[0].message).toContain('未在智慧运维特征清单登记');

    const disabled = await validateManifestSemantics(manifest, {
      queryFn: fakeQuery({
        features: [{ feature_code: 'cpu_avg_15m', version: 2, status: 0, scene_code: null }],
        datasets: [{ dataset_code: 'DS-S-05', version: 1, status: 'frozen', checksum: CHECKSUM }],
      }),
    });
    expect(disabled.valid).toBe(false);
    expect(disabled.errors[0].message).toContain('已停用');
  });

  it('数据集未冻结或校验和不一致时阻断', async () => {
    const notFrozen = await validateManifestSemantics(manifest, {
      queryFn: fakeQuery({
        features: [{ feature_code: 'cpu_avg_15m', version: 2, status: 1, scene_code: 'S-05' }],
        datasets: [{ dataset_code: 'DS-S-05', version: 1, status: 'draft', checksum: CHECKSUM }],
      }),
    });
    expect(notFrozen.valid).toBe(false);
    expect(notFrozen.errors[0].message).toContain('未冻结');

    const mismatch = await validateManifestSemantics(manifest, {
      queryFn: fakeQuery({
        features: [{ feature_code: 'cpu_avg_15m', version: 2, status: 1, scene_code: 'S-05' }],
        datasets: [{ dataset_code: 'DS-S-05', version: 1, status: 'frozen', checksum: 'b'.repeat(64) }],
      }),
    });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.errors[0].message).toContain('校验和');
  });
});

describe('A1 生命周期状态机', () => {
  it('允许 draft→developing→gated', () => {
    expect(canTransition('draft', 'developing')).toBe(true);
    expect(canTransition('developing', 'gated')).toBe(true);
    expect(nextStatuses('developing')).toEqual(['gated']);
  });

  it('跳级与已下线后流转被拒绝', () => {
    expect(canTransition('draft', 'published')).toBe(false);
    expect(canTransition('retired', 'draft')).toBe(false);
    expect(() => assertTransition('draft', 'published')).toThrowError(/不允许的生命周期流转/);
    try {
      assertTransition('gated', 'published');
    } catch (error) {
      expect(error.status).toBe(409);
      expect(error.errorCode).toBe('OPS-4091');
      expect(error.details.allowed).toEqual(['approved', 'developing']);
    }
  });

  it('未知状态直接拒绝', () => {
    expect(canTransition('unknown', 'draft')).toBe(false);
    expect(() => assertTransition('unknown', 'draft')).toThrowError(/未知的生命周期状态/);
  });
});

describe('A1 算法包校验', () => {
  const manifest = buildManifest();

  it('依赖清单校验和一致/不一致', () => {
    const pass = checkRequirements(
      { requirements_checksum: computeRequirementsChecksum(manifest.requirements) },
      manifest,
    );
    expect(pass.result).toBe('pass');

    const fail = checkRequirements({ requirements_checksum: 'f'.repeat(64) }, manifest);
    expect(fail.result).toBe('fail');
    expect(fail.message).toContain('不一致');
  });

  it('SBOM 缺失判失败，组件清单判通过', () => {
    const missing = checkSbom({ sbom_json: null }, manifest);
    expect(missing.result).toBe('fail');
    const present = checkSbom(
      { sbom_json: JSON.stringify({ components: [{ name: 'numpy', version: '1.26.4' }] }) },
      manifest,
    );
    expect(present.result).toBe('pass');
  });

  it('探活地址只允许内网 http(s)', () => {
    expect(isAllowedRuntimeUrl('http://127.0.0.1:8080/healthz')).toBe(true);
    expect(isAllowedRuntimeUrl('http://10.1.2.3:8080/healthz')).toBe(true);
    expect(isAllowedRuntimeUrl('http://192.168.1.5/healthz')).toBe(true);
    expect(isAllowedRuntimeUrl('http://8.8.8.8/healthz')).toBe(false);
    expect(isAllowedRuntimeUrl('ftp://127.0.0.1/healthz')).toBe(false);
    expect(buildHealthzUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080/healthz');
    expect(buildHealthzUrl('http://127.0.0.1:8080/healthz')).toBe('http://127.0.0.1:8080/healthz');
  });

  it('缺少探活地址直接判失败', async () => {
    const result = await checkRuntimeReachable(null, { timeoutMs: 10 });
    expect(result.result).toBe('fail');
    expect(result.message).toContain('runtime_url');
  });

  it('探活成功与编码不一致判定', async () => {
    const ok = await checkRuntimeReachable('http://127.0.0.1:18080', {
      timeoutMs: 50,
      expectedAlgoCode: 'MODEL-S-05',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ status: 'ok', algo_code: 'MODEL-S-05' }),
      }),
    });
    expect(ok.result).toBe('pass');

    const mismatch = await checkRuntimeReachable('http://127.0.0.1:18080', {
      timeoutMs: 50,
      expectedAlgoCode: 'MODEL-S-05',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ algo_code: 'MODEL-OTHER' }),
      }),
    });
    expect(mismatch.result).toBe('fail');
    expect(mismatch.message).toContain('不一致');
  });

  it('探活超时按 5s 契约判定失败', async () => {
    const neverRespond = (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
    const result = await checkRuntimeReachable('http://127.0.0.1:18080', {
      timeoutMs: 20,
      fetchImpl: neverRespond,
    });
    expect(result.result).toBe('fail');
    expect(result.message).toContain('超时');
  });
});
