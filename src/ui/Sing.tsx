import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalWatchUrl, fetchVideoMeta, playerErrorMessage } from '../core/youtube';
import { peekNext } from '../core/queue';
import { visibilityAction } from '../core/session';
import { getPair, guessRoles, mapTime, pairDisplayTitle, roleLabel, otherRole, versionVolume } from '../core/pairs';
import { VOLUME_RAMP_STEP_MS, volumeRampSteps } from '../core/volumeRamp';
import { isIpHost } from '../core/origin';
import { getPreset } from '../core/presets';
import { PROGRESS_SAVE_MS, clearProgress, loadProgress, resumeStart, saveProgress } from '../core/progress';
import { loadSettings, saveSettings, type MixerSettings } from '../core/settings';
import { loadYouTubeApi, PlayerState, type YTPlayer } from './youtubeApi';
import { formatTime } from './format';
import { queueStore, useQueue } from './queueStore';
import { QueueAdder, QueueList, type NoticeInput } from './QueuePanel';
import { SettingsDrawer } from './SettingsDrawer';
import { useMic } from './useMic';
import { pairStore, usePairs } from './pairStore';
import { Icon, type IconName } from './icons';
import { Slider } from './Slider';
import { MixerPanel } from './MixerPanel';
import { useLayout } from './useLayout';
import {
  autoplayStalled,
  canFullscreenElement,
  canReadClipboard,
  headphoneTip,
  isMobileDevice,
  queueOpenByDefault,
  volumeControllable,
  volumeKeyHint,
} from '../core/mobile';

interface Props {
  /** 演唱页是否显示。回首页时只是隐藏并暂停，播放器和麦克风都不卸载。 */
  active: boolean;
  onHome: () => void;
}

const EMPTY_MSG = '已点列表空了，粘贴链接继续点歌';
const PAIR_MSG = '粘贴这首歌的原唱或伴奏链接';
const NOTICE_MS = 5000;
const ERROR_NOTICE_MS = 9000;
/** 横屏手机上没人碰多久后收起控制条 */
const BAR_HIDE_MS = 4000;

/** 这台设备的平台能力（不随布局变）：iOS 调不了音量、是不是手机、能不能读剪贴板。演唱页挂载时读一次。 */
function platformCaps() {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    volumeOk: volumeControllable(nav),
    volumeHint: volumeKeyHint(nav),
    mobile: isMobileDevice(nav),
    canPaste: canReadClipboard(nav, typeof window !== 'undefined' && window.isSecureContext),
  };
}

type WebkitDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type WebkitEl = HTMLElement & { webkitRequestFullscreen?: () => void };
function fullscreenElement(): Element | null {
  return document.fullscreenElement ?? (document as WebkitDoc).webkitFullscreenElement ?? null;
}
function exitFullscreen() {
  const d = document as WebkitDoc;
  if (d.exitFullscreen) void d.exitFullscreen().catch(() => undefined);
  else d.webkitExitFullscreen?.();
}

interface Notice extends NoticeInput {
  id: number;
  /** 只在正在唱的是这一项时显示 */
  forKey?: string;
}

function IconButton({
  icon,
  label,
  onClick,
  pressed,
  disabled,
  className = '',
  caption,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  /** 手机竖屏底部工具栏里图标下面的小字（桌面不显示） */
  caption?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn ${className}`}
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
    >
      <Icon name={icon} />
      {caption && <span className="icon-caption">{caption}</span>}
    </button>
  );
}

export function Sing({ active, onHome }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const queue = useQueue();
  // App 保证挂载演唱页时一定有正在唱的歌
  const current = queue.current!;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [state, setState] = useState<number | null>(null);
  const [time, setTime] = useState({ current: 0, duration: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const layout = useLayout();
  const [caps] = useState(platformCaps);
  const capsRef = useRef(caps);
  // 只决定一开始展不展开；之后折叠 / 展开、转屏都保留当时的状态
  const [showQueue, setShowQueue] = useState(() => queueOpenByDefault(window.innerWidth, window.innerHeight));
  /** 叠在已点上面的面板（设置 / 调音），同一时间只开一个 */
  const [overlay, setOverlay] = useState<'settings' | 'mixer' | null>(null);
  const showSettings = overlay === 'settings';
  const showMixer = overlay === 'mixer';
  const setShowSettings = useCallback((v: boolean | ((v: boolean) => boolean)) => {
    setOverlay((o) => ((typeof v === 'function' ? v(o === 'settings') : v) ? 'settings' : o === 'settings' ? null : o));
  }, []);
  const [canFs, setCanFs] = useState(false);
  /** 想播放（建播放器、切歌、接下一首、点继续）是从什么时候开始的；放起来了 / 暂停了就清掉 */
  const wantPlayRef = useRef<number | null>(null);
  const blockedEventRef = useRef(false);
  const [stalled, setStalled] = useState(false);
  /** 点过“继续”还是没放起来：提示也可以点视频里的播放键 */
  const [continueTries, setContinueTries] = useState(0);
  const [barHidden, setBarHidden] = useState(false);
  const [settings, setSettings] = useState<MixerSettings>(() => loadSettings());
  const mic = useMic(settings, setSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** 播放器现在该是的音量（当前版本自己的，或全局默认） */
  const accVolumeRef = useRef(versionVolume(pairStore.get(), current.videoId, settings.accompanimentVolume));
  const lastLocalVolumeChange = useRef(0);
  /** 切换后等新视频开始播放再渐变到它自己的音量；这期间不把播放器读到的音量当成用户调的 */
  const volumeCtl = useRef<{ pendingVideoId: string | null; timer: number; fallback: number; busyUntil: number }>({
    pendingVideoId: null,
    timer: 0,
    fallback: 0,
    busyUntil: 0,
  });

  /** 播放器里实际加载的是哪一项（key 区分同一首歌点了两次） */
  const loadedRef = useRef<{ key: string; videoId: string; start: number }>({
    key: current.key,
    videoId: current.videoId,
    start: current.start ?? 0,
  });
  const endedKeyRef = useRef<string | null>(null);
  // 刷新页面后：同一首从上次存的进度接着唱
  const initialRef = useRef({ videoId: current.videoId, start: resumeStart(current, loadProgress()) });
  const lastProgressSave = useRef(0);
  const noticeSeq = useRef(0);

  const hasNext = queue.upcoming.length > 0;
  const pairs = usePairs();
  const pair = getPair(pairs, current.videoId);
  const [pairing, setPairing] = useState(false);
  /** 这首歌里最近一次切换版本（报错时换回去；调对齐时据此让当前视频跟着挪） */
  const switchRef = useRef<{ key: string; fromVideoId: string; fromTime: number } | null>(null);
  const nudgeSeekRef = useRef<{ target: number; at: number } | null>(null);

  useEffect(() => saveSettings(settings), [settings]);

  const notify = useCallback((n: (NoticeInput & { forKey?: string }) | null) => {
    setNotice(n ? { ...n, id: ++noticeSeq.current } : null);
  }, []);

  // 提示几秒后自动消失；“已点空了”在重新点了歌之后消失
  useEffect(() => {
    if (!notice) return;
    if (notice.text === PAIR_MSG) {
      if (!pairing) setNotice(null);
      return;
    }
    if (notice.text === EMPTY_MSG) {
      if (hasNext) setNotice(null);
      return;
    }
    if (notice.sticky) return;
    const id = window.setTimeout(() => setNotice(null), notice.kind === 'error' ? ERROR_NOTICE_MS : NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice, hasNext, pairing]);

  useEffect(() => {
    if (mic.error) notify({ kind: 'error', text: mic.error });
  }, [mic.error, notify]);

  /** 接下来播放器应该自己放起来；手机上可能被浏览器拦下，过一会儿还没放就显示“点一下继续” */
  const expectPlay = useCallback(() => {
    wantPlayRef.current = Date.now();
    blockedEventRef.current = false;
  }, []);
  const playStarted = useCallback(() => {
    wantPlayRef.current = null;
    blockedEventRef.current = false;
    setStalled(false);
    setContinueTries(0);
  }, []);

  /** 存音量：配好对的版本存给它自己，普通歌曲存成全局默认值 */
  const storeVolume = useCallback((v: number) => {
    const cur = queueStore.get().current;
    if (cur && getPair(pairStore.get(), cur.videoId)) pairStore.setVolume(cur.videoId, v);
    else setSettings((s) => ({ ...s, accompanimentVolume: v }));
  }, []);

  const stopRamp = useCallback(() => {
    const c = volumeCtl.current;
    window.clearInterval(c.timer);
    window.clearTimeout(c.fallback);
    c.timer = 0;
    c.fallback = 0;
  }, []);

  /** 设最终音量，并确保没被静音（换视频后播放器偶尔会带着静音状态） */
  const enforceVolume = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    p.setVolume(accVolumeRef.current);
    if (typeof p.isMuted === 'function' && p.isMuted()) p.unMute();
  }, []);

  /** 从播放器现在的音量分几步渐变到 accVolumeRef（约 240 ms），最后一步之后再确认一次 */
  const rampVolume = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    stopRamp();
    const from = typeof p.getVolume === 'function' ? p.getVolume() : NaN;
    const steps = volumeRampSteps(from, accVolumeRef.current);
    const c = volumeCtl.current;
    c.busyUntil = Date.now() + steps.length * VOLUME_RAMP_STEP_MS + 1500;
    if (typeof p.isMuted === 'function' && p.isMuted()) p.unMute();
    let i = 0;
    c.timer = window.setInterval(() => {
      const pl = playerRef.current;
      if (!pl || i >= steps.length) {
        stopRamp();
        enforceVolume();
        return;
      }
      pl.setVolume(steps[i++]);
    }, VOLUME_RAMP_STEP_MS);
  }, [stopRamp, enforceVolume]);

  /**
   * 换视频之前调用：记下新视频该用的音量，等它开始播放（或暂停中 cue 好）再渐变过去。
   * 旧视频在新视频出声之前一直保持原音量，所以听不到跳变；播放器迟迟没回应就 4 秒后直接设好。
   */
  const expectVolumeFor = useCallback(
    (videoId: string) => {
      stopRamp();
      const c = volumeCtl.current;
      accVolumeRef.current = versionVolume(pairStore.get(), videoId, settingsRef.current.accompanimentVolume);
      c.pendingVideoId = videoId;
      c.busyUntil = Date.now() + 5000;
      c.fallback = window.setTimeout(() => {
        if (c.pendingVideoId !== videoId) return;
        c.pendingVideoId = null;
        enforceVolume();
      }, 4000);
    },
    [stopRamp, enforceVolume],
  );

  /**
   * 播放器状态变了：在等的新视频开始播放 → 渐变；暂停中切换（cue 好）→ 直接设好。
   * loadVideoById 一开始会先报一次 PAUSED（getVideoData 已经是新视频），不能当成“已就绪”。
   */
  const onVolumeState = useCallback(
    (st: number) => {
      const c = volumeCtl.current;
      const p = playerRef.current;
      if (!c.pendingVideoId || !p) return;
      const vid = p.getVideoData?.()?.video_id;
      if (vid && vid !== c.pendingVideoId) return;
      if (st === PlayerState.PLAYING) {
        c.pendingVideoId = null;
        window.clearTimeout(c.fallback);
        rampVolume();
      } else if (st === PlayerState.CUED) {
        c.pendingVideoId = null;
        stopRamp();
        enforceVolume();
        c.busyUntil = Date.now() + 1500;
      }
    },
    [rampVolume, stopRamp, enforceVolume],
  );

  const onAccompanimentVolume = useCallback(
    (v: number) => {
      stopRamp();
      volumeCtl.current.pendingVideoId = null;
      accVolumeRef.current = v;
      lastLocalVolumeChange.current = Date.now();
      storeVolume(v);
      playerRef.current?.setVolume(v);
    },
    [stopRamp, storeVolume],
  );

  // 当前视频该用的音量变了但不是因为换视频（取消配对、改全局默认值等）：渐变过去
  const wantVolume = versionVolume(pairs, current.videoId, settings.accompanimentVolume);
  useEffect(() => {
    if (wantVolume === accVolumeRef.current) return;
    // 换视频的流程（切歌 / 切版本）里会处理；播放器还没换到这一首时也先不动
    if (volumeCtl.current.pendingVideoId || loadedRef.current.key !== current.key) return;
    accVolumeRef.current = wantVolume;
    rampVolume();
  }, [wantVolume, current.key, rampVolume]);

  useEffect(() => stopRamp, [stopRamp]);

  // 直接打开演唱页链接时补充获取标题（失败就不显示标题，不打扰用户）
  const needMeta = !current.title;
  useEffect(() => {
    if (!needMeta) return;
    const { videoId } = current;
    const ac = new AbortController();
    fetchVideoMeta(videoId, undefined, ac.signal)
      .then((m) => !ac.signal.aborted && queueStore.updateCurrentMeta(videoId, m))
      .catch((err) => !ac.signal.aborted && console.warn('[ktv] oEmbed 查询失败', videoId, err));
    return () => ac.abort();
  }, [current.key, needMeta]);

  /** 把正在唱的这首加载进同一个播放器（不重建播放器，不碰麦克风） */
  const syncPlayer = useCallback(() => {
    const p = playerRef.current;
    const cur = queueStore.get().current;
    if (!p || !cur || loadedRef.current.key === cur.key) return;
    const start = cur.start ?? 0;
    loadedRef.current = { key: cur.key, videoId: cur.videoId, start };
    endedKeyRef.current = null;
    switchRef.current = null;
    saveProgress({ videoId: cur.videoId, seconds: start });
    setTime({ current: start, duration: 0 });
    expectVolumeFor(cur.videoId);
    expectPlay();
    p.loadVideoById({ videoId: cur.videoId, startSeconds: start });
  }, [expectVolumeFor, expectPlay]);

  useEffect(() => {
    syncPlayer();
    setPairing(false);
  }, [current.key, syncPlayer]);

  /**
   * 原唱 ⇄ 伴奏：带着当前进度（按这一对的时间差换算）换到另一个视频。
   * 用同一个播放器的 loadVideoById，不重建播放器、不碰麦克风；暂停中切换就只 cue 不自动播。
   */
  const switchVersion = useCallback((toVideoId?: string) => {
    const p = playerRef.current;
    const cur = queueStore.get().current;
    if (!cur) return false;
    const map = pairStore.get();
    const from = getPair(map, cur.videoId);
    if (!from || (toVideoId && from.partner !== toVideoId)) return false;
    const to = map[from.partner];
    const now = p && typeof p.getCurrentTime === 'function' ? p.getCurrentTime() || 0 : loadProgress()?.seconds ?? 0;
    const paused = p?.getPlayerState() === PlayerState.PAUSED || p?.getPlayerState() === PlayerState.CUED;
    const target = mapTime(now, from.role, from.offset);
    switchRef.current = { key: cur.key, fromVideoId: cur.videoId, fromTime: now };
    loadedRef.current = { key: cur.key, videoId: from.partner, start: mapTime(loadedRef.current.start, from.role, from.offset) };
    endedKeyRef.current = null;
    queueStore.switchVersion(cur.key, {
      videoId: from.partner,
      title: to.title || cur.title,
      author: '',
      thumbnailUrl: `https://i.ytimg.com/vi/${from.partner}/hqdefault.jpg`,
    });
    saveProgress({ videoId: from.partner, seconds: target });
    setTime((t) => ({ current: target, duration: t.duration }));
    if (import.meta.env.DEV) console.info('[ktv] 切换', roleLabel(from.role), '→', roleLabel(to.role), { from: now, to: target, offset: from.offset });
    if (p) {
      expectVolumeFor(from.partner);
      if (paused) p.cueVideoById({ videoId: from.partner, startSeconds: target });
      else {
        expectPlay();
        p.loadVideoById({ videoId: from.partner, startSeconds: target });
      }
    }
    return true;
  }, [expectVolumeFor, expectPlay]);

  /** 粘贴了另一个版本：猜谁是原唱、谁是伴奏，存好配对，然后切过去 */
  const onPair = useCallback(
    (videoId: string, meta: { title: string }) => {
      const cur = queueStore.get().current;
      if (!cur) return;
      if (videoId === cur.videoId) {
        notify({ kind: 'error', text: '这就是正在唱的这个版本，请粘贴另一个版本的链接' });
        return;
      }
      const roles = guessRoles(cur.title, meta.title);
      pairStore.pair({ videoId: cur.videoId, title: cur.title, role: roles.current }, { videoId, title: meta.title });
      setPairing(false);
      switchVersion(videoId);
      notify({ kind: 'info', text: `已配对：${roleLabel(roles.pasted)}（认反了在设置里互换）` });
    },
    [notify, switchVersion],
  );

  const onVersionButton = useCallback(() => {
    if (switchVersion()) return;
    setPairing(!pairing);
    notify(pairing ? null : { kind: 'info', text: PAIR_MSG, sticky: true });
  }, [notify, switchVersion, pairing]);

  const cancelPairing = useCallback(() => {
    setPairing(false);
    notify(null);
  }, [notify]);

  /** 设置里的“对齐”微调：存下新的时间差；刚切换过的话当前视频也跟着挪，马上能听出对没对上 */
  const nudgeOffset = useCallback((delta: number) => {
    const cur = queueStore.get().current;
    const e = cur && getPair(pairStore.get(), cur.videoId);
    if (!cur || !e) return;
    pairStore.setOffset(cur.videoId, e.offset + delta);
    const applied = (getPair(pairStore.get(), cur.videoId)?.offset ?? e.offset) - e.offset;
    const p = playerRef.current;
    if (!applied || !p || switchRef.current?.key !== cur.key) return;
    // 连按时播放器的 getCurrentTime 还没跟上上一次 seek，以上一次的目标为准
    const last = nudgeSeekRef.current;
    const playingNow = p.getPlayerState() === PlayerState.PLAYING;
    const t = last && Date.now() - last.at < 1500 ? last.target + (playingNow ? (Date.now() - last.at) / 1000 : 0) : p.getCurrentTime() || 0;
    const target = Math.max(0, e.role === 'original' ? t + applied : t - applied);
    nudgeSeekRef.current = { target, at: Date.now() };
    p.seekTo(target, true);
  }, []);

  /** 切到下一首；已点为空时停在当前画面并提示 */
  const goNext = useCallback(() => {
    const next = queueStore.advance();
    notify(next ? null : { kind: 'info', text: EMPTY_MSG, sticky: true });
  }, [notify]);

  const onEnded = useCallback(() => {
    const key = loadedRef.current.key;
    if (endedKeyRef.current === key) return;
    endedKeyRef.current = key;
    clearProgress();
    goNext();
  }, [goNext]);

  const onPlayerError = useCallback(
    (code: number) => {
      const cur = queueStore.get().current;
      const failedKey = loadedRef.current.key;
      // 错误码等技术信息只写 console
      console.warn('[ktv] YouTube 播放器错误码', code, cur?.videoId, isIpHost(location.hostname) ? '（当前用 IP 打开，部分视频只允许从 localhost 嵌入）' : '');
      if (!cur || cur.key !== failedKey) return;
      // 刚切到的另一个版本放不了：换回原来那个版本接着唱，不跳歌
      const sw = switchRef.current;
      if (sw && sw.key === failedKey && sw.fromVideoId !== cur.videoId && getPair(pairStore.get(), cur.videoId)?.partner === sw.fromVideoId) {
        const role = getPair(pairStore.get(), cur.videoId)!.role;
        switchVersion(sw.fromVideoId);
        switchRef.current = null;
        notify({ kind: 'error', text: `这个${roleLabel(role)}版本不能在这里播放，已换回${roleLabel(otherRole(role))}` });
        return;
      }
      const base = playerErrorMessage(code);
      const href = canonicalWatchUrl(cur.videoId);
      const hadNext = !!peekNext(queueStore.get());
      queueStore.skipFailed(failedKey);
      notify(
        hadNext
          ? { kind: 'error', text: `${base}，已为你跳到下一首`, href }
          : { kind: 'error', text: `${base}，换一首试试吧`, href, sticky: true, forKey: failedKey },
      );
    },
    [notify, switchVersion],
  );

  const handlersRef = useRef({ onEnded, onPlayerError, syncPlayer, onVolumeState, expectPlay, playStarted });
  handlersRef.current = { onEnded, onPlayerError, syncPlayer, onVolumeState, expectPlay, playStarted };

  // 创建官方 IFrame 播放器（整个页面生命周期只建一次；切歌用 loadVideoById，回首页只是隐藏暂停）
  useEffect(() => {
    let cancelled = false;
    let player: YTPlayer | null = null;
    const host = document.createElement('div');
    mountRef.current?.appendChild(host);
    const { videoId, start } = initialRef.current;
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        player = new YT.Player(host, {
          videoId,
          width: '100%',
          height: '100%',
          host: 'https://www.youtube.com',
          playerVars: {
            autoplay: 1,
            start: Math.floor(start),
            playsinline: 1,
            rel: 0,
            fs: 1,
            origin: location.origin,
          },
          events: {
            onReady: (e) => {
              playerRef.current = e.target;
              // 仅开发模式：方便在控制台检查 __ktvPlayer.getPlayerState() / getCurrentTime()
              if (import.meta.env.DEV) (window as unknown as { __ktvPlayer?: YTPlayer }).__ktvPlayer = e.target;
              e.target.setVolume(accVolumeRef.current);
              if (e.target.isMuted?.()) e.target.unMute();
              // 手机上第一次播放必须由用户点击触发，这里可能被拦下 → 显示“点一下继续”
              handlersRef.current.expectPlay();
              e.target.playVideo();
              // 播放器准备期间已经切过歌
              handlersRef.current.syncPlayer();
            },
            onStateChange: (e) => {
              setState(e.data);
              handlersRef.current.onVolumeState(e.data);
              if (e.data === PlayerState.PLAYING) queueStore.markPlaying();
              if (e.data === PlayerState.PLAYING || e.data === PlayerState.BUFFERING || e.data === PlayerState.ENDED) handlersRef.current.playStarted();
              if (e.data === PlayerState.ENDED) handlersRef.current.onEnded();
            },
            onError: (e) => handlersRef.current.onPlayerError(e.data),
            // IFrame API：浏览器拦下了自动播放 / 脚本播放（autoplay、loadVideoById、playVideo）
            onAutoplayBlocked: () => {
              blockedEventRef.current = true;
            },
          },
        });
      })
      .catch((err: Error) => {
        if (cancelled) return;
        console.warn('[ktv] IFrame API 加载失败', err);
        notify({ kind: 'error', text: '视频加载不出来，请检查网络后刷新页面', sticky: true });
      });
    return () => {
      cancelled = true;
      playerRef.current = null;
      try {
        player?.destroy();
      } catch {
        // ignore
      }
      host.remove();
      mountRef.current?.replaceChildren();
    };
  }, [notify]);

  // 播放进度读数（显示在控制条里，不遮挡视频）
  useEffect(() => {
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getPlayerState !== 'function') return;
      const st = p.getPlayerState();
      const now = p.getCurrentTime() || 0;
      setState(st);
      setTime({ current: now, duration: p.getDuration() || 0 });
      setStalled(autoplayStalled({ state: st, wantPlaySince: wantPlayRef.current, now: Date.now(), blockedEvent: blockedEventRef.current }));
      // 每几秒存一次进度，刷新后接着唱
      if (st === PlayerState.PLAYING && Date.now() - lastProgressSave.current >= PROGRESS_SAVE_MS) {
        lastProgressSave.current = Date.now();
        saveProgress({ videoId: loadedRef.current.videoId, seconds: now });
      }
      // 用户在 YouTube 自带控件里调了音量时同步滑杆（刚拖过滑杆的 1.5 秒内不同步，避免回跳）
      // 换视频、渐变期间不同步（那时读到的是过渡值）
      // iOS 上 setVolume 无效、getVolume 读到的不是实际音量：不同步，免得把各版本记住的音量写乱
      const c = volumeCtl.current;
      const quiet = capsRef.current.volumeOk && Date.now() - lastLocalVolumeChange.current > 1500 && !c.pendingVideoId && !c.timer && Date.now() > c.busyUntil;
      const vol = quiet ? p.getVolume?.() : undefined;
      if (typeof vol === 'number' && Number.isFinite(vol) && Math.round(vol) !== accVolumeRef.current) {
        accVolumeRef.current = Math.round(vol);
        storeVolume(Math.round(vol));
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [storeVolume]);

  // 回首页（隐藏）→ 暂停；从首页“继续”（重新显示）→ 同一首直接接着播，不 seek、不重新加载
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const action = visibilityAction(wasActiveRef.current, active, loadedRef.current.key, queueStore.get().current?.key ?? null);
    wasActiveRef.current = active;
    const p = playerRef.current;
    if (!action || !p) return;
    if (action === 'pause') {
      if (fullscreenElement()) exitFullscreen();
      wantPlayRef.current = null;
      p.pauseVideo();
      if (import.meta.env.DEV) console.info('[ktv] 回首页，暂停在', p.getCurrentTime());
    } else {
      if (import.meta.env.DEV) console.info('[ktv] 继续，从', p.getCurrentTime(), '接着播');
      expectPlay();
      p.playVideo();
    }
  }, [active, expectPlay]);

  // 关页面 / 刷新前再存一次
  useEffect(() => {
    const onHide = () => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== 'function' || endedKeyRef.current === loadedRef.current.key) return;
      saveProgress({ videoId: loadedRef.current.videoId, seconds: p.getCurrentTime() || 0 });
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  useEffect(() => {
    setCanFs(canFullscreenElement(document as Document & { webkitFullscreenEnabled?: boolean }, rootRef.current));
    const onFs = () => setIsFullscreen(fullscreenElement() === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
    };
  }, []);

  const playing = state === PlayerState.PLAYING || state === PlayerState.BUFFERING;

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.getPlayerState() === PlayerState.PLAYING) {
      wantPlayRef.current = null;
      setStalled(false);
      p.pauseVideo();
    } else {
      expectPlay();
      p.playVideo();
    }
  }, [expectPlay]);

  /** “点一下继续”：在用户点击里调用 playVideo（手机浏览器只放行用户点击触发的播放） */
  const continuePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    setContinueTries((n) => n + 1);
    setStalled(false);
    expectPlay();
    p.playVideo();
  }, [expectPlay]);

  const restart = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    p.seekTo(Math.floor(loadedRef.current.start), true);
    expectPlay();
    p.playVideo();
  }, [expectPlay]);

  const skip = useCallback(() => {
    if (!peekNext(queueStore.get())) {
      notify({ kind: 'info', text: EMPTY_MSG, sticky: true });
      return;
    }
    goNext();
  }, [goNext, notify]);

  const toggleFullscreen = useCallback(() => {
    if (fullscreenElement()) return exitFullscreen();
    const el = rootRef.current as WebkitEl | null;
    if (el?.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
    else el?.webkitRequestFullscreen?.();
  }, []);

  const toggleQueue = useCallback(() => {
    if (overlay) {
      setOverlay(null);
      setShowQueue(true);
    } else setShowQueue((v) => !v);
  }, [overlay]);

  const toggleMixer = useCallback(() => setOverlay((o) => (o === 'mixer' ? null : 'mixer')), []);
  const openPresets = useCallback(() => setOverlay('settings'), []);

  const shownNotice = notice && (!notice.forKey || notice.forKey === current.key) ? notice : null;
  const tip = mic.tip && !shownNotice ? headphoneTip(caps.mobile) : null;
  const busyTip = mic.busy && !shownNotice ? '请在浏览器提示里允许使用麦克风' : null;
  const queueOpen = showQueue && !overlay;
  const panelOpen = queueOpen || !!overlay;

  // 横屏手机：放起来以后没人碰几秒就收起控制条，视频更大；点视频外面的黑边（或右下角的小按钮）再出来
  const autoHide = layout === 'phone-landscape' && playing && !panelOpen && !pairing && !stalled && !shownNotice;
  const [pokeSeq, setPokeSeq] = useState(0);
  const poke = useCallback(() => {
    setBarHidden(false);
    setPokeSeq((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!autoHide) {
      setBarHidden(false);
      return;
    }
    const id = window.setTimeout(() => {
      // 正在点歌输入框里打字时不收
      if (document.activeElement instanceof HTMLInputElement && rootRef.current?.contains(document.activeElement)) return;
      setBarHidden(true);
    }, BAR_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [autoHide, pokeSeq]);
  /** 点到演唱页里播放器以外的地方（黑边）：收起的控制条出来 / 出来的收起；点控制条本身只是重新计时 */
  const onStagePointer = useCallback(
    (e: React.PointerEvent) => {
      if (layout !== 'phone-landscape') return;
      const t = e.target as HTMLElement;
      if (t.closest('.bar, .side, button, input, a')) return poke();
      if (barHidden) poke();
      else if (autoHide) setBarHidden(true);
    },
    [layout, barHidden, autoHide, poke],
  );

  const continueLabel = continueTries > 0 ? '还是没放？点视频里的播放键' : '点一下继续';

  return (
    <div
      className={`sing${isFullscreen ? ' is-fullscreen' : ''}${barHidden ? ' is-bar-hidden' : ''}${caps.volumeOk ? '' : ' is-volume-locked'}`}
      ref={rootRef}
      hidden={!active}
      data-layout={layout}
      onPointerDown={onStagePointer}
    >
      <div className="stage">
        <div className="player-area">
          <div className="player" ref={mountRef} />
          {barHidden && (
            <button type="button" className="bar-reveal" onClick={poke} title="显示控制条" aria-label="显示控制条">
              <Icon name="chevronUp" size={20} />
            </button>
          )}
        </div>
        <div className={`side${panelOpen ? ' is-open' : ''}`}>
          <QueueList queue={queue} open={queueOpen} onClose={() => setShowQueue(false)} />
          <SettingsDrawer
            open={showSettings}
            onClose={() => setShowSettings(false)}
            mic={mic}
            settings={settings}
            version={pair ? { role: pair.role, offset: pair.offset } : null}
            onNudge={nudgeOffset}
            onSwap={() => pairStore.swap(current.videoId)}
            onUnpair={() => pairStore.unpair(current.videoId)}
          />
          <MixerPanel
            open={showMixer}
            onClose={() => setOverlay(null)}
            accompaniment={wantVolume}
            onAccompaniment={onAccompanimentVolume}
            volumeHint={caps.volumeHint}
            micVolume={settings.micVolume}
            onMicVolume={mic.setVolume}
            effect={settings.effect}
            onEffect={mic.setEffect}
            presetName={getPreset(settings.preset).name}
            onPresets={openPresets}
          />
        </div>
      </div>

      <div className="bar" hidden={barHidden}>
        <div className="bar-group bar-transport">
          <IconButton icon={playing ? 'pause' : 'play'} label={playing ? '暂停' : '播放'} onClick={togglePlay} className="icon-btn-lg" />
          <IconButton icon="restart" label="重唱" onClick={restart} />
          <IconButton icon="skip" label={hasNext ? '切歌' : '切歌（已点列表空了）'} onClick={skip} />
          <button
            type="button"
            className={`version-btn${pair ? ` is-${pair.role}` : ''}${pairing ? ' is-pairing' : ''}`}
            onClick={onVersionButton}
            title={pair ? `切到${roleLabel(otherRole(pair.role))}` : pairing ? '取消配对' : '原唱 / 伴奏：粘贴另一个版本的链接来配对'}
            aria-label={pair ? `原唱 / 伴奏，现在是${roleLabel(pair.role)}，点一下切到${roleLabel(otherRole(pair.role))}` : '原唱 / 伴奏：配对另一个版本'}
            aria-pressed={pairing || undefined}
            data-testid="version-btn"
          >
            <span className="version-seg version-seg-original">原唱</span>
            <span className="version-seg version-seg-accompaniment">伴奏</span>
          </button>
        </div>

        <div className="bar-now">
          {stalled ? (
            <button type="button" className="continue-btn" onClick={continuePlay} data-testid="continue-play">
              <Icon name="play" size={20} />
              <span>{continueLabel}</span>
            </button>
          ) : shownNotice || tip || busyTip ? (
            <div
              className={`toast${shownNotice?.kind === 'error' ? ' toast-error' : ''}`}
              role={shownNotice?.kind === 'error' ? 'alert' : 'status'}
              key={shownNotice?.id ?? tip ?? busyTip}
            >
              <span className="toast-text">{shownNotice?.text ?? tip ?? busyTip}</span>
              {shownNotice?.href && (
                <a href={shownNotice.href} target="_blank" rel="noopener noreferrer">
                  在 YouTube 打开
                </a>
              )}
            </div>
          ) : (
            <>
              <div className="now-title" title={current.title}>
                {pairDisplayTitle(pairs, current.videoId, current.title) || '\u00a0'}
              </div>
              <div className="now-sub" data-testid="player-status" data-state={state ?? ''}>
                {pair && (
                  <span className={`now-version is-${pair.role}`} data-testid="now-version">
                    {roleLabel(pair.role)}
                  </span>
                )}
                <span className="now-time">
                  {formatTime(time.current)} / {formatTime(time.duration)}
                </span>
              </div>
            </>
          )}
        </div>

        <QueueAdder onNotice={notify} pairing={pairing} onPair={onPair} onCancelPair={cancelPairing} canPaste={caps.canPaste} />

        <div className="bar-group bar-mix">
          <IconButton
            icon={mic.on ? 'mic' : 'micOff'}
            label={mic.busy ? '正在打开麦克风（点此取消）' : mic.on ? '关麦克风' : '开麦克风'}
            onClick={mic.toggle}
            pressed={mic.on}
            disabled={!mic.supported}
            className={`mic-btn${mic.on ? ' is-on' : ''}${mic.busy ? ' is-busy' : ''}`}
          />
          <Slider label="伴奏" value={wantVolume} max={100} step={1} onChange={onAccompanimentVolume} className="bar-slider" />
          <Slider label="人声" value={settings.micVolume} max={1} step={0.01} onChange={mic.setVolume} className="bar-slider" />
          <Slider
            label="音效"
            value={settings.effect}
            max={1}
            step={0.01}
            onChange={mic.setEffect}
            onLabelClick={openPresets}
            labelTitle={`音效：${getPreset(settings.preset).name}（点这里换预设）`}
            className="bar-slider"
          />
        </div>

        <div className="bar-group bar-tools">
          {/* 手机上麦克风开关放在底部工具栏（桌面在滑杆旁边那个） */}
          <IconButton
            icon={mic.on ? 'mic' : 'micOff'}
            label={mic.busy ? '正在打开麦克风（点此取消）' : mic.on ? '关麦克风' : '开麦克风'}
            onClick={mic.toggle}
            pressed={mic.on}
            disabled={!mic.supported}
            className={`mic-btn tool-mic${mic.on ? ' is-on' : ''}${mic.busy ? ' is-busy' : ''}`}
            caption="麦克风"
          />
          <IconButton icon="mixer" label={showMixer ? '收起调音' : '调音'} onClick={toggleMixer} pressed={showMixer} className="tool-mixer" caption="调音" />
          {canFs && (
            <IconButton
              icon={isFullscreen ? 'exitFullscreen' : 'fullscreen'}
              label={isFullscreen ? '退出全屏' : '全屏'}
              onClick={toggleFullscreen}
              className="tool-fs"
            />
          )}
          <div className="badge-wrap">
            <IconButton icon="queue" label={queueOpen ? '收起已点' : '展开已点'} onClick={toggleQueue} pressed={queueOpen} caption="已点" />
            {!queueOpen && queue.upcoming.length > 0 && <span className="badge">{queue.upcoming.length}</span>}
          </div>
          <IconButton icon="settings" label="设置" onClick={() => setShowSettings((v) => !v)} pressed={showSettings} caption="设置" />
          <IconButton icon="home" label="返回首页" onClick={onHome} caption="首页" />
        </div>
      </div>
    </div>
  );
}
