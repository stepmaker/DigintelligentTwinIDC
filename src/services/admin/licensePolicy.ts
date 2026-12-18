/**
 * 依赖协议判定策略（纯函数，无运行时依赖）
 *
 * 免责声明：判定基于 package.json 的 license 字段，
 * 仅作为工程自查依据，最终合规结论需法务确认。
 */

export type LicenseStatus = 'allowed' | 'denied' | 'unknown';

export type DependencyScope = 'production' | 'development';

export interface DependencyEntry {
  name: string;
  version: string;
  scope: DependencyScope;
  license: string;
  status: LicenseStatus;
  reason: string;
}

export interface DependencyAuditReport {
  generatedAt: string;
  total: number;
  allowed: number;
  denied: number;
  unknown: number;
  entries: DependencyEntry[];
}

const ALLOWED_PATTERN = /mit|isc|bsd|apache|unlicense|cc0|0bsd|blueoak|wtfpl/;

function classifySingle(license: string): {
  status: LicenseStatus;
  reason: string;
} {
  if (license.includes('agpl')) {
    return { status: 'allowed', reason: 'AGPL 仅限内部独立部署，不得作为库嵌入' };
  }
  if (license.includes('lgpl')) {
    return { status: 'denied', reason: 'LGPL 属于禁止协议' };
  }
  if (license.includes('gpl')) {
    return { status: 'denied', reason: 'GPL 属于禁止协议' };
  }
  if (ALLOWED_PATTERN.test(license)) {
    return { status: 'allowed', reason: '宽松开源协议' };
  }
  return { status: 'unknown', reason: '协议不在白名单，需要人工确认' };
}

/**
 * 判定协议状态
 * - 支持 "MIT OR Apache-2.0" 这类双协议表达式：任一可选协议允许即可
 * - UNLICENSED 视为闭源禁止；空值 / 未知进入待确认
 */
export function classifyLicense(rawLicense?: string): {
  status: LicenseStatus;
  reason: string;
} {
  const raw = (rawLicense || '').trim();
  if (!raw) {
    return { status: 'unknown', reason: '缺少 license 声明' };
  }
  if (/^unlicensed$/i.test(raw)) {
    return { status: 'denied', reason: '闭源或未授权（UNLICENSED）' };
  }
  if (/^unknown$/i.test(raw)) {
    return { status: 'unknown', reason: '协议未知' };
  }

  const normalized = raw.toLowerCase();
  const alternatives = normalized.split(/\s+or\s+/).map((item) => item.trim());
  if (alternatives.length > 1) {
    const results = alternatives.map((item) => classifySingle(item));
    if (results.some((item) => item.status === 'allowed')) {
      return { status: 'allowed', reason: '双协议可选，存在允许协议' };
    }
    return results.find((item) => item.status === 'denied') ?? results[0];
  }

  return classifySingle(normalized);
}

export function summarizeDependencyAudit(
  entries: DependencyEntry[],
  generatedAt = new Date().toISOString(),
): DependencyAuditReport {
  return {
    generatedAt,
    total: entries.length,
    allowed: entries.filter((item) => item.status === 'allowed').length,
    denied: entries.filter((item) => item.status === 'denied').length,
    unknown: entries.filter((item) => item.status === 'unknown').length,
    entries,
  };
}

export function escapeAuditText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
