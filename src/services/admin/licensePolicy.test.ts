import { describe, expect, it } from 'vitest';
import {
  classifyLicense,
  summarizeDependencyAudit,
  type DependencyEntry,
} from './licensePolicy';

const entry = (
  name: string,
  status: DependencyEntry['status'],
): DependencyEntry => ({
  name,
  version: '1.0.0',
  scope: 'production',
  license: 'MIT',
  status,
  reason: '测试',
});

describe('依赖协议判定', () => {
  it('宽松协议判定为允许', () => {
    expect(classifyLicense('MIT').status).toBe('allowed');
    expect(classifyLicense('Apache-2.0').status).toBe('allowed');
    expect(classifyLicense('ISC').status).toBe('allowed');
    expect(classifyLicense('BSD-3-Clause').status).toBe('allowed');
  });

  it('GPL 与 LGPL 判定为禁止', () => {
    expect(classifyLicense('GPL-3.0').status).toBe('denied');
    expect(classifyLicense('LGPL-2.1').status).toBe('denied');
    expect(classifyLicense('GPL-2.0-only').status).toBe('denied');
  });

  it('AGPL 仅限内部使用，判定为允许', () => {
    const result = classifyLicense('AGPL-3.0');
    expect(result.status).toBe('allowed');
    expect(result.reason).toContain('内部');
  });

  it('UNLICENSED 视为闭源禁止，空声明进入待确认', () => {
    expect(classifyLicense('UNLICENSED').status).toBe('denied');
    expect(classifyLicense('').status).toBe('unknown');
    expect(classifyLicense(undefined).status).toBe('unknown');
  });

  it('双协议表达式只要存在允许协议即允许', () => {
    expect(classifyLicense('MIT OR GPL-3.0').status).toBe('allowed');
    expect(classifyLicense('GPL-3.0 OR LGPL-2.1').status).toBe('denied');
  });

  it('不在白名单的协议进入待确认', () => {
    expect(classifyLicense('MPL-2.0').status).toBe('unknown');
  });

  it('汇总各状态数量', () => {
    const report = summarizeDependencyAudit(
      [
        entry('a', 'allowed'),
        entry('b', 'denied'),
        entry('c', 'unknown'),
        entry('d', 'allowed'),
      ],
      '2026-11-15T00:00:00.000Z',
    );

    expect(report.total).toBe(4);
    expect(report.allowed).toBe(2);
    expect(report.denied).toBe(1);
    expect(report.unknown).toBe(1);
    expect(report.generatedAt).toBe('2026-11-15T00:00:00.000Z');
  });
});
