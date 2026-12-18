/**
 * P2 报表与 CSV 导出验收（步骤 2.2）
 *
 * 覆盖：导出字段清单、CSV 转义（逗号/引号/换行/空值）、行序稳定。
 * 数据查询与流式响应由集成冒烟覆盖（依赖真实 MySQL）。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { EXPORT_HEADERS, buildCsv } = require('../ops/modules/report.js');

describe('CSV 导出字段清单', () => {
  it('告警导出包含状态流转与工单字段', () => {
    expect(EXPORT_HEADERS.alerts).toEqual(
      expect.arrayContaining([
        'alert_no',
        'level',
        'status',
        'first_time',
        'ack_time',
        'clear_time',
        'ticket_id',
      ]),
    );
  });

  it('故障导出包含维修与工单字段', () => {
    expect(EXPORT_HEADERS.faults).toEqual(
      expect.arrayContaining([
        'fault_no',
        'fault_type',
        'level',
        'discover_time',
        'repair_time',
        'ticket_id',
      ]),
    );
  });
});

describe('CSV 组装', () => {
  const headers = ['a', 'b', 'c'];

  it('表头 + 数据行，列顺序与字段清单一致', () => {
    const csv = buildCsv(headers, [{ a: 1, b: 2, c: 3 }]);
    expect(csv.split('\n')).toEqual(['a,b,c', '1,2,3']);
  });

  it('空值输出为空串', () => {
    const csv = buildCsv(headers, [{ a: null, b: undefined, c: '' }]);
    expect(csv.split('\n')[1]).toBe(',,');
  });

  it('含逗号/引号/换行的值用双引号包裹并转义引号', () => {
    const csv = buildCsv(headers, [
      { a: 'x,y', b: 'he said "hi"', c: 'line1\nline2' },
    ]);
    expect(csv).toBe('a,b,c\n"x,y","he said ""hi""","line1\nline2"');
  });

  it('只有表头时也能生成合法 CSV', () => {
    expect(buildCsv(headers, [])).toBe('a,b,c');
  });
});
