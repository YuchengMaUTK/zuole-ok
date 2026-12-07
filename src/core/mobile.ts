/**
 * 手机 / 平板相关的判断（纯函数，便于测试；界面里传入 navigator / document / 窗口尺寸）。
 */

// ---------- 布局 ----------

/**
 * 布局档位。CSS 里的 @media 用下面同样的条件（classNames / mobile 测试会检查 styles.css 里确实有这几条）。
 * - phone：竖屏手机（宽 ≤ 768 且竖屏）：视频在上、控制条两行、底部工具栏，已点 / 调音 / 设置从下方弹出
 * - phone-landscape：横屏手机（横屏且高 ≤ 500）：视频尽量大，控制条一行、可自动隐藏
 * - tablet：宽 ≤ 1024：桌面布局，但三个滑杆收进“调音”面板
 * - desktop：其余，和原来一样
 */
export type Layout = 'phone' | 'phone-landscape' | 'tablet' | 'desktop';

export const MQ_PHONE = '(max-width: 768px) and (orientation: portrait)';
export const MQ_PHONE_LANDSCAPE = '(orientation: landscape) and (max-height: 500px)';
export const MQ_COMPACT = '(max-width: 1024px)';

export function layoutFor(width: number, height: number): Layout {
  const landscape = width > height;
  if (landscape && height <= 500) return 'phone-landscape';
  if (!landscape && width <= 768) return 'phone';
  if (width <= 1024) return 'tablet';
  return 'desktop';
}

/**
 * 已点面板一开始展不展开：普通手机（竖屏、横屏）默认收起；桌面 / 平板默认展开；
 * 接近方形的大屏竖着用（折叠屏内屏，宽 ≥ 560）视频下面空间够，也默认展开。
 * 只决定初始值：之后折叠 / 展开、转屏都保留用户当时的开关状态。
 */
export function queueOpenByDefault(width: number, height: number): boolean {
  const layout = layoutFor(width, height);
  if (layout === 'phone') return width >= 560;
  return layout !== 'phone-landscape';
}

// ---------- 设备 ----------

export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  clipboard?: { readText?: unknown } | null;
}

/**
 * iPhone / iPad（含 iPadOS 13+ 默认“请求桌面网站”时伪装成 Mac 的情况：UA 和 platform 都像 Mac，
 * 但真 Mac 没有多点触控，maxTouchPoints 是 0）。iOS 上所有浏览器都是 WebKit，限制一样。
 */
export function iosDevice(nav: NavigatorLike | undefined): 'iphone' | 'ipad' | null {
  if (!nav) return null;
  const ua = nav.userAgent ?? '';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || nav.platform === 'iPad') return 'ipad';
  if ((/Macintosh/.test(ua) || nav.platform === 'MacIntel') && (nav.maxTouchPoints ?? 0) > 1) return 'ipad';
  return null;
}

/**
 * 伴奏音量在这台设备上能不能用网页调。
 * iOS 上不能：Apple《Safari HTML5 Audio and Video Guide》→ Device-Specific Considerations →
 * “Volume Control in JavaScript”：“On iOS devices, the audio level is always under the user's physical control.
 * The volume property is not settable in JavaScript. Reading the volume property always returns 1.”
 * https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/Using_HTML5_Audio_Video/Device-SpecificConsiderations/Device-SpecificConsiderations.html
 * YouTube IFrame API 的 setVolume 最终设的就是播放器里 <video> 的音量，所以在 iOS 上同样无效
 * （API 文档 https://developers.google.com/youtube/iframe_api_reference#setVolume 本身没提 iOS）。
 */
export function volumeControllable(nav: NavigatorLike | undefined): boolean {
  return iosDevice(nav) === null;
}

/** iOS 上伴奏滑杆旁边的提示 */
export function volumeKeyHint(nav: NavigatorLike | undefined): string | null {
  const d = iosDevice(nav);
  if (d === 'iphone') return '用手机音量键调';
  if (d === 'ipad') return '用 iPad 音量键调';
  return null;
}

/** 手机 / 平板（触屏移动设备）：用来决定第一次开麦的提示语 */
export function isMobileDevice(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  return iosDevice(nav) !== null || /Android|Mobile/i.test(nav.userAgent ?? '');
}

/** 第一次开麦的提示：手机上说清楚有线 / 蓝牙的区别 */
export function headphoneTip(mobile: boolean): string {
  return mobile ? '手机上建议戴有线耳机；蓝牙耳机延迟大' : '建议戴耳机唱';
}

/** 能不能放“粘贴”按钮：浏览器支持 navigator.clipboard.readText（一般还要求 https 或 localhost） */
export function canReadClipboard(nav: NavigatorLike | undefined, secureContext = true): boolean {
  return !!nav && secureContext && typeof nav.clipboard?.readText === 'function';
}

/** 读剪贴板；不支持、被拒绝、读到空的都返回 ''，从不抛错 */
export async function readClipboardText(nav: NavigatorLike | undefined): Promise<string> {
  try {
    const read = nav?.clipboard?.readText;
    if (typeof read !== 'function') return '';
    const text: unknown = await (read as () => Promise<unknown>).call(nav!.clipboard);
    return typeof text === 'string' ? text.trim() : '';
  } catch {
    return '';
  }
}

// ---------- 全屏 ----------

interface FullscreenDocLike {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
}
interface FullscreenElLike {
  requestFullscreen?: unknown;
  webkitRequestFullscreen?: unknown;
}

/**
 * 能不能让整个演唱页（一个 div）全屏。iPhone 的 Safari 不支持对普通元素全屏（只有 <video> 自己的全屏），
 * 这时隐藏我们的全屏按钮，用 YouTube 播放器自带的全屏键（playerVars.fs = 1）。
 */
export function canFullscreenElement(doc: FullscreenDocLike | undefined, el: FullscreenElLike | null | undefined): boolean {
  if (!doc || !el) return false;
  const enabled = doc.fullscreenEnabled === true || doc.webkitFullscreenEnabled === true;
  const method = typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
  return enabled && method;
}

// ---------- 自动播放被拦 ----------

/** 等了这么久还没开始放，就当成被浏览器拦下了 */
export const AUTOPLAY_GRACE_MS = 3000;

/**
 * 想播放（建播放器、切歌、自动接下一首、点了继续）之后，播放器一直停在
 * 未开始（-1）/ 已就绪（5）/ 还没报过状态（null）：手机浏览器要求“由用户点击触发”的播放被拦下了。
 * 这时显示一个大的“点一下继续”按钮（在控制条里，不叠在播放器上）。
 * 播放器也会发 onAutoplayBlocked 事件（IFrame API 文档），收到时 blockedEvent = true，不必再等。
 */
export function autoplayStalled(opts: {
  state: number | null;
  /** 从什么时候开始想播放；null = 现在不想播放（暂停中、已放起来了） */
  wantPlaySince: number | null;
  now: number;
  blockedEvent?: boolean;
  graceMs?: number;
}): boolean {
  const { state, wantPlaySince, now, blockedEvent = false, graceMs = AUTOPLAY_GRACE_MS } = opts;
  if (wantPlaySince === null) return false;
  const stuck = state === null || state === -1 || state === 5;
  if (!stuck) return false;
  return blockedEvent || now - wantPlaySince >= graceMs;
}
