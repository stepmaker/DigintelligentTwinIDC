/**
 * P1-4 mock 下线核验（§6.3）。
 *
 * 不需要数据库：静态核验开发脚本、页面引用与配置，防止 mock 数据源重新接入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const configSource = fs.readFileSync(path.join(ROOT, 'config', 'config.ts'), 'utf8');

function walk(dir, output = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.umi' || entry.name === '.umi-production') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, output);
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      output.push(full);
    }
  }
  return output;
}

describe('P1-4 mock 下线', () => {
  it('所有 Umi 开发命令都显式关闭 mock', () => {
    const devScripts = Object.entries(pkg.scripts).filter(([, command]) =>
      /\bmax dev\b/.test(command),
    );
    expect(devScripts.length).toBeGreaterThan(0);
    const withoutMockOff = devScripts
      .filter(([, command]) => !command.includes('MOCK=none'))
      .map(([name]) => name);
    expect(withoutMockOff).toEqual([]);
  });

  it('src 不引用 mock 目录或 mockjs', () => {
    const offenders = [];
    for (const file of walk(path.join(ROOT, 'src'))) {
      const text = fs.readFileSync(file, 'utf8');
      if (
        /from\s+['"]@\/mock/.test(text) ||
        /from\s+['"]mock\//.test(text) ||
        /from\s+['"]mockjs['"]/.test(text) ||
        /require\(['"]mockjs['"]\)/.test(text)
      ) {
        offenders.push(path.relative(ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('openAPI 生成器不产出 mock 代码', () => {
    expect(/mock:\s*false/.test(configSource)).toBe(true);
  });
});
