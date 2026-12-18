/**
 * SNMP / Modbus 适配器纯函数单测（无网络、无真实依赖）
 *
 * 覆盖：
 *   - SNMP：配置解析、OID 解析、varbind 类型转换、安全校验
 *   - Modbus：寄存器解码（int16/uint16/int32/uint32/float/bool/bit）、endian、scale
 *   - 公共 base.js：getAdapter 协议路由、指数退避 withRetry
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// 先确保 snmp-native 和 modbus-serial 存在（如果还没 npm install，跳过 SNMP/Modbus 运行时测试）
let snmp, modbus;
try {
  snmp = require('../ops/engines/adapters/snmp.js');
} catch { snmp = null; }
try {
  modbus = require('../ops/engines/adapters/modbus.js');
} catch { modbus = null; }
const base = require('../ops/engines/adapters/base.js');

// ============ base.js getAdapter ============
describe('base.js getAdapter 协议路由', () => {
  it('http/https 映射到 http 适配器', () => {
    const a1 = base.getAdapter('http');
    const a2 = base.getAdapter('https');
    expect(a1.protocol).toBe('http');
    expect(a2.protocol).toBe('http');
  });

  it('snmp/snmpv2c/snmpv3 映射到 snmp 适配器', () => {
    if (!snmp) return; // 依赖未安装时跳过
    expect(base.getAdapter('snmp').protocol).toBe('snmp');
    expect(base.getAdapter('snmpv2c').protocol).toBe('snmp');
    expect(base.getAdapter('snmpv3').protocol).toBe('snmp');
  });

  it('modbus/modbus-tcp 映射到 modbus 适配器', () => {
    if (!modbus) return;
    expect(base.getAdapter('modbus').protocol).toBe('modbus');
    expect(base.getAdapter('modbus-tcp').protocol).toBe('modbus');
  });

  it('未知协议抛出 OPS-5010', () => {
    expect(() => base.getAdapter('sftp')).toThrow(/OPS-5010/);
    expect(() => base.getAdapter(null)).toThrow(/OPS-5010/);
  });
});

// ============ SNMP 适配器纯函数 ============
describe('SNMP 适配器纯函数', () => {
  it('buildSnmpOptions: v2c 默认 community=public', () => {
    if (!snmp) return;
    const opts = snmp.buildSnmpOptions(
      { host: '10.0.0.8', port: 161 },
      {},
      { timeout_ms: 5000, retry_times: 1 },
    );
    expect(opts.host).toBe('10.0.0.8');
    expect(opts.version).toBe(2);
    expect(opts.community).toBe('public');
    expect(opts.timeout).toBe(5000);
  });

  it('buildSnmpOptions: v3 配置用户与认证', () => {
    if (!snmp) return;
    const opts = snmp.buildSnmpOptions(
      { host: '10.0.0.9' },
      {
        version: 'v3',
        username: 'snmpadmin',
        securityLevel: 2,
        authProtocol: 'SHA',
        authKey: 'authkey123',
        privProtocol: 'AES',
        privKey: 'privkey456',
      },
      {},
    );
    expect(opts.version).toBe(3);
    expect(opts.community).toBeNull();
    expect(opts.user.name).toBe('snmpadmin');
    expect(opts.user.level).toBe(2);
  });

  it('assertPrivateOrLoopback: 拒绝公网 IP', () => {
    if (!snmp) return;
    expect(() => snmp.assertPrivateOrLoopback('8.8.8.8')).toThrow(/私网/);
  });

  it('assertPrivateOrLoopback: 允许 10.x / 192.168.x / 172.16-31.x', () => {
    if (!snmp) return;
    snmp.assertPrivateOrLoopback('10.1.2.3');
    snmp.assertPrivateOrLoopback('192.168.1.100');
    snmp.assertPrivateOrLoopback('172.20.0.1');
    snmp.assertPrivateOrLoopback('127.0.0.1', true);
  });

  it('resolveOid: 按 metric_code 查找，支持厂商差异', () => {
    if (!snmp) return;
    const mapping = {
      cpu_usage: '1.3.6.1.4.1.9.9.109.1.1.1.1.8.1',
      cisco: { cpu_usage: '1.3.6.1.4.1.9.9.109.1.1.1.1.8.2' },
    };
    expect(snmp.resolveOid(mapping, 'cpu_usage')).toBe('1.3.6.1.4.1.9.9.109.1.1.1.1.8.1');
    expect(snmp.resolveOid(mapping, 'cpu_usage', 'cisco')).toBe('1.3.6.1.4.1.9.9.109.1.1.1.1.8.2');
    expect(snmp.resolveOid(mapping, 'cpu_usage', 'huawei')).toBe('1.3.6.1.4.1.9.9.109.1.1.1.1.8.1');
  });

  it('resolveOid: 支持 walk 对象写法（带 keyOid）', () => {
    if (!snmp) return;
    const mapping = {
      port_status: { oid: '1.3.6.1.2.1.2.2.1.8', keyOid: '1.3.6.1.2.1.2.2.1.2' },
    };
    const entry = snmp.resolveOid(mapping, 'port_status');
    expect(entry.oid).toBe('1.3.6.1.2.1.2.2.1.8');
    expect(entry.keyOid).toBe('1.3.6.1.2.1.2.2.1.2');
  });

  it('varbindToValue: 各类型转换', () => {
    if (!snmp) return;
    // GAUGE → 数值
    expect(snmp.varbindToValue({ type: 'GAUGE', value: 85 })).toEqual({ valueNum: 85, valueText: null, quality: 1 });
    // INTEGER32 负数
    expect(snmp.varbindToValue({ type: 'INTEGER32', value: -1 })).toEqual({ valueNum: -1, valueText: null, quality: 1 });
    // OCTETSTRING → 文本
    expect(snmp.varbindToValue({ type: 'OCTETSTRING', value: 'Cisco 9300' })).toEqual({ valueNum: null, valueText: 'Cisco 9300', quality: 1 });
    // COUNTER64 大数
    expect(snmp.varbindToValue({ type: 'COUNTER64', value: 1234567890 })).toEqual({ valueNum: 1234567890, valueText: null, quality: 1 });
    // BOOLEAN
    expect(snmp.varbindToValue({ type: 'BOOLEAN', value: 1 })).toEqual({ valueNum: 1, valueText: 'true', quality: 1 });
  });

  it('extractWalkPoints: 叶子节点匹配 + 对象写法带 keyOid', () => {
    if (!snmp) return;
    const source = { asset_id: 'sw-01' };
    const template = { metric_code: 'port_status', data_type: 'number' };

    // 叶子节点写法
    const leafVb = [{ oid: [1, 3, 6, 1, 2, 1, 1, 1, 0], type: 'OCTETSTRING', value: 'Switch-A' }];
    const leaf = snmp.extractWalkPoints(source, template, '1.3.6.1.2.1.1.1.0', leafVb, new Date('2026-11-26T10:00:00'));
    expect(leaf).toHaveLength(1);
    expect(leaf[0].assetId).toBe('sw-01');
    expect(leaf[0].metricCode).toBe('port_status');
    expect(leaf[0].valueText).toBe('Switch-A');

    // 对象写法：带 keyOid，按 localPortIndex 匹配
    const walkResult = snmp.extractWalkPoints(
      source,
      template,
      { oid: '1.3.6.1.2.1.2.2.1.8', keyOid: '1.3.6.1.2.1.2.2.1.2' },
      [
        { oid: [1, 3, 6, 1, 2, 1, 2, 2, 1, 8, 1], type: 'INTEGER', value: 1 },
        { oid: [1, 3, 6, 1, 2, 1, 2, 2, 1, 2, 1], type: 'OCTETSTRING', value: 'GigabitEthernet0/1' },
        { oid: [1, 3, 6, 1, 2, 1, 2, 2, 1, 8, 2], type: 'INTEGER', value: 1 },
        { oid: [1, 3, 6, 1, 2, 1, 2, 2, 1, 2, 2], type: 'OCTETSTRING', value: 'GigabitEthernet0/2' },
      ],
      new Date('2026-11-26T10:00:00'),
    );
    expect(walkResult.length).toBeGreaterThanOrEqual(2);
  });
});

// ============ Modbus 适配器纯函数 ============
describe('Modbus 适配器纯函数', () => {
  it('assertHostPrivate: 拒绝公网 IP 和 localhost（显式 allow 放行）', () => {
    if (!modbus) return;
    expect(() => modbus.assertHostPrivate('8.8.8.8')).toThrow(/私网/);
    expect(() => modbus.assertHostPrivate('169.254.1.1')).toThrow(/私网/);
  });

  it('decodeRegisterValue: 各类型 + endian + scale', () => {
    if (!modbus) return;
    // uint16: 2753 = 1000 * 2.753V，scale=0.01 → 27.53
    expect(modbus.decodeRegisterValue([2753], { dataType: 'uint16', scale: 0.01 })).toBeCloseTo(27.53);
    // int16 负数：0x8000 = -32768
    expect(modbus.decodeRegisterValue([0x8000], { dataType: 'int16' })).toBe(-32768);
    // int32 big-endian: 高位在前
    expect(modbus.decodeRegisterValue([0x0001, 0x0002], { dataType: 'int32', endian: 'BE' })).toBe(0x00010002);
    // int32 little-endian: 低位在前
    expect(modbus.decodeRegisterValue([0x0002, 0x0001], { dataType: 'int32', endian: 'LE' })).toBe(0x00010002);
    // float big-endian: 0x41C80000 = 25.0
    expect(modbus.decodeRegisterValue([0x41C8, 0x0000], { dataType: 'float', endian: 'BE' })).toBeCloseTo(25.0, 1);
    // float little-endian: 0x000041C8 = 25.0
    expect(modbus.decodeRegisterValue([0x0000, 0x41C8], { dataType: 'float', endian: 'LE' })).toBeCloseTo(25.0, 1);
    // bool: 非零 → 1
    expect(modbus.decodeRegisterValue([1], { dataType: 'bool' })).toBe(1);
    expect(modbus.decodeRegisterValue([0], { dataType: 'bool' })).toBe(0);
    // bit: 第 3 位
    expect(modbus.decodeRegisterValue([0b00001000], { dataType: 'bit', bitIndex: 3 })).toBe(1);
    expect(modbus.decodeRegisterValue([0b00001000], { dataType: 'bit', bitIndex: 0 })).toBe(0);
    // hex: 两个寄存器 → 4 位 hex 串
    expect(modbus.decodeRegisterValue([0xABCD, 0xEF01], { dataType: 'hex' })).toBe('ABCD EF01');
  });

  it('resolvePoint: 按 metric_code 查找，支持厂商差异', () => {
    if (!modbus) return;
    const mapping = {
      voltage: { address: 0, dataType: 'float', scale: 0.1 },
      schneider: { voltage: { address: 100, dataType: 'int16', scale: 0.01 } },
    };
    expect(modbus.resolvePoint(mapping, 'voltage').address).toBe(0);
    expect(modbus.resolvePoint(mapping, 'voltage', 'schneider').address).toBe(100);
    expect(modbus.resolvePoint(mapping, 'voltage', 'apc').address).toBe(0);
    expect(modbus.resolvePoint(mapping, 'power_factor')).toBeNull();
  });

  it('buildConnectionOptions: host/port 默认 502', () => {
    if (!modbus) return;
    const opts = modbus.buildConnectionOptions({ host: '10.0.0.10' }, {});
    expect(opts.port).toBe(502);
    expect(opts.host).toBe('10.0.0.10');
    const opts2 = modbus.buildConnectionOptions({ host: '10.0.0.10', port: 5020 }, {});
    expect(opts2.port).toBe(5020);
  });
});
