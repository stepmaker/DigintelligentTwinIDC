/**
 * S3 台账与审计纯函数单测（不依赖数据库）
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  buildLedgerWhere,
  parseSort,
  csvCell,
  MAX_EXPORT_ROWS,
} = require('../governance/modules/service.js');
const {
  normalizeTime,
  parseJson,
  buildChangeWhere,
  buildOperationLogWhere,
} = require('../governance/modules/audit.js');
const { resolveOperation } = require('../governance/middleware/audit.js');

describe('S3 台账查询条件', () => {
  it('无筛选时仅排除逻辑删除', () => {
    expect(buildLedgerWhere({})).toEqual({
      clause: 'deleted = 0',
      values: [],
    });
  });

  it('多条件筛选按顺序绑定参数', () => {
    const result = buildLedgerWhere({
      entityType: 'device',
      itopClass: 'Server',
      datacenterCode: 'BJ-DC01',
      cabinetCode: 'R01',
      qualityStatus: 'pass',
      status: 'in_use',
    });
    expect(result.clause).toBe(
      'deleted = 0 AND entity_type = ? AND itop_class = ? AND datacenter_code = ? AND cabinet_code = ? AND quality_status = ? AND status = ?',
    );
    expect(result.values).toEqual([
      'device',
      'Server',
      'BJ-DC01',
      'R01',
      'pass',
      'in_use',
    ]);
  });

  it('关键字同时匹配编码/名称/外部ID/序列号/IP', () => {
    const result = buildLedgerWhere({ keyword: 'srv' });
    expect(result.clause).toContain('asset_code LIKE ?');
    expect(result.clause).toContain('management_ip LIKE ?');
    expect(result.values).toEqual(['%srv%', '%srv%', '%srv%', '%srv%', '%srv%']);
  });

  it('排序仅允许白名单字段，默认 id DESC', () => {
    expect(parseSort({})).toBe('id DESC');
    expect(parseSort({ sortField: 'assetName', sortOrder: 'asc' })).toBe(
      'asset_name ASC',
    );
    expect(parseSort({ sortField: 'raw_json', sortOrder: 'asc' })).toBe(
      'id ASC',
    );
    expect(parseSort({ sortField: 'lastSyncTime' })).toBe('last_sync_time DESC');
  });

  it('CSV 单元格转义', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('导出上限为 5 万行', () => {
    expect(MAX_EXPORT_ROWS).toBe(50000);
  });
});

describe('S3 审计查询条件', () => {
  it('日期边界补全', () => {
    expect(normalizeTime('2026-11-18', false)).toBe('2026-11-18 00:00:00');
    expect(normalizeTime('2026-11-18', true)).toBe('2026-11-18 23:59:59');
    expect(normalizeTime('2026-11-18 10:30:00', true)).toBe(
      '2026-11-18 10:30:00',
    );
    expect(normalizeTime('', false)).toBeNull();
  });

  it('JSON 快照解析兼容已解析对象与字符串', () => {
    expect(parseJson(null)).toBeNull();
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseJson({ a: 1 })).toEqual({ a: 1 });
    expect(parseJson('not-json')).toBe('not-json');
  });

  it('变更查询包含 bizId 与时间范围', () => {
    const result = buildChangeWhere({
      bizType: 'dict',
      bizId: '12',
      changeType: 'update',
      operator: 'tester',
      startTime: '2026-11-01',
      endTime: '2026-11-18',
    });
    expect(result.clause).toContain('biz_type = ?');
    expect(result.clause).toContain('biz_id = ?');
    expect(result.clause).toContain('operate_time >= ?');
    expect(result.clause).toContain('operate_time <= ?');
    expect(result.values).toEqual([
      'dict',
      12,
      'update',
      'tester',
      '2026-11-01 00:00:00',
      '2026-11-18 23:59:59',
    ]);
  });

  it('bizId 非数字被拒绝', () => {
    expect(() => buildChangeWhere({ bizId: 'abc' })).toThrow('bizId 非法');
  });

  it('操作日志支持结果与路径关键字筛选', () => {
    const result = buildOperationLogWhere({
      result: 'fail',
      action: 'export',
      keyword: 'ledger',
    });
    expect(result.clause).toContain('result = ?');
    expect(result.clause).toContain('(path LIKE ? OR resource LIKE ? OR operator LIKE ?)');
    expect(result.values).toEqual(['export', 'fail', '%ledger%', '%ledger%', '%ledger%']);
  });
});

describe('S3 操作日志动作识别', () => {
  const resolve = (method, path) => resolveOperation({ method, path });

  it('导出与读请求', () => {
    expect(resolve('GET', '/ledger/export')).toEqual({
      action: 'export',
      resource: 'ledger',
    });
    expect(resolve('GET', '/ledger')).toBeNull();
    expect(resolve('GET', '/changes')).toBeNull();
    expect(resolve('GET', '/unknown')).toBeNull();
  });

  it('写与执行类动作', () => {
    expect(resolve('POST', '/sources')).toEqual({
      action: 'create',
      resource: 'source',
    });
    expect(resolve('POST', '/tags')).toEqual({
      action: 'create',
      resource: 'tag',
    });
    expect(resolve('PUT', '/sources/1')).toEqual({
      action: 'update',
      resource: 'source',
    });
    expect(resolve('DELETE', '/sources/1')).toEqual({
      action: 'delete',
      resource: 'source',
    });
    expect(resolve('POST', '/collect-tasks/1/run')).toEqual({
      action: 'run',
      resource: 'collect-task',
    });
    expect(resolve('POST', '/collect-tasks/1/toggle')).toEqual({
      action: 'toggle',
      resource: 'collect-task',
    });
    expect(resolve('POST', '/standard/rules/1/test')).toEqual({
      action: 'test',
      resource: 'standard',
    });
    expect(resolve('POST', '/metadata/1/tags')).toEqual({
      action: 'bind-tag',
      resource: 'metadata',
    });
    expect(resolve('DELETE', '/metadata/1/tags/2')).toEqual({
      action: 'unbind-tag',
      resource: 'metadata',
    });
  });
});
