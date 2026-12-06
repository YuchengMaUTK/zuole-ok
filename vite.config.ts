import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 只监听本机回环地址，绝不暴露到局域网（不要改成 0.0.0.0 / true）。
const HOST = '127.0.0.1';

export default defineConfig({
  plugins: [react()],
  server: { host: HOST, port: 5288, strictPort: true },
  preview: { host: HOST, port: 4288, strictPort: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // classNames.test.ts 要读 styles.css 原文（默认 vitest 把 CSS 当空文件）
    css: { include: [/styles\.css/] },
  },
});
