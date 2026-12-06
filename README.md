# 开唱 KTV

面向中文用户的极简卡拉 OK：粘贴一个 YouTube 卡拉 OK 伴奏视频链接，就能在大屏上开唱，同时用本机麦克风做实时监听（音量、KTV 回声和混响）。

先在 Mac 浏览器里全屏使用（HDMI 接电视）。无后端、无账号、无 key、无任何统计埋点。

## 原则：只用 YouTube 官方嵌入播放，不下载

- 视频只通过 **YouTube 官方 IFrame Player API** 嵌入播放，广告、片头等一切保持 YouTube 原样。
- **不下载、不抓取、不缓存**任何视频或音频，不使用 yt-dlp 之类的工具，不绕过广告。
- 播放器上**不叠加任何东西**（遵守 YouTube 嵌入条款），所有控制按钮都在视频下方。
- 获取标题/频道/缩略图只调用公开的 oEmbed 接口（`https://www.youtube.com/oembed`，无需 key）。
- 我们只处理**本地麦克风**的声音：麦克风 → 增益 → EQ → 压缩 → 干声 + 回声 + 混响 → 软限幅 → 扬声器/耳机。麦克风声音不录音、不上传。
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
npm run test      # 单元测试（链接解析、oEmbed、混音链路、设置、已点列表等）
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
3. 演唱页：视频尽量铺满，右侧是已点列表，下方一条控制条（都不叠在播放器上）：
   - 左边：播放/暂停、重唱、切歌（图标按钮，悬停有中文提示），旁边是歌名和进度
   - 中间：点歌输入框，粘贴链接、回车就加进已点
   - 麦克风开关（图标表示开/关），三个滑杆：**伴奏**（YouTube 音量）、**人声**（麦克风监听音量）、**音效**（整体效果量：同时按比例调回声和混响；点“音效”两个字打开设置换预设）
   - 右边：全屏、收起/展开已点、**设置**（齿轮）、返回首页
   - 设置从右侧滑出（占用已点列表那一栏，不遮挡视频）：选择音效预设（KTV 包厢 / 演唱会 / 录音棚 / 原声）、选择麦克风、查看监听延迟
4. **已点（排队）**：正在唱的时候也能继续点歌，当前这首不会暂停或重新加载。
   - 已点列表顶部是“正在唱”，下面是待唱的歌；鼠标移到某首上会出现**置顶**、**上移 / 下移**、**删除**，也可以拖动排序。
   - 一首唱完自动接着唱下一首；按“切歌”立刻跳到下一首。切歌只在同一个播放器里换视频（`loadVideoById`），麦克风和混音设置保持不变。
   - 已点空了就停在当前画面，提示“已点列表空了，粘贴链接继续点歌”。
   - 某首歌放不了（作者禁止嵌入、视频不存在等）会提示“这首歌不能在这里播放，已为你跳到下一首”，附“在 YouTube 打开”链接；错误码只写在浏览器控制台里。
   - 首页：有歌时显示“继续唱 · 已点 N 首”（N 不含正在唱的那首）。
   - **回首页不会打断演唱**：演唱页只是隐藏并暂停，播放器和麦克风都不卸载；点“继续唱”从离开时的进度接着唱，不重新申请麦克风。
   - 已点列表保存在 localStorage（只存 videoId 和 oEmbed 拿到的标题、频道、缩略图地址），刷新后还在。
   - **刷新后接着唱**：播放时每 3 秒把当前这首的进度存进 localStorage（关页面前再存一次），刷新后从上次位置往回两秒接着唱；换歌或唱完就清掉。
5. 标题只显示“歌名 · 歌手”：自动去掉“卡拉伴奏版”“〈華語〉”“DIY卡拉OK字幕”“【…】”这类标签（`src/core/title.ts`），不显示频道名；鼠标悬停可以看到原始标题。
6. 第一次打开麦克风会短暂提示“建议戴耳机唱”。新用户默认伴奏 80、人声 0.5（滑块中间 = 增益 2，往上还能推到增益 4）、音效 0.5（2026-12 起送量是以前的 2 倍）。已经存过的旧设置会按新刻度换算（滑块位置减半，实际音量和效果量不变），见 [docs/preset-measurements.md](docs/preset-measurements.md)。
7. 设备、伴奏、人声、音效量和预设都保存在浏览器 localStorage 里，下次自动沿用。
8. 按“全屏”让整个演唱页（视频 + 控制条）全屏，适合接电视；按 Esc 退出。

### 关于延迟（界面上不显示这些说明）

- 设置里显示的监听延迟是估计区间：麦克风输入延迟（Chrome 的 `track.stats.latency`，拿不到就按 10 ms 估）+ 压缩器固定的 6 ms look-ahead + `baseLatency + outputLatency`，不含蓝牙、电视等设备自身的延迟。MacBook 内置麦 + 内置输出实测读数约 65–75 ms（其中输入约 34 ms）；USB 声卡通常更低。
- 蓝牙耳机 / 麦克风延迟较高，建议用有线耳机或有线麦克风。
- 声音从 HDMI 送到电视时，电视自身的音频处理通常还会额外增加几十毫秒延迟，建议打开电视的“游戏模式”，或者直接用 Mac 插有线耳机监听。
- 为了尽量降低延迟并保留原声，麦克风关闭了浏览器的回声消除、降噪、自动增益；AudioContext 使用 `latencyHint: 0`（比 `'interactive'` 少约 5–6 ms：baseLatency 2.7 ms / outputLatency 22 ms，对比 5.3 / 25 ms）。在 Chromium 156 里开麦、来回切四个预设，`AudioContext.playbackStats.underrunEvents` 一直是 0（没有爆音）。如果以后在慢机器上听到爆音，把 `src/core/mixer.ts` 的 `LATENCY_HINT` 改回 `'interactive'`。
- 只用一个压缩器；防爆音用 WaveShaper tanh 软限幅（`oversample: 'none'`，零延迟），不再用第二个压缩器当限幅器（省掉 6 ms）。

## 截图

| 首页 | 演唱页（1440×900） |
| --- | --- |
| ![首页](docs/screenshots/ui-home.png) | ![演唱页](docs/screenshots/ui-sing-1440.png) |
| **演唱页（1280×720，电视）** | **设置** |
| ![1280](docs/screenshots/ui-sing-1280.png) | ![设置](docs/screenshots/ui-settings.png) |
| **播放出错** | **音效预设（设置抽屉）** |
| ![出错](docs/screenshots/ui-error.png) | ![音效预设](docs/screenshots/ui-presets.png) |
| **控制条“音效”入口（点标签打开预设）** | |
| ![音效入口](docs/screenshots/ui-effect-entry.png) | |

## 代码结构

与 UI 无关、方便以后移植到桌面 / Android TV 的核心逻辑放在 `src/core/`：

| 文件 | 作用 |
| --- | --- |
| `src/core/youtube.ts` | 链接解析、oEmbed 查询、播放器错误的用户提示（不含错误码） |
| `src/core/mixer.ts` | 麦克风混音链路的建立、参数调整与拆除（依赖注入 AudioContext / getUserMedia，便于测试） |
| `src/core/presets.ts` | **四个人声预设的全部数值**（EQ、压缩、回声、混响、干声），试唱后微调改这里 |
| `src/core/reverb.ts` | 代码生成混响脉冲响应（按预设的衰减时间和预延时；高频衰减比低频快；开头几个稀疏早期反射；不依赖外部音频文件） |
| `src/core/progress.ts` | 正在唱的这首的播放进度，刷新后接着唱 |
| `src/core/devices.ts` | 设备列表、蓝牙识别、延迟估算、麦克风错误提示 |
| `src/core/settings.ts` | localStorage 设置读写 |
| `src/core/queue.ts` | 已点列表：增删、置顶、排序、取下一首、出错跳过、localStorage 持久化（纯函数） |
| `src/core/session.ts` | 首页 / 演唱页切换：演唱页保持挂载、“继续”回到哪首、显示时接着播 |
| `src/core/title.ts` | 标题清洗：去掉伴奏版、语言标签等，拆出“歌名 · 歌手” |
| `src/core/origin.ts` | 127.0.0.1 → localhost 跳转 |

### 人声效果

链路：`麦克风 → 输入增益 → 高通 → 300 Hz → 4 kHz → 10 kHz 高架 → 压缩器 → ┬ 干声 / ├ 回声送 → 左右 Delay（反馈环里带高通 + 低通，wet 从 delay 后取）/ └ 混响送 → Convolver → 高通 ┘ → WaveShaper 软限幅 → 输出`。

- 回声：KTV 包厢左右声道错开（180 / 200 ms）各自反馈；演唱会是左右交叉反馈的 ping-pong。环里的滤波器 Q = −3.01 dB（无峰），反馈系数上限 0.7，避免自激。
- 切预设：回声、混响先渐变到 0 并等回声回路排空，再改参数（`delayTime` 用 `setTargetAtTime`），等参数稳定后渐变回来；干声不断，不爆音也不变调。
- 预设数值来自调研报告的建议表（KTV 前级说明书示例值和开源实现取值归纳出的起点），都在 `src/core/presets.ts`。试唱后回声/混响送量统一放大到 2 倍；离线测量（回声峰、RT60、预设间差别、反馈衰减、高增益削波）见 [docs/preset-measurements.md](docs/preset-measurements.md)，测量页 `docs/measure/`（dev server 下打开 `/docs/measure/`）。

代码来源：链路和 IR 生成都是这里自己写的原生 Web Audio 代码，没有引入依赖，也没有复制其他项目的代码。参考过的思路：LocalKTV（Apache-2.0）的“回声 + 短混响 + 限幅”结构、reverbGen（Apache-2.0）“截止频率随时间下降”的合成 IR 做法、Tuna.js（MIT）的反馈环接法；GPL / CC BY-NC / 无授权的项目只参考了参数数值。

React 界面在 `src/ui/`。截图见 `docs/screenshots/`（`ui-*.png` 是当前界面，其余是早期版本）。
