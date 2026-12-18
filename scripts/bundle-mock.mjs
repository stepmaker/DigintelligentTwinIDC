/**
 * 构建期脚本：将 Umi 的 mock 文件打包为独立 CJS 模块
 *
 * 背景：Umi 的 mock 仅在开发模式（max dev）生效，生产构建（max build）
 * 不会包含 mock，导致生产部署后 /api/** 请求全部 404。
 *
 * 方案：本脚本用 esbuild 将 mock/ 目录下所有路由定义打包为
 * mock-dist/mock-bundle.cjs，由 scripts/mock-server.js 在运行时注册到
 * Express，从而在纯静态生产部署中保留完整的演示数据接口。
 *
 * 用法：node scripts/bundle-mock.mjs
 */
import { build } from 'esbuild';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const mockDir = join(root, 'mock');
const outDir = join(root, 'mock-dist');
const entryFile = join(root, 'scripts', '_mock-entry.generated.ts');

if (!existsSync(mockDir)) {
  console.error(`[bundle-mock] 未找到 mock 目录: ${mockDir}`);
  process.exit(1);
}

// requestRecord.mock.js 仅供 Umi record 模式使用，且重复注册了
// /api/login/account、/api/currentUser，会覆盖正式 Mock，必须排除
const files = readdirSync(mockDir).filter(
  (f) => /\.(ts|js)$/.test(f) && f !== 'requestRecord.mock.js',
);
if (files.length === 0) {
  console.error('[bundle-mock] mock 目录为空');
  process.exit(1);
}

// 生成虚拟入口：逐个导入 mock 模块并汇总为路由注册表
const entryContent = [
  '// 本文件由 scripts/bundle-mock.mjs 自动生成，请勿手动修改',
  ...files.map((f, i) => `import * as mod${i} from '../mock/${f}';`),
  'const registry = [];',
  ...files.map((f, i) => `registry.push(['${f}', (mod${i} && mod${i}.default) || mod${i}]);`),
  'export default registry;',
  '',
].join('\n');
writeFileSync(entryFile, entryContent, 'utf8');
console.log(`[bundle-mock] 已生成入口（${files.length} 个 mock 模块）`);

mkdirSync(outDir, { recursive: true });
rmSync(join(outDir, 'mock-bundle.cjs'), { force: true });

await build({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: join(outDir, 'mock-bundle.cjs'),
  // express 与 mockjs 由运行时镜像安装，保持外部依赖
  external: ['express', 'mockjs'],
  logLevel: 'info',
});

console.log('[bundle-mock] 打包完成: mock-dist/mock-bundle.cjs');
