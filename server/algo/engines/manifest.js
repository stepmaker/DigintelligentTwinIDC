/**
 * 算法包 manifest 解析与校验（方案 4.2 / A1-F8）
 *
 * 分层约定：
 *   - validateManifest：纯结构校验，不访问数据库，返回逐项错误；
 *   - validateManifestSemantics：语义校验，特征必须存在且启用、数据集必须已冻结且校验和一致；
 *   - kindFromModelType：ops_model.model_type → algo_asset.kind 的唯一映射口径。
 *
 * 任何一项不通过都必须阻断，禁止用默认值补齐。
 */
const { createHash } = require('node:crypto');
const { OpsError } = require('../../ops/middleware/errors');
const {
  ALGO_KINDS,
  RISK_LEVELS,
  EXEC_MODES,
  EXEC_MODE_RANK,
  EXEC_MODE_CEILING,
} = require('../constants');

const RUNTIME_TYPES = ['internal-http', 'external-http', 'builtin'];

/** 自报指标白名单，未登记指标不允许作为门禁依据 */
const METRIC_CODES = [
  'accuracy',
  'precision',
  'recall',
  'f1',
  'auc',
  'mae',
  'rmse',
  'mape',
  'p95_latency_ms',
  'latency_ms',
  'throughput_qps',
];

/** ops_model.model_type → algo_asset.kind（statistical 归入 ml，禁止另造枚举） */
const MODEL_TYPE_TO_KIND = {
  rule: 'rule',
  statistical: 'ml',
  ml: 'ml',
  external: 'external',
};

const ALGO_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,64}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
const ENTRYPOINT_PATTERN = /^(GET|POST|PUT)\s+\/\S+$/;

function kindFromModelType(modelType) {
  return MODEL_TYPE_TO_KIND[modelType] || null;
}

/** 解析 manifest：接受对象或 JSON 字符串 */
function parseManifest(input) {
  if (input === undefined || input === null || input === '') {
    throw new OpsError('OPS-4001', 'manifest 必填', 400);
  }
  if (typeof input === 'string') {
    try {
      return JSON.parse(input);
    } catch {
      throw new OpsError('OPS-4001', 'manifest 不是合法 JSON', 400);
    }
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new OpsError('OPS-4001', 'manifest 必须是 JSON 对象', 400);
  }
  return input;
}

/** 依赖清单校验和：统一换行为 LF 并去首尾空白，保证跨平台可复现 */
function computeRequirementsChecksum(requirements) {
  const normalized = String(requirements || '')
    .replace(/\r\n?/g, '\n')
    .trim();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveInt(value) {
  return Number.isInteger(Number(value)) && Number(value) > 0;
}

function validateFeatures(features, errors) {
  if (!Array.isArray(features) || features.length === 0) {
    errors.push({ field: 'features', message: 'features 必须为非空数组' });
    return;
  }
  const seen = new Set();
  features.forEach((feature, index) => {
    const field = `features[${index}]`;
    if (!feature || typeof feature !== 'object') {
      errors.push({ field, message: '特征项必须是对象 {code, version}' });
      return;
    }
    if (!ALGO_CODE_PATTERN.test(String(feature.code || ''))) {
      errors.push({ field: `${field}.code`, message: '特征编码格式非法' });
    } else if (seen.has(feature.code)) {
      errors.push({ field: `${field}.code`, message: `特征编码重复：${feature.code}` });
    } else {
      seen.add(feature.code);
    }
    if (!isPositiveInt(feature.version)) {
      errors.push({ field: `${field}.version`, message: '特征版本必须为正整数' });
    }
  });
}

function validateDatasets(datasets, errors) {
  if (!Array.isArray(datasets) || datasets.length === 0) {
    errors.push({ field: 'datasets', message: 'datasets 必须为非空数组' });
    return;
  }
  datasets.forEach((dataset, index) => {
    const field = `datasets[${index}]`;
    if (!dataset || typeof dataset !== 'object') {
      errors.push({ field, message: '数据集项必须是对象 {dataset_code, version, checksum}' });
      return;
    }
    if (!isNonEmptyString(dataset.dataset_code)) {
      errors.push({ field: `${field}.dataset_code`, message: 'dataset_code 必填' });
    }
    if (!isPositiveInt(dataset.version)) {
      errors.push({ field: `${field}.version`, message: '数据集版本必须为正整数' });
    }
    if (!SHA256_PATTERN.test(String(dataset.checksum || ''))) {
      errors.push({ field: `${field}.checksum`, message: '数据集 checksum 必须为 64 位十六进制' });
    }
  });
}

function validateMetrics(metrics, errors) {
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) {
    errors.push({ field: 'metrics', message: 'metrics 必须为对象' });
    return;
  }
  const keys = Object.keys(metrics);
  if (keys.length === 0) {
    errors.push({ field: 'metrics', message: 'metrics 至少声明一个自报指标' });
    return;
  }
  for (const key of keys) {
    if (!METRIC_CODES.includes(key)) {
      errors.push({ field: `metrics.${key}`, message: `未登记的自报指标：${key}` });
      continue;
    }
    if (!Number.isFinite(Number(metrics[key]))) {
      errors.push({ field: `metrics.${key}`, message: '指标值必须为数字' });
    }
  }
}

/**
 * 纯结构校验（不访问数据库）
 * @param {object} manifest 已解析的 manifest
 * @param {object} [options]
 * @param {string} [options.expectedAlgoCode] 期望的算法编码（取自 ops_model.model_code）
 * @param {string} [options.expectedVersion] 期望版本（取自 ops_model.version）
 * @param {string} [options.expectedKind] 期望类别（由 model_type 映射）
 * @returns {{ valid: boolean, errors: Array<{field: string, message: string}> }}
 */
function validateManifest(manifest, options = {}) {
  const errors = [];
  const value = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : {};

  if (!ALGO_CODE_PATTERN.test(String(value.algo_code || ''))) {
    errors.push({ field: 'algo_code', message: 'algo_code 缺失或格式非法' });
  } else if (options.expectedAlgoCode && value.algo_code !== options.expectedAlgoCode) {
    errors.push({
      field: 'algo_code',
      message: `manifest 的 algo_code 必须与模型编码 ${options.expectedAlgoCode} 一致`,
    });
  }

  if (!VERSION_PATTERN.test(String(value.version || ''))) {
    errors.push({ field: 'version', message: 'version 必须符合语义化版本格式' });
  } else if (options.expectedVersion && value.version !== options.expectedVersion) {
    errors.push({
      field: 'version',
      message: `manifest 的 version 必须与模型版本 ${options.expectedVersion} 一致`,
    });
  }

  if (!ALGO_KINDS.includes(value.kind)) {
    errors.push({ field: 'kind', message: `kind 必须为 ${ALGO_KINDS.join('/')}` });
  } else if (options.expectedKind && value.kind !== options.expectedKind) {
    errors.push({
      field: 'kind',
      message: `kind 必须由模型类型映射为 ${options.expectedKind}`,
    });
  }

  if (!RUNTIME_TYPES.includes(value.runtime_type)) {
    errors.push({ field: 'runtime_type', message: `runtime_type 必须为 ${RUNTIME_TYPES.join('/')}` });
  }

  if (!ENTRYPOINT_PATTERN.test(String(value.entrypoint || ''))) {
    errors.push({ field: 'entrypoint', message: 'entrypoint 形如 "POST /predict"' });
  }

  if (!isNonEmptyString(value.env_baseline) || String(value.env_baseline).length > 128) {
    errors.push({ field: 'env_baseline', message: 'env_baseline 必填且不超过 128 字符' });
  }

  const riskLevel = Number(value.risk_level);
  if (!RISK_LEVELS.includes(riskLevel)) {
    errors.push({ field: 'risk_level', message: 'risk_level 必须为 1/2/3' });
  }
  if (!EXEC_MODES.includes(value.exec_mode)) {
    errors.push({ field: 'exec_mode', message: `exec_mode 必须为 ${EXEC_MODES.join('/')}` });
  }
  if (
    RISK_LEVELS.includes(riskLevel)
    && EXEC_MODES.includes(value.exec_mode)
    && EXEC_MODE_RANK[value.exec_mode] > EXEC_MODE_RANK[EXEC_MODE_CEILING[riskLevel]]
  ) {
    errors.push({
      field: 'exec_mode',
      message: `风险等级 ${riskLevel} 的执行模式上限为 ${EXEC_MODE_CEILING[riskLevel]}`,
    });
  }

  validateFeatures(value.features, errors);
  validateDatasets(value.datasets, errors);
  validateMetrics(value.metrics, errors);

  if (!isNonEmptyString(value.requirements) || String(value.requirements).length > 8192) {
    errors.push({ field: 'requirements', message: 'requirements 必填且不超过 8192 字符' });
  }

  // 一级风险必须可归因：归因接口或规则追溯说明二选一
  if (riskLevel === 1) {
    const explainEndpoint = value.explain_endpoint;
    const explain = value.explain;
    const hasEndpoint = isNonEmptyString(explainEndpoint)
      && ENTRYPOINT_PATTERN.test(String(explainEndpoint));
    const hasExplain = isNonEmptyString(explain)
      || (explain && typeof explain === 'object' && isNonEmptyString(explain.method));
    if (!hasEndpoint && !hasExplain) {
      errors.push({ field: 'explain', message: '一级风险算法必须声明 explain_endpoint 或 explain' });
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 语义校验：特征与数据集必须能在智慧运维台账中解析
 * @param {object} manifest
 * @param {object} options
 * @param {Function} [options.queryFn] 查询函数（默认运维库连接池）
 * @param {string} [options.sceneCode] 模型所属场景，特征允许通用（scene_code 为空）
 */
async function validateManifestSemantics(manifest, options = {}) {
  const queryFn = options.queryFn || require('../db').query;
  const errors = [];
  const features = Array.isArray(manifest?.features) ? manifest.features : [];
  const datasets = Array.isArray(manifest?.datasets) ? manifest.datasets : [];

  if (features.length > 0) {
    const codes = [...new Set(features.map((feature) => String(feature.code)))];
    const placeholders = codes.map(() => '?').join(', ');
    const rows = await queryFn(
      `SELECT feature_code, version, status, scene_code
         FROM ops_feature
        WHERE deleted = 0 AND feature_code IN (${placeholders})`,
      codes,
    );
    const byCode = new Map();
    for (const row of rows) {
      if (!byCode.has(row.feature_code)) byCode.set(row.feature_code, []);
      byCode.get(row.feature_code).push(row);
    }
    for (const feature of features) {
      const versions = byCode.get(String(feature.code)) || [];
      if (versions.length === 0) {
        errors.push({
          field: `features.${feature.code}`,
          message: `特征 ${feature.code} 未在智慧运维特征清单登记`,
        });
        continue;
      }
      const matched = versions.find((row) => Number(row.version) === Number(feature.version));
      if (!matched) {
        errors.push({
          field: `features.${feature.code}`,
          message: `特征 ${feature.code} 不存在版本 ${feature.version}`,
        });
        continue;
      }
      if (Number(matched.status) !== 1) {
        errors.push({
          field: `features.${feature.code}`,
          message: `特征 ${feature.code} v${feature.version} 已停用`,
        });
      }
      if (
        options.sceneCode
        && matched.scene_code
        && matched.scene_code !== options.sceneCode
      ) {
        errors.push({
          field: `features.${feature.code}`,
          message: `特征 ${feature.code} 不属于场景 ${options.sceneCode}`,
        });
      }
    }
  }

  if (datasets.length > 0) {
    const codes = [...new Set(datasets.map((dataset) => String(dataset.dataset_code)))];
    const placeholders = codes.map(() => '?').join(', ');
    const rows = await queryFn(
      `SELECT dataset_code, version, status, checksum
         FROM ops_scene_dataset
        WHERE deleted = 0 AND dataset_code IN (${placeholders})`,
      codes,
    );
    const byCode = new Map();
    for (const row of rows) {
      if (!byCode.has(row.dataset_code)) byCode.set(row.dataset_code, []);
      byCode.get(row.dataset_code).push(row);
    }
    for (const dataset of datasets) {
      const versions = byCode.get(String(dataset.dataset_code)) || [];
      const matched = versions.find((row) => Number(row.version) === Number(dataset.version));
      if (!matched) {
        errors.push({
          field: `datasets.${dataset.dataset_code}`,
          message: `数据集 ${dataset.dataset_code} v${dataset.version} 不存在`,
        });
        continue;
      }
      if (matched.status !== 'frozen') {
        errors.push({
          field: `datasets.${dataset.dataset_code}`,
          message: `数据集 ${dataset.dataset_code} v${dataset.version} 未冻结，禁止用于门禁与发布`,
        });
      }
      if (
        matched.checksum
        && String(matched.checksum).toLowerCase() !== String(dataset.checksum).toLowerCase()
      ) {
        errors.push({
          field: `datasets.${dataset.dataset_code}`,
          message: `数据集 ${dataset.dataset_code} 校验和与台账不一致`,
        });
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/** 列表页使用的 manifest 摘要，避免整包 JSON 进入表格 */
function summarizeManifest(manifest) {
  const value = manifest && typeof manifest === 'object' ? manifest : {};
  return {
    algoCode: value.algo_code || null,
    version: value.version || null,
    kind: value.kind || null,
    runtimeType: value.runtime_type || null,
    entrypoint: value.entrypoint || null,
    envBaseline: value.env_baseline || null,
    riskLevel: value.risk_level ?? null,
    execMode: value.exec_mode || null,
    featureCount: Array.isArray(value.features) ? value.features.length : 0,
    datasetCount: Array.isArray(value.datasets) ? value.datasets.length : 0,
    metrics: value.metrics && typeof value.metrics === 'object' ? value.metrics : {},
    requirementsLength: isNonEmptyString(value.requirements) ? value.requirements.length : 0,
    explainEndpoint: value.explain_endpoint || null,
  };
}

module.exports = {
  RUNTIME_TYPES,
  METRIC_CODES,
  MODEL_TYPE_TO_KIND,
  kindFromModelType,
  parseManifest,
  validateManifest,
  validateManifestSemantics,
  summarizeManifest,
  computeRequirementsChecksum,
};
