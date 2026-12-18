import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyLicense,
  summarizeDependencyAudit,
  type DependencyEntry,
  type DependencyScope,
} from '../src/services/admin/licensePolicy';

/**
 * 依赖协议审计 Mock 接口
 *
 * 直接读取 package.json 与本地 node_modules 中各包的 license 字段，
 * 不访问 registry，因此完全离线可用。
 * 构建期可用 `npm run audit:deps` 做同样的检查并在发现禁止协议时中断。
 */

interface PackageLike {
  version?: string;
  license?: string | { type?: string };
  licenses?: Array<{ type?: string }>;
}

/** package.json 未声明 license 时，从包目录的 LICENSE 文本推断协议 */
function detectLicenseFromFile(pkgDir: string): string {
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

function resolveLicense(pkg: PackageLike, pkgDir: string): string {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license === 'object' && pkg.license.type) {
    return pkg.license.type;
  }
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses
      .map((item) => item.type)
      .filter((item): item is string => Boolean(item))
      .join(' OR ');
  }
  return detectLicenseFromFile(pkgDir);
}

function collect(): DependencyEntry[] {
  const root = process.cwd();
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const groups: Array<[Record<string, string> | undefined, DependencyScope]> = [
    [pkg.dependencies, 'production'],
    [pkg.devDependencies, 'development'],
  ];

  const entries: DependencyEntry[] = [];

  groups.forEach(([deps, scope]) => {
    Object.entries(deps ?? {}).forEach(([name, declaredVersion]) => {
      let version = declaredVersion;
      let license = '';
      const pkgDir = path.join(root, 'node_modules', name);
      try {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'),
        ) as PackageLike;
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

  const rank: Record<string, number> = { denied: 0, unknown: 1, allowed: 2 };
  return entries.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name),
  );
}

let cache: DependencyEntry[] | null = null;

/** 构建期生成的完整报告（运行时镜像只包含 express，无法扫描开发依赖） */
function readBakedReport(): {
  entries: DependencyEntry[];
  generatedAt?: string;
} | null {
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'dependency-audit.json'),
      'utf8',
    );
    const parsed = JSON.parse(raw) as { entries?: DependencyEntry[] };
    if (Array.isArray(parsed.entries)) {
      return { entries: parsed.entries };
    }
  } catch {
    // 文件不存在时回退到现场扫描
  }
  return null;
}

export default {
  'GET /api/admin/dependency-audit': (req: Request, res: Response) => {
    try {
      const baked = req.query.refresh ? null : readBakedReport();
      if (baked) {
        res.json({ success: true, data: summarizeDependencyAudit(baked.entries) });
        return;
      }
      if (!cache || req.query.refresh) {
        cache = collect();
      }
      res.json({ success: true, data: summarizeDependencyAudit(cache) });
    } catch (error) {
      res.status(500).json({
        success: false,
        errorMessage: `依赖审计失败：${(error as Error).message}`,
      });
    }
  },
};
