import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalWatchUrl, fetchVideoMeta, OEmbedError, playerErrorMessage } from '../core/youtube';
import { peekNext } from '../core/queue';
import { loadYouTubeApi, PlayerState, playerStateLabel, type YTPlayer } from './youtubeApi';
import { formatTime } from './format';
import { isIpHost } from '../core/origin';
import { MicPanel } from './MicPanel';
import { loadSettings, saveSettings, type MixerSettings } from '../core/settings';
import { queueStore, useQueue } from './queueStore';
import { QueueAdder, QueueList } from './QueuePanel';

interface Props {
  /** 只对进入演唱页时的第一首生效（来自链接里的 t= 参数） */
  initialStart: number;
  onHome: () => void;
}

const EMPTY_MSG = '已点列表空了，粘贴链接继续点歌';
/** 出错后显示提示多久再自动跳到下一首 */
const SKIP_DELAY_MS = 2500;

export function Sing({ initialStart, onHome }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const queue = useQueue();
  // App 保证进入演唱页时一定有正在唱的歌
  const current = queue.current!;
  const [metaError, setMetaError] = useState<{ key: string; message: string | null } | null>(null);
  const [playerError, setPlayerError] = useState<{ videoId: string; message: string } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [state, setState] = useState<number | null>(null);
  const [time, setTime] = useState({ current: 0, duration: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showQueue, setShowQueue] = useState(true);
  const [settings, setSettings] = useState<MixerSettings>(() => loadSettings());
  const accVolumeRef = useRef(settings.accompanimentVolume);
  const lastLocalVolumeChange = useRef(0);

  /** 播放器里实际加载的是哪一项（key 区分同一首歌点了两次） */
  const loadedRef = useRef<{ key: string; start: number }>({ key: current.key, start: initialStart });
  const endedKeyRef = useRef<string | null>(null);
  const skipTimerRef = useRef<number | undefined>(undefined);
  const initialRef = useRef({ videoId: current.videoId, start: initialStart });

  const hasNext = queue.upcoming.length > 0;

  useEffect(() => saveSettings(settings), [settings]);

  // 一般提示几秒后自动消失；“已点空了”在重新点了歌之后消失
  useEffect(() => {
    if (!info) return;
    if (info === EMPTY_MSG) {
      if (hasNext) setInfo(null);
      return;
    }
    const id = window.setTimeout(() => setInfo(null), 6000);
    return () => window.clearTimeout(id);
  }, [info, hasNext]);
  useEffect(() => () => window.clearTimeout(skipTimerRef.current), []);

  const onAccompanimentVolume = useCallback((v: number) => {
    accVolumeRef.current = v;
    lastLocalVolumeChange.current = Date.now();
    setSettings((s) => ({ ...s, accompanimentVolume: v }));
    playerRef.current?.setVolume(v);
  }, []);

  // 直接打开演唱页链接时补充获取标题
  const needMeta = !current.title;
  useEffect(() => {
    if (!needMeta) return;
    const { key, videoId } = current;
    const ac = new AbortController();
    fetchVideoMeta(videoId, undefined, ac.signal)
      .then((m) => !ac.signal.aborted && queueStore.updateCurrentMeta(videoId, m))
      .catch((err) => {
        if (ac.signal.aborted) return;
        setMetaError({ key, message: err instanceof OEmbedError ? err.message : null });
      });
    return () => ac.abort();
  }, [current.key, needMeta]);

  /** 把正在唱的这首加载进同一个播放器（不重建播放器，不碰麦克风） */
  const syncPlayer = useCallback(() => {
    const p = playerRef.current;
    const cur = queueStore.get().current;
    if (!p || !cur || loadedRef.current.key === cur.key) return;
    loadedRef.current = { key: cur.key, start: 0 };
    endedKeyRef.current = null;
    window.clearTimeout(skipTimerRef.current);
    setPlayerError(null);
    setTime({ current: 0, duration: 0 });
    p.loadVideoById({ videoId: cur.videoId, startSeconds: 0 });
  }, []);

  useEffect(() => {
    syncPlayer();
  }, [current.key, syncPlayer]);

  /** 切到下一首；已点为空时停在当前画面并提示 */
  const goNext = useCallback(() => {
    const next = queueStore.advance();
    setInfo(next ? null : EMPTY_MSG);
  }, []);

  const onEnded = useCallback(() => {
    const key = loadedRef.current.key;
    if (endedKeyRef.current === key) return;
    endedKeyRef.current = key;
    goNext();
  }, [goNext]);

  const onPlayerError = useCallback((code: number) => {
    const cur = queueStore.get().current;
    const failedKey = loadedRef.current.key;
    if (!cur || cur.key !== failedKey) return;
    let msg = playerErrorMessage(code);
    if ((code === 150 || code === 101) && isIpHost(location.hostname)) {
      msg += `（提示：当前用 IP 地址 ${location.hostname} 打开，部分视频只允许从域名嵌入，试试用 http://localhost:${location.port} 打开）`;
    }
    const name = cur.title ? `《${cur.title}》` : '这首歌';
    window.clearTimeout(skipTimerRef.current);
    if (!peekNext(queueStore.get())) {
      queueStore.skipFailed(failedKey); // 标记为唱完，停在当前画面
      setPlayerError({ videoId: cur.videoId, message: `${name}无法播放：${msg}` });
      setInfo(EMPTY_MSG);
      return;
    }
    setPlayerError({ videoId: cur.videoId, message: `${name}无法播放：${msg} 马上自动跳到下一首…` });
    skipTimerRef.current = window.setTimeout(() => {
      const r = queueStore.skipFailed(failedKey);
      if (r.skipped) {
        setInfo(`已跳过${name}（错误码 ${code}）`);
        if (!r.next) setInfo(EMPTY_MSG);
      }
    }, SKIP_DELAY_MS);
  }, []);

  const handlersRef = useRef({ onEnded, onPlayerError, syncPlayer });
  handlersRef.current = { onEnded, onPlayerError, syncPlayer };

  // 创建官方 IFrame 播放器（整个演唱页只建一次；切歌用 loadVideoById）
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
              if (e.data === PlayerState.PLAYING) {
                setPlayerError(null);
                queueStore.markPlaying();
              }
              if (e.data === PlayerState.ENDED) handlersRef.current.onEnded();
            },
            onError: (e) => handlersRef.current.onPlayerError(e.data),
          },
        });
      })
      .catch((err: Error) => !cancelled && setPlayerError({ videoId, message: err.message }));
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
  }, []);

  // 播放状态读数（放在播放器下方，不遮挡视频）
  useEffect(() => {
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getPlayerState !== 'function') return;
      setState(p.getPlayerState());
      setTime({ current: p.getCurrentTime() || 0, duration: p.getDuration() || 0 });
      // 用户在 YouTube 自带控件里调了音量时同步滑杆（刚拖过滑杆的 1.5 秒内不同步，避免回跳）
      const vol = Date.now() - lastLocalVolumeChange.current > 1500 ? p.getVolume?.() : undefined;
      if (typeof vol === 'number' && Number.isFinite(vol) && Math.round(vol) !== accVolumeRef.current) {
        accVolumeRef.current = Math.round(vol);
        setSettings((s) => ({ ...s, accompanimentVolume: Math.round(vol) }));
      }
    }, 500);
    return () => window.clearInterval(id);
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
      setInfo(EMPTY_MSG);
      return;
    }
    goNext();
  }, [goNext]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const goHome = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onHome();
  }, [onHome]);

  const shownMetaError = metaError?.key === current.key ? metaError.message : null;
  const shownPlayerError = playerError?.videoId === current.videoId ? playerError.message : null;

  return (
    <div className={`sing${isFullscreen ? ' is-fullscreen' : ''}`} ref={rootRef}>
      <div className="stage">
        <div className="player-area">
          <div className="player" ref={mountRef} />
        </div>
        {showQueue && <QueueList queue={queue} />}
      </div>

      <div className="controls">
        <div className="controls-row">
          <button className="btn" onClick={togglePlay} disabled={!playerRef.current && state === null}>
            {playing ? '暂停' : '继续'}
          </button>
          <button className="btn" onClick={restart}>
            重唱
          </button>
          <button className="btn" onClick={skip} title={hasNext ? '立刻唱下一首' : EMPTY_MSG}>
            切歌
          </button>
          <button className="btn" onClick={toggleFullscreen}>
            {isFullscreen ? '退出全屏' : '全屏'}
          </button>
          <button className="btn" onClick={() => setShowQueue((v) => !v)} aria-pressed={showQueue}>
            {showQueue ? '收起已点' : `已点 (${queue.upcoming.length})`}
          </button>
          <button className="btn" onClick={goHome}>
            返回首页
          </button>
          <div className="now-playing" title={current.title}>
            <span className="now-title">{current.title || (metaError?.key === current.key ? '（无法获取标题）' : '加载中…')}</span>
            {current.author && <span className="now-author"> · {current.author}</span>}
          </div>
          <div className="status" data-testid="player-status" data-state={state ?? ''}>
            {playerStateLabel(state)} {formatTime(time.current)} / {formatTime(time.duration)}
          </div>
        </div>

        <QueueAdder onAdded={(msg) => setInfo(msg)} />

        {(shownPlayerError || shownMetaError) && (
          <div className="notice notice-error">
            {shownPlayerError ?? shownMetaError}{' '}
            <a href={canonicalWatchUrl(current.videoId)} target="_blank" rel="noopener noreferrer">
              在 YouTube 打开
            </a>
          </div>
        )}
        {info && (
          <div className="notice" role="status">
            {info}
          </div>
        )}

        <MicPanel settings={settings} setSettings={setSettings} onAccompanimentVolume={onAccompanimentVolume} />
      </div>
    </div>
  );
}
