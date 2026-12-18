#!/usr/bin/env node
/**
 * 依赖协议审计（自主可控把关）
 *
 * 用法：
 *   node scripts/audit-deps.js            # 表格输出，发现禁止协议时退出码 1
 *   node scripts/audit-deps.js --json     # 输出 JSON
 *   node scripts/audit-deps.js --strict   # 待确认协议也视为失败
 *
 * 判定基于本地 node_modules 各包 package.json 的 license 字段，
 * 不访问 npm registry，可完全离线执行。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const ALLOWED_PATTERN = /mit|isc|bsd|apache|unlicense|cc0|0bsd|blueoak|wtfpl/;

function classifySingle(license) {
  if (license.includes('agpl')) {
    return {
      status: 'allowed',
      reason: 'AGPL 仅限内部独立部署，不得作为库嵌入',
    };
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

function classifyLicense(rawLicense) {
  const raw = String(rawLicense || '').trim();
  if (!raw) return { status: 'unknown', reason: '缺少 license 声明' };
  if (/^unlicensed$/i.test(raw)) {
    return { status: 'denied', reason: '闭源或未授权（UNLICENSED）' };
  }
  if (/^unknown$/i.test(raw)) return { status: 'unknown', reason: '协议未知' };

  const normalized = raw.toLowerCase();
  const alternatives = normalized.split(/\s+or\s+/).map((item) => item.trim());
  if (alternatives.length > 1) {
    const results = alternatives.map((item) => classifySingle(item));
    if (results.some((item) => item.status === 'allowed')) {
      return { status: 'allowed', reason: '双协议可选，存在允许协议' };
    }
    return results.find((item) => item.status === 'denied') || results[0];
  }
  return classifySingle(normalized);
}

/** package.json 未声明 license 时，从包目录的 LICENSE 文本推断协议 */
function detectLicenseFromFile(pkgDir) {
  const candidates = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING'];
  const file = candidates
    .map((name) => path.join(pkgDir, name))
    .find((candidate) => fs.existsSync(candidate));
  if (!file) return '';
  try {
    const text = fs.readFileSync(file, 'utf8').slice(0, 4000).toLowerCase();
    if (text.includes('gnu affero')) return 'AGPL';
    if (text.includes('lesser general public')) return 'LGPL';
    if (text.includes('gnu general public')) return 'GPL';
    if (
      text.includes('mit license') ||
      text.includes('permission is hereby granted, free of charge')
    ) {
      return 'MIT';
    }
    if (text.includes('apache license')) return 'Apache-2.0';
    if (text.includes('isc license')) return 'ISC';
    if (text.includes('redistribution and use in source and binary')) {
      return 'BSD';
    }
  } catch {
    return '';
  }
  return '';
}

function resolveLicense(pkg, pkgDir) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license === 'object' && pkg.license.type) {
    return pkg.license.type;
  }
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses
      .map((item) => item?.type)
      .filter(Boolean)
      .join(' OR ');
  }
  return pkgDir ? detectLicenseFromFile(pkgDir) : '';
}

function collect() {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  );
  const groups = [
    [pkg.dependencies, 'production'],
    [pkg.devDependencies, 'development'],
  ];
  const entries = [];

  groups.forEach(([deps, scope]) => {
    Object.entries(deps || {}).forEach(([name, declaredVersion]) => {
      let version = declaredVersion;
      let license = '';
      const pkgDir = path.join(ROOT, 'node_modules', name);
      try {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'),
        );
        version = manifest.version || declaredVersion;
        license = resolveLicense(manifest, pkgDir);
      } catch {
        license = '';
      }
      const verdict = classifyLicense(license);
      entries.push({
        name,
        version,
        scope,
        license: license || '未声明',
        status: verdict.status,
        reason: license ? verdict.reason : '本地未安装或缺少 license 字段',
      });
    });
  });

  const rank = { denied: 0, unknown: 1, allowed: 2 };
  return entries.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name),
  );
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const strict = args.includes('--strict');
  const entries = collect();
  const denied = entries.filter((item) => item.status === 'denied');
  const unknown = entries.filter((item) => item.status === 'unknown');
  const allowed = entries.filter((item) => item.status === 'allowed');

  const report = {
    generatedAt: new Date().toISOString(),
    total: entries.length,
    allowed: allowed.length,
    denied: denied.length,
    unknown: unknown.length,
    entries,
  };

  try {
    const dataDir = path.join(ROOT, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'dependency-audit.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
  } catch (error) {
    console.warn('[audit-deps] 写入审计结果失败:', error.message);
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const mark = { allowed: '[OK]  ', denied: '[DENY]', unknown: '[WARN]' };
    entries.forEach((entry) => {
      console.log(
        `${mark[entry.status]} ${entry.license.padEnd(14)} ${entry.name}@${entry.version} (${entry.scope})`,
      );
    });
    console.log(
      `\n[audit-deps] 共 ${report.total} 个依赖：允许 ${report.allowed}，禁止 ${report.denied}，待确认 ${report.unknown}`,
    );
  }

  if (denied.length > 0) {
    console.error(
      `[audit-deps] 发现 ${denied.length} 个禁止协议依赖：${denied
        .map((item) => item.name)
        .join(', ')}`,
    );
    process.exit(1);
  }
  if (strict && unknown.length > 0) {
    console.error(
      `[audit-deps] --strict 模式下 ${unknown.length} 个待确认协议同样视为失败`,
    );
    process.exit(1);
  }
}

main();
