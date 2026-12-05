# 开唱 KTV

面向中文用户的极简卡拉 OK：粘贴一个 YouTube 卡拉 OK 伴奏视频链接，就能在大屏上开唱，同时用本机麦克风做实时监听（音量、混响）。

先在 Mac 浏览器里全屏使用（HDMI 接电视）。无后端、无账号、无 key、无任何统计埋点。

## 原则：只用 YouTube 官方嵌入播放，不下载

- 视频只通过 **YouTube 官方 IFrame Player API** 嵌入播放，广告、片头等一切保持 YouTube 原样。
- **不下载、不抓取、不缓存**任何视频或音频，不使用 yt-dlp 之类的工具，不绕过广告。
- 播放器上**不叠加任何东西**（遵守 YouTube 嵌入条款），所有控制按钮都在视频下方。
- 获取标题/频道/缩略图只调用公开的 oEmbed 接口（`https://www.youtube.com/oembed`，无需 key）。
- 我们只处理**本地麦克风**的声音：麦克风 → 增益 → 压缩/限幅 → 干声 + 混响 → 扬声器/耳机。麦克风声音不录音、不上传。
- 视频作者禁止嵌入的视频（错误码 101/150）不会尝试绕过，只提示“在 YouTube 打开”。

## 启动

需要 Node.js 20+。

```bash
npm install
npm run dev
```

然后用浏览器打开 **http://localhost:5288/**（开发服务器只监听 `127.0.0.1`，不会暴露到局域网）。

> 为什么用 `localhost` 而不是 `127.0.0.1`？实测部分有版权管理的伴奏视频在页面来源是 IP 地址时会报错 150（禁止嵌入），
> 用 `localhost` 打开则正常播放。所以如果你打开的是 `http://127.0.0.1:5288/`，页面会自动跳到 `http://localhost:5288/`
> （服务器监听地址不变，只是浏览器地址栏换了主机名）。

其他命令：

```bash
npm run test      # 单元测试（链接解析、oEmbed、混音链路、设置等）
npm run build     # 类型检查 + 生产构建，输出到 dist/
npm run preview   # 本地预览生产构建：http://localhost:4288/
```

## 怎么用

1. 在首页大输入框里粘贴 YouTube 链接，按回车或点“开唱”。支持：
   - `https://www.youtube.com/watch?v=…`（可带 `&t=1m30s`、`&si=…`、`&list=…` 等参数）
   - `https://youtu.be/…`、`https://m.youtube.com/…`、`https://music.youtube.com/…`
   - `https://www.youtube.com/shorts/…`、`https://www.youtube.com/embed/…`
   - 也可以直接粘贴“标题 + 链接”这样的分享文本
2. 确认卡片会显示标题、频道和缩略图，再按回车或点“开始演唱”。
3. 演唱页：视频尽量铺满，下方控制条有 暂停/继续、重唱、全屏、返回首页，以及：
   - **伴奏音量**：调 YouTube 视频音量（和麦克风音量一起调人声/伴奏比例）
   - **麦克风开关**、**麦克风音量**、**混响**、**设备**（选择麦克风）
   - 右侧显示**估算延迟**（`baseLatency + outputLatency`）
4. 第一次打开麦克风会提示：**建议戴耳机，外放容易产生啸叫和回声。** 默认监听音量偏低，可以慢慢往上调。
5. 设备、伴奏音量、麦克风音量、混响都保存在浏览器 localStorage 里，下次自动沿用。
6. 按“全屏”让整个演唱页（视频 + 控制条）全屏，适合接电视；按 Esc 或“退出全屏”退出。

### 关于延迟

- 设备名看起来像蓝牙（Bluetooth / AirPods / 蓝牙 …）时会提示延迟较高，建议用有线耳机或有线麦克风。
- 声音从 HDMI 送到电视时，电视自身的音频处理通常还会额外增加几十毫秒延迟，建议打开电视的“游戏模式”，或者直接用 Mac 插有线耳机监听。
- 为了尽量降低延迟并保留原声，麦克风关闭了浏览器的回声消除、降噪、自动增益；AudioContext 使用 `latencyHint: 'interactive'`。

### 播放出错时

播放器报错（如 2、5、100、101、150）会显示中文说明和“在 YouTube 打开”链接。101/150 表示视频作者不允许嵌入播放，请换一个伴奏视频。

## 代码结构

与 UI 无关、方便以后移植到桌面 / Android TV 的核心逻辑放在 `src/core/`：

| 文件 | 作用 |
| --- | --- |
| `src/core/youtube.ts` | 链接解析、oEmbed 查询、播放器错误码中文提示 |
| `src/core/mixer.ts` | 麦克风混音链路的建立、参数调整与拆除（依赖注入 AudioContext / getUserMedia，便于测试） |
| `src/core/reverb.ts` | 代码生成混响脉冲响应（不依赖外部音频文件） |
| `src/core/devices.ts` | 设备列表、蓝牙识别、延迟估算、麦克风错误提示 |
| `src/core/settings.ts` | localStorage 设置读写 |
| `src/core/origin.ts` | 127.0.0.1 → localhost 跳转 |

React 界面在 `src/ui/`。截图见 `docs/screenshots/`。
