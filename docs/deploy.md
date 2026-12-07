# 发布

左了OK 是纯静态网页（没有后端），打包后把 `dist/` 目录放到任何静态托管上即可。正式地址：<https://yuchengmautk.github.io/zuole-ok/>（GitHub Pages，仓库 `YuchengMaUTK/zuole-ok`）。

## 打包

```bash
npm ci
npm run test
VITE_BASE=/zuole-ok/ npm run build
```

- **产物目录**：`dist/`（`index.html`、`privacy.html`、`assets/`）。
- **环境变量 `VITE_BASE`**：网站所在的路径，前后带 `/`。部署在域名根目录时不用设（默认 `/`）；GitHub Pages 项目站点是 `https://<用户名>.github.io/<仓库名>/`，所以设成 `/zuole-ok/`。写成 `zuole-ok` 也会自动补成 `/zuole-ok/`，不合法的值（例如完整网址）会让构建直接失败。
- 路由用的是 hash（`#/sing/<videoId>`），所以子路径下刷新、直接打开演唱页链接都不需要服务器做任何重写配置。
- 生产包不带 sourcemap。`npm run build` 最后会跑 `scripts/check-dist.mjs` 扫描 `dist/`：有调试入口（`__ktvMixer` / `__ktvPlayer`）、测量页（`docs/measure`）、本机路径、key / token、sourcemap，或者 `index.html` 里的资源路径没带 `VITE_BASE`，构建就失败。也可以单独跑 `VITE_BASE=/zuole-ok/ npm run check:dist`。

## 本地预览子路径

```bash
VITE_BASE=/zuole-ok/ npm run build
VITE_BASE=/zuole-ok/ npm run preview   # 只监听 127.0.0.1:4288
```

打开 `http://127.0.0.1:4288/zuole-ok/`（会自动跳到 `http://localhost:4288/zuole-ok/`，见 README）。用完按 Ctrl+C 关掉。

## GitHub Pages 自动部署

`.github/workflows/pages.yml`：每次 push 到 `main`（或在 Actions 页手动运行）时 `npm ci` → `npm run test` → `VITE_BASE=/zuole-ok/ npm run build` → 用官方的 `actions/configure-pages`、`actions/upload-pages-artifact`、`actions/deploy-pages` 发布 `dist/`。权限只有 `contents: read`、`pages: write`、`id-token: write`。

第一次使用前要在 GitHub 上设置一次：仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**。之后 push 到 `main` 就会自动发布，部署地址显示在 Actions 运行记录的 `deploy` 步骤里。

仓库名如果不是 `zuole-ok`，把 workflow 里的 `VITE_BASE` 改成 `/<仓库名>/`。
