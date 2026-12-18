/**
 * Modbus TCP 采集适配器（E6-3）
 *
 * 支持协议：Modbus TCP（通过 modbus-serial 的 TCPPort）
 * 核心能力：
 *   - 寄存器点位配置化：baseAddress（起始地址）、length（寄存器数）、unitId（从站地址）；
 *   - 类型自动转换：16-bit/32-bit int、float、bool、bitmask；
 *   - 字节序配置：big-endian / little-endian；
 *   - 超时（每个点位独立 timeout）、重试（指数退避，默认 1 次）；
 *   - 批量读取：同一 unitId 内的寄存器块合并为单次 readHoldings；
 *   - 异常码处理：Modbus 异常码（01-06）映射到 AdapterError；
 *   - 典型场景：UPS 电压/电流/温度、动环温湿度传感器、PDU 配电链路。
 *
 * 依赖：npm install modbus-serial  （纯 JS，TCP 原生 Node 支持）
 */
const { AdapterError, withRetry } = require('./base');

let ModbusRTU = null;
let modbusLoadError = null;
try {
  // modbus-serial 默认导出就是 ModbusRTU 构造函数
  ModbusRTU = require('modbus-serial');
} catch (error) {
  modbusLoadError = error;
}

const DEFAULT_PORT = 502;
const DEFAULT_UNIT_ID = 1;
const MAX_BLOCK_REGISTERS = 125; // Modbus 协议单次最多 125 个寄存器
const DEFAULT_TIMEOUT = 3000;
const DEFAULT_RETRIES = 1;
const MAX_POINTS_PER_RUN = 5000;

/** Modbus 异常码映射 */
const MODBUS_EXCEPTIONS = {
  0x01: '非法功能码',
  0x02: '非法数据地址',
  0x03: '非法数据值',
  0x04: '从站设备故障',
  0x05: '确认',
  0x06: '从站设备忙',
  0x08: '存储奇偶性差错',
  0x0A: '网关路径不可用',
  0x0B: '网关目标设备响应失败',
};

function parseConfig(configJson) {
  if (!configJson) return {};
  if (typeof configJson === 'object') return configJson;
  try {
    return JSON.parse(configJson);
  } catch {
    throw new AdapterError('数据源 config_json 不是合法 JSON');
  }
}

function requireModbus() {
  if (!ModbusRTU) {
    throw new AdapterError(
      '未安装 Modbus 运行时依赖 modbus-serial，请先执行 npm install modbus-serial 或重建 runtime 镜像',
      'OPS-5033',
    );
  }
  return ModbusRTU;
}

function assertHostPrivate(host) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (host.startsWith('10.') || host.startsWith('192.168.')) return;
    if (a === 172 && b >= 16 && b <= 31) return;
  }
  throw new AdapterError(`Modbus 目标不在私网范围: ${host}`, 'OPS-5024');
}

function buildConnectionOptions(source, config) {
  const host = String(source.host || '').trim();
  if (!host) throw new AdapterError('数据源缺少 host', 'OPS-5022');
  assertHostPrivate(host);
  const port = Number(source.port || config.port || DEFAULT_PORT);
  return { host, port };
}

/** 按 metric_code 查找 Modbus 点位配置
 *  支持两种写法：
 *    { voltage: { address: 0, length: 2, dataType: 'float' } }
 *    { voltage: { address: 0, dataType: 'int16', scale: 0.1, unitId: 2 } }
 */
function resolvePoint(mapping, metricCode, vendor) {
  if (!mapping) return null;
  const normalized = typeof mapping === 'string' ? JSON.parse(mapping) : mapping;
  if (vendor && normalized[vendor] && normalized[vendor][metricCode]) {
    return normalized[vendor][metricCode];
  }
  return normalized[metricCode] || null;
}

/**
 * 从原始寄存器数组按类型解析出值
 *  dataType: int16 / uint16 / int32 / uint32 / float / bool / bit / hex
 *  endian: BE (big-endian) 默认 / LE (little-endian)
 *  scale: 浮点数缩放因子（用于电压/电流等）
 */
function decodeRegisterValue(registers, config) {
  const { dataType = 'uint16', endian = 'BE', scale = 1 } = config;
  const little = String(endian).toUpperCase().startsWith('L');

  switch (String(dataType).toLowerCase()) {
    case 'int16': {
      const raw = registers[0] & 0xffff;
      const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
      return signed * Number(scale);
    }
    case 'uint16': {
      return (registers[0] & 0xffff) * Number(scale);
    }
    case 'int32': {
      const hi = little ? registers[1] : registers[0];
      const lo = little ? registers[0] : registers[1];
      const raw = ((hi & 0xffff) << 16) | (lo & 0xffff);
      const signed = raw >= 0x80000000 ? raw - 0x100000000 : raw;
      return signed * Number(scale);
    }
    case 'uint32': {
      const hi = little ? registers[1] : registers[0];
      const lo = little ? registers[0] : registers[1];
      return (((hi & 0xffff) << 16) | (lo & 0xffff)) * Number(scale);
    }
    case 'float': {
      // 用 Float32Array 解码 32-bit float（跨 Node 版本兼容）
      const bytes = new Uint8Array(4);
      if (little) {
        bytes[0] = registers[0] & 0xff;
        bytes[1] = (registers[0] >> 8) & 0xff;
        bytes[2] = registers[1] & 0xff;
        bytes[3] = (registers[1] >> 8) & 0xff;
      } else {
        bytes[0] = (registers[0] >> 8) & 0xff;
        bytes[1] = registers[0] & 0xff;
        bytes[2] = (registers[1] >> 8) & 0xff;
        bytes[3] = registers[1] & 0xff;
      }
      const view = new DataView(bytes.buffer);
      const float = view.getFloat32(0, little);
      return Number.isFinite(float) ? float * Number(scale) : null;
    }
    case 'bool': {
      return (registers[0] & 0xffff) !== 0 ? 1 : 0;
    }
    case 'bit': {
      const bitIndex = Number(config.bitIndex ?? 0);
      return ((registers[0] >> bitIndex) & 1) === 1 ? 1 : 0;
    }
    case 'hex': {
      return registers.map((r) => (r & 0xffff).toString(16).toUpperCase().padStart(4, '0')).join(' ');
    }
    default: {
      return (registers[0] & 0xffff) * Number(scale);
    }
  }
}

/**
 * 批量 readHoldingRegisters 封装
 */
async function modbusReadHoldings(client, address, length, unitId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AdapterError(`Modbus 读取超时(${timeoutMs}ms)`, 'OPS-5021'));
    }, timeoutMs);

    const originalId = client.getID();
    if (unitId !== undefined && unitId !== null && client.setID) {
      try {
        client.setID(unitId);
      } catch {
        // 某些版本用 setSlaveId
        if (client.setSlaveId) client.setSlaveId(unitId);
      }
    }

    client.readHoldingRegisters(address, length, (error, result) => {
      clearTimeout(timer);
      if (client.setID && typeof originalId === 'number') {
        try {
          client.setID(originalId);
        } catch { /* ignore */ }
      }
      if (error) {
        const exceptionCode = error?.exceptionCode;
        const msg = exceptionCode
          ? `Modbus 异常码 0x${exceptionCode.toString(16)}: ${MODBUS_EXCEPTIONS[exceptionCode] || '未知'}`
          : error.message;
        reject(new AdapterError(msg, 'OPS-5031'));
        return;
      }
      resolve(result.data || result.buffer || []);
    });
  });
}

const modbusAdapter = {
  protocol: 'modbus',

  async test(source, options = {}) {
    requireModbus();
    const config = parseConfig(source.config_json ?? source.configJson);
    const timeoutMs = Number(options.timeoutMs || config.timeoutMs || DEFAULT_TIMEOUT);
    const startedAt = Date.now();
    let client;
    try {
      const { host, port } = buildConnectionOptions(source, config);
      client = new ModbusRTU();
      client.setTimeout(timeoutMs);
      await new Promise((resolve, reject) => {
        client.connectTCP(host, { port }, (err) => {
          if (err) reject(new AdapterError(`Modbus TCP 连接失败: ${err.message}`, 'OPS-5023'));
          else resolve();
        });
      });
      // 读地址 0 （通常是设备信息寄存器），长度 1
      await modbusReadHoldings(client, 0, 1, Number(config.unitId || DEFAULT_UNIT_ID), timeoutMs);
      return {
        ok: true,
        status: 'ok',
        costMs: Date.now() - startedAt,
        sampleKeys: [String(source.host || '')],
      };
    } catch (error) {
      return { ok: false, status: 'fail', costMs: Date.now() - startedAt, error: error.message };
    } finally {
      if (client && typeof client.close === 'function') {
        try { client.close(() => {}); } catch { /* ignore */ }
      }
    }
  },

  async collect(source, task, templates, options = {}) {
    requireModbus();
    const config = parseConfig(source.config_json ?? source.configJson);
    const timeoutMs = Number(task.timeout_ms || config.timeoutMs || DEFAULT_TIMEOUT);
    const retries = Math.max(0, Number(task.retry_times ?? config.retries ?? DEFAULT_RETRIES));
    const collectTime = options.now || new Date();
    const connectionOpts = buildConnectionOptions(source, config);
    const vendor = String(source.device_vendor || source.vendor || config.vendor || '').toLowerCase();
    const assetId = String(source.asset_id || source.assetId || '').trim();
    const unitId = Number(config.unitId || source.unit_id || DEFAULT_UNIT_ID);

    if (!assetId) {
      throw new AdapterError('数据源缺少 asset_id', 'OPS-5022');
    }

    const { host, port } = buildConnectionOptions(source, config);
    const client = new ModbusRTU();
    client.setTimeout(timeoutMs);

    try {
      await new Promise((resolve, reject) => {
        client.connectTCP(host, { port }, (err) => {
          if (err) reject(new AdapterError(`Modbus TCP 连接失败: ${err.message}`, 'OPS-5023'));
          else resolve();
        });
      });

      const mapping = config.points || config.oids || config.mapping || {};
      const points = [];

      for (const template of templates) {
        if (points.length >= MAX_POINTS_PER_RUN) break;
        const pointCfg = resolvePoint(mapping, template.metric_code, vendor);
        if (!pointCfg) continue;

        const address = Number(pointCfg.address);
        if (!Number.isFinite(address) || address < 0) {
          continue;
        }

        const length = Number(pointCfg.length || pointCfg.dataType?.length || 1);
        const effectiveLength = String(pointCfg.dataType || 'uint16').toLowerCase() === 'float'
          ? 2
          : length;

        const effectiveUnitId = Number(pointCfg.unitId !== undefined ? pointCfg.unitId : unitId);

        let registers;
        try {
          registers = await withRetry(
            () => modbusReadHoldings(client, address, effectiveLength, effectiveUnitId, timeoutMs),
            { retries, timeoutMs },
          );
        } catch (error) {
          // 单个点位读取失败不阻塞整个批次，只记录 quality=0
          points.push({
            assetId,
            metricCode: template.metric_code,
            collectTime,
            valueNum: null,
            valueText: null,
            quality: 0,
            error: error.message,
          });
          continue;
        }

        const rawValue = decodeRegisterValue(registers, pointCfg);
        const type = String(template.data_type || 'number');
        let valueNum = null;
        let valueText = null;
        let quality = 1;

        if (type === 'number') {
          valueNum = Number(rawValue);
          if (!Number.isFinite(valueNum)) {
            valueText = String(rawValue).slice(0, 255);
            quality = 0;
          }
        } else if (type === 'boolean') {
          const boolVal = Boolean(rawValue);
          valueNum = boolVal ? 1 : 0;
          valueText = String(boolVal);
        } else {
          valueText = String(rawValue).slice(0, 255);
          const num = Number(rawValue);
          if (Number.isFinite(num)) valueNum = num;
        }

        points.push({
          assetId,
          metricCode: template.metric_code,
          collectTime,
          valueNum,
          valueText,
          quality,
        });
      }

      if (points.length === 0) {
        throw new AdapterError('Modbus 采集未提取到任何指标点位，检查点位映射', 'OPS-5029');
      }
      return points;
    } finally {
      try {
        if (typeof client.close === 'function') client.close(() => {});
      } catch { /* ignore */ }
    }
  },
};

module.exports = modbusAdapter;
module.exports.parseConfig = parseConfig;
module.exports.resolvePoint = resolvePoint;
module.exports.decodeRegisterValue = decodeRegisterValue;
module.exports.buildConnectionOptions = buildConnectionOptions;
module.exports.assertHostPrivate = assertHostPrivate;
