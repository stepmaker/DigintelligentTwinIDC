/**
 * I1 日志接入（方案 I1-4）
 *
 * 纯函数完成：解析 syslog 行 → 归一化 → 模板归并 → 关键字/级别识别 → 关联 CI。
 * 落库与去重由 engines/perception.js 负责，便于单测覆盖模板口径。
 */
const { createHash } = require('node:crypto');
const { OpsError } = require('../middleware/errors');

const MAX_MESSAGE_LENGTH = 1024;
const MAX_TEMPLATE_LENGTH = 512;
const SOURCE_TYPES = ['syslog', 'file', 'manual'];

const LEVEL_KEYWORDS = [
  { level: 'critical', keywords: ['kernel panic', 'panic', 'out of memory', 'oom-killer', 'no space left', 'disk failure', 'power failure', 'link down', 'hardware error', 'uncorrectable', 'fan failure', 'psu failure', '掉电', '磁盘满', '硬件故障'] },
  { level: 'major', keywords: ['error', 'failed', 'failure', 'timeout', 'unreachable', 'refused', 'denied', 'corrupt', 'degraded', '错误', '失败', '超时', '离线'] },
  { level: 'warning', keywords: ['warn', 'retry', 'retrying', 'high', 'slow', 'latency', 'threshold', 'expired', '温度过高', '告警', '重试'] },
];

function normalizeMessage(message) {
  const text = String(message ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  if (!text) throw new OpsError('OPS-4103', '日志内容不能为空', 400);
  return text.slice(0, MAX_MESSAGE_LENGTH);
}

/**
 * 解析常见 syslog（RFC3164）行：
 *   Nov 26 10:00:00 host app[123]: message
 * 解析失败时整行作为 message，host/app 为空。
 */
function parseSyslogLine(line, reference = new Date()) {
  const raw = String(line ?? '').trim();
  const match = raw.match(
    /^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\S+)\s+([^:\[]+?)(?:\[(\d+)\])?:\s*(.*)$/,
  );
  if (!match) {
    const message = normalizeMessage(raw);
    return { time: null, host: null, app: null, pid: null, message };
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months.indexOf(match[1]);
  const parsed = new Date(
    reference.getFullYear(),
    month < 0 ? reference.getMonth() : month,
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  return {
    time: Number.isNaN(parsed.getTime()) ? null : parsed,
    host: match[6],
    app: match[7].trim(),
    pid: match[8] ? Number(match[8]) : null,
    message: normalizeMessage(match[9]),
  };
}

/** 将易变片段替换为占位符，得到稳定模板 */
function extractTemplate(message) {
  let text = String(message ?? '');
  text = text.replace(/^\s*[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s*/, '');
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>');
  text = text.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>');
  text = text.replace(/\b0x[0-9a-f]+\b/gi, '<hex>');
  text = text.replace(/\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>');
  text = text.replace(/\b\d{8,}\b/g, '<id>');
  text = text.replace(/\b\d+(?:\.\d+)?%?\b/g, '<num>');
  return normalizeMessage(text).slice(0, MAX_TEMPLATE_LENGTH);
}

function templateKey(template) {
  return createHash('sha256').update(String(template), 'utf8').digest('hex').slice(0, 32);
}

function rawHash(line) {
  return createHash('sha256').update(String(line), 'utf8').digest('hex');
}

function detectLevel(message) {
  const text = String(message || '').toLowerCase();
  for (const rule of LEVEL_KEYWORDS) {
    for (const keyword of rule.keywords) {
      if (text.includes(keyword.toLowerCase())) return { level: rule.level, keyword };
    }
  }
  return { level: 'info', keyword: null };
}

/**
 * 关联 CI：优先匹配管理 IP，其次匹配资产名/主机名。
 * @param {string} text
 * @param {Array<{assetId, assetName?, assetCode?, host?, ip?}>} assets
 */
function resolveAssetId(text, assets = []) {
  const content = String(text || '').toLowerCase();
  if (!content) return null;
  for (const asset of assets) {
    for (const key of [asset.ip, asset.host]) {
      if (key && content.includes(String(key).toLowerCase())) return asset.assetId;
    }
  }
  for (const asset of assets) {
    for (const key of [asset.assetName, asset.assetCode]) {
      if (!key) continue;
      const token = String(key).toLowerCase();
      if (token.length >= 3 && content.includes(token)) return asset.assetId;
    }
  }
  return null;
}

/**
 * 单行日志 → 待落库事件。
 * @param {string} line
 * @param {{sourceType?: string, assets?: Array, reference?: Date, datacenterCode?: string}} options
 */
function buildLogEvent(line, options = {}) {
  const sourceType = options.sourceType || 'manual';
  if (!SOURCE_TYPES.includes(sourceType)) {
    throw new OpsError('OPS-4103', `不支持的日志来源: ${sourceType}`, 400);
  }
  const parsed = sourceType === 'syslog'
    ? parseSyslogLine(line, options.reference)
    : { time: null, host: null, app: null, pid: null, message: normalizeMessage(line) };
  const template = extractTemplate(parsed.message);
  const levelInfo = detectLevel(parsed.message);
  const assetId = resolveAssetId(`${parsed.host || ''} ${parsed.message}`, options.assets || []);
  return {
    sourceType,
    host: parsed.host,
    app: parsed.app,
    pid: parsed.pid,
    message: parsed.message,
    template,
    templateKey: templateKey(template),
    level: levelInfo.level,
    keyword: levelInfo.keyword,
    assetId,
    eventTime: parsed.time || options.reference || new Date(),
    rawHash: rawHash(`${parsed.host || ''}|${parsed.message}`),
  };
}

module.exports = {
  MAX_MESSAGE_LENGTH,
  MAX_TEMPLATE_LENGTH,
  SOURCE_TYPES,
  LEVEL_KEYWORDS,
  normalizeMessage,
  parseSyslogLine,
  extractTemplate,
  templateKey,
  rawHash,
  detectLevel,
  resolveAssetId,
  buildLogEvent,
};
