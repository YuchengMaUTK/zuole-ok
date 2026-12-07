import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 只监听本机回环地址，绝不暴露到局域网（不要改成 0.0.0.0 / true）。
const HOST = '127.0.0.1';

/** 部署子路径：VITE_BASE=/zuole-ok/ npm run build；不设就是 /。前后都补上 /。 */
export function normalizeBase(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  if (!v || v === '/') return '/';
  if (!/^\/?[\w\-./]+\/?$/.test(v) || v.includes('..')) throw new Error(`VITE_BASE 不合法：${v}（例：/zuole-ok/）`);
  return `/${v.replace(/^\/+|\/+$/g, '')}/`;
}

export default defineConfig(({ mode }) => ({
  base: normalizeBase(loadEnv(mode, '.', 'VITE_').VITE_BASE),
  plugins: [react()],
  // 生产包不带 sourcemap（源码不公开）
  build: { sourcemap: false },
  server: { host: HOST, port: 5288, strictPort: true },
  preview: { host: HOST, port: 4288, strictPort: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // classNames.test.ts 要读 styles.css 原文（默认 vitest 把 CSS 当空文件）
    css: { include: [/styles\.css/] },
  },
}));
