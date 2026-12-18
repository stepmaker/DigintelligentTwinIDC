/**
 * T3 扫描导入校验引擎（方案 §10.4）
 *
 * 平台不执行扫描，只接收外部扫描结果。导入前必须校验：
 *   1. 必填字段齐全（scan_no / target / scanner / scan_time / evidence_checksum）；
 *   2. evidence_checksum 为 64 位小写 hex，且等于导入内容（剔除校验和字段后）的 sha256，
 *      防止传输/落库过程被篡改；
 *   3. sbom / licenses / cves 三段 JSON 各自体积 ≤ TECH_SCAN_MAX_BYTES，总体 ≤ TECH_SCAN_MAX_BATCH_BYTES；
 *   4. scan_time 不能晚于当前时间（防未来扫描）；
 *   5. scan_no 格式合法（重复批次由模块层查库判定，返回 TECH-4091）。
 *
 * 查询函数可注入，便于单元测试不依赖 MySQL。
 */
const crypto = require('crypto');
const { OpsError } = require('../../ops/middleware/errors');
const { getTechConfig } = require('../config');

const SCAN_NO_PATTERN = /^SCAN-[A-Za-z0-9._-]{3,64}$/;
const TARGET_TYPES = new Set(['image', 'package', 'code', 'container']);
const SCANNER_MAX = 64;
const TARGET_REF_MAX = 255;
const EVIDENCE_PATTERN = /^[0-9a-f]{64}$/;

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function byteLength(value) {
  return Buffer.byteLength(String(value ?? ''), 'utf8');
}

/**
 * 计算导入内容的证据校验和：
 * 剔除 evidenceChecksum 字段后，对剩余键按字典序排序做 JSON 序列化，再取 sha256。
 * 客户端与服务端共用此口径，避免循环依赖。
 */
function computeScanEvidenceChecksum(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new OpsError('OPS-4001', '扫描导入内容必须为 JSON 对象', 400);
  }
  const clone = { ...payload };
  delete clone.evidenceChecksum;
  const canonical = JSON.stringify(clone, Object.keys(clone).sort());
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function toDatetime(value) {
  if (!hasValue(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 校验扫描导入载荷。
 * @param {object} raw 已由 express JSON 中间件解析的对象
 * @returns {{valid:boolean, errors:string[], parsed:object|null}}
 */
function validateScanImport(raw = {}, options = {}) {
  const config = options.config || getTechConfig();
  const maxBytes = config.scan.maxBytes;
  const maxBatchBytes = config.scan.maxBatchBytes;
  const errors = [];
  const parsed = {};

  // 1. 必填字段
  if (!hasValue(raw.scanNo)) errors.push('scanNo 不能为空');
  else if (!SCAN_NO_PATTERN.test(String(raw.scanNo).trim())) {
    errors.push(`scanNo 格式非法，需匹配 ${SCAN_NO_PATTERN}`);
  } else parsed.scanNo = String(raw.scanNo).trim();

  if (!hasValue(raw.targetType)) errors.push('targetType 不能为空');
  else if (!TARGET_TYPES.has(String(raw.targetType).trim())) {
    errors.push(`targetType 取值非法，允许：${[...TARGET_TYPES].join('/')}`);
  } else parsed.targetType = String(raw.targetType).trim();

  if (!hasValue(raw.targetRef)) errors.push('targetRef 不能为空');
  else parsed.targetRef = String(raw.targetRef).trim().slice(0, TARGET_REF_MAX);

  if (!hasValue(raw.scanner)) errors.push('scanner 不能为空');
  else parsed.scanner = String(raw.scanner).trim().slice(0, SCANNER_MAX);

  const scanTime = toDatetime(raw.scanTime);
  if (!hasValue(raw.scanTime)) errors.push('scanTime 不能为空');
  else if (!scanTime) errors.push('scanTime 不是合法日期时间');
  else parsed.scanTime = scanTime;

  // 2. evidence_checksum 格式与内容一致性
  const evidence = hasValue(raw.evidenceChecksum) ? String(raw.evidenceChecksum).trim().toLowerCase() : '';
  if (!evidence) {
    errors.push('evidenceChecksum 不能为空');
  } else if (!EVIDENCE_PATTERN.test(evidence)) {
    errors.push('evidenceChecksum 必须为 64 位十六进制（sha256）');
  } else {
    let expected = '';
    try {
      expected = computeScanEvidenceChecksum(raw);
    } catch (error) {
      errors.push(error.message);
    }
    if (expected && expected !== evidence) {
      errors.push('evidenceChecksum 校验失败：导入内容已损坏或校验和不匹配');
    }
    parsed.evidenceChecksum = evidence;
  }

  // 3. 体积校验：三段各自 ≤ maxBytes，总体 ≤ maxBatchBytes
  const segments = [
    { key: 'sbom', value: raw.sbom },
    { key: 'licenses', value: raw.licenses },
    { key: 'cves', value: raw.cves },
  ];
  let totalBytes = 0;
  for (const seg of segments) {
    if (seg.value === undefined || seg.value === null) {
      parsed[seg.key] = null;
      continue;
    }
    let serialized;
    try {
      serialized = JSON.stringify(seg.value);
    } catch {
      errors.push(`${seg.key} 无法序列化为 JSON`);
      continue;
    }
    const len = byteLength(serialized);
    totalBytes += len;
    if (len > maxBytes) {
      errors.push(`${seg.key} 体积 ${len} 字节超过上限 ${maxBytes} 字节`);
    }
    parsed[seg.key] = seg.value;
  }
  if (totalBytes > maxBatchBytes) {
    errors.push(`扫描批次总体积 ${totalBytes} 字节超过上限 ${maxBatchBytes} 字节`);
  }

  // 4. scan_time 不能是未来
  if (scanTime && scanTime.getTime() > Date.now() + 1000) {
    errors.push('scanTime 不能是未来时间');
  }

  // 可选字段清洗
  if (hasValue(raw.targetDigest)) parsed.targetDigest = String(raw.targetDigest).trim().slice(0, 128);
  if (hasValue(raw.scannerVersion)) parsed.scannerVersion = String(raw.scannerVersion).trim().slice(0, 32);
  if (hasValue(raw.ruleVersion)) parsed.ruleVersion = String(raw.ruleVersion).trim().slice(0, 32);
  if (hasValue(raw.source)) parsed.source = String(raw.source).trim().slice(0, 16);

  return {
    valid: errors.length === 0,
    errors,
    parsed: errors.length === 0 ? parsed : null,
  };
}

module.exports = {
  SCAN_NO_PATTERN,
  TARGET_TYPES,
  EVIDENCE_PATTERN,
  computeScanEvidenceChecksum,
  validateScanImport,
};
