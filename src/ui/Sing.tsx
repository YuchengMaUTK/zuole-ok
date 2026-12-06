import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalWatchUrl, fetchVideoMeta, playerErrorMessage } from '../core/youtube';
import { peekNext } from '../core/queue';
import { visibilityAction } from '../core/session';
import { displayTitle } from '../core/title';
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
import { Icon, type IconName } from './icons';

interface Props {
  /** 演唱页是否显示。回首页时只是隐藏并暂停，播放器和麦克风都不卸载。 */
  active: boolean;
  onHome: () => void;
}

const EMPTY_MSG = '已点列表空了，粘贴链接继续点歌';
const NOTICE_MS = 5000;
const ERROR_NOTICE_MS = 9000;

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
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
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
    </button>
  );
}

function Slider({
  label,
  value,
  max,
  step,
  onChange,
  onLabelClick,
  labelTitle,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /** 点标签做别的事（“音效”标签 → 打开设置里的预设） */
  onLabelClick?: () => void;
  labelTitle?: string;
}) {
  const pct = Math.round((value / max) * 100);
  // 标签可点时不用 <label> 包，免得 label 关联到按钮上
  const Wrap = onLabelClick ? 'div' : 'label';
  return (
    <Wrap className="ktv-slider" title={onLabelClick ? undefined : `${label} ${pct}`}>
      {onLabelClick ? (
        <button
          type="button"
          className="ktv-slider-label ktv-slider-label-btn"
          title={labelTitle}
          onClick={(e) => {
            e.preventDefault();
            onLabelClick();
          }}
        >
          {label}
        </button>
      ) : (
        <span className="ktv-slider-label">{label}</span>
      )}
      <input
        type="range"
        min={0}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Wrap>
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
  const [showQueue, setShowQueue] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<MixerSettings>(() => loadSettings());
  const mic = useMic(settings, setSettings);
  const accVolumeRef = useRef(settings.accompanimentVolume);
  const lastLocalVolumeChange = useRef(0);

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

  useEffect(() => saveSettings(settings), [settings]);

  const notify = useCallback((n: (NoticeInput & { forKey?: string }) | null) => {
    setNotice(n ? { ...n, id: ++noticeSeq.current } : null);
  }, []);

  // 提示几秒后自动消失；“已点空了”在重新点了歌之后消失
  useEffect(() => {
    if (!notice) return;
    if (notice.text === EMPTY_MSG) {
      if (hasNext) setNotice(null);
      return;
    }
    if (notice.sticky) return;
    const id = window.setTimeout(() => setNotice(null), notice.kind === 'error' ? ERROR_NOTICE_MS : NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice, hasNext]);

  useEffect(() => {
    if (mic.error) notify({ kind: 'error', text: mic.error });
  }, [mic.error, notify]);

  const onAccompanimentVolume = useCallback((v: number) => {
    accVolumeRef.current = v;
    lastLocalVolumeChange.current = Date.now();
    setSettings((s) => ({ ...s, accompanimentVolume: v }));
    playerRef.current?.setVolume(v);
  }, []);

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
    saveProgress({ videoId: cur.videoId, seconds: start });
    setTime({ current: start, duration: 0 });
    p.loadVideoById({ videoId: cur.videoId, startSeconds: start });
  }, []);

  useEffect(() => {
    syncPlayer();
  }, [current.key, syncPlayer]);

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
    [notify],
  );

  const handlersRef = useRef({ onEnded, onPlayerError, syncPlayer });
  handlersRef.current = { onEnded, onPlayerError, syncPlayer };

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
              e.target.playVideo();
              // 播放器准备期间已经切过歌
              handlersRef.current.syncPlayer();
            },
            onStateChange: (e) => {
              setState(e.data);
              if (e.data === PlayerState.PLAYING) queueStore.markPlaying();
              if (e.data === PlayerState.ENDED) handlersRef.current.onEnded();
            },
            onError: (e) => handlersRef.current.onPlayerError(e.data),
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
      // 每几秒存一次进度，刷新后接着唱
      if (st === PlayerState.PLAYING && Date.now() - lastProgressSave.current >= PROGRESS_SAVE_MS) {
        lastProgressSave.current = Date.now();
        saveProgress({ videoId: loadedRef.current.videoId, seconds: now });
      }
      // 用户在 YouTube 自带控件里调了音量时同步滑杆（刚拖过滑杆的 1.5 秒内不同步，避免回跳）
      const vol = Date.now() - lastLocalVolumeChange.current > 1500 ? p.getVolume?.() : undefined;
      if (typeof vol === 'number' && Number.isFinite(vol) && Math.round(vol) !== accVolumeRef.current) {
        accVolumeRef.current = Math.round(vol);
        setSettings((s) => ({ ...s, accompanimentVolume: Math.round(vol) }));
      }
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  // 回首页（隐藏）→ 暂停；从首页“继续”（重新显示）→ 同一首直接接着播，不 seek、不重新加载
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const action = visibilityAction(wasActiveRef.current, active, loadedRef.current.key, queueStore.get().current?.key ?? null);
    wasActiveRef.current = active;
    const p = playerRef.current;
    if (!action || !p) return;
    if (action === 'pause') {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      p.pauseVideo();
      if (import.meta.env.DEV) console.info('[ktv] 回首页，暂停在', p.getCurrentTime());
    } else {
      if (import.meta.env.DEV) console.info('[ktv] 继续，从', p.getCurrentTime(), '接着播');
      p.playVideo();
    }
  }, [active]);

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
    const onFs = () => setIsFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const playing = state === PlayerState.PLAYING || state === PlayerState.BUFFERING;

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.getPlayerState() === PlayerState.PLAYING) p.pauseVideo();
    else p.playVideo();
  }, []);

  const restart = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    p.seekTo(Math.floor(loadedRef.current.start), true);
    p.playVideo();
  }, []);

  const skip = useCallback(() => {
    if (!peekNext(queueStore.get())) {
      notify({ kind: 'info', text: EMPTY_MSG, sticky: true });
      return;
    }
    goNext();
  }, [goNext, notify]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const toggleQueue = useCallback(() => {
    if (showSettings) {
      setShowSettings(false);
      setShowQueue(true);
    } else setShowQueue((v) => !v);
  }, [showSettings]);

  const shownNotice = notice && (!notice.forKey || notice.forKey === current.key) ? notice : null;
  const tip = mic.tip && !shownNotice ? '建议戴耳机唱' : null;
  const busyTip = mic.busy && !shownNotice ? '请在浏览器提示里允许使用麦克风' : null;
  const queueOpen = showQueue && !showSettings;

  return (
    <div className={`sing${isFullscreen ? ' is-fullscreen' : ''}`} ref={rootRef} hidden={!active}>
      <div className="stage">
        <div className="player-area">
          <div className="player" ref={mountRef} />
        </div>
        <div className={`side${queueOpen || showSettings ? ' is-open' : ''}`}>
          <QueueList queue={queue} open={queueOpen} onClose={() => setShowQueue(false)} />
          <SettingsDrawer open={showSettings} onClose={() => setShowSettings(false)} mic={mic} settings={settings} />
        </div>
      </div>

      <div className="bar">
        <div className="bar-group">
          <IconButton icon={playing ? 'pause' : 'play'} label={playing ? '暂停' : '播放'} onClick={togglePlay} className="icon-btn-lg" />
          <IconButton icon="restart" label="重唱" onClick={restart} />
          <IconButton icon="skip" label={hasNext ? '切歌' : '切歌（已点列表空了）'} onClick={skip} />
        </div>

        <div className="bar-now">
          {shownNotice || tip || busyTip ? (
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
                {displayTitle(current.title) || '\u00a0'}
              </div>
              <div className="now-sub" data-testid="player-status" data-state={state ?? ''}>
                <span className="now-time">
                  {formatTime(time.current)} / {formatTime(time.duration)}
                </span>
              </div>
            </>
          )}
        </div>

        <QueueAdder onNotice={notify} />

        <div className="bar-group bar-mix">
          <IconButton
            icon={mic.on ? 'mic' : 'micOff'}
            label={mic.busy ? '正在打开麦克风（点此取消）' : mic.on ? '关麦克风' : '开麦克风'}
            onClick={mic.toggle}
            pressed={mic.on}
            disabled={!mic.supported}
            className={`mic-btn${mic.on ? ' is-on' : ''}${mic.busy ? ' is-busy' : ''}`}
          />
          <Slider label="伴奏" value={settings.accompanimentVolume} max={100} step={1} onChange={onAccompanimentVolume} />
          <Slider label="人声" value={settings.micVolume} max={1} step={0.01} onChange={mic.setVolume} />
          <Slider
            label="音效"
            value={settings.effect}
            max={1}
            step={0.01}
            onChange={mic.setEffect}
            onLabelClick={() => setShowSettings(true)}
            labelTitle={`音效：${getPreset(settings.preset).name}（点这里换预设）`}
          />
        </div>

        <div className="bar-group">
          <IconButton icon={isFullscreen ? 'exitFullscreen' : 'fullscreen'} label={isFullscreen ? '退出全屏' : '全屏'} onClick={toggleFullscreen} />
          <div className="badge-wrap">
            <IconButton icon="queue" label={queueOpen ? '收起已点' : '展开已点'} onClick={toggleQueue} pressed={queueOpen} />
            {!queueOpen && queue.upcoming.length > 0 && <span className="badge">{queue.upcoming.length}</span>}
          </div>
          <IconButton icon="settings" label="设置" onClick={() => setShowSettings((v) => !v)} pressed={showSettings} />
          <IconButton icon="home" label="返回首页" onClick={onHome} />
        </div>
      </div>
    </div>
  );
}
