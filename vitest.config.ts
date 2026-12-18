import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/setupTests.ts'],
    // 真实 MySQL 集成用例的 beforeAll 需执行迁移与建应用，默认 10s 在本地会超时
    hookTimeout: 60000,
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      'server/**/*.{test,spec}.{js,ts}',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'src/setupTests.ts'],
    },
  },
  resolve: {
    alias: {
      '@@': path.resolve(__dirname, './src/.umi'),
      '@umijs/max': path.resolve(__dirname, './src/.umi/exports.ts'),
      umi: path.resolve(__dirname, './src/.umi/exports.ts'),
      '@': path.resolve(__dirname, './src'),
    },
  },
});
