# 左了OK

> 左了也要唱

「左了」是云南话的跑调，「OK」就是卡拉 OK 的 OK。

左了OK 是一个极简的网页卡拉 OK：粘贴一个 YouTube 卡拉 OK 伴奏视频链接就能唱，同时把你的麦克风人声实时加上 KTV 效果（回声、混响）从耳机或音箱里放出来。适合电脑接电视全屏唱。

在线使用：<https://yuchengmautk.github.io/zuole-ok/>

无后端、无账号、无 key、无任何统计埋点。

## 怎么用

1. 打开首页，在大输入框里粘贴 YouTube 链接，按回车或点“开始唱”。支持：
   - `https://www.youtube.com/watch?v=…`（可带 `&t=1m30s`、`&si=…`、`&list=…` 等参数）
   - `https://youtu.be/…`、`https://m.youtube.com/…`、`https://music.youtube.com/…`
   - `https://www.youtube.com/shorts/…`、`https://www.youtube.com/embed/…`
   - 也可以直接粘贴“标题 + 链接”这样的分享文本
2. 确认卡片显示标题、频道和缩略图后，再按回车或点“开始演唱”。
3. 演唱页：视频尽量铺满，右侧是已点列表，下方一条控制条（都不叠在播放器上）：
   - 播放 / 暂停、重唱、切歌、原唱 / 伴奏切换，旁边是歌名和进度
   - 点歌输入框：正在唱的时候也能继续点歌，粘贴链接回车就加进已点
   - 麦克风开关和三个滑杆：**伴奏**（YouTube 音量）、**人声**（麦克风监听音量）、**音效**（回声和混响的整体量）
   - 全屏、收起 / 展开已点、设置（齿轮）、返回首页
4. **设置**：选音效预设（KTV 包厢 / 演唱会 / 录音棚 / 原声）、选麦克风、看监听延迟估计；底部有「隐私说明」链接。
5. **已点**：一首唱完自动接下一首；可以置顶、上移 / 下移、删除、拖动排序。回首页不会打断演唱，刷新后从上次的位置接着唱。
6. **原唱 / 伴奏切换**：YouTube 不能给视频换音轨，所以把同一首歌的原唱视频和伴奏视频配成一对，切换时在同一个播放器里换视频并按进度接着放。没配对时点按钮，粘贴另一个版本的链接就配好；两个版本前奏长度不同可以在设置里 ±0.5 秒微调，会记住。
7. 标题只显示“歌名 · 歌手”，自动去掉“卡拉伴奏版”“〈華語〉”“【…】”这类标签。
8. 按“全屏”让整个演唱页（视频 + 控制条）全屏，适合接电视；Esc 退出。

### 建议戴有线耳机唱

- 用有线耳机监听，避免音箱的声音又被麦克风收进去（啸叫、回声叠回声）。
- 蓝牙耳机 / 麦克风延迟较高，自己的声音会明显慢半拍，建议换有线的。手持麦或 USB 麦比耳机线控麦效果好。
- 声音从 HDMI 送到电视时，电视自身的音频处理通常还会额外增加几十毫秒延迟，建议打开电视的“游戏模式”，或者直接在电脑上插有线耳机监听。
- 设置里显示的监听延迟只是浏览器给出的估计区间，不含蓝牙、电视等设备自身的延迟。

## 原则：只用 YouTube 官方嵌入播放器，不下载

- 视频只通过 **YouTube 官方 IFrame Player API** 嵌入播放，广告、片头等一切保持 YouTube 原样。
- **不下载、不抓取、不缓存**任何视频或音频，不使用 yt-dlp 之类的工具，不绕过广告。
- 播放器上**不叠加任何东西**，所有控制按钮都在视频下方。
- 获取标题 / 频道 / 缩略图只调用公开的 oEmbed 接口（`https://www.youtube.com/oembed`，无需 key）。
- 视频作者禁止嵌入的视频（错误码 101 / 150）不会尝试绕过，只提示“在 YouTube 打开”。

## 隐私

左了OK 不收集任何个人数据；已点、配对和设置只存在你自己浏览器的 localStorage 里；麦克风声音只在本机处理，不录音、不上传；视频用 YouTube 官方播放器播放，适用 [Google 隐私政策](https://policies.google.com/privacy) 和 [YouTube 服务条款](https://www.youtube.com/t/terms)。完整说明见 [隐私说明](public/privacy.html)（演唱页设置抽屉底部也有链接）。

## 截图

| 首页 | 设置（底部是隐私说明链接） |
| --- | --- |
| ![首页](docs/screenshots/subpath-home.png) | ![设置](docs/screenshots/rename-privacy.png) |
| **演唱页** | **音效预设** |
| ![演唱页](docs/screenshots/subpath-sing.png) | ![音效预设](docs/screenshots/ui-presets.png) |
| **原唱 / 伴奏：未配对，粘贴另一个版本** | **设置里的对齐微调** |
| ![未配对](docs/screenshots/pair-none.png) | ![对齐](docs/screenshots/pair-align.png) |

## 本地开发

需要 Node.js 20+。

```bash
npm install
npm run dev       # 开发服务器：http://localhost:5288/（只监听 127.0.0.1）
npm run test      # 单元测试
npm run build     # 类型检查 + 生产构建（输出到 dist/），最后自动扫描 dist/
npm run preview   # 本地预览生产构建：http://localhost:4288/（只监听 127.0.0.1）
```

部署到子路径（例如 GitHub Pages）用 `VITE_BASE=/zuole-ok/ npm run build`，详见 [docs/deploy.md](docs/deploy.md)。

> 为什么本地用 `localhost` 而不是 `127.0.0.1`？部分有版权管理的伴奏视频在页面来源是 IP 地址时会报错 150（禁止嵌入），
> 用 `localhost` 打开则正常播放。所以页面只在主机名正好是 `127.0.0.1` 时自动跳到 `localhost`（端口、路径不变），其他域名上不跳转。

### 代码结构

与 UI 无关的核心逻辑放在 `src/core/`，React 界面在 `src/ui/`：

| 文件 | 作用 |
| --- | --- |
| `src/core/youtube.ts` | 链接解析、oEmbed 查询、播放器错误的用户提示 |
| `src/core/mixer.ts` | 麦克风混音链路的建立、参数调整与拆除（依赖注入 AudioContext / getUserMedia，便于测试） |
| `src/core/presets.ts` | 四个人声预设的全部数值（EQ、压缩、回声、混响、干声） |
| `src/core/reverb.ts` | 代码生成混响脉冲响应（高频衰减比低频快，带稀疏早期反射，不依赖外部音频文件） |
| `src/core/progress.ts` | 正在唱的这首的播放进度，刷新后接着唱 |
| `src/core/devices.ts` | 设备列表、蓝牙识别、延迟估算、麦克风错误提示 |
| `src/core/settings.ts` | localStorage 设置读写和旧版本迁移 |
| `src/core/queue.ts` | 已点列表：增删、置顶、排序、取下一首、出错跳过 |
| `src/core/session.ts` | 首页 / 演唱页切换：演唱页保持挂载、“继续”回到哪首 |
| `src/core/pairs.ts` | 原唱 / 伴奏配对：存取、按标题猜角色、互换、对齐时间差 |
| `src/core/title.ts` | 标题清洗：去掉伴奏版、语言标签等，拆出“歌名 · 歌手” |
| `src/core/origin.ts` | 127.0.0.1 → localhost 跳转 |
| `scripts/check-dist.mjs` | 构建后扫描 dist/：没有调试入口、测量页、本机路径、key / token、sourcemap |

### 人声效果

链路：`麦克风 → 输入增益 → 高通 → 300 Hz → 4 kHz → 10 kHz 高架 → 压缩器 → ┬ 干声 / ├ 回声送 → 左右 Delay（反馈环里带高通 + 低通）/ └ 混响送 → Convolver → 高通 ┘ → WaveShaper 软限幅 → 输出`。

- 回声：KTV 包厢左右声道错开（180 / 200 ms）各自反馈；演唱会是左右交叉反馈的 ping-pong。环里的滤波器无峰，反馈系数上限 0.7，避免自激。
- 切预设：回声、混响先渐变到 0 并等回声回路排空，再改参数，然后渐变回来；干声不断，不爆音也不变调。
- 为了降低延迟并保留原声，麦克风关闭了浏览器的回声消除、降噪、自动增益；AudioContext 使用 `latencyHint: 0`；只用一个压缩器，防爆音用零延迟的 tanh 软限幅。
- 离线测量（回声峰、RT60、预设间差别、反馈衰减、高增益削波）见 [docs/preset-measurements.md](docs/preset-measurements.md)，测量页在 `docs/measure/`（开发服务器下打开 `/docs/measure/`，不进生产包）。

## 许可证

[MIT](LICENSE) © 2026 Yucheng Ma

链路和混响 IR 生成都是这里自己写的原生 Web Audio 代码，没有引入音频相关依赖，也没有复制其他项目的代码。参考过这些开源项目的思路：

| 项目 | 许可证 | 参考了什么 |
| --- | --- | --- |
| [LocalKTV](https://github.com/Junhua9981/LocalKTV) | Apache-2.0 | “回声 + 短混响 + 限幅”的整体结构 |
| [reverbGen](https://github.com/adelespinasse/reverbGen) | Apache-2.0 | “截止频率随时间下降”的合成混响 IR 做法 |
| [Tuna.js](https://github.com/Theodeus/tuna) | MIT | Web Audio 回声反馈环的接法 |

GPL、CC BY-NC 或没有声明许可证的项目只参考了公开的参数数值，没有使用其代码。

YouTube 是 Google LLC 的商标；本项目与 YouTube / Google 无关联。
