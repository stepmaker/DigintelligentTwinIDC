/**
 * A2-D2 三态验收场景造数（itop_ops_test / 本地环境的同一套接口）
 *
 * 目的：脚本化复现 pass / blocked / insufficient 三种门禁结论，并复用既有接口：
 *   - 数据集创建、样本导入、冻结全部调用 /api/ops/v1（不重复实现冻结逻辑，对应 A2-D3）；
 *   - 评估登记调用 /api/ops/v1/models/:id/evaluations；
 *   - 算法包登记与校验调用 /api/algo/v1/packages；
 *   - 门禁执行调用 /api/algo/v1/gate-runs。
 *
 * 用法：
 *   node scripts/algo-a2-scenarios.mjs                       # 造数 + 校验三态
 *   node scripts/algo-a2-scenarios.mjs --run=0               # 只造数，不执行门禁
 *   node scripts/algo-a2-scenarios.mjs --with-approval       # 额外验证提交审批 + 双人复核
 *   node scripts/algo-a2-scenarios.mjs --base=http://127.0.0.1:8000 --algo=MODEL-S-05
 */
import process from 'node:process';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, value] = item.replace(/^--/, '').split('=');
      return [key, value === undefined ? '1' : value];
    }),
);

const BASE = args.base || 'http://127.0.0.1:8000';
const ALGO_CODE = args.algo || 'MODEL-S-05';
const ADMIN = { user: args.user || 'admin', role: args.role || 'admin' };
const RUN_GATES = args.run !== '0';
const WITH_APPROVAL = Boolean(args['with-approval']);
const RUNTIME_URL = args['runtime-url'] || 'http://127.0.0.1:8000/api/algo/v1';

const FEATURE_CODE = 'a2_gate_probe';
const FEATURE_VERSION = 1;
const COMMIT_SHA = 'a2'.repeat(20);

const WINDOW_END = (() => {
  const date = new Date(Date.now() - 24 * 3600 * 1000);
  date.setHours(18, 0, 0, 0);
  return date;
})();
const WINDOW_START = new Date(WINDOW_END.getTime() - 45 * 24 * 3600 * 1000);

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function api(method, path, body, identity = ADMIN) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-DG-User': identity.user,
      'X-DG-Role': identity.role,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success !== true) {
    const errors = payload.details?.errors
      ? ` 明细：${JSON.stringify(payload.details.errors)}`
      : '';
    throw new Error(`${method} ${path} 失败（${response.status}）：${payload.errorMessage || '未知错误'}${errors}`);
  }
  return payload.data;
}

const pick = (row, camel, snake) => row?.[camel] ?? row?.[snake];

function buildSamples(code) {
  const samples = [];
  const total = 150;
  const positives = 40;
  for (let index = 0; index < total; index += 1) {
    const offset = Math.floor((index + 1) * (WINDOW_END.getTime() - WINDOW_START.getTime()) / (total + 1));
    samples.push({
      sampleKey: `a2-${code.toLowerCase()}-${index + 1}`,
      sampleTime: formatDateTime(new Date(WINDOW_START.getTime() + offset)),
      label: index < positives ? 1 : 0,
      assetId: `A2-ASSET-${index % 5}`,
      featureValues: { a2_gate_probe: Number((index % 10) / 10) },
      evidence: { source: 'a2-scenario-script' },
    });
  }
  return samples;
}

async function findModel() {
  const page = await api('GET', '/api/ops/v1/models?pageSize=200');
  const model = page.list.find(
    (item) => pick(item, 'modelCode', 'model_code') === ALGO_CODE,
  );
  if (!model) throw new Error(`未找到模型 ${ALGO_CODE}，请先执行 A0/A1 迁移与资产回填`);
  return {
    id: pick(model, 'id', 'id'),
    code: pick(model, 'modelCode', 'model_code'),
    version: pick(model, 'version', 'version'),
    sceneCode: pick(model, 'sceneCode', 'scene_code'),
    modelType: pick(model, 'modelType', 'model_type'),
  };
}

async function ensureFeature(model) {
  const result = await api(
    'GET',
    `/api/ops/v1/scenes/features?sceneCode=${encodeURIComponent(model.sceneCode)}`,
  );
  const existing = result.list.find(
    (item) => pick(item, 'featureCode', 'feature_code') === FEATURE_CODE
      && Number(pick(item, 'version', 'version')) === FEATURE_VERSION,
  );
  if (existing) return;
  await api('POST', '/api/ops/v1/scenes/features', {
    featureCode: FEATURE_CODE,
    featureName: 'A2 门禁验收探针特征',
    sceneCode: model.sceneCode,
    featureType: 'metric',
    calcNormal: 'avg over 15m',
    version: FEATURE_VERSION,
    windowSec: 900,
  });
}

async function findDataset(model, datasetCode) {
  const page = await api(
    'GET',
    `/api/ops/v1/scenes/datasets?pageSize=200&sceneCode=${encodeURIComponent(model.sceneCode)}`,
  );
  return page.list.find(
    (item) => pick(item, 'datasetCode', 'dataset_code') === datasetCode
      && Number(pick(item, 'version', 'version')) === 1,
  );
}

async function ensureFrozenDataset(model, code, name) {
  let dataset = await findDataset(model, code);
  if (!dataset) {
    const created = await api('POST', '/api/ops/v1/scenes/datasets', {
      datasetCode: code,
      datasetName: name,
      sceneCode: model.sceneCode,
      version: 1,
      windowStart: formatDateTime(WINDOW_START),
      windowEnd: formatDateTime(WINDOW_END),
      requiredPositive: 30,
      requiredNegative: 100,
      labelDefinition: 'A2 门禁验收：故障(1)/正常(0)，用于门禁三态脚本验证',
      sourceType: 'synthetic',
      sourceRef: 'scripts/algo-a2-scenarios.mjs',
      confidence: 0.85,
      ownerName: ADMIN.user,
    });
    await api('POST', `/api/ops/v1/scenes/datasets/${created.id}/samples`, {
      samples: buildSamples(code),
    });
    dataset = { id: created.id, status: 'ready' };
  }
  if (dataset.status !== 'frozen') {
    const frozen = await api('POST', `/api/ops/v1/scenes/datasets/${dataset.id}/freeze`);
    return { id: dataset.id, status: 'frozen', checksum: pick(frozen, 'checksum', 'checksum') };
  }
  return { id: dataset.id, status: 'frozen', checksum: pick(dataset, 'checksum', 'checksum') };
}

async function registerEvaluation(model, datasetId, metrics) {
  return api('POST', `/api/ops/v1/models/${model.id}/evaluations`, {
    datasetId,
    accuracy: metrics.accuracy,
    recall: metrics.recall,
    falsePositiveRate: metrics.falsePositiveRate,
    latencyMs: metrics.latencyMs,
  });
}

function buildManifest(model, datasetCode, checksum) {
  return {
    algo_code: model.code,
    version: model.version,
    kind: model.modelType === 'ml' || model.modelType === 'statistical' ? 'ml' : model.modelType,
    runtime_type: 'external-http',
    entrypoint: 'POST /predict',
    runtime_url: RUNTIME_URL,
    env_baseline: 'a2-gate-acceptance-v1',
    risk_level: 2,
    exec_mode: 'assist',
    features: [{ code: FEATURE_CODE, version: FEATURE_VERSION }],
    datasets: [{ dataset_code: datasetCode, version: 1, checksum }],
    metrics: { accuracy: 0.86, recall: 0.81, p95_latency_ms: 310 },
    requirements: 'numpy==1.26.4\npandas==2.2.2',
    compliance: {
      sbom: {
        components: [
          { name: 'numpy', version: '1.26.4', license: 'BSD-3-Clause' },
          { name: 'pandas', version: '2.2.2', license: 'BSD-3-Clause' },
        ],
      },
    },
  };
}

async function registerPackage(model, datasetCode, checksum) {
  const packageNo = `PKG-A2-${Date.now().toString(36).toUpperCase()}`;
  const manifest = buildManifest(model, datasetCode, checksum);  await api('POST', '/api/algo/v1/packages', {
    modelId: model.id,
    packageNo,
    packageUri: `s3://algo-artifacts/${packageNo}.tar.gz`,
    signature: null,
    manifest,
    sbom: manifest.compliance.sbom,
  });
  const verify = await api('POST', `/api/algo/v1/packages/${encodeURIComponent(packageNo)}/verify`);
  if (verify.verifyStatus !== 'verified') {
    const failed = (verify.checks || [])
      .filter((check) => check.result === 'fail')
      .map((check) => `${check.name}: ${check.message}`)
      .join('；');
    throw new Error(`算法包校验未通过（${verify.verifyStatus}）：${failed}`);
  }
  return packageNo;
}

async function ensureAssetCommit() {
  const detail = await api('GET', `/api/algo/v1/assets/${encodeURIComponent(ALGO_CODE)}`);
  if (pick(detail.asset, 'commitSha', 'commit_sha') !== COMMIT_SHA) {
    await api('PUT', `/api/algo/v1/assets/${encodeURIComponent(ALGO_CODE)}`, {
      commitSha: COMMIT_SHA,
    });
  }
}

async function runGate(datasetId) {
  return api('POST', '/api/algo/v1/gate-runs', {
    algoCode: ALGO_CODE,
    datasetId,
    commitSha: COMMIT_SHA,
    featureVersions: [{ code: FEATURE_CODE, version: FEATURE_VERSION }],
  });
}

async function verifyApproval(gateRun) {
  const approval = await api('POST', '/api/algo/v1/approvals', {
    gateRunId: gateRun.id,
    reason: 'A2 脚本验收：门禁通过后提交审批',
  });
  const self = await fetch(`${BASE}/api/algo/v1/approvals/${approval.id}/review`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-DG-User': ADMIN.user,
      'X-DG-Role': ADMIN.role,
    },
    body: JSON.stringify({ conclusion: 'approve', comment: '自审自批应被拒绝' }),
  });
  if (self.status !== 409) {
    throw new Error(`自审自批未被拒绝，返回 ${self.status}`);
  }
  const first = await api(
    'POST',
    `/api/algo/v1/approvals/${approval.id}/review`,
    { conclusion: 'approve', comment: 'engineer 复核通过' },
    { user: 'engineer', role: 'engineer' },
  );
  if (first.conclusion !== 'pending') {
    throw new Error(`单人复核后结论应为 pending，实际 ${first.conclusion}`);
  }
  const second = await api(
    'POST',
    `/api/algo/v1/approvals/${approval.id}/review`,
    { conclusion: 'approve', comment: 'engineer2 复核通过' },
    { user: 'engineer2', role: 'engineer' },
  );
  if (second.conclusion !== 'approved') {
    throw new Error(`双人复核后结论应为 approved，实际 ${second.conclusion}`);
  }
  return approval.id;
}

async function main() {
  console.log(`[A2] 目标接口 ${BASE}，算法 ${ALGO_CODE}`);
  const model = await findModel();
  console.log(`[A2] 模型 ${model.code} v${model.version}，场景 ${model.sceneCode}`);

  await ensureFeature(model);
  await ensureAssetCommit();

  const passDataset = await ensureFrozenDataset(model, 'DS-A2-PASS', 'A2 门禁达标评估集');
  const blockDataset = await ensureFrozenDataset(model, 'DS-A2-BLOCK', 'A2 门禁不达标评估集');
  const draft = await findDataset(model, 'DS-A2-DRAFT');
  const draftDataset = draft || (await api('POST', '/api/ops/v1/scenes/datasets', {
    datasetCode: 'DS-A2-DRAFT',
    datasetName: 'A2 未冻结评估集',
    sceneCode: model.sceneCode,
    version: 1,
    windowStart: formatDateTime(WINDOW_START),
    windowEnd: formatDateTime(WINDOW_END),
    requiredPositive: 30,
    requiredNegative: 100,
    labelDefinition: 'A2 门禁验收：故意不冻结，用于 insufficient 场景',
    sourceType: 'synthetic',
    sourceRef: 'scripts/algo-a2-scenarios.mjs',
    confidence: 0.85,
    ownerName: ADMIN.user,
  }));
  console.log(`[A2] 数据集就绪：pass=${passDataset.id} block=${blockDataset.id} draft=${draftDataset.id}`);

  await registerEvaluation(model, passDataset.id, {
    accuracy: 0.86,
    recall: 0.81,
    falsePositiveRate: 0.09,
    latencyMs: 310,
  });
  await registerEvaluation(model, blockDataset.id, {
    accuracy: 0.62,
    recall: 0.55,
    falsePositiveRate: 0.28,
    latencyMs: 780,
  });

  const packageNo = await registerPackage(model, 'DS-A2-PASS', passDataset.checksum);
  console.log(`[A2] 算法包 ${packageNo} 已校验通过`);

  if (!RUN_GATES) {
    console.log('[A2] 已跳过门禁执行（--run=0）');
    return;
  }

  const passRun = await runGate(passDataset.id);
  const blockRun = await runGate(blockDataset.id);
  const insufficientRun = await runGate(draftDataset.id);

  const rows = [
    ['pass', passRun],
    ['blocked', blockRun],
    ['insufficient', insufficientRun],
  ];
  let failed = false;
  for (const [expected, run] of rows) {
    const ok = run.result === expected;
    if (!ok) failed = true;
    console.log(
      `[A2] ${ok ? 'OK  ' : 'FAIL'} 期望 ${expected}，实际 ${run.result}，门禁号 ${run.gateRunNo}，原因：${run.blockedReasonText || '—'}`,
    );
  }

  if (WITH_APPROVAL) {
    const approvalSource = await runGate(passDataset.id);
    if (approvalSource.result !== 'pass') {
      throw new Error(`审批前置门禁未通过：${approvalSource.result}`);
    }
    const approvalId = await verifyApproval(approvalSource);
    console.log(`[A2] OK   审批 ${approvalId}：自审 409、单人 pending、双人 approved 均符合预期`);
  }

  if (failed) {
    throw new Error('三态判定与预期不一致');
  }
  console.log('[A2] 三态验收完成');
}

main().catch((error) => {
  console.error(`[A2] 失败：${error.message}`);
  process.exitCode = 1;
});
