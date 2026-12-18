#!/usr/bin/env node
/**
 * 离线部署资产自检（P4-2）
 *
 * 目标：在无外网机器部署前，确认构建产物与运行资产完整、前端不依赖外部 CDN。
 *
 * 用法：
 *   node scripts/check-offline-assets.mjs
 *   node scripts/check-offline-assets.mjs --json
 *
 * 检查项：
 *   1. 关键文件存在：dist/index.html、mock-dist/mock-bundle.cjs、package-lock.json、.env.example
 *   2. 依赖审计报告存在（dependency-audit.json 或 data/dependency-audit.json）
 *   3. dist/index.html 的子资源全部为本地路径（无 http(s):// 或 // 外链）
 *   4. dist 前端 chunk 未引用常见外部 CDN
 *   5. .env.example 包含部署必需键
 *
 * 退出码：0 全部通过；1 存在失败项。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');

const CDN_HOSTS = [
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'use.fontawesome.com',
];

const REQUIRED_ENV_KEYS = [
  'DG_DB_HOST',
  'DG_DB_NAME',
  'OPS_DB_HOST',
  'OPS_DB_NAME',
  'OPS_ENABLED',
  'ALGO_ENABLED',
  'TECH_ENABLED',
  'POWER_ENABLED',
];

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
}

function exists(relativePath) {
  return fs.existsSync(path.join(ROOT, relativePath));
}

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

// 1. 关键文件
const requiredFiles = [
  'dist/index.html',
  'mock-dist/mock-bundle.cjs',
  'package-lock.json',
  '.env.example',
];
for (const file of requiredFiles) {
  record(`文件存在: ${file}`, exists(file), exists(file) ? '' : '缺失');
}

// 2. 依赖审计报告
const auditCandidates = ['dependency-audit.json', 'data/dependency-audit.json'];
const auditFile = auditCandidates.find((file) => exists(file));
record(
  '依赖审计报告',
  Boolean(auditFile),
  auditFile ? auditFile : '未找到，请执行 npm run audit:deps',
);

// 3. index.html 外链检查
if (exists('dist/index.html')) {
  const html = readText('dist/index.html');
  const externals = [];
  for (const match of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const url = match[1].trim();
    if (/^(https?:)?\/\//i.test(url)) externals.push(url);
  }
  record(
    'index.html 无外部子资源',
    externals.length === 0,
    externals.length ? `发现 ${externals.slice(0, 3).join(', ')}` : '',
  );
}

// 4. 前端 chunk 未引用外部 CDN
if (exists('dist')) {
  const hits = [];
  const files = fs
    .readdirSync(path.join(ROOT, 'dist'))
    .filter((name) => name.endsWith('.js'));
  for (const name of files) {
    const content = fs.readFileSync(path.join(ROOT, 'dist', name), 'utf8');
    for (const host of CDN_HOSTS) {
      if (content.includes(host)) hits.push(`${name} → ${host}`);
    }
  }
  record(
    '前端 chunk 无外部 CDN 引用',
    hits.length === 0,
    hits.length ? hits.slice(0, 3).join('; ') : '',
  );
}

// 5. 必需环境变量键
if (exists('.env.example')) {
  const envText = readText('.env.example');
  const missing = REQUIRED_ENV_KEYS.filter(
    (key) => !new RegExp(`^${key}=`, 'm').test(envText),
  );
  record(
    '.env.example 必需键完整',
    missing.length === 0,
    missing.length ? `缺少 ${missing.join(', ')}` : '',
  );
}

const report = {
  generatedAt: new Date().toISOString(),
  root: ROOT,
  passed: results.filter((item) => item.ok).length,
  failed: results.filter((item) => !item.ok).length,
  results,
};

if (AS_JSON) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const item of results) {
    console.log(
      `${item.ok ? '[OK]  ' : '[FAIL]'} ${item.name}${item.detail ? ` - ${item.detail}` : ''}`,
    );
  }
  console.log(
    `\n[offline] 共 ${results.length} 项：通过 ${report.passed}，失败 ${report.failed}`,
  );
}

process.exit(report.failed > 0 ? 1 : 0);
