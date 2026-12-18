/**
 * S6 数据范围纯函数单测（不依赖数据库）
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildScopeFilter } = require('../governance/engines/scope.js');

describe('S6 数据范围构造', () => {
  it('admin 直通不限制', () => {
    expect(buildScopeFilter([], { bypass: true })).toBeNull();
    expect(
      buildScopeFilter([{ scope_type: 'datacenter', scope_value: 'DC-A' }], { bypass: true }),
    ).toBeNull();
  });

  it('无范围配置返回空集条件', () => {
    expect(buildScopeFilter([])).toEqual({ clause: '1 = 0', values: [] });
    expect(buildScopeFilter(null)).toEqual({ clause: '1 = 0', values: [] });
  });

  it('单机房范围生成 IN 条件', () => {
    expect(
      buildScopeFilter([{ scope_type: 'datacenter', scope_value: 'DC-A' }]),
    ).toEqual({ clause: 'datacenter_code IN (?)', values: ['DC-A'] });
  });

  it('多机房范围按顺序绑定参数', () => {
    expect(
      buildScopeFilter([
        { scope_type: 'datacenter', scope_value: 'DC-A' },
        { scope_type: 'datacenter', scope_value: 'DC-B' },
      ]),
    ).toEqual({ clause: 'datacenter_code IN (?,?)', values: ['DC-A', 'DC-B'] });
  });

  it('忽略非机房类型与空值', () => {
    expect(
      buildScopeFilter([
        { scope_type: 'source', scope_value: 'itop' },
        { scope_type: 'datacenter', scope_value: '' },
      ]),
    ).toEqual({ clause: '1 = 0', values: [] });
  });

  it('支持自定义列名（地图别名）', () => {
    expect(
      buildScopeFilter([{ scope_type: 'datacenter', scope_value: 'DC-A' }], {
        column: 'a.datacenter_code',
      }),
    ).toEqual({ clause: 'a.datacenter_code IN (?)', values: ['DC-A'] });
  });
});
