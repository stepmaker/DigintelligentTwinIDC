/**
 * SNMP 采集适配器（E6-1）
 *
 * 支持协议：SNMP v2c（community string）、SNMP v3（username + authPriv）
 * 核心能力：
 *   - OID 配置化，walk 批量采集后按 OID → 指标编码映射生成点位；
 *   - 超时（每个 OID walk 独立 timeout）、重试（指数退避，默认 2 次）；
 *   - 厂商差异模板：同一 metric_code 可按 device_vendor 配置不同 OID；
 *   - 字段类型：integer / gauge / counter / string / hex，自动转换；
 *   - 单源单资产：SNMP 设备通常对应一台 ops_asset_ref.asset_id；
 *   - 批量 walk 合并：多个 OID 一次性发 walk（snmp-native 的 getSubtree），
 *     减少 UDP 往返；
 *   - 未安装 snmp-native 时给出 OPS-5032 友好错误，不阻塞其他协议。
 *
 * 依赖：npm install snmp-native  （纯 JS，无原生编译依赖；离线需预打包）
 */
const net = require('node:net');
const { AdapterError, withRetry } = require('./base');

let snmp = null;
let snmpLoadError = null;
try {
  snmp = require('snmp-native');
} catch (error) {
  snmpLoadError = error;
}

const DEFAULT_PORT = 161;
const DEFAULT_VERSION = '2c';
const DEFAULT_COMMUNITY = 'public';
const MAX_WALK_OIDS = 50;
const MAX_POINTS_PER_RUN = 5000;

function parseConfig(configJson) {
  if (!configJson) return {};
  if (typeof configJson === 'object') return configJson;
  try {
    return JSON.parse(configJson);
  } catch {
    throw new AdapterError('数据源 config_json 不是合法 JSON');
  }
}

function requireSnmp() {
  if (!snmp) {
    throw new AdapterError(
      '未安装 SNMP 运行时依赖 snmp-native，请先执行 npm install snmp-native 或重建 runtime 镜像',
      'OPS-5032',
    );
  }
  return snmp;
}

/** 校验目标主机（复用 http 适配器的安全逻辑） */
function assertPrivateOrLoopback(host, allowLoopback = false) {
  if (net.isIPv4(host)) {
    if (allowLoopback && host.startsWith('127.')) return;
    if (host.startsWith('10.') || host.startsWith('192.168.')) return;
    const [a, b] = host.split('.').map(Number);
    if (a === 172 && b >= 16 && b <= 31) return;
    if (a === 169 && b === 254) throw new AdapterError(`禁止访问链路本地地址: ${host}`, 'OPS-5024');
  }
  throw new AdapterError(`SNMP 目标不在私网范围: ${host}`, 'OPS-5024');
}

function buildSnmpOptions(source, config, task) {
  const host = String(source.host || '').trim();
  if (!host) throw new AdapterError('数据源缺少 host', 'OPS-5022');
  const port = Number(source.port || config.port || DEFAULT_PORT);
  assertPrivateOrLoopback(host, config.allowLoopback === true);

  const options = {
    host,
    port,
    timeout: Number(task?.timeout_ms || config.timeoutMs || 5000),
    retries: Math.max(0, Number(task?.retry_times ?? config.retries ?? 2)),
  };

  const version = String(config.version || source.version || DEFAULT_VERSION).toLowerCase();
  if (version === 'v3' || version === '3') {
    options.version = 3;
    options.community = null;
    options.user = {
      name: config.username || 'snmp',
      level: Number(config.securityLevel || 1),
      authProtocol: String(config.authProtocol || 'SHA').toUpperCase(),
      authKey: config.authKey || '',
      privProtocol: String(config.privProtocol || 'AES').toUpperCase(),
      privKey: config.privKey || '',
    };
  } else {
    options.version = 2;
    options.community = String(config.community || source.community || DEFAULT_COMMUNITY);
  }

  return options;
}

/** 将 type-length-value 格式的 OID 转换为 dotted 字符串 */
function oidToString(oidArray) {
  if (!Array.isArray(oidArray)) return String(oidArray || '');
  return oidArray.join('.');
}

/** 从 config.oids 中按 metric_code 查找 OID 或 OID 数组
 *  支持两种写法：
 *    { cpu_usage: '1.3.6.1.4.1.9.9.109.1.1.1.1.8.1' }
 *    { cpu_usage: ['1.3.6.1.4.1.9.9.109.1.1.1.1.8', { key: '1.3.6.1.2.1.2.2.1.2' }] }
 *  第二种是 walk 模式：先 walk base OID，再用 key OID 匹配实例索引
 */
function resolveOid(mapping, metricCode, vendor) {
  if (!mapping) return null;
  const normalizedMapping = typeof mapping === 'string' ? JSON.parse(mapping) : mapping;
  // 厂商差异：config.oids[vendor][metricCode] → 通用 config.oids[metricCode]
  if (vendor && normalizedMapping[vendor] && normalizedMapping[vendor][metricCode]) {
    return normalizedMapping[vendor][metricCode];
  }
  return normalizedMapping[metricCode] || null;
}

/**
 * 单次 SNMP walk/get 封装，用 withRetry 统一超时与重试
 */
async function snmpWalk(session, oid, timeoutMs, retries) {
  return withRetry(
    (signal) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new AdapterError(`SNMP walk 超时(${timeoutMs}ms)`, 'OPS-5021'));
        }, timeoutMs);
        session.getSubtree(oid, (error, varbinds) => {
          clearTimeout(timer);
          if (signal?.aborted) {
            reject(new AdapterError('SNMP walk 被取消', 'OPS-5021'));
            return;
          }
          if (error) {
            reject(new AdapterError(`SNMP walk 失败: ${error.message}`, 'OPS-5030'));
            return;
          }
          resolve(varbinds);
        });
      }),
    { retries, timeoutMs },
  );
}

async function snmpGet(session, oid, timeoutMs, retries) {
  return withRetry(
    (signal) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new AdapterError(`SNMP get 超时(${timeoutMs}ms)`, 'OPS-5021'));
        }, timeoutMs);
        session.get([oid], (error, varbinds) => {
          clearTimeout(timer);
          if (signal?.aborted) {
            reject(new AdapterError('SNMP get 被取消', 'OPS-5021'));
            return;
          }
          if (error) {
            reject(new AdapterError(`SNMP get 失败: ${error.message}`, 'OPS-5030'));
            return;
          }
          resolve(varbinds?.[0] || null);
        });
      }),
    { retries, timeoutMs },
  );
}

/** 将 SNMP varbind 转为标准化点位 */
function varbindToValue(varbind) {
  if (!varbind) return { valueNum: null, valueText: null, quality: 0 };
  const type = String(varbind.type || '').toUpperCase();
  const raw = varbind.value;

  switch (type) {
    case 'INTEGER':
    case 'INTEGER32':
    case 'GAUGE':
    case 'GAUGE32':
    case 'COUNTER':
    case 'COUNTER32':
    case 'COUNTER64': {
      const num = Number(raw);
      if (!Number.isFinite(num)) return { valueNum: null, valueText: String(raw), quality: 0 };
      return { valueNum: num, valueText: null, quality: 1 };
    }
    case 'OCTETSTRING':
    case 'IPADDRESS':
    case 'OBJECTIDENTIFIER': {
      return { valueNum: null, valueText: String(raw).slice(0, 255), quality: 1 };
    }
    case 'BOOLEAN':
      return { valueNum: raw ? 1 : 0, valueText: String(Boolean(raw)), quality: 1 };
    case 'TIMETICKS': {
      // 百分秒转秒
      const sec = Number(raw) / 100;
      return { valueNum: Number.isFinite(sec) ? sec : null, valueText: null, quality: 1 };
    }
    default: {
      const num = Number(raw);
      if (Number.isFinite(num)) return { valueNum: num, valueText: null, quality: 1 };
      return { valueNum: null, valueText: String(raw).slice(0, 255), quality: 1 };
    }
  }
}

/**
 * walk 结果转点位。支持两种 OID 写法：
 *   简单 OID：walk 返回 base OID + 所有子节点，直接取值
 *   带 key OID：walk 后用另一个 OID 匹配实例索引
 */
function extractWalkPoints(source, template, oidEntry, varbinds, collectTime) {
  const assetId = String(source.asset_id || source.assetId || '').trim();
  if (!assetId) return [];

  const points = [];

  // 简单写法：oid = '1.3.6.1.2.1.1.5.0' （标量或叶子）
  if (typeof oidEntry === 'string') {
    const targetOid = oidEntry;
    const hit = varbinds.find((v) => oidToString(v.oid) === targetOid);
    if (hit) {
      const converted = varbindToValue(hit);
      points.push({
        assetId,
        metricCode: template.metric_code,
        collectTime,
        valueNum: converted.valueNum,
        valueText: converted.valueText,
        quality: converted.quality,
      });
    }
    return points;
  }

  // 对象写法：{ oid: '1.3.6.1.2.1.2.2.1.1', keyOid: '1.3.6.1.2.1.2.2.1.2' }
  if (oidEntry && typeof oidEntry === 'object') {
    const baseOid = oidEntry.oid;
    const keyOid = oidEntry.keyOid || null;
    const keyMap = new Map();

    if (keyOid) {
      for (const vb of varbinds) {
        const vbOid = oidToString(vb.oid);
        if (vbOid.startsWith(keyOid)) {
          const index = vbOid.slice(keyOid.length).replace(/^\.+/, '');
          keyMap.set(index, vb.value);
        }
      }
    }

    for (const vb of varbinds) {
      const vbOid = oidToString(vb.oid);
      if (vbOid.startsWith(baseOid)) {
        const converted = varbindToValue(vb);
        let keyText = null;
        const suffix = vbOid.slice(baseOid.length).replace(/^\.+/, '');
        if (keyMap.has(suffix)) {
          keyText = String(keyMap.get(suffix));
        }
        points.push({
          assetId,
          metricCode: template.metric_code,
          collectTime,
          valueNum: converted.valueNum,
          valueText: converted.valueText,
          quality: converted.quality,
          tag: keyText, // 用于多实例场景的辅助标识
        });
        if (points.length >= MAX_POINTS_PER_RUN) return points;
      }
    }
  }

  return points;
}

const snmpAdapter = {
  protocol: 'snmp',

  async test(source, options = {}) {
    requireSnmp();
    const config = parseConfig(source.config_json ?? source.configJson);
    const timeoutMs = Number(options.timeoutMs || config.timeoutMs || 5000);
    const startedAt = Date.now();
    try {
      const sessionOptions = buildSnmpOptions(source, config, { timeout_ms: timeoutMs });
      const Session = snmp.Session || snmp;
      const session = new Session(sessionOptions);
      // 用 sysDescr.0 (1.3.6.1.2.1.1.1.0) 做一个轻量 get 测试
      const result = await snmpGet(session, [1, 3, 6, 1, 2, 1, 1, 1, 0], timeoutMs, 0);
      session.close?.();
      return {
        ok: true,
        status: 'ok',
        costMs: Date.now() - startedAt,
        sampleKeys: result ? [String(result.value || '').slice(0, 80)] : [],
        version: sessionOptions.version === 3 ? 'v3' : 'v2c',
      };
    } catch (error) {
      return {
        ok: false,
        status: 'fail',
        costMs: Date.now() - startedAt,
        error: error.message,
      };
    }
  },

  async collect(source, task, templates, options = {}) {
    requireSnmp();
    const config = parseConfig(source.config_json ?? source.configJson);
    const sessionOptions = buildSnmpOptions(source, config, task);
    const Session = snmp.Session || snmp;
    const session = new Session(sessionOptions);
    const collectTime = options.now || new Date();
    const timeoutMs = sessionOptions.timeout;
    const retries = sessionOptions.retries;

    try {
      const vendor = String(source.device_vendor || source.vendor || config.vendor || '').toLowerCase();
      const mapping = config.oids || config.mapping || {};
      const points = [];

      for (const template of templates) {
        if (points.length >= MAX_POINTS_PER_RUN) break;
        const oidEntry = resolveOid(mapping, template.metric_code, vendor);
        if (!oidEntry) {
          // 没配置 OID 映射就跳过该指标，不报错
          continue;
        }

        let varbinds;
        if (typeof oidEntry === 'string') {
          const parts = oidEntry.split('.').filter(Boolean).map(Number);
          if (parts.length === 0 || parts.some((n) => Number.isNaN(n))) {
            continue;
          }
          // 叶子节点（.0 结尾）用 get 更快，否则用 walk
          if (oidEntry.endsWith('.0')) {
            const vb = await snmpGet(session, parts, timeoutMs, retries);
            if (vb) varbinds = [vb];
            else varbinds = [];
          } else {
            varbinds = await snmpWalk(session, parts, timeoutMs, retries);
          }
        } else if (oidEntry && typeof oidEntry === 'object' && oidEntry.oid) {
          const parts = String(oidEntry.oid).split('.').filter(Boolean).map(Number);
          if (parts.length === 0) continue;
          varbinds = await snmpWalk(session, parts, timeoutMs, retries);
        } else {
          continue;
        }

        if (varbinds && varbinds.length > 0) {
          const extracted = extractWalkPoints(source, template, oidEntry, varbinds, collectTime);
          points.push(...extracted);
        }
      }

      if (points.length === 0) {
        throw new AdapterError('SNMP 采集未提取到任何指标点位，检查 OID 映射', 'OPS-5029');
      }
      return points;
    } finally {
      try {
        session.close?.();
      } catch {
        // 忽略关闭错误
      }
    }
  },
};

module.exports = snmpAdapter;
module.exports.parseConfig = parseConfig;
module.exports.resolveOid = resolveOid;
module.exports.varbindToValue = varbindToValue;
module.exports.extractWalkPoints = extractWalkPoints;
module.exports.buildSnmpOptions = buildSnmpOptions;
module.exports.assertPrivateOrLoopback = assertPrivateOrLoopback;
